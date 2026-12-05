package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"
)

const (
	serviceName        = "EInvoifyPrinter"
	serviceDisplayName = "EInvoify Drucker-Dienst"
	printerName        = "EInvoify – Rechnung einreichen"
)

type Config struct {
	APIURL      string `json:"apiUrl"`
	DeviceToken string `json:"deviceToken"`
	TenantID    string `json:"tenantId"`
	Port        int    `json:"port"`
}

func defaultConfigPath() string {
	if override := os.Getenv("EINVOIFY_CONFIG_PATH"); override != "" {
		return override
	}
	appData := os.Getenv("APPDATA")
	if appData == "" {
		appData, _ = os.UserConfigDir()
	}
	return filepath.Join(appData, "EInvoify", "config.json")
}

func loadConfig(path string) (Config, error) {
	var cfg Config
	contents, err := os.ReadFile(path)
	if err != nil {
		return cfg, fmt.Errorf("read configuration %s: %w", path, err)
	}
	if err := json.Unmarshal(contents, &cfg); err != nil {
		return cfg, fmt.Errorf("parse configuration: %w", err)
	}
	cfg.APIURL = strings.TrimRight(strings.TrimSpace(cfg.APIURL), "/")
	cfg.DeviceToken = strings.TrimSpace(cfg.DeviceToken)
	cfg.TenantID = strings.TrimSpace(cfg.TenantID)
	if !strings.HasPrefix(strings.ToLower(cfg.APIURL), "https://") {
		return cfg, errors.New("apiUrl must use HTTPS")
	}
	if !validDeviceToken(cfg.DeviceToken) {
		return cfg, errors.New("deviceToken must be a valid einv_ token")
	}
	if cfg.TenantID == "" {
		return cfg, errors.New("tenantId is required")
	}
	if cfg.Port < 1 || cfg.Port > 65535 {
		cfg.Port = 63100
	}
	return cfg, nil
}

func main() {
	install := flag.Bool("install", false, "install and start the Windows service and printer")
	uninstall := flag.Bool("uninstall", false, "remove the Windows service and printer")
	serviceMode := flag.Bool("service", false, "run as a Windows service")
	configPath := flag.String("config", defaultConfigPath(), "path to config.json")
	flag.Parse()
	switch {
	case *install:
		if err := installService(*configPath); err != nil {
			log.Fatal(err)
		}
	case *uninstall:
		if err := uninstallService(); err != nil {
			log.Fatal(err)
		}
	case *serviceMode:
		if err := runAsWindowsService(*configPath); err != nil {
			log.Fatal(err)
		}
	default:
		if err := runForeground(*configPath); err != nil {
			log.Fatal(err)
		}
	}
}

func installService(configPath string) error {
	configPath, err := filepath.Abs(configPath)
	if err != nil {
		return err
	}
	if _, err := loadConfig(configPath); err != nil {
		return fmt.Errorf("configure the printer first (%s): %w", configPath, err)
	}
	binary, err := os.Executable()
	if err != nil {
		return fmt.Errorf("find service executable: %w", err)
	}
	manager, err := mgr.Connect()
	if err != nil {
		return fmt.Errorf("connect to Windows Service Control Manager (run as Administrator): %w", err)
	}
	defer manager.Disconnect()
	spoolDir := filepath.Join(filepath.Dir(configPath), "spool")
	if err := os.MkdirAll(spoolDir, 0700); err != nil {
		return fmt.Errorf("create spool directory: %w", err)
	}
	if err := grantServiceAccess(configPath, spoolDir); err != nil {
		return err
	}
	service, err := manager.OpenService(serviceName)
	if err == nil {
		service.Close()
		return errors.New("EInvoify printer service is already installed; uninstall it before reinstalling")
	}
	service, err = manager.CreateService(serviceName, binary, mgr.Config{
		DisplayName:      serviceDisplayName,
		Description:      "Empfängt lokale IPP-Druckjobs und reicht PDF-Rechnungen bei EInvoify ein.",
		StartType:        mgr.StartAutomatic,
		ServiceStartName: `NT AUTHORITY\LocalService`,
	}, "--service", "--config", configPath)
	if err != nil {
		return fmt.Errorf("create Windows service: %w", err)
	}
	defer service.Close()
	if err := service.Start(); err != nil {
		_, _ = service.Control(svc.Stop)
		_ = service.Delete()
		return fmt.Errorf("start Windows service: %w", err)
	}
	if err := waitForIPP(configPort(configPath), 15*time.Second); err != nil {
		_ = stopAndDeleteService(service)
		return err
	}
	if err := registerPrinter(configPort(configPath)); err != nil {
		_ = stopAndDeleteService(service)
		return err
	}
	return nil
}

