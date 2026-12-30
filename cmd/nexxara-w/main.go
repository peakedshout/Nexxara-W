package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime/debug"
	"sort"
	"strings"
	"syscall"
	"time"

	"github.com/peakedshout/Nexxara-W/internal/bff"
	"github.com/peakedshout/Nexxara-W/internal/embedweb"
	"github.com/peakedshout/Nexxara-W/internal/hostnode"
	"github.com/peakedshout/Nexxara-W/internal/profiles"

	// Single-binary, single-process build: compile full Nexxara-core extensions in-process.
	"github.com/peakedshout/Nexxara-core/pkg/controlplane/command"
	cpsdk "github.com/peakedshout/Nexxara-core/pkg/controlplane/sdk"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/admission"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/cluster"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/forward"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/graph"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/nxrpc"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/proxy"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/ssh"
	_ "github.com/peakedshout/Nexxara-core/pkg/ext/xray"
	"github.com/peakedshout/Nexxara-core/pkg/kernel"
	"github.com/peakedshout/Nexxara-core/pkg/misc/pcrypto"
	"github.com/peakedshout/Nexxara-core/pkg/model"
)

var appVersion = "0.1.0-dev"

func init() {
	hydrateCoreVersion()
}

func hydrateCoreVersion() {
	if model.Version != "" && model.Version != "dev" {
		return
	}
	bi, ok := debug.ReadBuildInfo()
	if !ok {
		return
	}
	for _, dep := range bi.Deps {
		if dep.Path != "github.com/peakedshout/Nexxara-core" {
			continue
		}
		ver := strings.TrimSpace(dep.Version)
		if dep.Replace != nil && strings.TrimSpace(dep.Replace.Version) != "" {
			ver = strings.TrimSpace(dep.Replace.Version)
		}
		if ver == "" || ver == "(devel)" {
			return
		}
		model.Version = ver
		if command.CmdVersion == "" || command.CmdVersion == "dev" {
			command.CmdVersion = ver
		}
		if cpsdk.Version == "" || cpsdk.Version == "dev" {
			cpsdk.Version = ver
		}
		return
	}
}

