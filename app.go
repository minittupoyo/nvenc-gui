package main

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

type Job struct {
	ID         int     `json:"id"`
	Input      string  `json:"input"`
	Output     string  `json:"output"`
	PresetName string  `json:"presetName"`
	Summary    string  `json:"summary"`
	Options    Options `json:"options"`
	Status     string  `json:"status"` // pending, running, done, failed, canceled
	Progress   float64 `json:"progress"`
	Frames     int     `json:"frames"`
	Fps        float64 `json:"fps"`
	Kbps       float64 `json:"kbps"`
	Remain     string  `json:"remain"`
	Elapsed    float64 `json:"elapsed"`
	Error      string  `json:"error"`
	started    time.Time
	cancel     context.CancelFunc
}

type NVEncStatus struct {
	Found   bool     `json:"found"`
	Path    string   `json:"path"`
	Version string   `json:"version"`
	Codecs  []string `json:"codecs"`
	GPU     string   `json:"gpu"`
	FFprobe string   `json:"ffprobe"`
	FFmpeg  string   `json:"ffmpeg"`
	Error   string   `json:"error"`
}

type InitState struct {
	Settings Settings    `json:"settings"`
	Presets  []Preset    `json:"presets"`
	Status   NVEncStatus `json:"status"`
	Jobs     []Job       `json:"jobs"`
	Running  bool        `json:"running"`
}

type App struct {
	st *store

	mu      sync.Mutex
	jobs    []*Job
	nextID  int
	running bool
	cancel  context.CancelFunc
	log     []string
	wake    chan struct{}

	dlCancel context.CancelFunc
	ffCancel context.CancelFunc
}

func NewApp() *App { return &App{st: newStore(), nextID: 1, wake: make(chan struct{}, 1)} }

func (a *App) signal() {
	select {
	case a.wake <- struct{}{}:
	default:
	}
}

func init() {
	application.RegisterEvent[[]Job]("queue")
	application.RegisterEvent[string]("log")
	application.RegisterEvent[DownloadProgress]("download")
	application.RegisterEvent[DownloadProgress]("download-ffmpeg")
}

func (a *App) emitQueue() {
	a.mu.Lock()
	snap := a.snapshotLocked()
	a.mu.Unlock()
	emit("queue", snap)
}

func (a *App) snapshotLocked() []Job {
	out := make([]Job, len(a.jobs))
	for i, j := range a.jobs {
		out[i] = *j
		if j.Status == "running" {
			out[i].Elapsed = time.Since(j.started).Seconds()
		}
	}
	return out
}

func (a *App) addLog(line string) {
	a.mu.Lock()
	a.log = append(a.log, line)
	if len(a.log) > 5000 {
		a.log = a.log[len(a.log)-4000:]
	}
	a.mu.Unlock()
	emit("log", line)
}

// ---- 初期化・設定 ----

func (a *App) Init() InitState {
	a.mu.Lock()
	running := a.running
	jobs := a.snapshotLocked()
	a.mu.Unlock()
	return InitState{Settings: a.st.sets, Presets: a.st.allPresets(), Status: a.Status(), Jobs: jobs, Running: running}
}

func (a *App) SaveSettings(s Settings) error {
	s.MaxParallel = min(max(s.MaxParallel, 1), 8)
	a.st.mu.Lock()
	a.st.sets = s
	a.st.mu.Unlock()
	return a.st.saveSettings()
}

func (a *App) locateNVEnc() string {
	if p := a.st.sets.NVEncPath; p != "" {
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	if m, _ := filepath.Glob(filepath.Join(a.st.toolsDir(), "*", exeName())); len(m) > 0 {
		return m[len(m)-1]
	}
	if p, err := exec.LookPath(exeName()); err == nil {
		return p
	}
	return ""
}

func (a *App) Status() NVEncStatus {
	p := a.locateNVEnc()
	st := NVEncStatus{Path: p, FFprobe: a.findTool("ffprobe", p), FFmpeg: a.findTool("ffmpeg", p), Codecs: []string{}}
	if p == "" {
		return st
	}
	run := func(args ...string) string {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, p, args...)
		hideWindow(cmd)
		out, _ := cmd.CombinedOutput()
		return strings.ReplaceAll(string(out), "\r", "")
	}
	ver := run("--version")
	if !strings.Contains(ver, "NVEncC") {
		st.Error = "NVEncCを実行できません"
		return st
	}
	st.Found = true
	st.Version = strings.TrimSpace(strings.SplitN(ver, "\n", 2)[0])
	lines := strings.Split(run("--check-hw"), "\n")
	inCodecs := false
	for _, l := range lines {
		l = strings.TrimSpace(l)
		switch {
		case strings.HasPrefix(l, "#"):
			if st.GPU == "" {
				st.GPU = l
			}
		case strings.HasPrefix(l, "Avaliable Codec") || strings.HasPrefix(l, "Available Codec"):
			inCodecs = true
		case inCodecs && l != "":
			st.Codecs = append(st.Codecs, l)
		}
	}
	if len(st.Codecs) == 0 {
		st.Error = "NVENC対応GPUが見つかりません"
	}
	return st
}

