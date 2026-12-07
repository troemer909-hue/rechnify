package main

import (
	"fmt"
	"path/filepath"
	"regexp"
	"strings"
)

type printer struct {
	config Config
	queue  *jobQueue
}

type Config struct {
	APIURL      string `json:"apiUrl"`
	DeviceToken string `json:"deviceToken"`
	TenantID    string `json:"tenantId"`
	Port        int    `json:"port"`
}

const printerName = "EInvoify – Rechnung einreichen"

var deviceTokenPattern = regexp.MustCompile(`^einv_[a-fA-F0-9]{64}$`)

func validDeviceToken(value string) bool { return deviceTokenPattern.MatchString(value) }

func newPrinter(config Config, configPath string) (*printer, error) {
	queue, err := newQueue(filepath.Dir(configPath))
	if err != nil {
		return nil, fmt.Errorf("initialize local print queue: %w", err)
	}
	config.APIURL = strings.TrimRight(config.APIURL, "/")
	return &printer{config: config, queue: queue}, nil
}
