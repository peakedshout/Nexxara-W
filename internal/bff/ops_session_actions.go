package bff

import (
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/peakedshout/Nexxara-W/internal/sshops"
)

func (g *Gateway) handleOpsSSHSessionAction(w http.ResponseWriter, r *http.Request, rest string) {
	parts := strings.SplitN(rest, "/", 2)
	id := parts[0]
	action := ""
	if len(parts) == 2 {
		action = "/" + parts[1]
	}

	if action == "" {
		switch r.Method {
		case http.MethodGet:
			sess, ok := g.opsManager.Get(id)
			if !ok {
				writeJSONErr(w, http.StatusNotFound, "SESSION_NOT_FOUND", "ssh ops session not found")
				return
			}
			writeJSON(w, http.StatusOK, sess.Summary())
		case http.MethodDelete:
			g.evictSSHTunnelsForSession(id)
			if !g.opsManager.Disconnect(id) {
				writeJSONErr(w, http.StatusNotFound, "SESSION_NOT_FOUND", "ssh ops session not found")
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "id": id})
		default:
			writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET or DELETE")
		}
		return
	}

	sess, ok := g.opsManager.Get(id)
	if !ok {
		writeJSONErr(w, http.StatusNotFound, "SESSION_NOT_FOUND", "ssh ops session not found or closed")
		return
	}

	switch action {
	case "/probe":
		if r.Method != http.MethodGet {
			writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET")
			return
		}
		svc := r.URL.Query().Get("service")
		cfgPath := r.URL.Query().Get("configPath")
		info, err := sess.Probe(r.Context(), svc, cfgPath)
		if err != nil {
			writeJSONErr(w, http.StatusBadGateway, "OPS_PROBE_FAILED", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, info)

	case "/manager-config":
		switch r.Method {
		case http.MethodGet:
			cfgPath := r.URL.Query().Get("path")
			if cfgPath == "" {
				cfgPath = sess.Summary().ConfigPath
			}
			if cfgPath == "" {
				cfgPath = "/etc/nexxara/manager.yaml"
			}
			resp, err := sess.ReadManagerConfig(r.Context(), cfgPath)
			if err != nil {
				writeJSONErr(w, http.StatusBadGateway, "OPS_READ_FAILED", err.Error())
				return
			}
			writeJSON(w, http.StatusOK, resp)
		case http.MethodPut:
			var req struct {
				Path         string `json:"path"`
				RawYAML      string `json:"rawYaml"`
				ExpectedETag string `json:"expectedEtag,omitempty"`
				CreateBackup *bool  `json:"createBackup,omitempty"`
			}
			if err := json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&req); err != nil {
				writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
				return
			}
			doBackup := true
			if req.CreateBackup != nil {
				doBackup = *req.CreateBackup
			}
			res, err := sess.SaveManagerConfig(r.Context(), req.RawYAML, req.Path, req.ExpectedETag, doBackup)
			if err != nil {
				writeJSONErr(w, http.StatusBadRequest, "OPS_SAVE_FAILED", err.Error())
				return
			}
			writeJSON(w, http.StatusOK, res)
		default:
			writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET or PUT")
		}

	case "/cluster-runtime":
		switch r.Method {
		case http.MethodGet:
			cfgPath := r.URL.Query().Get("path")
			if cfgPath == "" {
				cfgPath = sess.Summary().ConfigPath
			}
			if cfgPath == "" {
				cfgPath = "/etc/nexxara/manager.yaml"
			}
			resp, err := sess.ReadClusterRuntimeConfig(r.Context(), cfgPath)
			if err != nil {
				writeJSONErr(w, http.StatusBadGateway, "OPS_READ_FAILED", err.Error())
				return
			}
			writeJSON(w, http.StatusOK, resp)
		case http.MethodPut:
			var req struct {
				Path         string `json:"path"`
				RawYAML      string `json:"rawYaml"`
				ExpectedETag string `json:"expectedEtag,omitempty"`
				CreateBackup *bool  `json:"createBackup,omitempty"`
			}
			if err := json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&req); err != nil {
				writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
				return
			}
			if req.Path == "" {
				req.Path = sess.Summary().ConfigPath
			}
			if req.Path == "" {
				req.Path = "/etc/nexxara/manager.yaml"
			}
			doBackup := true
			if req.CreateBackup != nil {
				doBackup = *req.CreateBackup
			}
			res, err := sess.SaveClusterRuntimeConfig(r.Context(), req.RawYAML, req.Path, req.ExpectedETag, doBackup)
			if err != nil {
				writeJSONErr(w, http.StatusBadRequest, "OPS_SAVE_FAILED", err.Error())
				return
			}
			writeJSON(w, http.StatusOK, res)
		default:
			writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET or PUT")
		}

	case "/cluster-runtime/validate":
		if r.Method != http.MethodPost {
			writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
			return
		}
		var req struct {
			Path    string `json:"path,omitempty"`
			RawYAML string `json:"rawYaml"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&req); err != nil {
			writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
			return
		}
		if req.Path == "" {
			req.Path = sess.Summary().ConfigPath
		}
		if req.Path == "" {
			req.Path = "/etc/nexxara/manager.yaml"
		}
		res, err := sess.ValidateClusterRuntimeConfig(r.Context(), req.RawYAML, req.Path)
		if err != nil {
			writeJSONErr(w, http.StatusBadGateway, "OPS_VALIDATE_FAILED", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, res)

	case "/manager-config/validate":
		if r.Method != http.MethodPost {
			writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
			return
		}
		var req struct {
			Path    string `json:"path,omitempty"`
			RawYAML string `json:"rawYaml"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&req); err != nil {
			writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
			return
		}
		res, err := sess.ValidateManagerConfig(r.Context(), req.RawYAML, req.Path)
		if err != nil {
			writeJSONErr(w, http.StatusBadGateway, "OPS_VALIDATE_FAILED", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, res)

	case "/manager-config/restore":
		if r.Method != http.MethodPost {
			writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
			return
		}
		var req struct {
			Path       string `json:"path"`
			BackupPath string `json:"backupPath"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 32<<10)).Decode(&req); err != nil {
			writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
			return
		}
		resp, err := sess.RestoreBackup(r.Context(), req.Path, req.BackupPath)
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, "OPS_RESTORE_FAILED", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, resp)

	case "/service":
		if r.Method != http.MethodPost {
			writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
			return
		}
		var req struct {
			ServiceName string `json:"serviceName,omitempty"`
			Action      string `json:"action"` // status | start | stop | restart
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 16<<10)).Decode(&req); err != nil {
			writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
			return
		}
		res, err := sess.ServiceAction(r.Context(), req.ServiceName, req.Action)
		if err != nil {
			writeJSONErr(w, http.StatusBadGateway, "OPS_SERVICE_FAILED", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, res)

	case "/logs":
		if r.Method != http.MethodGet {
			writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET")
			return
		}
		svc := r.URL.Query().Get("service")
		lines, _ := strconv.Atoi(r.URL.Query().Get("lines"))
		logs, err := sess.ServiceLogs(r.Context(), svc, lines)
		if err != nil {
			writeJSONErr(w, http.StatusBadGateway, "OPS_LOGS_FAILED", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"logs": logs})

	case "/certs":
		cfgPath := r.URL.Query().Get("path")
		if cfgPath == "" {
			cfgPath = sess.Summary().ConfigPath
		}
		if cfgPath == "" {
			cfgPath = "/etc/nexxara/manager.yaml"
		}
		switch r.Method {
		case http.MethodGet:
			certs, err := sess.ListRemoteCerts(r.Context(), cfgPath)
			if err != nil {
				writeJSONErr(w, http.StatusBadGateway, "OPS_CERTS_FAILED", err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"certs": certs})
		case http.MethodDelete:
			name := r.URL.Query().Get("name")
			force := strings.EqualFold(r.URL.Query().Get("force"), "true")
			if err := sess.DeleteRemoteCert(r.Context(), cfgPath, name, force); err != nil {
				if strings.Contains(err.Error(), "CERT_IN_USE") {
					writeJSONErr(w, http.StatusConflict, "CERT_IN_USE", err.Error())
					return
				}
				writeJSONErr(w, http.StatusBadRequest, "OPS_CERT_DELETE_FAILED", err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "name": name})
		default:
			writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET or DELETE")
		}

	case "/certs/read":
		if r.Method != http.MethodGet {
			writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET")
			return
		}
		cfgPath := r.URL.Query().Get("path")
		if cfgPath == "" {
			cfgPath = sess.Summary().ConfigPath
		}
		if cfgPath == "" {
			cfgPath = "/etc/nexxara/manager.yaml"
		}
		name := r.URL.Query().Get("name")
		pemText, err := sess.ReadRemotePublicCert(r.Context(), cfgPath, name)
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, "OPS_CERT_READ_FAILED", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"name": name, "pem": pemText})

	case "/certs/upload":
		if r.Method != http.MethodPost {
			writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
			return
		}
		var req struct {
			ConfigPath string                  `json:"configPath"`
			Files      []sshops.CertUploadFile `json:"files"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 2<<20)).Decode(&req); err != nil {
			writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
			return
		}
		res, err := sess.UploadRemoteCerts(r.Context(), req.ConfigPath, req.Files)
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, "OPS_CERT_UPLOAD_FAILED", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, res)

	case "/certs/generate-tls":
		if r.Method != http.MethodPost {
			writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
			return
		}
		var req sshops.GenerateTLSRequest
		if err := json.NewDecoder(io.LimitReader(r.Body, 32<<10)).Decode(&req); err != nil {
			writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
			return
		}
		res, err := sess.GenerateRemoteTLS(r.Context(), req)
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, "OPS_CERT_GEN_FAILED", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, res)

	case "/certs/generate-cluster-pki":
		if r.Method != http.MethodPost {
			writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
			return
		}
		var req sshops.GenerateClusterPKIRequest
		if err := json.NewDecoder(io.LimitReader(r.Body, 32<<10)).Decode(&req); err != nil {
			writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
			return
		}
		res, err := sess.GenerateRemoteClusterPKI(r.Context(), req)
		if err != nil {
			writeJSONErr(w, http.StatusBadRequest, "OPS_PKI_GEN_FAILED", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, res)

	case "/verify":
		if r.Method != http.MethodPost {
			writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
			return
		}
		var req struct {
			ServiceName string `json:"serviceName,omitempty"`
			ConfigPath  string `json:"configPath"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 32<<10)).Decode(&req); err != nil {
			writeJSONErr(w, http.StatusBadRequest, "INVALID_JSON", err.Error())
			return
		}
		rep, err := sess.VerifyEffective(r.Context(), req.ServiceName, req.ConfigPath)
		if err != nil {
			writeJSONErr(w, http.StatusBadGateway, "OPS_VERIFY_FAILED", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, rep)

	case "/tunnel":
		if r.Method != http.MethodPost {
			writeJSONErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected POST")
			return
		}
		g.handleOpsCreateSSHTunnel(w, r, id, sess)

	default:
		writeJSONErr(w, http.StatusNotFound, "NOT_FOUND", "unknown ssh session action")
	}
}
