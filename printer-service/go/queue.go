package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"
)

const maxDocumentBytes = 25 * 1024 * 1024
const jobRetention = 24 * time.Hour

var (
	errPrintJobTooLarge       = errors.New("Druckjob ist größer als 25 MB.")
	errUnsupportedPrintFormat = errors.New("Nicht unterstütztes Druckformat")
)

type Job struct {
	ID             uint32    `json:"id"`
	Name           string    `json:"name"`
	Status         string    `json:"status"`
	IPPState       int       `json:"ippState"`
	Message        string    `json:"message"`
	Tries          int       `json:"tries"`
	CreatedAt      time.Time `json:"createdAt"`
	UpdatedAt      time.Time `json:"updatedAt"`
	DocumentFormat string    `json:"documentFormat,omitempty"`
	InvoiceID      string    `json:"invoiceId,omitempty"`
	FilePath       string    `json:"filePath,omitempty"`
}

type queueState struct {
	NextJobID uint32 `json:"nextJobId"`
}
type uploadFunc func(Job) (string, error)

type jobQueue struct {
	jobsDir   string
	stateFile string
	mu        sync.RWMutex
	jobs      map[uint32]*Job
	nextID    uint32
	wake      chan struct{}
	stop      chan struct{}
	stopOnce  sync.Once
}