func (a *App) BrowseNVEnc() (string, error) {
	p, err := application.Get().Dialog.OpenFile().SetTitle("NVEncCを選択").
		AddFilter("NVEncC", "NVEncC*.exe;nvencc").PromptForSingleSelection()
	if err != nil || p == "" {
		return "", err
	}
	a.st.sets.NVEncPath = p
	return p, a.st.saveSettings()
}

func (a *App) ChooseDirectory(title string) (string, error) {
	return application.Get().Dialog.OpenFile().SetTitle(title).CanChooseDirectories(true).CanChooseFiles(false).PromptForSingleSelection()
}

// ---- ダウンロード ----

func (a *App) LatestRelease() (*ReleaseInfo, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	return fetchLatest(ctx)
}

func (a *App) DownloadNVEnc() error {
	a.mu.Lock()
	if a.dlCancel != nil {
		a.mu.Unlock()
		return errors.New("ダウンロード中です")
	}
	ctx, cancel := context.WithCancel(context.Background())
	a.dlCancel = cancel
	a.mu.Unlock()
	defer func() {
		cancel()
		a.mu.Lock()
		a.dlCancel = nil
		a.mu.Unlock()
	}()

	fail := func(err error) error {
		msg := err.Error()
		if errors.Is(err, context.Canceled) {
			msg = "キャンセルしました"
		}
		emitDownload(DownloadProgress{Phase: "error", Error: msg})
		return err
	}
	rel, err := fetchLatest(ctx)
	if err != nil {
		return fail(err)
	}
	dir := filepath.Join(a.st.toolsDir(), rel.Tag)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fail(err)
	}
	archive := filepath.Join(a.st.toolsDir(), rel.Asset)
	defer os.Remove(archive)
	if err := downloadFile(ctx, rel.URL, archive, rel.Size, emitDownload); err != nil {
		return fail(err)
	}
	if err := extract7z(ctx, archive, dir, emitDownload); err != nil {
		_ = os.RemoveAll(dir)
		return fail(err)
	}
	exe := filepath.Join(dir, exeName())
	if _, err := os.Stat(exe); err != nil {
		return fail(errors.New("アーカイブにNVEncCが含まれていません"))
	}
	a.st.sets.NVEncPath = exe
	_ = a.st.saveSettings()
	emitDownload(DownloadProgress{Phase: "done", Path: exe})
	return nil
}

func (a *App) CancelDownload() {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.dlCancel != nil {
		a.dlCancel()
	}
}

// ---- ソース・出力 ----

func (a *App) OpenSource() (*MediaInfo, error) {
	p, err := application.Get().Dialog.OpenFile().SetTitle("ソースを開く").
		AddFilter("動画ファイル", "*.mkv;*.mp4;*.mov;*.avi;*.ts;*.m2ts;*.mts;*.webm;*.wmv;*.flv;*.mpg;*.mpeg;*.vob;*.m4v;*.y4m").
		AddFilter("すべてのファイル", "*.*").PromptForSingleSelection()
	if err != nil || p == "" {
		return nil, err
	}
	return a.ProbeFile(p)
}

func (a *App) ProbeFile(path string) (*MediaInfo, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	nv := a.locateNVEnc()
	if ff := a.findTool("ffprobe", nv); ff != "" {
		if m, err := probeFFprobe(ctx, ff, path); err == nil {
			return m, nil
		}
	}
	if nv == "" {
		return nil, errors.New("NVEncCが設定されていません")
	}
	return probeNVEncC(ctx, nv, path)
}

func (a *App) SuggestOutput(input, container string) string {
	dir := a.st.sets.OutputDir
	if dir == "" {
		dir = filepath.Dir(input)
	}
	return a.uniqueOutput(dir, input, container)
}