func main() {
	args := os.Args[1:]
	if len(args) > 0 {
		switch args[0] {
		case "version", "-v", "--version":
			fmt.Println(buildVersionString())
			return
		case "hash-secret":
			runHashSecret(args[1:])
			return
		case "serve", "hub":
			// Accept optional subcommands cleanly for compatibility; single binary handles both.
			args = args[1:]
		case "-h", "--help", "help":
			printUsageTo(os.Stdout)
			return
		}
	}

	fsFlags := flag.NewFlagSet("nexxara-w", flag.ExitOnError)
	fsFlags.Usage = func() { printUsageTo(os.Stderr) }
	listenAddr := fsFlags.String("listen", envOr("NEXXARA_W_LISTEN", "127.0.0.1:8080"), "HTTP listen address")
	configPath := fsFlags.String("config", envOr("NEXXARA_W_CONFIG", ""), "Optional path to existing manager.yaml to auto-start on boot")
	workDir := fsFlags.String("workdir", envOr("NEXXARA_W_WORKDIR", "./workspace"), "Default local workspace directory (only auto-loaded if manager.yaml already exists)")
	dataDir := fsFlags.String("data-dir", envOr("NEXXARA_W_DATA_DIR", defaultDataDir()), "Encrypted remote profile vault directory (created lazily on first profile save)")
	webDir := fsFlags.String("web-dir", envOr("NEXXARA_W_WEB_DIR", ""), "Optional filesystem directory for SPA assets instead of embedded dist")
	requireAuth := fsFlags.Bool("require-auth", false, "Force BFF console login even on loopback")
	insecureNoAuth := fsFlags.Bool("insecure-no-auth", false, "Allow non-loopback binding without BFF console password (for trusted LAN/remote dev)")
	authUser := fsFlags.String("auth-user", envOr("NEXXARA_W_AUTH_USER", "admin"), "Console BFF username (required when listening on non-loopback or --require-auth)")
	authPass := fsFlags.String("auth-pass", envOr("NEXXARA_W_AUTH_PASSWORD", ""), "Console BFF password (required when listening on non-loopback or --require-auth)")
	_ = fsFlags.Parse(args)

	loopback := bff.IsLoopbackListen(*listenAddr)
	if (*requireAuth || (!loopback && !*insecureNoAuth)) && strings.TrimSpace(*authPass) == "" {
		fmt.Fprintf(os.Stderr, "[Nexxara-W] Refusing to bind %s without authentication.\n", *listenAddr)
		fmt.Fprintf(os.Stderr, "Set --auth-pass (or NEXXARA_W_AUTH_PASSWORD), pass --insecure-no-auth for trusted LAN dev, or listen on 127.0.0.1:8080.\n")
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// Zero-side-effect startup: never create workspace or keys unless already present or user initializes in Web UI.
	nodeMgr := hostnode.NewManager(*workDir, loopback || *insecureNoAuth)
	if started, err := nodeMgr.TryAutoStart(ctx, *configPath); err != nil {
		slog.Error("failed to start existing local Nexxara node", "err", err)
		os.Exit(1)
	} else if started {
		slog.Info("mounted existing local Nexxara-core node in-process", "config", nodeMgr.Status().ConfigPath)
	}
	defer func() { _ = nodeMgr.Stop() }()

	vault, err := profiles.Open(*dataDir)
	if err != nil {
		slog.Error("open profile vault failed", "dataDir", *dataDir, "err", err)
		os.Exit(1)
	}

	gw, err := bff.New(bff.Config{
		Version:             appVersion,
		Mode:                "unified",
		ListenAddr:          *listenAddr,
		RequireAuth:         *requireAuth,
		AllowInsecureNoAuth: *insecureNoAuth,
		AuthUser:            *authUser,
		AuthPass:            strings.TrimSpace(*authPass),
		GeoCacheDir:         filepath.Join(*dataDir, "geo-cache"),
		Vault:               vault,
		HostNode:            nodeMgr,
		RunCtx:              ctx,
	})
	if err != nil {
		slog.Error("init BFF gateway failed", "err", err)
		os.Exit(1)
	}
	defer gw.Close()

	mux := http.NewServeMux()
	mux.Handle("/api/v1/", gw.RequireAuth(nodeMgr.Handler()))
	mux.Handle("/metrics", gw.RequireAuth(nodeMgr.Handler()))
	gw.Register(mux)

	var staticFS fs.FS
	if strings.TrimSpace(*webDir) != "" {
		staticFS = os.DirFS(*webDir)
	} else {
		staticFS, err = embedweb.DistFS()
		if err != nil {
			slog.Error("open embedded web dist failed", "err", err)
			os.Exit(1)
		}
	}
	mux.Handle("/", embedweb.SPAHandler(staticFS, bff.ApplySecurityHeaders))

	srv := &http.Server{
		Addr:              *listenAddr,
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}

	errCh := make(chan error, 1)
	go func() {
		fmt.Printf("Nexxara-W %s listening on http://%s\n", appVersion, *listenAddr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case <-ctx.Done():
		slog.Info("shutting down Nexxara-W", "component", "nexxara-w")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdownCtx)
	case err := <-errCh:
		if err != nil {
			slog.Error("HTTP server error", "component", "nexxara-w", "err", err)
			os.Exit(1)
		}
	}
}

func buildVersionString() string {
	exts := kernel.DefaultRegistry().Extensions()
	names := make([]string, 0, len(exts))
	for _, e := range exts {
		if e.Name != "" {
			names = append(names, e.Name)
		}
	}
	sort.Strings(names)
	extSummary := "none"
	if len(names) > 0 {
		extSummary = strings.Join(names, ",")
	}
	return fmt.Sprintf("nexxara-w %s (core=%s profile=full extensions=%s)", appVersion, model.Version, extSummary)
}

func runHashSecret(args []string) {
	fs := flag.NewFlagSet("hash-secret", flag.ExitOnError)
	algo := fs.String("algo", pcrypto.SecretAlgoArgon2id, "Hash algorithm: argon2id, bcrypt, sha256")
	secret := fs.String("secret", "", "Plaintext secret (omit to read from stdin)")
	_ = fs.Parse(args)

	val := strings.TrimSpace(*secret)
	if val == "" {
		raw, err := io.ReadAll(io.LimitReader(os.Stdin, 64<<10))
		if err != nil {
			fmt.Fprintf(os.Stderr, "read stdin: %v\n", err)
			os.Exit(1)
		}
		val = strings.TrimSpace(string(raw))
	}
	if val == "" {
		fmt.Fprintln(os.Stderr, "usage: printf 'YourStrongPass' | nexxara-w hash-secret [--algo argon2id|bcrypt|sha256]")
		os.Exit(1)
	}
	hashed, err := pcrypto.HashSecret(*algo, val)
	if err != nil {
		fmt.Fprintf(os.Stderr, "hash-secret: %v\n", err)
		os.Exit(1)
	}
	fmt.Println(hashed)
}

func printUsageTo(w io.Writer) {
	fmt.Fprintf(w, `Nexxara-W %s — Single-Binary, Single-Process Nexxara Control Plane

Usage:
  nexxara-w [flags]
  nexxara-w hash-secret [--algo argon2id|bcrypt|sha256]
  nexxara-w version

Flags:
  --listen string       HTTP listen address (default "127.0.0.1:8080")
  --config string       Optional existing manager.yaml to mount on boot
  --workdir string      Default workspace directory (default "./workspace")
  --data-dir string     Lazy remote profile vault directory (default "~/.nexxara-w")
  --web-dir string      Optional filesystem directory for SPA assets
  --require-auth        Force console authentication even on loopback
  --insecure-no-auth    Allow non-loopback binding without BFF console password (trusted LAN/dev)
  --auth-user string    Console auth username (default "admin")
  --auth-pass string    Console auth password or argon2id:/bcrypt:/sha256: hash
`, appVersion)
}

func defaultDataDir() string {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return "./.nexxara-w"
	}
	return filepath.Join(home, ".nexxara-w")
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}
