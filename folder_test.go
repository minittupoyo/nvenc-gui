package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestScanAndPlan(t *testing.T) {
	root, out := t.TempDir(), t.TempDir()
	for _, f := range []string{"a.mkv", "b.txt", "sub/c.MP4", "sub/deep/d.mov", "enc/e.mkv"} {
		p := filepath.Join(root, f)
		os.MkdirAll(filepath.Dir(p), 0o755)
		os.WriteFile(p, []byte("x"), 0o644)
	}
	a := &App{st: &store{dir: t.TempDir()}, nextID: 1}

	files, _ := a.ScanFolder(root, false, "")
	if len(files) != 1 || files[0].Rel != "a.mkv" {
		t.Fatalf("flat: %+v", files)
	}
	files, _ = a.ScanFolder(root, true, filepath.Join(root, "enc"))
	if len(files) != 3 {
		t.Fatalf("recursive/exclude: %+v", files)
	}

	c := filepath.Join(root, "sub", "c.MP4")
	if got := a.FolderOutput(c, root, out, true, OutSpec{Container: "mkv"}, false); got != filepath.Join(out, "sub", "c.mkv") {
		t.Fatalf("keep: %s", got)
	}
	if got := a.FolderOutput(c, root, out, false, OutSpec{Container: "mkv"}, false); got != filepath.Join(out, "c.mkv") {
		t.Fatalf("flat: %s", got)
	}
	if got := a.FolderOutput(c, root, "", false, OutSpec{Container: "mp4"}, false); got != filepath.Join(root, "sub", "c (1).mp4") {
		t.Fatalf("same dir same name: %s", got)
	}
	if got := a.FolderOutput(filepath.Join(root, "a.mkv"), root, "", false, OutSpec{Container: "mkv"}, true); got != filepath.Join(root, "a (1).mkv") {
		t.Fatalf("self is not a duplicate: %s", got)
	}
	os.MkdirAll(filepath.Join(out, "sub"), 0o755)
	os.WriteFile(filepath.Join(out, "sub", "c.mkv"), []byte("x"), 0o644)
	if got := a.FolderOutput(c, root, out, true, OutSpec{Container: "mkv"}, true); got != "" {
		t.Fatalf("skip: %s", got)
	}
	if got := a.FolderOutput(c, root, out, true, OutSpec{Container: "mkv"}, false); got != filepath.Join(out, "sub", "c (1).mkv") {
		t.Fatalf("unique: %s", got)
	}
}
