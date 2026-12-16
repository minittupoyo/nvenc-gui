package main

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

func (a *App) ffmpegDir() string { return filepath.Join(a.st.dir, "ffmpeg") }

// findTool locates ffmpeg/ffprobe: next to NVEncC, in the app data folder, then PATH.
func (a *App) findTool(name, nvencc string) string {
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	for _, dir := range []string{filepath.Dir(nvencc), a.ffmpegDir()} {
		if dir == "" || dir == "." {
			continue
		}
		p := filepath.Join(dir, name)
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	if p, err := exec.LookPath(name); err == nil {
		return p
	}
	return ""
}

// ---- フレーム取得 (範囲エディタ用) ----

var (
	frameSem   = make(chan struct{}, 4)
	frameMu    sync.Mutex
	frameCache = map[string]string{}
)

// Frame returns a JPEG data URL of the frame at t seconds, scaled to the given width.
func (a *App) Frame(path string, t float64, width int) (string, error) {
	if t < 0 {
		t = 0
	}
	key := fmt.Sprintf("%s|%.3f|%d", path, t, width)
	frameMu.Lock()
	if v, ok := frameCache[key]; ok {
		frameMu.Unlock()
		return v, nil
	}
	frameMu.Unlock()

	ff := a.findTool("ffmpeg", a.locateNVEnc())
	if ff == "" {
		return "", errors.New("ffmpegが見つかりません")
	}
	frameSem <- struct{}{}
	defer func() { <-frameSem }()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, ff, "-hide_banner", "-v", "error", "-ss", fmt.Sprintf("%.3f", t), "-i", path,
		"-frames:v", "1", "-vf", fmt.Sprintf("scale=%d:-2", width), "-q:v", "4", "-f", "mjpeg", "pipe:1")
	hideWindow(cmd)
	var out bytes.Buffer
	cmd.Stdout = &out
	if err := cmd.Run(); err != nil || out.Len() == 0 {
		return "", errors.New("フレームを取得できません")
	}
	url := "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(out.Bytes())
	frameMu.Lock()
	if len(frameCache) > 300 {
		frameCache = map[string]string{}
	}
	frameCache[key] = url
	frameMu.Unlock()
	return url, nil
}

// ---- FFmpegのダウンロード ----

const ffmpegAsset = "ffmpeg-master-latest-win64-lgpl-shared.zip"

func (a *App) LatestFFmpeg() (*ReleaseInfo, error) {
	if runtime.GOOS != "windows" {
		return nil, errors.New("自動ダウンロードはWindowsのみ対応しています")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", "https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/latest", nil)
	req.Header.Set("Accept", "application/vnd.github+json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("GitHub API: %s", resp.Status)
	}
	var r struct {
		Assets []struct {
			Name string `json:"name"`
			URL  string `json:"browser_download_url"`
			Size int64  `json:"size"`
		} `json:"assets"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&r); err != nil {
		return nil, err
	}
	for _, as := range r.Assets {
		if as.Name == ffmpegAsset {
			return &ReleaseInfo{Tag: "latest", Asset: as.Name, URL: as.URL, Size: as.Size}, nil
		}
	}
	return nil, errors.New("FFmpegのアーカイブが見つかりません")
}

func emitFFmpeg(p DownloadProgress) { emit("download-ffmpeg", p) }

func (a *App) DownloadFFmpeg() error {
	a.mu.Lock()
	if a.ffCancel != nil {
		a.mu.Unlock()
		return errors.New("ダウンロード中です")
	}
	ctx, cancel := context.WithCancel(context.Background())
	a.ffCancel = cancel
	a.mu.Unlock()
	defer func() {
		cancel()
		a.mu.Lock()
		a.ffCancel = nil
		a.mu.Unlock()
	}()
	fail := func(err error) error {
		msg := err.Error()
		if errors.Is(err, context.Canceled) {
			msg = "キャンセルしました"
		}
		emitFFmpeg(DownloadProgress{Phase: "error", Error: msg})
		return err
	}
	rel, err := a.LatestFFmpeg()
	if err != nil {
		return fail(err)
	}
	if err := os.MkdirAll(a.ffmpegDir(), 0o755); err != nil {
		return fail(err)
	}
	archive := filepath.Join(a.st.dir, rel.Asset)
	defer os.Remove(archive)
	if err := downloadFile(ctx, rel.URL, archive, rel.Size, emitFFmpeg); err != nil {
		return fail(err)
	}
	if err := extractZipBin(ctx, archive, a.ffmpegDir()); err != nil {
		return fail(err)
	}
	if a.findTool("ffmpeg", "") == "" {
		return fail(errors.New("アーカイブにffmpegが含まれていません"))
	}
	emitFFmpeg(DownloadProgress{Phase: "done"})
	return nil
}

func (a *App) CancelFFmpegDownload() {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.ffCancel != nil {
		a.ffCancel()
	}
}

// extractZipBin extracts only the files under a "bin/" directory, flattened into dest.
func extractZipBin(ctx context.Context, archive, dest string) error {
	r, err := zip.OpenReader(archive)
	if err != nil {
		return err
	}
	defer r.Close()
	var total, done int64
	for _, f := range r.File {
		if isBinEntry(f) {
			total += int64(f.UncompressedSize64)
		}
	}
	last := time.Now()
	for _, f := range r.File {
		if !isBinEntry(f) {
			continue
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		rc, err := f.Open()
		if err != nil {
			return err
		}
		out, err := os.Create(filepath.Join(dest, filepath.Base(f.Name)))
		if err != nil {
			rc.Close()
			return err
		}
		buf := make([]byte, 256<<10)
		for {
			n, rerr := rc.Read(buf)
			if n > 0 {
				if _, err := out.Write(buf[:n]); err != nil {
					rc.Close()
					out.Close()
					return err
				}
				done += int64(n)
				if time.Since(last) > 100*time.Millisecond {
					last = time.Now()
					emitFFmpeg(DownloadProgress{Phase: "extract", Done: done, Total: total})
				}
			}
			if rerr == io.EOF {
				break
			}
			if rerr != nil {
				rc.Close()
				out.Close()
				return rerr
			}
		}
		rc.Close()
		out.Close()
	}
	return nil
}

func isBinEntry(f *zip.File) bool {
	if f.FileInfo().IsDir() {
		return false
	}
	n := strings.ToLower(filepath.ToSlash(f.Name))
	parts := strings.Split(n, "/")
	return len(parts) >= 2 && parts[len(parts)-2] == "bin"
}
