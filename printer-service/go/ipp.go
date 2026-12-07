package main

import (
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
)

const (
	ippOperationPrintJob             uint16 = 0x0002
	ippOperationValidateJob          uint16 = 0x0004
	ippOperationCreateJob            uint16 = 0x0005
	ippOperationSendDocument         uint16 = 0x0006
	ippOperationCancelJob            uint16 = 0x0008
	ippOperationGetJobAttributes     uint16 = 0x0009
	ippOperationGetPrinterAttributes uint16 = 0x000b
	ippStatusOK                      uint16 = 0x0000
	ippStatusBadRequest              uint16 = 0x0400
	ippStatusNotFound                uint16 = 0x0406
	ippStatusEntityTooLarge          uint16 = 0x0408
	ippStatusFormatUnsupported       uint16 = 0x040a
	ippStatusOperationUnsupported    uint16 = 0x0501
	ippTagOperationGroup             byte   = 0x01
	ippTagJobGroup                   byte   = 0x02
	ippTagPrinterGroup               byte   = 0x04
	ippTagEnd                        byte   = 0x03
	ippTagInteger                    byte   = 0x21
	ippTagBoolean                    byte   = 0x22
	ippTagEnum                       byte   = 0x23
	ippTagText                       byte   = 0x41
	ippTagName                       byte   = 0x42
	ippTagKeyword                    byte   = 0x44
	ippTagURI                        byte   = 0x45
	ippTagCharset                    byte   = 0x47
	ippTagLanguage                   byte   = 0x48
	ippTagMIME                       byte   = 0x49
)

const maxIPPBody = maxDocumentBytes + 1024*1024

type ippValue struct {
	tag  byte
	data []byte
}
type ippAttribute struct {
	name   string
	values []ippValue
}
type ippGroup struct {
	tag   byte
	attrs []ippAttribute
}
type ippRequest struct {
	major          byte
	minor          byte
	operation      uint16
	id             uint32
	groups         []ippGroup
	documentOffset int
}
type ippReader struct {
	data   []byte
	offset int
}

func (r *ippReader) uint16() (uint16, error) {
	if r.offset+2 > len(r.data) {
		return 0, errors.New("truncated IPP length")
	}
	v := binary.BigEndian.Uint16(r.data[r.offset : r.offset+2])
	r.offset += 2
	return v, nil
}
func (r *ippReader) take(size uint16) ([]byte, error) {
	end := r.offset + int(size)
	if end > len(r.data) {
		return nil, errors.New("truncated IPP value")
	}
	v := r.data[r.offset:end]
	r.offset = end
	return v, nil
}

func parseIPP(data []byte) (ippRequest, error) {
	var request ippRequest
	if len(data) < 9 {
		return request, errors.New("IPP request is incomplete")
	}
	request.major = data[0]
	request.minor = data[1]
	request.operation = binary.BigEndian.Uint16(data[2:4])
	request.id = binary.BigEndian.Uint32(data[4:8])
	r := &ippReader{data: data, offset: 8}
	var current *ippGroup
	for r.offset < len(data) {
		tag := data[r.offset]
		r.offset++
		if tag == ippTagEnd {
			request.documentOffset = r.offset
			return request, nil
		}
		if tag < 0x10 {
			if tag == 0 || tag > 0x0f {
				return request, errors.New("invalid IPP group delimiter")
			}
			request.groups = append(request.groups, ippGroup{tag: tag})
			current = &request.groups[len(request.groups)-1]
			continue
		}
		if current == nil {
			return request, errors.New("IPP attribute appears before a group delimiter")
		}
		valueTag := tag
		if tag == 0x7f {
			if r.offset+4 > len(data) {
				return request, errors.New("truncated extended value tag")
			}
			extendedTag := binary.BigEndian.Uint32(data[r.offset : r.offset+4])
			if extendedTag > 0xff {
				return request, fmt.Errorf("unsupported extended IPP value tag %#x", extendedTag)
			}
			valueTag = byte(extendedTag)
			r.offset += 4
		}
		nameLength, err := r.uint16()
		if err != nil {
			return request, err
		}
		nameBytes, err := r.take(nameLength)
		if err != nil {
			return request, err
		}
		name := string(nameBytes)
		if name == "" && len(current.attrs) > 0 {
			name = current.attrs[len(current.attrs)-1].name
		}
		valueLength, err := r.uint16()
		if err != nil {
			return request, err
		}
		value, err := r.take(valueLength)
		if err != nil {
			return request, err
		}
		if valueTag == 0x34 {
			r.offset, err = skipIPPCollection(data, r.offset)
			if err != nil {
				return request, err
			}
		}
		if name == "" {
			continue
		}
		if len(current.attrs) > 0 && current.attrs[len(current.attrs)-1].name == name {
			current.attrs[len(current.attrs)-1].values = append(current.attrs[len(current.attrs)-1].values, ippValue{tag: valueTag, data: value})
		} else {
			current.attrs = append(current.attrs, ippAttribute{name: name, values: []ippValue{{tag: valueTag, data: value}}})
		}
	}
	return request, errors.New("IPP end-of-attributes marker is missing")
}

