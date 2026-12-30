package examplesapi

import (
	"encoding/json"
	"net/http"
	"path"
	"strings"

	"github.com/peakedshout/Nexxara-core/examples"
)

// HandleList serves GET /_bff/examples returning the embedded Nexxara-core scenarios catalog.
func HandleList(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET")
		return
	}
	list, err := examples.List()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "EXAMPLES_LOAD_FAILED", err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(list)
}

// HandleFile serves GET /_bff/examples/{path...} returning raw file content from examples.FS.
func HandleFile(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeErr(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "expected GET")
		return
	}
	rel := strings.TrimPrefix(r.URL.Path, "/_bff/examples/")
	rel = path.Clean(strings.TrimPrefix(rel, "/"))
	if rel == "" || rel == "." || strings.HasPrefix(rel, "..") || strings.Contains(rel, "..") {
		writeErr(w, http.StatusBadRequest, "INVALID_PATH", "invalid example relative path")
		return
	}
	data, err := examples.ReadFile(rel)
	if err != nil {
		writeErr(w, http.StatusNotFound, "EXAMPLE_NOT_FOUND", "example file not found")
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func writeErr(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{
		"code":    code,
		"message": message,
	})
}
