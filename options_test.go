package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// NVENC_EXE と NVENC_SAMPLE が設定されているときのみ実行する
func TestBuildArgsEncode(t *testing.T) {
	exe, sample := os.Getenv("NVENC_EXE"), os.Getenv("NVENC_SAMPLE")
	if exe == "" || sample == "" {
		t.Skip("NVENC_EXE/NVENC_SAMPLE not set")
	}
	cases := map[string]func(o *Options){
		"default": func(o *Options) {},
		"h264mp4": func(o *Options) {
			o.Codec, o.Container = "h264", "mp4"
			o.Profile = "high"
		},
		"av1-10bit": func(o *Options) { o.Codec, o.BitDepth, o.Multipass = "av1", 10, "2pass-full" },
		"vbr":       func(o *Options) { o.RateControl, o.Bitrate, o.MaxBitrate = "vbr", 2000, 4000 },
		"cbr":       func(o *Options) { o.RateControl, o.Bitrate = "cbr", 2000 },
		"cqp":       func(o *Options) { o.RateControl, o.Quality = "cqp", 25 },
		"resize-crop": func(o *Options) {
			o.CropTop, o.CropBottom = 16, 16
			o.Width, o.Height, o.ResizeAlgo = 640, 344, "bicubic"
		},
		"width-only": func(o *Options) { o.Width = 640 },
		"filters": func(o *Options) {
			o.Deinterlace, o.Denoise, o.DenoiseLevel, o.Sharpen, o.Deband = "yadif", "knn", "strong", "unsharp", true
		},
		"filters2": func(o *Options) { o.Denoise, o.Sharpen, o.SharpenLevel = "pmd", "edgelevel", "weak" },
		"filters3": func(o *Options) { o.Denoise = "dct"; o.Deinterlace = "hw-adaptive" },
		"rotate90": func(o *Options) { o.Rotation, o.FlipX = 90, true },
		"rotate180": func(o *Options) { o.Rotation = 180 },
		"audio": func(o *Options) {
			o.Audio = []AudioTrack{{Track: 1, Codec: "copy"}, {Track: 2, Codec: "libopus", Bitrate: 96, Layout: "stereo", Samplerate: 48000}}
		},
		"range": func(o *Options) { o.Start, o.End = 2, 8 },
		"adv": func(o *Options) {
			o.BFrames, o.RefFrames, o.Lookahead, o.AQ, o.AQStrength, o.GopLen, o.Tune, o.Level = 2, 3, 16, "temporal", 8, 120, "hq", "5.1"
		},
		"swdec": func(o *Options) { o.Decoder = "sw" },
		"extra": func(o *Options) { o.Extra = "--log-level info" },
	}
	for name, f := range cases {
		t.Run(name, func(t *testing.T) {
			o := defaultOptions()
			o.Audio = []AudioTrack{{Track: 1, Codec: "aac", Bitrate: 160, Layout: "stereo"}}
			f(&o)
			out := filepath.Join(t.TempDir(), "o."+o.Container)
			args := o.BuildArgs(sample, out)
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
			defer cancel()
			b, err := exec.CommandContext(ctx, exe, args...).CombinedOutput()
			if err != nil {
				t.Fatalf("%v\nargs: %s\n%s", err, strings.Join(args, " "), tail(string(b)))
			}
			if st, err := os.Stat(out); err != nil || st.Size() == 0 {
				t.Fatalf("no output: %v", err)
			}
		})
	}
}

func tail(s string) string {
	s = strings.ReplaceAll(s, "\r", "\n")
	if len(s) > 1500 {
		return s[len(s)-1500:]
	}
	return s
}
