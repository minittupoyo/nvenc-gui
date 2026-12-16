package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestProbeAndExtract(t *testing.T) {
	exe, sample, archive := os.Getenv("NVENC_EXE"), os.Getenv("NVENC_SAMPLE"), os.Getenv("NVENC_ARCHIVE")
	if exe == "" || sample == "" {
		t.Skip("env not set")
	}
	ctx := context.Background()
	if ff := (&App{st: &store{dir: t.TempDir()}}).findTool("ffprobe", exe); ff != "" {
		m, err := probeFFprobe(ctx, ff, sample)
		if err != nil || m.Width != 1280 || len(m.Audio) != 2 || m.Duration < 19 {
			t.Fatalf("ffprobe: %+v %v", m, err)
		}
	}
	m, err := probeNVEncC(ctx, exe, sample)
	if err != nil || m.Width != 1280 || m.Height != 720 || len(m.Audio) != 2 {
		t.Fatalf("nvencc probe: %+v %v", m, err)
	}
	t.Logf("%+v", m)
	if archive == "" {
		return
	}
	dst := t.TempDir()
	if err := extract7z(ctx, archive, dst, func(DownloadProgress) {}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dst, exeName())); err != nil {
		t.Fatal(err)
	}
}
