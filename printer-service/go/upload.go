package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

type uploadError struct {
	message string
	retry   bool
}

var uploadHTTPClient = &http.Client{Timeout: 60 * time.Second}

func (e *uploadError) Error() string { return e.message }

func isTransient(err error) bool {
	var failed *uploadError
	if errors.As(err, &failed) {
		return failed.retry
	}
	var networkError net.Error
	if errors.As(err, &networkError) {
		return true
	}
	var urlError *url.Error
	return errors.As(err, &urlError)
}

func (p *printer) upload(job Job) (string, error) {
	file, err := os.Open(job.FilePath)
	if err != nil {
		return "", &uploadError{message: fmt.Sprintf("Druckdatei konnte nicht geöffnet werden: %v", err)}
	}
	defer file.Close()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	if err := form.WriteField("tenantId", p.config.TenantID); err != nil {
		return "", err
	}
	if err := form.WriteField("type", "new"); err != nil {
		return "", err
	}
	part, err := form.CreateFormFile("file", safePDFName(job.Name))
	if err != nil {
		return "", err
	}
	if _, err := io.Copy(part, io.LimitReader(file, maxDocumentBytes+1)); err != nil {
		return "", &uploadError{message: fmt.Sprintf("Druckdatei konnte nicht gelesen werden: %v", err)}
	}
	if err := form.Close(); err != nil {
		return "", err
	}
	if body.Len() > maxDocumentBytes+1024*1024 {
		return "", &uploadError{message: "Druckjob ist größer als 25 MB"}
	}
	request, err := http.NewRequestWithContext(context.Background(), http.MethodPost, p.config.APIURL+"/api/upload", &body)
	if err != nil {
		return "", &uploadError{message: fmt.Sprintf("Upload-URL ist ungültig: %v", err)}
	}
	request.Header.Set("Authorization", "Bearer "+p.config.DeviceToken)
	request.Header.Set("Content-Type", form.FormDataContentType())
	response, err := uploadHTTPClient.Do(request)
	if err != nil {
		return "", &uploadError{message: fmt.Sprintf("EInvoify konnte nicht erreicht werden: %v", err), retry: true}
	}
	defer response.Body.Close()
	responseData, err := io.ReadAll(io.LimitReader(response.Body, 64*1024))
	if err != nil {
		return "", &uploadError{message: fmt.Sprintf("Upload-Antwort konnte nicht gelesen werden: %v", err), retry: true}
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		var result struct {
			Error string `json:"error"`
		}
		_ = json.Unmarshal(responseData, &result)
		message := result.Error
		if message == "" {
			message = fmt.Sprintf("Upload fehlgeschlagen (HTTP %d)", response.StatusCode)
		}
		return "", &uploadError{message: message, retry: response.StatusCode == 408 || response.StatusCode == 429 || response.StatusCode >= 500}
	}
	var result struct {
		InvoiceID string `json:"invoiceId"`
	}
	if err := json.Unmarshal(responseData, &result); err != nil || strings.TrimSpace(result.InvoiceID) == "" {
		return "", &uploadError{message: "EInvoify hat den Upload nicht bestätigt", retry: true}
	}
	return result.InvoiceID, nil
}

func safePDFName(name string) string {
	name = strings.TrimSpace(name)
	if name == "" {
		name = "Druckjob"
	}
	invalid := strings.NewReplacer("<", "_", ">", "_", ":", "_", "\"", "_", "/", "_", "\\", "_", "|", "_", "?", "_", "*", "_")
	name = invalid.Replace(name)
	name = strings.Map(func(char rune) rune {
		if char < 0x20 || char == 0x7f {
			return '_'
		}
		return char
	}, name)
	if !strings.HasSuffix(strings.ToLower(name), ".pdf") {
		name += ".pdf"
	}
	return name
}
