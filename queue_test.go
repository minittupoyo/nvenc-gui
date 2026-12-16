package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestRunJob(t *testing.T) {
	exe, sample := os.Getenv("NVENC_EXE"), os.Getenv("NVENC_SAMPLE")
	if exe == "" || sample == "" {
		t.Skip("env not set")
	}
	a := &App{st: &store{dir: t.TempDir()}, nextID: 1, wake: make(chan struct{}, 1)}
	out := filepath.Join(t.TempDir(), "o.mkv")
	if _, err := a.AddJob(sample, out, "test", "s", defaultOptions()); err != nil {
		t.Fatal(err)
	}
	a.runJob(context.Background(), exe, a.jobs[0], false)
	j := a.jobs[0]
	if j.Status != "done" || j.Progress != 100 || j.Frames == 0 {
		t.Fatalf("%+v\n%s", j, a.GetLog())
	}
	// 失敗ケース
	bad := defaultOptions()
	bad.Extra = "--no-such-option"
	a.AddJob(sample, out+"2.mkv", "t", "s", bad)
	a.runJob(context.Background(), exe, a.jobs[1], false)
	if a.jobs[1].Status != "failed" || a.jobs[1].Error == "" {
		t.Fatalf("%+v", a.jobs[1])
	}
	t.Log(a.jobs[1].Error)
}

func TestParallelQueue(t *testing.T) {
	exe, sample := os.Getenv("NVENC_EXE"), os.Getenv("NVENC_SAMPLE")
	if exe == "" || sample == "" {
		t.Skip("env not set")
	}
	a := &App{st: &store{dir: t.TempDir(), sets: Settings{NVEncPath: exe, MaxParallel: 2}}, nextID: 1, wake: make(chan struct{}, 1)}
	o := defaultOptions()
	o.Codec, o.BitDepth, o.Preset, o.Multipass = "av1", 10, "P7", "2pass-full"
	dir := t.TempDir()
	for i := 0; i < 4; i++ {
		if _, err := a.AddJob(sample, filepath.Join(dir, string(rune('a'+i))+".mkv"), "t", "s", o); err != nil {
			t.Fatal(err)
		}
	}
	if err := a.StartQueue(); err != nil {
		t.Fatal(err)
	}
	peak := 0
	for a.IsRunning() {
		a.mu.Lock()
		n := 0
		for _, j := range a.jobs {
			if j.Status == "running" {
				n++
			}
		}
		a.mu.Unlock()
		peak = max(peak, n)
		time.Sleep(20 * time.Millisecond)
	}
	for _, j := range a.jobs {
		if j.Status != "done" {
			t.Fatalf("%+v", j)
		}
	}
	if peak != 2 {
		t.Fatalf("peak concurrency = %d, want 2", peak)
	}
}
