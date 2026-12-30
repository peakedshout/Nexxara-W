package bff

import (
	"os"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ProcessMetrics captures lightweight, real-time resource overhead of the local Nexxara process.
type ProcessMetrics struct {
	PID            int     `json:"pid"`
	UptimeSec      int64   `json:"uptimeSec"`
	CPUPercent     float64 `json:"cpuPercent"`
	NumCPU         int     `json:"numCpu"`
	RSSBytes       uint64  `json:"rssBytes"`
	HeapAllocBytes uint64  `json:"heapAllocBytes"`
	HeapSysBytes   uint64  `json:"heapSysBytes"`
	StackBytes     uint64  `json:"stackBytes"`
	Goroutines     int     `json:"goroutines"`
	OpenFDs        int     `json:"openFds"`
	MaxFDs         int     `json:"maxFds,omitempty"`
	GCCount        uint32  `json:"gcCount"`
	LastGCPauseMs  float64 `json:"lastGcPauseMs"`
}

type procSampler struct {
	mu           sync.Mutex
	startedAt    time.Time
	lastSample   time.Time
	lastCPUTicks uint64
	lastCPUPct   float64
	pageSize     uint64
}

func newProcSampler() *procSampler {
	now := time.Now()
	ticks, _ := readProcCPUTicks()
	ps := uint64(os.Getpagesize())
	if ps == 0 {
		ps = 4096
	}
	return &procSampler{
		startedAt:    now,
		lastSample:   now,
		lastCPUTicks: ticks,
		pageSize:     ps,
	}
}

func (s *procSampler) Snapshot() ProcessMetrics {
	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now()
	if ticks, ok := readProcCPUTicks(); ok {
		dt := now.Sub(s.lastSample).Seconds()
		if dt >= 0.25 && ticks >= s.lastCPUTicks {
			// Standard Linux USER_HZ is 100 ticks/second.
			cpuSec := float64(ticks-s.lastCPUTicks) / 100.0
			pct := (cpuSec / dt) * 100.0
			if pct < 0 {
				pct = 0
			}
			s.lastCPUPct = float64(int(pct*10+0.5)) / 10.0
			s.lastCPUTicks = ticks
			s.lastSample = now
		}
	}

	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)

	var lastPauseMs float64
	if ms.NumGC > 0 {
		idx := (ms.NumGC + 255) % 256
		lastPauseMs = float64(ms.PauseNs[idx]) / 1e6
		lastPauseMs = float64(int(lastPauseMs*100+0.5)) / 100.0
	}

	rss := readProcRSSBytes(s.pageSize)

	return ProcessMetrics{
		PID:            os.Getpid(),
		UptimeSec:      int64(now.Sub(s.startedAt).Seconds()),
		CPUPercent:     s.lastCPUPct,
		NumCPU:         runtime.NumCPU(),
		RSSBytes:       rss,
		HeapAllocBytes: ms.HeapAlloc,
		HeapSysBytes:   ms.HeapSys,
		StackBytes:     ms.StackInuse,
		Goroutines:     runtime.NumGoroutine(),
		OpenFDs:        countOpenFDs(),
		MaxFDs:         readProcMaxFDs(),
		GCCount:        ms.NumGC,
		LastGCPauseMs:  lastPauseMs,
	}
}

// readProcCPUTicks parses utime + stime (fields 14 and 15) from /proc/self/stat on Linux.
func readProcCPUTicks() (uint64, bool) {
	bs, err := os.ReadFile("/proc/self/stat")
	if err != nil {
		return 0, false
	}
	raw := string(bs)
	rparen := strings.LastIndexByte(raw, ')')
	if rparen < 0 || rparen+2 >= len(raw) {
		return 0, false
	}
	fields := strings.Fields(raw[rparen+2:])
	// After ") ", fields[0] is field 3 (state), so field 14 (utime) is index 11 and field 15 (stime) is index 12.
	if len(fields) < 13 {
		return 0, false
	}
	utime, err1 := strconv.ParseUint(fields[11], 10, 64)
	stime, err2 := strconv.ParseUint(fields[12], 10, 64)
	if err1 != nil || err2 != nil {
		return 0, false
	}
	return utime + stime, true
}

// readProcRSSBytes reads resident set size in bytes from /proc/self/statm on Linux.
func readProcRSSBytes(pageSize uint64) uint64 {
	bs, err := os.ReadFile("/proc/self/statm")
	if err != nil {
		return 0
	}
	fields := strings.Fields(string(bs))
	if len(fields) < 2 {
		return 0
	}
	pages, err := strconv.ParseUint(fields[1], 10, 64)
	if err != nil {
		return 0
	}
	return pages * pageSize
}

func countOpenFDs() int {
	entries, err := os.ReadDir("/proc/self/fd")
	if err != nil {
		return 0
	}
	return len(entries)
}

// readProcMaxFDs reads the soft "Max open files" limit from /proc/self/limits on Linux.
func readProcMaxFDs() int {
	bs, err := os.ReadFile("/proc/self/limits")
	if err != nil {
		return 0
	}
	for _, line := range strings.Split(string(bs), "\n") {
		if !strings.HasPrefix(line, "Max open files") {
			continue
		}
		fields := strings.Fields(strings.TrimPrefix(line, "Max open files"))
		if len(fields) == 0 || fields[0] == "unlimited" {
			return 0
		}
		n, err := strconv.Atoi(fields[0])
		if err != nil || n <= 0 {
			return 0
		}
		return n
	}
	return 0
}
