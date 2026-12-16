package main

import (
	"os"
	"strings"
	"testing"
)

func TestFrame(t *testing.T) {
	sample := os.Getenv("NVENC_SAMPLE")
	a := &App{st: &store{dir: t.TempDir()}}
	if sample == "" || a.findTool("ffmpeg", "") == "" {
		t.Skip("sample or ffmpeg missing")
	}
	u, err := a.Frame(sample, 5, 320)
	if err != nil || !strings.HasPrefix(u, "data:image/jpeg;base64,") || len(u) < 1000 {
		t.Fatalf("%v %d", err, len(u))
	}
	if _, err := a.Frame(sample+".none", 5, 320); err == nil {
		t.Fatal("expected error")
	}
}
