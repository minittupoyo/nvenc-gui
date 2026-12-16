package main

import (
	"path/filepath"
	"strings"
	"time"
)

// OutSpec carries the values available to output name templates.
type OutSpec struct {
	Container string `json:"container"`
	Codec     string `json:"codec"`
	Preset    string `json:"preset"`
}

var invalidNameChars = strings.NewReplacer(`\`, "_", "/", "_", ":", "_", "*", "_", "?", "_", `"`, "_", "<", "_", ">", "_", "|", "_")

func expandName(tmpl, input string, sp OutSpec, now time.Time) string {
	src := strings.TrimSuffix(filepath.Base(input), filepath.Ext(input))
	r := strings.NewReplacer(
		"{source}", src,
		"{preset}", invalidNameChars.Replace(sp.Preset),
		"{codec}", sp.Codec,
		"{date}", now.Format("20060102"),
		"{time}", now.Format("150405"),
	)
	name := strings.TrimSpace(invalidNameChars.Replace(r.Replace(tmpl)))
	name = strings.Trim(name, ". ")
	if name == "" {
		return src
	}
	return name
}

func (a *App) outputBase(input string, sp OutSpec) string {
	t := a.st.sets.AutoNameFormat
	if t == "" {
		t = "{source}"
	}
	return expandName(t, input, sp, time.Now())
}

// withSubdir appends the configured subfolder template to dir.
func (a *App) withSubdir(dir, input string, sp OutSpec) string {
	t := a.st.sets.OutputSubdir
	if t == "" {
		return dir
	}
	return filepath.Join(dir, expandName(t, input, sp, time.Now()))
}
