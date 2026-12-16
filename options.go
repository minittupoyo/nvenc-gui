package main

import (
	"fmt"
	"strconv"
	"strings"
)

type AudioTrack struct {
	Track      int    `json:"track"`
	Codec      string `json:"codec"` // copy, aac, ac3, eac3, flac, libopus, libmp3lame
	Bitrate    int    `json:"bitrate"`
	Layout     string `json:"layout"` // "" = source
	Samplerate int    `json:"samplerate"`
}

type Options struct {
	Container string `json:"container"` // mkv, mp4
	Codec     string `json:"codec"`     // h264, hevc, av1
	Decoder   string `json:"decoder"`   // hw, sw

	RateControl string  `json:"rateControl"` // quality, vbr, cbr, cqp
	Quality     float64 `json:"quality"`
	Bitrate     int     `json:"bitrate"`
	MaxBitrate  int     `json:"maxBitrate"`

	Preset     string `json:"preset"` // P1-P7
	Tune       string `json:"tune"`
	Multipass  string `json:"multipass"`
	Profile    string `json:"profile"`
	Level      string `json:"level"`
	BitDepth   int    `json:"bitDepth"`
	BFrames    int    `json:"bframes"` // -1 = auto
	RefFrames  int    `json:"refFrames"`
	Lookahead  int    `json:"lookahead"`
	AQ         string `json:"aq"` // off, spatial, temporal
	AQStrength int    `json:"aqStrength"`
	GopLen     int    `json:"gopLen"`

	CropTop    int    `json:"cropTop"`
	CropBottom int    `json:"cropBottom"`
	CropLeft   int    `json:"cropLeft"`
	CropRight  int    `json:"cropRight"`
	Width      int    `json:"width"` // 0 = no resize
	Height     int    `json:"height"`
	ResizeAlgo string `json:"resizeAlgo"`
	Rotation   int    `json:"rotation"` // 0, 90, 180, 270
	FlipX      bool   `json:"flipX"`
	FlipY      bool   `json:"flipY"`

	Deinterlace  string `json:"deinterlace"` // off, yadif, bwdif, nnedi, hw-adaptive, hw-bob
	Denoise      string `json:"denoise"`     // off, knn, pmd, dct
	DenoiseLevel string `json:"denoiseLevel"`
	Sharpen      string `json:"sharpen"` // off, unsharp, edgelevel
	SharpenLevel string `json:"sharpenLevel"`
	Deband       bool   `json:"deband"`

	Audio    []AudioTrack `json:"audio"`
	SubCopy  []int        `json:"subCopy"`
	SubBurn  int          `json:"subBurn"` // 0 = none
	Chapters bool         `json:"chapters"`

	Start float64 `json:"start"` // seconds (keyframe seek)
	End   float64 `json:"end"`   // 0 = to end

	// フレーム単位の範囲(指定時はStart/Endより優先)。TrimEndは最後に含めるフレーム、0で最後まで
	TrimStart int `json:"trimStart"`
	TrimEnd   int `json:"trimEnd"`

	Extra string `json:"extra"`
}

func level3(level, weak, medium, strong string) string {
	switch level {
	case "weak":
		return weak
	case "strong":
		return strong
	}
	return medium
}

func fmtTime(sec float64) string {
	h := int(sec) / 3600
	m := int(sec) % 3600 / 60
	return fmt.Sprintf("%d:%02d:%06.3f", h, m, sec-float64(h*3600+m*60))
}

func itoa(v int) string { return strconv.Itoa(v) }