func uninstallService() error {
	var failures []error
	if err := removePrinter(); err != nil {
		failures = append(failures, err)
	}
	manager, err := mgr.Connect()
	if err != nil {
		return errors.Join(append(failures, fmt.Errorf("connect to Windows Service Control Manager (run as Administrator): %w", err))...)
	}
	defer manager.Disconnect()
	service, err := manager.OpenService(serviceName)
	if err != nil {
		if errors.Is(err, windows.ERROR_SERVICE_DOES_NOT_EXIST) {
			return errors.Join(failures...)
		}
		if len(failures) > 0 {
			return errors.Join(append(failures, fmt.Errorf("open Windows service: %w", err))...)
		}
		return fmt.Errorf("open Windows service: %w", err)
	}
	defer service.Close()
	if err := stopAndDeleteService(service); err != nil {
		failures = append(failures, err)
	}
	if len(failures) > 0 {
		return errors.Join(failures...)
	}
	return nil
}

func grantServiceAccess(configPath, spoolDir string) error {
	quote := func(value string) string { return "'" + strings.ReplaceAll(value, "'", "''") + "'" }
	script := fmt.Sprintf("$ErrorActionPreference='Stop'; & icacls.exe %s /grant 'NT AUTHORITY\\LOCAL SERVICE:R' /C | Out-Null; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; & icacls.exe %s /grant 'NT AUTHORITY\\LOCAL SERVICE:(OI)(CI)M' /T /C | Out-Null; exit $LASTEXITCODE", quote(configPath), quote(spoolDir))
	if err := runHiddenPowerShell(script); err != nil {
		return fmt.Errorf("grant the LocalService account access to printer configuration and queue: %w", err)
	}
	return nil
}

func stopAndDeleteService(service *mgr.Service) error {
	status, err := service.Query()
	if err == nil && status.State != svc.Stopped {
		_, _ = service.Control(svc.Stop)
		deadline := time.Now().Add(10 * time.Second)
		for time.Now().Before(deadline) {
			status, err = service.Query()
			if err == nil && status.State == svc.Stopped {
				break
			}
			time.Sleep(200 * time.Millisecond)
		}
		if err != nil || status.State != svc.Stopped {
			return errors.New("Windows service did not stop")
		}
	}
	if err := service.Delete(); err != nil {
		return fmt.Errorf("delete Windows service: %w", err)
	}
	return nil
}

func configPort(path string) int {
	cfg, err := loadConfig(path)
	if err != nil {
		return 63100
	}
	return cfg.Port
}

func waitForIPP(port int, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	address := fmt.Sprintf("127.0.0.1:%d", port)
	for time.Now().Before(deadline) {
		connection, err := net.DialTimeout("tcp", address, 250*time.Millisecond)
		if err == nil {
			connection.Close()
			return nil
		}
		time.Sleep(200 * time.Millisecond)
	}
	return fmt.Errorf("IPP service did not start listening on %s", address)
}

func registerPrinter(port int) error {
	command := fmt.Sprintf("$n='EInvoify – Rechnung einreichen'; $u='http://localhost:%d/printers/einvoify'; $p=Get-Printer -Name $n -ErrorAction SilentlyContinue; if ($p) { Remove-Printer -Name $n }; Add-Printer -Name $n -IppURL $u", port)
	return runHiddenPowerShell(command)
}

func removePrinter() error {
	command := "$n='EInvoify – Rechnung einreichen'; if (Get-Printer -Name $n -ErrorAction SilentlyContinue) { Remove-Printer -Name $n }"
	return runHiddenPowerShell(command)
}

func runForeground(configPath string) error {
	cfg, err := loadConfig(configPath)
	if err != nil {
		return err
	}
	printer, err := newPrinter(cfg, configPath)
	if err != nil {
		return err
	}
	server, listener, err := printer.listen()
	if err != nil {
		return err
	}
	printer.queue.start(printer.upload)
	log.Printf("EInvoify IPP service listening at http://localhost:%d/printers/einvoify", cfg.Port)
	go server.Serve(listener)
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop
	printer.queue.close()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return server.Shutdown(ctx)
}

func runAsWindowsService(configPath string) error {
	cfg, err := loadConfig(configPath)
	if err != nil {
		return err
	}
	printer, err := newPrinter(cfg, configPath)
	if err != nil {
		return err
	}
	return svc.Run(serviceName, &serviceHandler{printer: printer})
}

func (p *printer) listen() (*http.Server, net.Listener, error) {
	listener, err := net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", p.config.Port))
	if err != nil {
		return nil, nil, fmt.Errorf("listen on localhost:%d: %w", p.config.Port, err)
	}
	server := &http.Server{Handler: p, ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 2 * time.Minute, WriteTimeout: 30 * time.Second, MaxHeaderBytes: 16 * 1024}
	return server, listener, nil
}
