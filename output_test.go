package main

import (
	"testing"
	"time"
)

func TestExpandName(t *testing.T) {
	now := time.Date(2026, 12, 16, 9, 5, 7, 0, time.UTC)
	sp := OutSpec{Container: "mkv", Codec: "hevc", Preset: "HEVC/標準"}
	cases := map[string]string{
		"{source}":            "movie",
		"{source}_{codec}":    "movie_hevc",
		"{source} [{preset}]": "movie [HEVC_標準]",
		"{date}-{time}":       "20261216-090507",
		"":                    "movie",
		"{preset}?":           "HEVC_標準_",
		"  ":                  "movie",
	}
	for in, want := range cases {
		if got := expandName(in, `C:\v\movie.mp4`, sp, now); got != want {
			t.Errorf("%q: got %q, want %q", in, got, want)
		}
	}
}
