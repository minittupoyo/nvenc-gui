package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/bodgit/sevenzip"
)

const releasesAPI = "https://api.github.com/repos/rigaya/NVEnc/releases/latest"

type ReleaseInfo struct {
	Tag   string `json:"tag"`
	Asset string `json:"asset"`
	URL   string `json:"url"`
	Size  int64  `json:"size"`
}

type DownloadProgress struct {
	Phase string `json:"phase"` // download, extract, done, error
	Done  int64  `json:"done"`
	Total int64  `json:"total"`
	Error string `json:"error"`
	Path  string `json:"path"`
}

func exeName() string {
	if runtime.GOOS == "windows" {
		return "NVEncC64.exe"
	}
	return "nvencc"
}

func fetchLatest(ctx context.Context) (*ReleaseInfo, error) {
	if runtime.GOOS != "windows" {
		return nil, errors.New("自動ダウンロードはWindowsのみ対応しています")
	}
	req, _ := http.NewRequestWithContext(ctx, "GET", releasesAPI, nil)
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
		Tag    string `json:"tag_name"`
		Assets []struct {
			Name string `json:"name"`
			URL  string `json:"browser_download_url"`
			Size int64  `json:"size"`
		} `json:"assets"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&r); err != nil {
		return nil, err
	}
	for _, a := range r.Assets {
		if strings.HasPrefix(a.Name, "NVEncC_") && strings.HasSuffix(a.Name, "_x64.7z") {
			return &ReleaseInfo{Tag: r.Tag, Asset: a.Name, URL: a.URL, Size: a.Size}, nil
		}
	}
	return nil, errors.New("Windows x64向けアーカイブが見つかりません")
}

func emitDownload(p DownloadProgress) { emit("download", p) }

func downloadFile(ctx context.Context, url, dest string, size int64, report func(DownloadProgress)) error {
	req, _ := http.NewRequestWithContext(ctx, "GET", url, nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("ダウンロード失敗: %s", resp.Status)
	}
	f, err := os.Create(dest)
	if err != nil {
		return err
	}
	defer f.Close()
	total := resp.ContentLength
	if total <= 0 {
		total = size
	}
	buf := make([]byte, 256<<10)
	var done int64
	last := time.Now()
	for {
		n, rerr := resp.Body.Read(buf)
		if n > 0 {
			if _, err := f.Write(buf[:n]); err != nil {
				return err
			}
			done += int64(n)
			if time.Since(last) > 100*time.Millisecond {
				last = time.Now()
				report(DownloadProgress{Phase: "download", Done: done, Total: total})
			}
		}
		if rerr == io.EOF {
			return nil
		}
		if rerr != nil {
			return rerr
		}
	}
}

func extract7z(ctx context.Context, archive, dest string, report func(DownloadProgress)) error {
	r, err := sevenzip.OpenReader(archive)
	if err != nil {
		return err
	}
	defer r.Close()
	var total int64
	for _, f := range r.File {
		total += int64(f.UncompressedSize)
	}
	var done int64
	last := time.Now()
	destAbs, _ := filepath.Abs(dest)
	for _, f := range r.File {
		if err := ctx.Err(); err != nil {
			return err
		}
		target := filepath.Join(destAbs, filepath.FromSlash(f.Name))
		if target != destAbs && !strings.HasPrefix(target, destAbs+string(os.PathSeparator)) {
			return fmt.Errorf("不正なパス: %s", f.Name)
		}
		if f.FileInfo().IsDir() {
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		rc, err := f.Open()
		if err != nil {
			return err
		}
		out, err := os.Create(target)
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
					report(DownloadProgress{Phase: "extract", Done: done, Total: total})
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