// uniqueOutput returns a path in dir that exists neither on disk nor in the queue.
func (a *App) uniqueOutput(dir, input, container string) string {
	base := strings.TrimSuffix(filepath.Base(input), filepath.Ext(input))
	if container == "" {
		container = "mkv"
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	for i := 0; ; i++ {
		name := base
		if i > 0 {
			name = fmt.Sprintf("%s (%d)", base, i)
		}
		p := filepath.Join(dir, name+"."+container)
		if strings.EqualFold(filepath.Clean(p), filepath.Clean(input)) {
			continue
		}
		if _, err := os.Stat(p); err == nil {
			continue
		}
		taken := false
		for _, j := range a.jobs {
			if strings.EqualFold(j.Output, p) {
				taken = true
			}
		}
		if !taken {
			return p
		}
	}
}

func (a *App) ChooseOutput(suggested, container string) (string, error) {
	d := application.Get().Dialog.SaveFile().SetFilename(filepath.Base(suggested)).
		SetDirectory(filepath.Dir(suggested)).AddFilter(strings.ToUpper(container), "*."+container)
	return d.PromptForSingleSelection()
}

func (a *App) Reveal(path string) {
	if _, err := os.Stat(path); err == nil {
		c := exec.Command("explorer.exe", "/select,"+path)
		_ = c.Start()
	} else {
		_ = exec.Command("explorer.exe", filepath.Dir(path)).Start()
	}
}

func (a *App) OpenFile(path string) { _ = application.Get().Browser.OpenFile(path) }

// ---- プリセット ----

func (a *App) SavePreset(id, name, category string, o Options) (Preset, error) {
	name = sanitize(name)
	if name == "" {
		return Preset{}, errors.New("名前を入力してください")
	}
	if category == "" {
		category = "Custom"
	}
	a.st.mu.Lock()
	defer a.st.mu.Unlock()
	for i := range a.st.user {
		if a.st.user[i].ID == id {
			a.st.user[i].Name, a.st.user[i].Category, a.st.user[i].Options = name, category, o
			return a.st.user[i], a.st.savePresets()
		}
	}
	p := Preset{ID: "user-" + strconv.FormatInt(time.Now().UnixNano(), 36), Name: name, Category: category, Options: o}
	a.st.user = append(a.st.user, p)
	return p, a.st.savePresets()
}

func (a *App) DeletePreset(id string) error {
	a.st.mu.Lock()
	defer a.st.mu.Unlock()
	for i := range a.st.user {
		if a.st.user[i].ID == id {
			a.st.user = append(a.st.user[:i], a.st.user[i+1:]...)
			return a.st.savePresets()
		}
	}
	return nil
}

func (a *App) CommandPreview(input, output string, o Options) string {
	args := o.BuildArgs(input, output)
	q := make([]string, len(args))
	for i, s := range args {
		if strings.ContainsAny(s, " \t") {
			s = `"` + s + `"`
		}
		q[i] = s
	}
	return strings.Join(append([]string{filepath.Base(exeName())}, q...), " ")
}

// ---- キュー ----

func (a *App) AddJob(input, output, presetName, summary string, o Options) ([]Job, error) {
	if input == "" || output == "" {
		return nil, errors.New("ソースと保存先を指定してください")
	}
	if strings.EqualFold(filepath.Clean(input), filepath.Clean(output)) {
		return nil, errors.New("ソースと同じファイルには出力できません")
	}
	a.mu.Lock()
	for _, j := range a.jobs {
		if strings.EqualFold(j.Output, output) && (j.Status == "pending" || j.Status == "running") {
			a.mu.Unlock()
			return nil, errors.New("同じ保存先がキューに存在します")
		}
	}
	a.jobs = append(a.jobs, &Job{ID: a.nextID, Input: input, Output: output, PresetName: presetName, Summary: summary, Options: o, Status: "pending"})
	a.nextID++
	snap := a.snapshotLocked()
	a.mu.Unlock()
	a.emitQueue()
	a.signal()
	return snap, nil
}

func (a *App) RemoveJob(id int) {
	a.mu.Lock()
	for i, j := range a.jobs {
		if j.ID == id && j.Status != "running" {
			a.jobs = append(a.jobs[:i], a.jobs[i+1:]...)
			break
		}
	}
	a.mu.Unlock()
	a.emitQueue()
}

func (a *App) ClearFinished() {
	a.mu.Lock()
	kept := a.jobs[:0]
	for _, j := range a.jobs {
		if j.Status == "pending" || j.Status == "running" {
			kept = append(kept, j)
		}
	}
	a.jobs = kept
	a.mu.Unlock()
	a.emitQueue()
}

func (a *App) RetryJob(id int) {
	a.mu.Lock()
	for _, j := range a.jobs {
		if j.ID == id && (j.Status == "failed" || j.Status == "canceled") {
			j.Status, j.Progress, j.Error, j.Fps, j.Kbps, j.Remain = "pending", 0, "", 0, 0, ""
		}
	}
	a.mu.Unlock()
	a.emitQueue()
	a.signal()
}

func (a *App) StartQueue() error {
	nv := a.locateNVEnc()
	if nv == "" {
		return errors.New("NVEncCが設定されていません")
	}
	a.mu.Lock()
	if a.running {
		a.mu.Unlock()
		return nil
	}
	ctx, cancel := context.WithCancel(context.Background())
	a.running, a.cancel = true, cancel
	a.mu.Unlock()
	emit("running", true)
	go func() {
		var wg sync.WaitGroup
		for ctx.Err() == nil {
			limit := a.st.maxParallel()
			a.mu.Lock()
			active := 0
			var next *Job
			for _, j := range a.jobs {
				if j.Status == "running" {
					active++
				} else if j.Status == "pending" && next == nil {
					next = j
				}
			}
			if next != nil && active < limit {
				next.Status, next.started, next.Progress = "running", time.Now(), 0
				a.mu.Unlock()
				a.emitQueue()
				wg.Add(1)
				go func(j *Job) {
					defer wg.Done()
					a.runJob(ctx, nv, j, limit > 1)
					a.signal()
				}(next)
				continue
			}
			idle := next == nil && active == 0
			a.mu.Unlock()
			if idle {
				break
			}
			select {
			case <-a.wake:
			case <-ctx.Done():
			case <-time.After(time.Second):
			}
		}
		wg.Wait()
		a.mu.Lock()
		a.running, a.cancel = false, nil
		a.mu.Unlock()
		cancel()
		emit("running", false)
		a.emitQueue()
	}()
	return nil
}

// CancelJob stops one running job; the rest of the queue continues.
func (a *App) CancelJob(id int) {
	a.mu.Lock()
	for _, j := range a.jobs {
		if j.ID == id && j.Status == "running" && j.cancel != nil {
			j.cancel()
		}
	}
	a.mu.Unlock()
}

func (a *App) StopQueue() {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.cancel != nil {
		a.cancel()
	}
}

var reProgress = regexp.MustCompile(`\[(\d+(?:\.\d+)?)%\]\s+(\d+) frames:\s+([\d.]+) fps,\s+([\d.]+) kbps,\s+remain (\S+?),`)

func scanLines(data []byte, atEOF bool) (int, []byte, error) {
	if i := bytes.IndexAny(data, "\r\n"); i >= 0 {
		return i + 1, data[:i], nil
	}
	if atEOF && len(data) > 0 {
		return len(data), data, nil
	}
	return 0, nil, nil
}

func (a *App) runJob(parent context.Context, nv string, job *Job, tagged bool) {
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	a.mu.Lock()
	job.Status, job.started, job.Progress, job.cancel = "running", time.Now(), 0, cancel
	a.mu.Unlock()
	a.emitQueue()
	tag := ""
	if tagged {
		tag = fmt.Sprintf("[#%d] ", job.ID)
	}

	args := job.Options.BuildArgs(job.Input, job.Output)
	a.addLog(tag + "> " + a.CommandPreview(job.Input, job.Output, job.Options))
	_ = os.MkdirAll(filepath.Dir(job.Output), 0o755)

	cmd := exec.CommandContext(ctx, nv, args...)
	hideWindow(cmd)
	pr, pw := io.Pipe()
	cmd.Stdout, cmd.Stderr = pw, pw

	var lastErr string
	done := make(chan struct{})
	go func() {
		defer close(done)
		sc := bufio.NewScanner(pr)
		sc.Buffer(make([]byte, 1<<20), 1<<20)
		sc.Split(scanLines)
		lastEmit := time.Time{}
		for sc.Scan() {
			line := strings.TrimRight(sc.Text(), " ")
			if strings.TrimSpace(line) == "" {
				continue
			}
			if m := reProgress.FindStringSubmatch(line); m != nil {
				a.mu.Lock()
				job.Progress, _ = strconv.ParseFloat(m[1], 64)
				job.Frames, _ = strconv.Atoi(m[2])
				job.Fps, _ = strconv.ParseFloat(m[3], 64)
				job.Kbps, _ = strconv.ParseFloat(m[4], 64)
				job.Remain = m[5]
				a.mu.Unlock()
				if time.Since(lastEmit) > 250*time.Millisecond {
					lastEmit = time.Now()
					a.emitQueue()
				}
				continue
			}
			if strings.HasPrefix(line, "[") && strings.Contains(line, "% ]") {
				continue
			}
			a.addLog(tag + line)
			if l := strings.ToLower(line); strings.Contains(l, "error") || strings.Contains(l, "failed") || strings.Contains(l, "unable") {
				lastErr = line
			}
		}
	}()

	err := cmd.Run()
	_ = pw.Close()
	<-done

	a.mu.Lock()
	job.Elapsed = time.Since(job.started).Seconds()
	job.cancel = nil
	switch {
	case ctx.Err() != nil:
		job.Status = "canceled"
	case err != nil:
		job.Status = "failed"
		job.Error = lastErr
		if job.Error == "" {
			job.Error = err.Error()
		}
	default:
		job.Status, job.Progress, job.Remain = "done", 100, ""
	}
	status := job.Status
	a.mu.Unlock()
	if status != "done" {
		_ = os.Remove(job.Output)
	}
	a.addLog(fmt.Sprintf("%s-- %s: %s (%.0f秒)", tag, filepath.Base(job.Output), status, job.Elapsed))
	a.emitQueue()
}

func (a *App) GetLog() string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return strings.Join(a.log, "\n")
}