func skipIPPCollection(data []byte, offset int) (int, error) {
	return skipIPPCollectionAtDepth(data, offset, 0)
}

func skipIPPCollectionAtDepth(data []byte, offset, depth int) (int, error) {
	if depth >= 32 {
		return 0, errors.New("IPP collection nesting is too deep")
	}
	for offset < len(data) {
		r := &ippReader{data: data, offset: offset}
		if data[r.offset] == 0x37 {
			r.offset++
			nameLen, err := r.uint16()
			if err != nil {
				return 0, err
			}
			if _, err = r.take(nameLen); err != nil {
				return 0, err
			}
			valueLen, err := r.uint16()
			if err != nil {
				return 0, err
			}
			if _, err = r.take(valueLen); err != nil {
				return 0, err
			}
			return r.offset, nil
		}
		if data[r.offset] != 0x4a {
			return 0, errors.New("invalid IPP collection member")
		}
		r.offset++
		memberNameLen, err := r.uint16()
		if err != nil {
			return 0, err
		}
		if _, err = r.take(memberNameLen); err != nil {
			return 0, err
		}
		nameLen, err := r.uint16()
		if err != nil {
			return 0, err
		}
		if _, err = r.take(nameLen); err != nil {
			return 0, err
		}
		if r.offset >= len(data) {
			return 0, errors.New("truncated IPP collection value")
		}
		valueTag := data[r.offset]
		r.offset++
		valueNameLen, err := r.uint16()
		if err != nil {
			return 0, err
		}
		if _, err = r.take(valueNameLen); err != nil {
			return 0, err
		}
		valueLen, err := r.uint16()
		if err != nil {
			return 0, err
		}
		if _, err = r.take(valueLen); err != nil {
			return 0, err
		}
		offset = r.offset
		if valueTag == 0x34 {
			offset, err = skipIPPCollectionAtDepth(data, offset, depth+1)
			if err != nil {
				return 0, err
			}
		}
	}
	return 0, errors.New("unterminated IPP collection")
}

func (r ippRequest) values(groupTag byte, name string) []ippValue {
	for _, group := range r.groups {
		if group.tag != groupTag {
			continue
		}
		for _, attr := range group.attrs {
			if attr.name == name {
				return attr.values
			}
		}
	}
	return nil
}
func (r ippRequest) stringValue(groupTag byte, name string) string {
	values := r.values(groupTag, name)
	if len(values) == 0 {
		return ""
	}
	return string(values[0].data)
}
func (r ippRequest) intValue(groupTag byte, name string) uint32 {
	values := r.values(groupTag, name)
	if len(values) == 0 || len(values[0].data) != 4 {
		return 0
	}
	return binary.BigEndian.Uint32(values[0].data)
}

