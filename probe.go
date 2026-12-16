package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"
)

type StreamInfo struct {
	Index      int    `json:"index"` // 1-based within its type
	Codec      string `json:"codec"`
	Language   string `json:"language"`
	Title      string `json:"title"`
	Channels   int    `json:"channels"`
	Samplerate int    `json:"samplerate"`
	Bitrate    int    `json:"bitrate"`
}

type MediaInfo struct {
	Path       string       `json:"path"`
	Name       string       `json:"name"`
	Format     string       `json:"format"`
	Duration   float64      `json:"duration"`
	Size       int64        `json:"size"`
	Bitrate    int          `json:"bitrate"`
	Codec      string       `json:"codec"`
	Width      int          `json:"width"`
	Height     int          `json:"height"`
	Fps        float64      `json:"fps"`
	PixFmt     string       `json:"pixFmt"`
	Interlaced bool         `json:"interlaced"`
	Audio      []StreamInfo `json:"audio"`
	Subs       []StreamInfo `json:"subs"`
	Chapters   int          `json:"chapters"`
	Probe      string       `json:"probe"` // ffprobe or nvencc
}

func findFFprobe(nvencc string) string {
	name := "ffprobe"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	if nvencc != "" {
		p := filepath.Join(filepath.Dir(nvencc), name)
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	if p, err := exec.LookPath("ffprobe"); err == nil {
		return p
	}
	return ""
}

type ffStream struct {
	CodecType    string            `json:"codec_type"`
	CodecName    string            `json:"codec_name"`
	Width        int               `json:"width"`
	Height       int               `json:"height"`
	PixFmt       string            `json:"pix_fmt"`
	FieldOrder   string            `json:"field_order"`
	AvgFrameRate string            `json:"avg_frame_rate"`
	Channels     int               `json:"channels"`
	SampleRate   string            `json:"sample_rate"`
	BitRate      string            `json:"bit_rate"`
	Tags         map[string]string `json:"tags"`
	Disposition  map[string]int    `json:"disposition"`
}

func parseRate(s string) float64 {
	n, d, ok := strings.Cut(s, "/")
	if !ok {
		f, _ := strconv.ParseFloat(s, 64)
		return f
	}
	a, _ := strconv.ParseFloat(n, 64)
	b, _ := strconv.ParseFloat(d, 64)
	if b == 0 {
		return 0
	}
	return a / b
}

func probeFFprobe(ctx context.Context, bin, path string) (*MediaInfo, error) {
	cmd := exec.CommandContext(ctx, bin, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", "-show_chapters", path)
	hideWindow(cmd)
	out, err := cmd.Output()
	if err != nil {
		return nil, err
	}
	var j struct {
		Streams  []ffStream `json:"streams"`
		Chapters []any      `json:"chapters"`
		Format   struct {
			Name     string `json:"format_long_name"`
			Duration string `json:"duration"`
			Size     string `json:"size"`
			BitRate  string `json:"bit_rate"`
		} `json:"format"`
	}
	if err := json.Unmarshal(out, &j); err != nil {
		return nil, err
	}
	m := &MediaInfo{Path: path, Name: filepath.Base(path), Format: j.Format.Name, Chapters: len(j.Chapters), Probe: "ffprobe", Audio: []StreamInfo{}, Subs: []StreamInfo{}}
	m.Duration, _ = strconv.ParseFloat(j.Format.Duration, 64)
	m.Size, _ = strconv.ParseInt(j.Format.Size, 10, 64)
	m.Bitrate, _ = strconv.Atoi(j.Format.BitRate)
	gotVideo := false
	for _, s := range j.Streams {
		si := StreamInfo{Codec: s.CodecName, Language: s.Tags["language"], Title: s.Tags["title"], Channels: s.Channels}
		si.Samplerate, _ = strconv.Atoi(s.SampleRate)
		si.Bitrate, _ = strconv.Atoi(s.BitRate)
		switch s.CodecType {
		case "video":
			if gotVideo || s.Disposition["attached_pic"] == 1 {
				continue
			}
			gotVideo = true
			m.Codec, m.Width, m.Height, m.PixFmt = s.CodecName, s.Width, s.Height, s.PixFmt
			m.Fps = parseRate(s.AvgFrameRate)
			m.Interlaced = s.FieldOrder != "" && s.FieldOrder != "progressive" && s.FieldOrder != "unknown"
		case "audio":
			si.Index = len(m.Audio) + 1
			m.Audio = append(m.Audio, si)
		case "subtitle":
			si.Index = len(m.Subs) + 1
			m.Subs = append(m.Subs, si)
		}
	}
	if !gotVideo {
		return nil, errors.New("映像ストリームがありません")
	}
	return m, nil
}

var (
	reStream = regexp.MustCompile(`found (audio|subtitle) stream, stream idx \d+, trackID [\d.]+, (\w+)`)
	reInput  = regexp.MustCompile(`Input Info\s+\S+: (.+?), (\d+)x(\d+)[pi]?.*?, ([\d/.]+) ?fps`)
)

func probeNVEncC(ctx context.Context, nvencc, path string) (*MediaInfo, error) {
	var lastErr error
	for _, reader := range []string{"--avhw", "--avsw"} {
		ctx2, cancel := context.WithTimeout(ctx, 30*time.Second)
		cmd := exec.CommandContext(ctx2, nvencc, reader, "-i", path, "-c", "h264", "-f", "matroska", "--audio-copy", "--sub-copy", "--trim", "0:1", "--log-level", "debug", "-o", "NUL")
		hideWindow(cmd)
		var buf bytes.Buffer
		cmd.Stdout, cmd.Stderr = &buf, &buf
		_ = cmd.Run()
		cancel()
		m := &MediaInfo{Path: path, Name: filepath.Base(path), Probe: "nvencc", Audio: []StreamInfo{}, Subs: []StreamInfo{}}
		text := strings.ReplaceAll(buf.String(), "\r", "\n")
		if mm := reInput.FindStringSubmatch(text); mm != nil {
			m.Codec = mm[1]
			m.Width, _ = strconv.Atoi(mm[2])
			m.Height, _ = strconv.Atoi(mm[3])
			m.Fps = parseRate(mm[4])
		} else {
			lastErr = errors.New("入力ファイルを読み込めません")
			continue
		}
		for _, mm := range reStream.FindAllStringSubmatch(text, -1) {
			if mm[1] == "audio" {
				m.Audio = append(m.Audio, StreamInfo{Index: len(m.Audio) + 1, Codec: mm[2]})
			} else {
				m.Subs = append(m.Subs, StreamInfo{Index: len(m.Subs) + 1, Codec: mm[2]})
			}
		}
		if st, err := os.Stat(path); err == nil {
			m.Size = st.Size()
		}
		return m, nil
	}
	return nil, lastErr
}
