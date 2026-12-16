package main

import "strings"

type Preset struct {
	ID       string  `json:"id"`
	Name     string  `json:"name"`
	Category string  `json:"category"`
	Builtin  bool    `json:"builtin"`
	Options  Options `json:"options"`
}

func defaultOptions() Options {
	return Options{
		Container: "mkv", Codec: "hevc", Decoder: "hw",
		RateControl: "quality", Quality: 28, Bitrate: 5000,
		Preset: "P5", Tune: "hq", Multipass: "none", BitDepth: 8, BFrames: -1,
		AQ: "off", ResizeAlgo: "auto",
		Deinterlace: "off", Denoise: "off", DenoiseLevel: "medium",
		Sharpen: "off", SharpenLevel: "medium",
		Audio:    []AudioTrack{{Track: 1, Codec: "aac", Bitrate: 160, Layout: "stereo"}},
		SubCopy:  []int{},
		Chapters: true,
	}
}

func builtinPresets() []Preset {
	mk := func(id, name, cat string, f func(o *Options)) Preset {
		o := defaultOptions()
		f(&o)
		return Preset{ID: "builtin-" + id, Name: name, Category: cat, Builtin: true, Options: o}
	}
	return []Preset{
		mk("hevc-general", "HEVC 標準", "General", func(o *Options) {}),
		mk("hevc-fast", "HEVC 高速", "General", func(o *Options) {
			o.Preset = "P3"
			o.Quality = 31
		}),
		mk("hevc-hq", "HEVC 高画質 10bit", "General", func(o *Options) {
			o.Preset = "P7"
			o.Quality = 24
			o.BitDepth = 10
			o.Multipass = "2pass-full"
			o.AQ = "temporal"
			o.Lookahead = 32
			o.Audio = []AudioTrack{{Track: 1, Codec: "copy"}}
		}),
		mk("h264-general", "H.264 標準", "General", func(o *Options) {
			o.Codec = "h264"
			o.Quality = 24
			o.Profile = "high"
		}),
		mk("av1-hq", "AV1 高画質 10bit", "General", func(o *Options) {
			o.Codec = "av1"
			o.Preset = "P7"
			o.Quality = 30
			o.BitDepth = 10
			o.Multipass = "2pass-full"
			o.Lookahead = 32
			o.Audio = []AudioTrack{{Track: 1, Codec: "libopus", Bitrate: 128, Layout: "stereo"}}
		}),
		mk("web-720p", "Web 720p H.264", "Web", func(o *Options) {
			o.Container = "mp4"
			o.Codec = "h264"
			o.Quality = 26
			o.Profile = "high"
			o.Width, o.Height = 1280, 720
		}),
		mk("web-1080p", "Web 1080p H.264", "Web", func(o *Options) {
			o.Container = "mp4"
			o.Codec = "h264"
			o.Quality = 25
			o.Profile = "high"
			o.Width, o.Height = 1920, 1080
		}),
		mk("archive-copy", "音声そのまま HEVC", "Archive", func(o *Options) {
			o.Quality = 24
			o.Preset = "P6"
			o.Audio = []AudioTrack{{Track: 1, Codec: "copy"}}
			o.SubCopy = []int{1}
		}),
	}
}

func (s *store) allPresets() []Preset {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append(builtinPresets(), s.user...)
}

func sanitize(name string) string {
	r := strings.NewReplacer(`<`, "_", `>`, "_", `:`, "_", `"`, "_", `/`, "_", `\`, "_", `|`, "_", `?`, "_", `*`, "_")
	return strings.TrimSpace(r.Replace(name))
}