func (o Options) BuildArgs(input, output string) []string {
	var a []string
	add := func(s ...string) { a = append(a, s...) }

	if o.Decoder == "sw" {
		add("--avsw")
	} else {
		add("--avhw")
	}
	add("-i", input)
	if o.TrimStart > 0 || o.TrimEnd > 0 {
		end := "2147483647"
		if o.TrimEnd > 0 {
			end = itoa(o.TrimEnd)
		}
		add("--trim", itoa(o.TrimStart)+":"+end)
	} else {
		if o.Start > 0 {
			add("--seek", fmtTime(o.Start))
		}
		if o.End > 0 {
			add("--seekto", fmtTime(o.End))
		}
	}

	codec := o.Codec
	if codec == "" {
		codec = "hevc"
	}
	add("-c", codec)
	if o.Preset != "" {
		add("--preset", o.Preset)
	}
	if o.Tune != "" {
		add("--tune", o.Tune)
	}

	switch o.RateControl {
	case "vbr":
		add("--vbr", itoa(o.Bitrate))
		if o.MaxBitrate > 0 {
			add("--max-bitrate", itoa(o.MaxBitrate))
		}
	case "cbr":
		add("--cbr", itoa(o.Bitrate))
	case "cqp":
		add("--cqp", itoa(int(o.Quality)))
	default:
		add("--qvbr", strconv.FormatFloat(o.Quality, 'f', -1, 64))
		if o.MaxBitrate > 0 {
			add("--max-bitrate", itoa(o.MaxBitrate))
		}
	}
	if o.RateControl != "cqp" && o.Multipass != "" && o.Multipass != "none" {
		add("--multipass", o.Multipass)
	}
	if o.Profile != "" {
		add("--profile", o.Profile)
	}
	if o.Level != "" {
		add("--level", o.Level)
	}
	if o.BitDepth == 10 && codec != "h264" {
		add("--output-depth", "10")
	}
	if o.BFrames >= 0 {
		add("-b", itoa(o.BFrames))
	}
	if o.RefFrames > 0 {
		add("--ref", itoa(o.RefFrames))
	}
	if o.Lookahead > 0 {
		add("--lookahead", itoa(o.Lookahead))
	}
	switch o.AQ {
	case "spatial":
		add("--aq")
	case "temporal":
		add("--aq", "--aq-temporal")
	}
	if o.AQ != "" && o.AQ != "off" && o.AQStrength > 0 {
		add("--aq-strength", itoa(o.AQStrength))
	}
	if o.GopLen > 0 {
		add("--gop-len", itoa(o.GopLen))
	}

	if o.CropTop+o.CropBottom+o.CropLeft+o.CropRight > 0 {
		add("--crop", fmt.Sprintf("%d,%d,%d,%d", o.CropLeft, o.CropTop, o.CropRight, o.CropBottom))
	}
	if o.Width > 0 || o.Height > 0 {
		// 片方が0のときは縦横比を維持する(負の値)
		w, h := strconv.Itoa(o.Width), strconv.Itoa(o.Height)
		if o.Width <= 0 {
			w = "-2"
		}
		if o.Height <= 0 {
			h = "-2"
		}
		add("--output-res", w+"x"+h)
		if o.ResizeAlgo != "" && o.ResizeAlgo != "auto" {
			add("--vpp-resize", o.ResizeAlgo)
		}
	}

	switch o.Deinterlace {
	case "yadif", "bwdif", "nnedi":
		add("--vpp-" + o.Deinterlace)
	case "hw-adaptive":
		add("--vpp-deinterlace", "adaptive")
	case "hw-bob":
		add("--vpp-deinterlace", "bob")
	}
	switch o.Denoise {
	case "knn":
		add("--vpp-knn", level3(o.DenoiseLevel, "strength=0.04", "strength=0.08", "strength=0.2"))
	case "pmd":
		add("--vpp-pmd", level3(o.DenoiseLevel, "strength=60", "strength=100", "apply_count=3,strength=100"))
	case "dct":
		add("--vpp-denoise-dct", level3(o.DenoiseLevel, "sigma=2", "sigma=4", "sigma=8"))
	}
	switch o.Sharpen {
	case "unsharp":
		add("--vpp-unsharp", level3(o.SharpenLevel, "weight=0.3", "weight=0.5", "weight=1.0"))
	case "edgelevel":
		add("--vpp-edgelevel", level3(o.SharpenLevel, "strength=3", "strength=5", "strength=10"))
	}
	if o.Deband {
		add("--vpp-deband")
	}
	if o.FlipX || o.FlipY || o.Rotation != 0 {
		var t []string
		x, y := o.FlipX, o.FlipY
		switch o.Rotation {
		case 90:
			t = append(t, "transpose=true")
			y = !y
		case 180:
			x, y = !x, !y
		case 270:
			t = append(t, "transpose=true")
			x = !x
		}
		if x {
			t = append(t, "flip_x=true")
		}
		if y {
			t = append(t, "flip_y=true")
		}
		if len(t) > 0 {
			add("--vpp-transform", strings.Join(t, ","))
		}
	}
	if o.SubBurn > 0 {
		add("--vpp-subburn", "track="+itoa(o.SubBurn))
	}

	var copies []string
	for _, t := range o.Audio {
		n := itoa(t.Track)
		if t.Codec == "copy" || t.Codec == "" {
			copies = append(copies, n)
			continue
		}
		add("--audio-codec", n+"?"+t.Codec)
		if t.Bitrate > 0 {
			add("--audio-bitrate", n+"?"+itoa(t.Bitrate))
		}
		if t.Layout != "" {
			add("--audio-stream", n+"?:"+t.Layout)
		}
		if t.Samplerate > 0 {
			add("--audio-samplerate", n+"?"+itoa(t.Samplerate))
		}
	}
	if len(copies) > 0 {
		add("--audio-copy", strings.Join(copies, ","))
	}
	if len(o.SubCopy) > 0 {
		s := make([]string, len(o.SubCopy))
		for i, v := range o.SubCopy {
			s[i] = itoa(v)
		}
		add("--sub-copy", strings.Join(s, ","))
	}
	if o.Chapters {
		add("--chapter-copy")
	}

	if f := strings.Fields(o.Extra); len(f) > 0 {
		add(f...)
	}
	add("-o", output)
	return a
}
