//go:build windows

package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os/exec"
	"syscall"
	"time"

	"golang.org/x/sys/windows/svc"
)

type serviceHandler struct{ printer *printer }

func (h *serviceHandler) Execute(_ []string, requests <-chan svc.ChangeRequest, statuses chan<- svc.Status) (bool, uint32) {
	statuses <- svc.Status{State: svc.StartPending}
	server, listener, err := h.printer.listen()
	if err != nil {
		log.Printf("IPP service failed to listen: %v", err)
		return false, 1
	}
	h.printer.queue.start(h.printer.upload)
	serveErrors := make(chan error, 1)
	go func() { serveErrors <- server.Serve(listener) }()
	statuses <- svc.Status{State: svc.Running, Accepts: svc.AcceptStop | svc.AcceptShutdown}
	for {
		select {
		case err := <-serveErrors:
			if err != nil && !errors.Is(err, http.ErrServerClosed) {
				log.Printf("IPP server stopped: %v", err)
				return false, 1
			}
			return false, 0
		case request := <-requests:
			switch request.Cmd {
			case svc.Interrogate:
				statuses <- request.CurrentStatus
			case svc.Stop, svc.Shutdown:
				statuses <- svc.Status{State: svc.StopPending}
				h.printer.queue.close()
				ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
				err := server.Shutdown(ctx)
				cancel()
				statuses <- svc.Status{State: svc.Stopped}
				if err != nil {
					log.Printf("IPP server shutdown: %v", err)
					return false, 1
				}
				return false, 0
			default:
				log.Printf("ignoring unsupported service control %d", request.Cmd)
			}
		}
	}
}

func runHiddenPowerShell(script string) error {
	command := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass", "-Command", script)
	command.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	output, err := command.CombinedOutput()
	if err != nil {
		return fmt.Errorf("Windows printer registration failed: %w: %s", err, output)
	}
	return nil
}