func (p *printer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/printers/einvoify" {
		http.NotFound(w, r)
		return
	}
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	if !strings.HasPrefix(strings.ToLower(r.Header.Get("Content-Type")), "application/ipp") {
		http.Error(w, "Expected application/ipp", http.StatusUnsupportedMediaType)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxIPPBody+1)
	data, err := io.ReadAll(r.Body)
	if err != nil {
		http.Error(w, "IPP request is too large or could not be read", http.StatusRequestEntityTooLarge)
		return
	}
	request, err := parseIPP(data)
	if err != nil {
		http.Error(w, "Invalid IPP request", http.StatusBadRequest)
		return
	}
	document := data[request.documentOffset:]
	switch request.operation {
	case ippOperationGetPrinterAttributes:
		p.reply(w, request, ippStatusOK, nil, true)
	case ippOperationValidateJob:
		if ippDocumentFormat(request) == "application/pdf" {
			p.reply(w, request, ippStatusOK, nil, false)
		} else {
			p.reply(w, request, ippStatusFormatUnsupported, nil, false)
		}
	case ippOperationCreateJob:
		job, err := p.queue.Create(request.stringValue(ippTagOperationGroup, "job-name"))
		if err != nil {
			p.reply(w, request, ippStatusBadRequest, nil, false)
			return
		}
		p.reply(w, request, ippStatusOK, &job, false)
	case ippOperationPrintJob:
		job, err := p.queue.Create(request.stringValue(ippTagOperationGroup, "job-name"))
		if err != nil {
			p.reply(w, request, ippStatusBadRequest, nil, false)
			return
		}
		queued, err := p.queue.Enqueue(job.ID, document, ippDocumentFormat(request))
		if err != nil {
			p.queue.finish(job.ID, "failed", err.Error(), 8, "")
			p.reply(w, request, ippErrorStatus(err), nil, false)
			return
		}
		p.reply(w, request, ippStatusOK, &queued, false)
	case ippOperationSendDocument:
		id := request.intValue(ippTagOperationGroup, "job-id")
		if _, exists := p.queue.Get(id); !exists {
			p.reply(w, request, ippStatusNotFound, nil, false)
			return
		}
		queued, err := p.queue.Enqueue(id, document, ippDocumentFormat(request))
		if err != nil {
			p.queue.finish(id, "failed", err.Error(), 8, "")
			p.reply(w, request, ippErrorStatus(err), nil, false)
			return
		}
		p.reply(w, request, ippStatusOK, &queued, false)
	case ippOperationGetJobAttributes, ippOperationCancelJob:
		id := request.intValue(ippTagOperationGroup, "job-id")
		var job Job
		var exists bool
		var err error
		if request.operation == ippOperationCancelJob {
			job, exists, err = p.queue.Cancel(id)
		} else {
			job, exists = p.queue.Get(id)
		}
		if err != nil {
			p.reply(w, request, ippStatusBadRequest, nil, false)
			return
		}
		if !exists {
			p.reply(w, request, ippStatusNotFound, nil, false)
			return
		}
		p.reply(w, request, ippStatusOK, &job, false)
	default:
		p.reply(w, request, ippStatusOperationUnsupported, nil, false)
	}
}

