//go:build windows

package main

import (
	"fmt"
	"html"
	"os"
	"os/exec"
	"strings"
	"syscall"
)

func notify(title, message string) {
	title = escapeXMLText(title)
	message = escapeXMLText(message)
	toastXML := fmt.Sprintf(`<toast><visual><binding template="ToastGeneric"><text>%s</text><text>%s</text></binding></visual></toast>`, title, message)
	script := fmt.Sprintf(`$ErrorActionPreference='Stop';[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]|Out-Null;[Windows.UI.Notifications.ToastNotification,Windows.UI.Notifications,ContentType=WindowsRuntime]|Out-Null;[Windows.Data.Xml.Dom.XmlDocument,Windows.Data.Xml.Dom.XmlDocument,ContentType=WindowsRuntime]|Out-Null;$x=New-Object Windows.Data.Xml.Dom.XmlDocument;$x.LoadXml('%s');[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('EInvoify').Show((New-Object Windows.UI.Notifications.ToastNotification $x))`, strings.ReplaceAll(toastXML, "'", "''"))
	file, err := os.CreateTemp(os.TempDir(), "einvoify-notify-*.ps1")
	if err != nil {
		return
	}
	path := file.Name()
	defer os.Remove(path)
	if _, err := file.WriteString(script); err != nil {
		file.Close()
		return
	}
	if err := file.Close(); err != nil {
		return
	}
	command := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass", "-File", path)
	command.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := command.Run(); err != nil { /* Notifications must not interrupt print delivery. */
	}
}

func escapeXMLText(value string) string {
	value = strings.ToValidUTF8(value, "\uFFFD")
	value = strings.Map(func(char rune) rune {
		if char == '\t' || char == '\n' || char == '\r' ||
			(char >= 0x20 && char <= 0xD7FF) ||
			(char >= 0xE000 && char <= 0xFFFD) ||
			(char >= 0x10000 && char <= 0x10FFFF) {
			return char
		}
		return -1
	}, value)
	return html.EscapeString(strings.ReplaceAll(value, "\n", " "))
}
