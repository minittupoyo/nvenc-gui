package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
)

type Settings struct {
	NVEncPath       string `json:"nvencPath"`
	OutputDir       string `json:"outputDir"`
	AutoNameFormat  string `json:"autoNameFormat"`
	OutputSubdir    string `json:"outputSubdir"`
	DefaultPreset   string `json:"defaultPreset"`
	ClearFinished   bool   `json:"clearFinished"`
	PreventOverride bool   `json:"preventOverride"`
	MaxParallel     int    `json:"maxParallel"`
}

type store struct {
	mu   sync.Mutex
	dir  string
	sets Settings
	user []Preset
}

func newStore() *store {
	base, _ := os.UserConfigDir()
	s := &store{dir: filepath.Join(base, "nvenc-gui")}
	_ = os.MkdirAll(s.dir, 0o755)
	s.sets = Settings{AutoNameFormat: "{source}", DefaultPreset: "builtin-hevc-general", PreventOverride: true, MaxParallel: 1}
	readJSON(filepath.Join(s.dir, "settings.json"), &s.sets)
	readJSON(filepath.Join(s.dir, "presets.json"), &s.user)
	return s
}

func readJSON(path string, v any) {
	if b, err := os.ReadFile(path); err == nil {
		_ = json.Unmarshal(b, v)
	}
}

func writeJSON(path string, v any) error {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, b, 0o644)
}

func (s *store) saveSettings() error { return writeJSON(filepath.Join(s.dir, "settings.json"), s.sets) }
func (s *store) savePresets() error  { return writeJSON(filepath.Join(s.dir, "presets.json"), s.user) }

func (s *store) toolsDir() string { return filepath.Join(s.dir, "nvencc") }

func (s *store) maxParallel() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return min(max(s.sets.MaxParallel, 1), 8)
}