func (a *App) ClearLog() {
	a.mu.Lock()
	a.log = nil
	a.mu.Unlock()
}

func emit(name string, data any) {
	if app := application.Get(); app != nil {
		app.Event.Emit(name, data)
	}
}

func (a *App) IsRunning() bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.running
}

// Quit stops the running queue and exits the app.
func (a *App) Quit() {
	a.StopQueue()
	application.Get().Quit()
}

func (a *App) FileExists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

// ---- フォルダ処理 ----

var videoExts = map[string]bool{
	".mkv": true, ".mp4": true, ".mov": true, ".avi": true, ".ts": true, ".m2ts": true, ".mts": true, ".webm": true,
	".wmv": true, ".flv": true, ".mpg": true, ".mpeg": true, ".vob": true, ".m4v": true, ".y4m": true,
}

type FolderFile struct {
	Path string `json:"path"`
	Rel  string `json:"rel"`
	Size int64  `json:"size"`
}

func (a *App) IsDir(path string) bool {
	st, err := os.Stat(path)
	return err == nil && st.IsDir()
}

// ScanFolder lists video files under root. exclude is a directory to skip (the output folder).
func (a *App) ScanFolder(root string, recursive bool, exclude string) ([]FolderFile, error) {
	root = filepath.Clean(root)
	if !a.IsDir(root) {
		return nil, errors.New("フォルダが見つかりません")
	}
	if exclude != "" {
		exclude = filepath.Clean(exclude)
	}
	files := []FolderFile{}
	err := filepath.WalkDir(root, func(p string, d os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			if p != root && (!recursive || (exclude != "" && strings.EqualFold(p, exclude))) {
				return filepath.SkipDir
			}
			return nil
		}
		if !videoExts[strings.ToLower(filepath.Ext(p))] {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		rel, _ := filepath.Rel(root, p)
		files = append(files, FolderFile{Path: p, Rel: rel, Size: info.Size()})
		return nil
	})
	return files, err
}

// FolderOutput plans the output path for a file found by ScanFolder. It returns "" when the file is skipped.
func (a *App) FolderOutput(input, root, outDir string, keepStructure bool, container string, skipExisting bool) string {
	dir := filepath.Dir(input)
	if outDir != "" {
		dir = outDir
		if keepStructure {
			if rel, err := filepath.Rel(root, filepath.Dir(input)); err == nil && rel != "." && !strings.HasPrefix(rel, "..") {
				dir = filepath.Join(outDir, rel)
			}
		}
	}
	if skipExisting {
		base := strings.TrimSuffix(filepath.Base(input), filepath.Ext(input))
		cand := filepath.Join(dir, base+"."+container)
		if _, err := os.Stat(cand); err == nil && !strings.EqualFold(filepath.Clean(cand), filepath.Clean(input)) {
			return ""
		}
	}
	return a.uniqueOutput(dir, input, container)
}