func newQueue(appRoot string) (*jobQueue, error) {
	jobsDir := filepath.Join(appRoot, "spool", "jobs")
	if err := os.MkdirAll(jobsDir, 0700); err != nil {
		return nil, fmt.Errorf("create print spool: %w", err)
	}
	q := &jobQueue{jobsDir: jobsDir, stateFile: filepath.Join(filepath.Dir(jobsDir), "state.json"), jobs: make(map[uint32]*Job), nextID: 1, wake: make(chan struct{}, 1), stop: make(chan struct{})}
	if data, err := os.ReadFile(q.stateFile); err == nil {
		var state queueState
		if json.Unmarshal(data, &state) == nil && state.NextJobID > 0 {
			q.nextID = state.NextJobID
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, fmt.Errorf("read spool state: %w", err)
	}
	entries, err := os.ReadDir(jobsDir)
	if err != nil {
		return nil, fmt.Errorf("read print spool: %w", err)
	}
	now := time.Now().UTC()
	for _, entry := range entries {
		if entry.IsDir() || filepath.Ext(entry.Name()) != ".json" {
			continue
		}
		data, err := os.ReadFile(filepath.Join(jobsDir, entry.Name()))
		if err != nil {
			log.Printf("skip unreadable spool metadata %s: %v", entry.Name(), err)
			continue
		}
		var job Job
		if err := json.Unmarshal(data, &job); err != nil || job.ID == 0 {
			log.Printf("skip invalid spool metadata %s", entry.Name())
			continue
		}
		if job.CreatedAt.IsZero() {
			if info, err := entry.Info(); err == nil {
				job.CreatedAt = info.ModTime().UTC()
			} else {
				job.CreatedAt = now
			}
		}
		if job.UpdatedAt.IsZero() {
			job.UpdatedAt = job.CreatedAt
		}
		if job.Status == "processing" {
			job.Status = "queued"
			job.Message = "Upload wird nach Dienstneustart fortgesetzt"
			job.UpdatedAt = now
		}
		if job.Status == "queued" {
			job.FilePath = filepath.Join(jobsDir, fmt.Sprintf("%d.pdf", job.ID))
			if _, err := os.Stat(job.FilePath); err != nil {
				job.Status = "failed"
				job.IPPState = 8
				job.Message = "Druckdatei aus der lokalen Warteschlange fehlt"
				job.FilePath = ""
				job.UpdatedAt = now
			}
		} else {
			job.FilePath = ""
			if job.Status == "completed" || job.Status == "failed" || job.Status == "canceled" {
				filePath := filepath.Join(jobsDir, fmt.Sprintf("%d.pdf", job.ID))
				if err := os.Remove(filePath); err != nil && !errors.Is(err, os.ErrNotExist) {
					log.Printf("remove terminal job document %d: %v", job.ID, err)
					job.FilePath = filePath
				}
			}
		}
		q.jobs[job.ID] = &job
		if job.ID >= q.nextID {
			q.nextID = job.ID + 1
		}
	}
	q.pruneExpired(now)
	for _, job := range q.jobs {
		if err := q.saveJob(*job); err != nil {
			return nil, err
		}
	}
	if err := q.saveState(); err != nil {
		return nil, err
	}
	return q, nil
}

func (q *jobQueue) start(upload uploadFunc) { go q.worker(upload); q.signal() }
func (q *jobQueue) close()                  { q.stopOnce.Do(func() { close(q.stop) }) }
func (q *jobQueue) signal() {
	select {
	case q.wake <- struct{}{}:
	default:
	}
}

func (q *jobQueue) Create(name string) (Job, error) {
	q.mu.Lock()
	defer q.mu.Unlock()
	id := q.nextID
	q.nextID++
	if err := q.saveState(); err != nil {
		q.nextID--
		return Job{}, err
	}
	if name == "" {
		name = "Druckjob"
	}
	if len(name) > 200 {
		name = name[:200]
	}
	now := time.Now().UTC()
	job := Job{ID: id, Name: name, Status: "waiting-document", IPPState: 3, Message: "Wartet auf Dokument", CreatedAt: now, UpdatedAt: now}
	q.jobs[id] = &job
	if err := q.saveJob(job); err != nil {
		delete(q.jobs, id)
		return Job{}, err
	}
	return job, nil
}

func (q *jobQueue) Enqueue(id uint32, document []byte, format string) (Job, error) {
	if len(document) == 0 {
		return Job{}, errors.New("Der Druckjob enthält kein Dokument.")
	}
	if len(document) > maxDocumentBytes {
		return Job{}, errPrintJobTooLarge
	}
	if format != "application/pdf" {
		return Job{}, fmt.Errorf("%w: %s", errUnsupportedPrintFormat, format)
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	job, ok := q.jobs[id]
	if !ok || job.Status != "waiting-document" {
		return Job{}, errors.New("IPP-Job wurde nicht gefunden oder wartet nicht auf ein Dokument.")
	}
	filePath := filepath.Join(q.jobsDir, fmt.Sprintf("%d.pdf", id))
	temporary, err := os.CreateTemp(q.jobsDir, fmt.Sprintf(".%d-*.tmp", id))
	if err != nil {
		return Job{}, fmt.Errorf("create spool file: %w", err)
	}
	tempPath := temporary.Name()
	if err := temporary.Chmod(0600); err != nil {
		temporary.Close()
		os.Remove(tempPath)
		return Job{}, err
	}
	if _, err := temporary.Write(document); err != nil {
		temporary.Close()
		os.Remove(tempPath)
		return Job{}, err
	}
	if err := temporary.Sync(); err != nil {
		temporary.Close()
		os.Remove(tempPath)
		return Job{}, err
	}
	if err := temporary.Close(); err != nil {
		os.Remove(tempPath)
		return Job{}, err
	}
	if err := os.Rename(tempPath, filePath); err != nil {
		os.Remove(tempPath)
		return Job{}, fmt.Errorf("commit spool file: %w", err)
	}
	job.FilePath = filePath
	job.DocumentFormat = format
	job.Status = "queued"
	job.IPPState = 3
	job.Message = "Wartet auf Upload"
	job.UpdatedAt = time.Now().UTC()
	if err := q.saveJob(*job); err != nil {
		return Job{}, err
	}
	copy := *job
	q.signal()
	return copy, nil
}

func (q *jobQueue) Get(id uint32) (Job, bool) {
	q.mu.RLock()
	defer q.mu.RUnlock()
	job, ok := q.jobs[id]
	if !ok {
		return Job{}, false
	}
	return *job, true
}

func (q *jobQueue) Cancel(id uint32) (Job, bool, error) {
	q.mu.Lock()
	defer q.mu.Unlock()
	job, ok := q.jobs[id]
	if !ok {
		return Job{}, false, nil
	}
	if job.Status == "waiting-document" || job.Status == "queued" {
		if job.FilePath != "" {
			if err := os.Remove(job.FilePath); err != nil && !errors.Is(err, os.ErrNotExist) {
				log.Printf("remove canceled job document %d: %v", id, err)
			} else {
				job.FilePath = ""
			}
		}
		job.Status = "canceled"
		job.IPPState = 7
		job.Message = "Vom Drucker abgebrochen"
		job.UpdatedAt = time.Now().UTC()
		if err := q.saveJob(*job); err != nil {
			return Job{}, true, err
		}
	}
	return *job, true, nil
}

func (q *jobQueue) Count() int {
	q.mu.RLock()
	defer q.mu.RUnlock()
	count := 0
	for _, job := range q.jobs {
		if job.Status == "waiting-document" || job.Status == "queued" || job.Status == "processing" {
			count++
		}
	}
	return count
}

func (q *jobQueue) worker(upload uploadFunc) {
	delays := []time.Duration{time.Second, 5 * time.Second}
	cleanup := time.NewTicker(time.Hour)
	defer cleanup.Stop()
	for {
		select {
		case <-q.stop:
			return
		case <-q.wake:
		case now := <-cleanup.C:
			q.pruneExpired(now.UTC())
			continue
		}
		for {
			job, ok := q.nextQueued()
			if !ok {
				break
			}
			invoiceID, err := upload(job)
			if err == nil {
				q.finish(job.ID, "completed", "Rechnung wurde eingereicht", 9, invoiceID)
				notify("EInvoify", "Rechnung wurde eingereicht.")
				continue
			}
			if isTransient(err) && job.Tries < 3 {
				q.finish(job.ID, "queued", "Vorübergehender Fehler: "+err.Error(), 3, "")
				timer := time.NewTimer(delays[job.Tries-1])
				select {
				case <-timer.C:
				case <-q.stop:
					if !timer.Stop() {
						select {
						case <-timer.C:
						default:
						}
					}
					return
				}
				q.signal()
				break
			}
			q.finish(job.ID, "failed", err.Error(), 8, "")
			notify("EInvoify: Upload fehlgeschlagen", err.Error())
		}
	}
}

func (q *jobQueue) nextQueued() (Job, bool) {
	q.mu.Lock()
	defer q.mu.Unlock()
	var candidates []*Job
	for _, job := range q.jobs {
		if job.Status == "queued" {
			candidates = append(candidates, job)
		}
	}
	if len(candidates) == 0 {
		return Job{}, false
	}
	sort.Slice(candidates, func(i, j int) bool { return candidates[i].CreatedAt.Before(candidates[j].CreatedAt) })
	job := candidates[0]
	job.Tries++
	job.Status = "processing"
	job.IPPState = 5
	job.Message = fmt.Sprintf("Upload-Versuch %d von 3", job.Tries)
	job.UpdatedAt = time.Now().UTC()
	if err := q.saveJob(*job); err != nil {
		log.Printf("persist job %d: %v", job.ID, err)
	}
	return *job, true
}

func (q *jobQueue) finish(id uint32, status, message string, ippState int, invoiceID string) {
	q.mu.Lock()
	defer q.mu.Unlock()
	job, ok := q.jobs[id]
	if !ok {
		return
	}
	job.Status = status
	job.Message = message
	job.IPPState = ippState
	job.InvoiceID = invoiceID
	job.UpdatedAt = time.Now().UTC()
	if status == "completed" || status == "failed" {
		if job.FilePath != "" {
			if err := os.Remove(job.FilePath); err != nil && !errors.Is(err, os.ErrNotExist) {
				log.Printf("remove terminal job document %d: %v", id, err)
			} else {
				job.FilePath = ""
			}
		}
	}
	if err := q.saveJob(*job); err != nil {
		log.Printf("persist job %d: %v", id, err)
	}
}

func (q *jobQueue) saveJob(job Job) error {
	return atomicJSON(filepath.Join(q.jobsDir, fmt.Sprintf("%d.json", job.ID)), job)
}

func (q *jobQueue) pruneExpired(now time.Time) {
	q.mu.Lock()
	defer q.mu.Unlock()
	for id, job := range q.jobs {
		terminal := job.Status == "completed" || job.Status == "failed" || job.Status == "canceled" || job.Status == "waiting-document"
		if !terminal || now.Sub(job.UpdatedAt) < jobRetention {
			continue
		}
		if job.FilePath != "" {
			if err := os.Remove(job.FilePath); err != nil && !errors.Is(err, os.ErrNotExist) {
				log.Printf("remove expired job document %d: %v", id, err)
				continue
			}
		}
		metadataPath := filepath.Join(q.jobsDir, fmt.Sprintf("%d.json", id))
		if err := os.Remove(metadataPath); err != nil && !errors.Is(err, os.ErrNotExist) {
			log.Printf("remove expired job metadata %d: %v", id, err)
			continue
		}
		delete(q.jobs, id)
	}
}

func (q *jobQueue) saveState() error { return atomicJSON(q.stateFile, queueState{NextJobID: q.nextID}) }

func atomicJSON(path string, value any) error {
	contents, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	temporary, err := os.CreateTemp(filepath.Dir(path), ".state-*.tmp")
	if err != nil {
		return err
	}
	name := temporary.Name()
	defer os.Remove(name)
	if err := temporary.Chmod(0600); err != nil {
		temporary.Close()
		return err
	}
	if _, err := temporary.Write(contents); err != nil {
		temporary.Close()
		return err
	}
	if err := temporary.Sync(); err != nil {
		temporary.Close()
		return err
	}
	if err := temporary.Close(); err != nil {
		return err
	}
	if err := os.Rename(name, path); err != nil {
		return err
	}
	return nil
}
