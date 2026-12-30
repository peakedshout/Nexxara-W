package sshops

import (
	"context"
	"fmt"
	"strings"
	"time"
)

func (s *Session) Probe(ctx context.Context, serviceOverride, configOverride string) (ProbeInfo, error) {
	svc := strings.TrimSpace(serviceOverride)
	if svc == "" {
		svc = s.cfg.ServiceName
	}
	if !serviceNameRe.MatchString(svc) {
		return ProbeInfo{}, fmt.Errorf("invalid service name %q", svc)
	}

	probeScript := fmt.Sprintf(`
printf 'HOSTNAME=%%s\n' "$(hostname 2>/dev/null || echo unknown)"
printf 'USER=%%s\n' "$(id -un 2>/dev/null || whoami 2>/dev/null || echo unknown)"
printf 'UID=%%s\n' "$(id -u 2>/dev/null || echo 1000)"
printf 'OSARCH=%%s\n' "$(uname -sm 2>/dev/null || echo unknown)"
BIN="$(command -v nexxara 2>/dev/null || true)"
if [ -z "$BIN" ]; then
  for cand in /usr/local/bin/nexxara /usr/bin/nexxara "$HOME/bin/nexxara"; do
    if [ -x "$cand" ]; then BIN="$cand"; break; fi
  done
fi
printf 'BIN=%%s\n' "$BIN"
if [ -n "$BIN" ]; then
  printf 'VER=%%s\n' "$("$BIN" --version 2>/dev/null | head -n 1 || true)"
fi
if command -v systemctl >/dev/null 2>&1; then
  printf 'SYSTEMD=1\n'
  printf 'SVC_ACTIVE=%%s\n' "$(systemctl is-active %s 2>/dev/null || true)"
  UNIT_LINE="$(systemctl cat %s 2>/dev/null | grep -E '^[[:space:]]*ExecStart=' | head -n 1 || true)"
  printf 'EXEC_START=%%s\n' "$UNIT_LINE"
else
  printf 'SYSTEMD=0\n'
fi
`, shellQuote(svc), shellQuote(svc))

	out, stderr, _, err := s.Run(ctx, probeScript, nil, false)
	if err != nil {
		return ProbeInfo{}, fmt.Errorf("probe remote host: %w (%s)", err, strings.TrimSpace(stderr))
	}

	kv := parseKVLines(out)
	info := ProbeInfo{
		Hostname:       kv["HOSTNAME"],
		User:           kv["USER"],
		IsRoot:         kv["UID"] == "0",
		OSArch:         kv["OSARCH"],
		NexxaraBin:     kv["BIN"],
		NexxaraVersion: kv["VER"],
		ServiceName:    svc,
		HasSystemd:     kv["SYSTEMD"] == "1",
		ServiceActive:  kv["SVC_ACTIVE"],
	}
	if info.ServiceActive == "" {
		info.ServiceActive = "unknown"
	}

	cfgPath := strings.TrimSpace(configOverride)
	if cfgPath == "" {
		cfgPath = s.cfg.ConfigPath
	}
	if cfgPath == "" {
		if m := execConfigFlagRe.FindStringSubmatch(kv["EXEC_START"]); len(m) == 2 {
			cfgPath = strings.Trim(m[1], `"'`)
		}
	}
	if cfgPath == "" {
		cfgPath = "/etc/nexxara/manager.yaml"
	}
	info.DetectedConfig = cfgPath

	// Check config existence, permissions, and backups.
	exists, perms, backups := s.inspectConfigPath(ctx, cfgPath)
	info.ConfigExists = exists
	info.ConfigPermissions = perms
	info.Backups = backups
	return info, nil
}

func (s *Session) ServiceAction(ctx context.Context, serviceName, action string) (ServiceResult, error) {
	svc := strings.TrimSpace(serviceName)
	if svc == "" {
		svc = s.cfg.ServiceName
	}
	if !serviceNameRe.MatchString(svc) {
		return ServiceResult{}, fmt.Errorf("invalid service name %q", svc)
	}
	act := strings.ToLower(strings.TrimSpace(action))
	switch act {
	case "status", "start", "stop", "restart":
	default:
		return ServiceResult{}, fmt.Errorf("unsupported service action %q", action)
	}

	var cmd string
	privileged := act != "status"
	if act == "status" {
		cmd = fmt.Sprintf("systemctl status %s --no-pager -l 2>&1 || true", shellQuote(svc))
	} else {
		cmd = fmt.Sprintf("systemctl %s %s 2>&1", act, shellQuote(svc))
	}
	out, stderr, code, err := s.Run(ctx, cmd, nil, privileged)
	if err != nil {
		return ServiceResult{}, err
	}
	combined := strings.TrimSpace(out + "\n" + stderr)

	// Brief settle after start/restart so journalctl captures startup result.
	if act == "restart" || act == "start" {
		select {
		case <-ctx.Done():
		case <-time.After(600 * time.Millisecond):
		}
	}
	activeOut, _, _, _ := s.Run(ctx, fmt.Sprintf("systemctl is-active %s 2>/dev/null || true", shellQuote(svc)), nil, false)
	active := strings.TrimSpace(activeOut)
	if active == "" {
		active = "unknown"
	}
	logs, _ := s.ServiceLogs(ctx, svc, 40)
	ok := code == 0
	if act == "restart" || act == "start" {
		ok = ok && active == "active"
	}
	return ServiceResult{
		OK:            ok,
		Action:        act,
		ServiceName:   svc,
		ServiceActive: active,
		Output:        combined,
		Logs:          logs,
	}, nil
}

// ServiceLogs fetches the most recent lines from journalctl for serviceName.
func (s *Session) ServiceLogs(ctx context.Context, serviceName string, lines int) (string, error) {
	svc := strings.TrimSpace(serviceName)
	if svc == "" {
		svc = s.cfg.ServiceName
	}
	if !serviceNameRe.MatchString(svc) {
		return "", fmt.Errorf("invalid service name %q", svc)
	}
	if lines <= 0 {
		lines = 50
	}
	if lines > 200 {
		lines = 200
	}
	cmd := fmt.Sprintf("journalctl -u %s -n %d --no-pager 2>&1 || true", shellQuote(svc), lines)
	out, stderr, _, err := s.Run(ctx, cmd, nil, s.cfg.UseSudo)
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(out + "\n" + stderr), nil
}