func ippDocumentFormat(request ippRequest) string {
	format := request.stringValue(ippTagOperationGroup, "document-format")
	if format == "" {
		format = request.stringValue(ippTagJobGroup, "document-format")
	}
	if format == "" {
		format = "application/octet-stream"
	}
	return format
}
func ippErrorStatus(err error) uint16 {
	if errors.Is(err, errPrintJobTooLarge) {
		return ippStatusEntityTooLarge
	}
	if errors.Is(err, errUnsupportedPrintFormat) {
		return ippStatusFormatUnsupported
	}
	return ippStatusBadRequest
}
func (p *printer) reply(w http.ResponseWriter, request ippRequest, status uint16, job *Job, includePrinter bool) {
	groups := []ippGroup{{tag: ippTagOperationGroup, attrs: []ippAttribute{stringAttr("attributes-charset", ippTagCharset, "utf-8"), stringAttr("attributes-natural-language", ippTagLanguage, "en-us")}}}
	if job != nil {
		groups = append(groups, ippGroup{tag: ippTagJobGroup, attrs: jobIPPAttributes(*job, p.config.Port)})
	}
	if includePrinter && status == ippStatusOK {
		groups = append(groups, ippGroup{tag: ippTagPrinterGroup, attrs: p.printerIPPAttributes()})
	}
	body := serializeIPP(request.major, request.minor, status, request.id, groups)
	w.Header().Set("Content-Type", "application/ipp")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Length", fmt.Sprint(len(body)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}
func (p *printer) printerIPPAttributes() []ippAttribute {
	printerState := uint32(3)
	if p.queue.Count() > 0 {
		printerState = 4
	}
	ops := []uint32{uint32(ippOperationPrintJob), uint32(ippOperationValidateJob), uint32(ippOperationCreateJob), uint32(ippOperationSendDocument), uint32(ippOperationCancelJob), uint32(ippOperationGetJobAttributes), uint32(ippOperationGetPrinterAttributes)}
	return []ippAttribute{stringAttr("printer-name", ippTagName, printerName), stringAttr("printer-info", ippTagText, "Sendet Rechnungen an EInvoify"), stringAttr("printer-location", ippTagText, "Dieser Computer"), enumAttr("printer-state", printerState), stringAttr("printer-state-reasons", ippTagKeyword, "none"), boolAttr("printer-is-accepting-jobs", true), intAttr("queued-job-count", uint32(p.queue.Count())), stringAttr("uri-authentication-supported", ippTagKeyword, "none"), stringAttr("uri-security-supported", ippTagKeyword, "none"), stringAttr("printer-uri-supported", ippTagURI, fmt.Sprintf("ipp://localhost:%d/printers/einvoify", p.config.Port)), stringAttr("document-format-default", ippTagMIME, "application/pdf"), stringAttr("document-format-supported", ippTagMIME, "application/pdf"), uintSetAttr("operations-supported", ippTagEnum, ops), stringAttr("charset-configured", ippTagCharset, "utf-8"), stringAttr("charset-supported", ippTagCharset, "utf-8"), stringAttr("natural-language-configured", ippTagLanguage, "en-us"), stringAttr("generated-natural-language-supported", ippTagLanguage, "en-us"), stringSetAttr("ipp-versions-supported", ippTagKeyword, []string{"1.1", "2.0"}), stringAttr("media-supported", ippTagKeyword, "iso_a4_210x297mm"), boolAttr("multiple-document-jobs-supported", false)}
}
func jobIPPAttributes(job Job, port int) []ippAttribute {
	return []ippAttribute{intAttr("job-id", job.ID), stringAttr("job-uri", ippTagURI, fmt.Sprintf("ipp://localhost:%d/printers/einvoify/jobs/%d", port, job.ID)), enumAttr("job-state", uint32(job.IPPState)), stringAttr("job-state-reasons", ippTagKeyword, "none"), stringAttr("job-state-message", ippTagText, job.Message)}
}
func stringAttr(name string, tag byte, value string) ippAttribute {
	return ippAttribute{name: name, values: []ippValue{{tag: tag, data: []byte(value)}}}
}
func stringSetAttr(name string, tag byte, values []string) ippAttribute {
	attr := ippAttribute{name: name}
	for _, value := range values {
		attr.values = append(attr.values, ippValue{tag: tag, data: []byte(value)})
	}
	return attr
}
func intAttr(name string, value uint32) ippAttribute {
	data := make([]byte, 4)
	binary.BigEndian.PutUint32(data, value)
	return ippAttribute{name: name, values: []ippValue{{tag: ippTagInteger, data: data}}}
}
func enumAttr(name string, value uint32) ippAttribute {
	data := make([]byte, 4)
	binary.BigEndian.PutUint32(data, value)
	return ippAttribute{name: name, values: []ippValue{{tag: ippTagEnum, data: data}}}
}
func boolAttr(name string, value bool) ippAttribute {
	b := byte(0)
	if value {
		b = 1
	}
	return ippAttribute{name: name, values: []ippValue{{tag: ippTagBoolean, data: []byte{b}}}}
}
func uintSetAttr(name string, tag byte, values []uint32) ippAttribute {
	attr := ippAttribute{name: name}
	for _, value := range values {
		data := make([]byte, 4)
		binary.BigEndian.PutUint32(data, value)
		attr.values = append(attr.values, ippValue{tag: tag, data: data})
	}
	return attr
}
func serializeIPP(major, minor byte, status uint16, id uint32, groups []ippGroup) []byte {
	out := make([]byte, 8)
	out[0], out[1] = major, minor
	binary.BigEndian.PutUint16(out[2:4], status)
	binary.BigEndian.PutUint32(out[4:8], id)
	for _, group := range groups {
		out = append(out, group.tag)
		for _, attr := range group.attrs {
			for index, value := range attr.values {
				out = append(out, value.tag)
				name := []byte(attr.name)
				if index > 0 {
					name = nil
				}
				out = appendIPPBytes(out, name)
				out = appendIPPBytes(out, value.data)
			}
		}
	}
	return append(out, ippTagEnd)
}
func appendIPPBytes(out, value []byte) []byte {
	length := make([]byte, 2)
	binary.BigEndian.PutUint16(length, uint16(len(value)))
	out = append(out, length...)
	return append(out, value...)
}

var _ http.Handler = (*printer)(nil)
