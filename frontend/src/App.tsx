import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Events } from '@wailsio/runtime'
import * as api from '../bindings/nvenc-gui/app'
import type { Job, MediaInfo, NVEncStatus, Options, Preset, Settings } from '../bindings/nvenc-gui/models'
import { AudioTab, DimensionsTab, FiltersTab, SubtitlesTab, SummaryTab, VideoTab } from './tabs'
import { LogView, QueueView, SettingsDialog } from './views'
import { toast as sonner } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Toaster } from '@/components/ui/sonner'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { ConfirmDialog, Icon } from './ui'
import { FolderDialog } from './folder'
import { RangeEditor } from './range-editor'
import type { FolderPlan } from './folder'
import type { ConfirmState } from './ui'
import { baseName, channelLabel, fmtDur, fmtSize, fmtTime, parseTime, summarize } from './util'

type View = 'main' | 'queue' | 'log'

const emptyStatus = { found: false, path: '', version: '', codecs: [], gpu: '', ffprobe: '', error: '' } as NVEncStatus
const emptySettings = { nvencPath: '', outputDir: '', autoNameFormat: '', defaultPreset: '', clearFinished: false, preventOverride: true, maxParallel: 1 } as Settings

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v))
const setExt = (p: string, ext: string) => p.replace(/\.[^.\\/]+$/, '') + '.' + ext

function adapt(o: Options, src: MediaInfo | null): Options {
  if (!src) return o
  const n = src.audio.length
  let audio = o.audio.filter((t) => t.track <= n)
  if (!audio.length && n > 0 && o.audio.length) audio = [{ ...o.audio[0], track: 1 }]
  return { ...o, audio, subCopy: o.subCopy.filter((i) => i <= src.subs.length), subBurn: o.subBurn <= src.subs.length ? o.subBurn : 0 }
}

export default function App() {
  const [view, setView] = useState<View>('main')
  const [settings, setSettings] = useState(emptySettings)
  const [status, setStatus] = useState(emptyStatus)
  const [presets, setPresets] = useState<Preset[]>([])
  const [jobs, setJobs] = useState<Job[]>([])
  const [running, setRunning] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [ready, setReady] = useState(false)

  const [src, setSrc] = useState<MediaInfo | null>(null)
  const [output, setOutput] = useState('')
  const [o, setO] = useState<Options | null>(null)
  const [presetId, setPresetId] = useState('')
  const [modified, setModified] = useState(false)
  const [tab, setTab] = useState('summary')
  const [rangeStart, setRangeStart] = useState('')
  const [rangeEnd, setRangeEnd] = useState('')
  const [cmd, setCmd] = useState('')
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [outputCustom, setOutputCustom] = useState(false)
  const [rangeOpen, setRangeOpen] = useState(false)
  const [dropFiles, setDropFiles] = useState<string[] | null>(null)
  const [folderDir, setFolderDir] = useState<string | null>(null)
  const [confirmState, setConfirm] = useState<ConfirmState | null>(null)
  const [recent, setRecent] = useState<string[]>(() => JSON.parse(localStorage.getItem('recent') ?? '[]'))
  const prevStatus = useRef<Record<number, string>>({})
  const live = useRef<any>({})

  const preset = presets.find((p) => p.id === presetId)

  const refreshStatus = useCallback(async () => setStatus(await api.Status()), [])

  useEffect(() => {
    api.Init().then((s) => {
      setSettings(s.settings)
      setStatus(s.status)
      setPresets(s.presets)
      setJobs(s.jobs)
      setRunning(s.running)
      const p = s.presets.find((x) => x.id === s.settings.defaultPreset) ?? s.presets[0]
      setPresetId(p.id)
      setO(clone(p.options))
      setReady(true)
      if (!s.status.found) setShowSettings(true)
    })
    const offs = [
      Events.On('queue', (e: any) => setJobs(e.data)),
      Events.On('running', (e: any) => setRunning(!!e.data)),
    ]
    return () => offs.forEach((f) => f())
  }, [])

  const fullOptions = useMemo(() => {
    if (!o) return null
    const start = parseTime(rangeStart)
    const end = parseTime(rangeEnd)
    // フレーム単位で切り出す(キーフレーム丸めを避ける)。終了フレームは含める
    const fps = src?.fps ?? 0
    const trimStart = fps > 0 ? Math.round(start * fps) : 0
    const trimEnd = fps > 0 && end > 0 ? Math.max(Math.round(end * fps) - 1, trimStart) : 0
    return { ...o, start, end, trimStart, trimEnd } as Options
  }, [o, rangeStart, rangeEnd, src])

  useEffect(() => {
    if (!src || !output || !fullOptions) return setCmd('')
    api.CommandPreview(src.path, output, fullOptions).then(setCmd)
  }, [src, output, fullOptions])

  const fail = (e: any) => setErr(String(e?.message ?? e))

  const confirm = (c: Omit<ConfirmState, 'resolve'>) =>
    new Promise<boolean>((resolve) => setConfirm({ ...c, resolve: (v) => { setConfirm(null); resolve(v) } }))

  const set = (p: Partial<Options>) => {
    setO((cur) => (cur ? { ...cur, ...p } : cur))
    setModified(true)
    if (p.container) setOutput((out) => (out ? setExt(out, p.container!) : out))
  }

  const applyPreset = (p: Preset) => {
    const no = adapt(clone(p.options), src)
    setPresetId(p.id)
    setO(no)
    setModified(false)
    setOutput((out) => (out ? setExt(out, no.container) : out))
  }

  const toast = (text: string, action?: { label: string; run: () => void }) =>
    sonner(text, { action: action && { label: action.label, onClick: action.run } })

  const loadSource = async (m: MediaInfo | null) => {
    if (!m) return
    setSrc(m)
    setRangeStart('')
    setRangeEnd('')
    setO((cur) => (cur ? adapt(cur, m) : cur))
    setOutput(await api.SuggestOutput(m.path, o!.container))
    setOutputCustom(false)
    setView('main')
    const r = [m.path, ...recent.filter((p) => p !== m.path)].slice(0, 6)
    setRecent(r)
    localStorage.setItem('recent', JSON.stringify(r))
  }

  const guard = async (f: () => Promise<void>) => {
    setBusy(true)
    try {
      await f()
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const openSource = () => guard(async () => loadSource(await api.OpenSource()))
  const openPath = (p: string) => guard(async () => loadSource(await api.ProbeFile(p)))

  const batchAdd = (paths: string[], outputFor?: (p: string) => Promise<string>, plan?: Pick<FolderPlan, 'options' | 'presetName' | 'allAudio' | 'allSubs'>) =>
    guard(async () => {
      let n = 0
      let skipped = 0
      const base = plan?.options ?? o!
      for (const p of paths) {
        try {
          const out = outputFor ? await outputFor(p) : ''
          if (outputFor && !out) {
            skipped++
            continue
          }
          const m = await api.ProbeFile(p)
          const opt = { ...adapt(clone(base), m), start: 0, end: 0, trimStart: 0, trimEnd: 0 } as Options
          if (plan?.allAudio && base.audio.length) opt.audio = m.audio.map((t) => ({ ...base.audio[0], track: t.index }))
          if (plan?.allSubs) opt.subCopy = m.subs.map((t) => t.index)
          await api.AddJob(m.path, out || (await api.SuggestOutput(m.path, opt.container)), plan?.presetName ?? preset?.name ?? 'カスタム', summarize(opt), opt)
          n++
        } catch (e) {
          fail(`${baseName(p)}: ${(e as any)?.message ?? e}`)
        }
      }
      if (n || skipped) toast(`${n}件をキューに追加しました${skipped ? `(${skipped}件はスキップ)` : ''}`, { label: 'キューを表示', run: () => setView('queue') })
    })

  const openFolder = async () => {
    const d = await api.ChooseDirectory('動画フォルダを選択').catch(fail)
    if (d) setFolderDir(d)
  }

  const handleDrop = async (files: string[]) => {
    const dir = (await Promise.all(files.map(async (f) => ((await api.IsDir(f)) ? f : '')))).find(Boolean)
    if (dir) setFolderDir(dir)
    else if (files.length > 1) setDropFiles(files)
    else if (files.length === 1) openPath(files[0])
  }

  const chooseOutput = async () => {
    const p = await api.ChooseOutput(output, o!.container).catch(fail)
    if (p) {
      setOutput(p)
      setOutputCustom(true)
    }
  }

  const addJob = async (quiet = false) => {
    if (!src || !fullOptions) return false
    if (await api.FileExists(output)) {
      const ok = await confirm({ title: '上書きの確認', body: `${baseName(output)} は既に存在します。上書きしますか?`, ok: '上書きする', danger: true })
      if (!ok) return false
    }
    try {
      await api.AddJob(src.path, output, preset?.name ?? 'カスタム', summarize(fullOptions), fullOptions)
      // 手動で決めた名前は保持し、自動の名前だけ次の候補に進める
      if (!outputCustom) setOutput(await api.SuggestOutput(src.path, fullOptions.container))
      if (!quiet) toast('キューに追加しました', { label: 'キューを表示', run: () => setView('queue') })
      return true
    } catch (e) {
      fail(e)
      return false
    }
  }

  const start = async () => {
    setErr('')
    if (!jobs.some((j) => j.status === 'pending')) {
      if (!(await addJob(true))) return
    }
    api.StartQueue().catch(fail)
  }

  const savePreset = async (name: string, overwrite: boolean) => {
    if (!o) return
    try {
      const id = overwrite && preset && !preset.builtin ? preset.id : ''
      const p = await api.SavePreset(id, name, 'Custom', o)
      setPresets((await api.Init()).presets)
      setPresetId(p.id)
      setModified(false)
      setSaving(null)
    } catch (e) {
      fail(e)
    }
  }

  const deletePreset = async () => {
    if (!preset || preset.builtin) return
    await api.DeletePreset(preset.id)
    const list = (await api.Init()).presets
    setPresets(list)
    applyPreset(list[0])
  }

  live.current = { handleDrop, openSource, openPath, batchAdd, start, addJob, canStart: !!src && !!output && status.found, running, view, showSettings, hasPending: jobs.some((j) => j.status === 'pending') }

  useEffect(() => {
    const offs = [
      Events.On('files-dropped', (e: any) => {
        live.current.handleDrop(e.data ?? [])
      }),
      Events.On('close-requested', async () => {
        const ok = await confirm({ title: 'アプリを終了', body: 'エンコード中です。終了すると処理を中止し、書き出し途中のファイルは削除されます。', ok: '終了する', danger: true })
        if (ok) api.Quit()
      }),
    ]
    const key = (e: KeyboardEvent) => {
      const L = live.current
      const mod = e.ctrlKey || e.metaKey
      if (e.key === 'Escape' && L.view !== 'main' && !L.showSettings) setView('main')
      else if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); L.openSource() }
      else if (mod && e.key === 'Enter') { e.preventDefault(); if (e.shiftKey) L.addJob(); else if (!L.running && (L.canStart || L.hasPending)) L.start() }
      else if (mod && e.key.toLowerCase() === 'j') { e.preventDefault(); setView((v) => (v === 'queue' ? 'main' : 'queue')) }
      else if (mod && e.key.toLowerCase() === 'l') { e.preventDefault(); setView((v) => (v === 'log' ? 'main' : 'log')) }
      else if (mod && e.key === ',') { e.preventDefault(); setShowSettings(true) }
    }
    window.addEventListener('keydown', key)
    return () => { offs.forEach((f) => f()); window.removeEventListener('keydown', key) }
  }, [])

  useEffect(() => {
    for (const j of jobs) {
      const prev = prevStatus.current[j.id]
      if (prev === 'running' && j.status === 'done') toast(`完了: ${baseName(j.output)}`, { label: 'フォルダを開く', run: () => api.Reveal(j.output) })
      if (prev === 'running' && j.status === 'failed') setErr(`${baseName(j.input)} のエンコードに失敗しました: ${j.error}`)
      prevStatus.current[j.id] = j.status
    }
  }, [jobs])

  if (!ready || !o || !fullOptions) return null

  const tabProps = { o, set, src, status, cmd }
  const pending = jobs.filter((j) => j.status === 'pending' || j.status === 'running').length
  const active = jobs.filter((j) => j.status === 'running')
  const cur = active[0]
  const avg = active.length ? active.reduce((s, j) => s + j.progress, 0) / active.length : 0
  const sumFps = active.reduce((s, j) => s + j.fps, 0)
  const sumKbps = active.reduce((s, j) => s + j.kbps, 0)
  const maxRemain = active.map((j) => j.remain).filter(Boolean).sort().pop()
  const canAdd = !!src && !!output && status.found
  const defaultId = presets.some((p) => p.id === settings.defaultPreset) ? settings.defaultPreset : presets[0]?.id
  const setDefault = () => {
    const s = { ...settings, defaultPreset: presetId }
    setSettings(s)
    api.SaveSettings(s).then(() => toast(`「${preset?.name}」を既定のプリセットにしました`)).catch(fail)
  }
  const groups = [...new Set(presets.map((p) => p.category))]
  const TABS: [string, string][] = [['summary', 'サマリー'], ['dimensions', '寸法'], ['filters', 'フィルター'], ['video', 'ビデオ'], ['audio', '音声'], ['subtitles', '字幕']]

  return (
    <div className="flex h-full flex-col bg-background text-xs/relaxed" data-file-drop-target>
      <header className="flex items-center gap-1.5 border-b bg-card px-3 py-2">
        <Button variant="outline" size="lg" onClick={openSource} disabled={busy} title="Ctrl+O"><Icon name="open" data-icon="inline-start" /> ソースを開く</Button>
        <Button variant="outline" size="lg" onClick={openFolder} disabled={busy || !status.found}><Icon name="folder" data-icon="inline-start" /> フォルダを追加</Button>
        <Separator orientation="vertical" className="mx-1 h-5" />
        <Button variant="outline" size="lg" onClick={() => addJob()} disabled={!canAdd} title="Ctrl+Shift+Enter"><Icon name="plus" data-icon="inline-start" /> キューに追加</Button>
        {running ? (
          <Button variant="destructive" size="lg" onClick={() => api.StopQueue()}><Icon name="stop" data-icon="inline-start" /> 停止</Button>
        ) : (
          <Button size="lg" title="Ctrl+Enter" onClick={start} disabled={!status.found || (!canAdd && !jobs.some((j) => j.status === 'pending'))}><Icon name="play" data-icon="inline-start" /> 開始</Button>
        )}
        <span className="flex-1" />
        <Button variant={view === 'queue' ? 'secondary' : 'outline'} size="lg" title="Ctrl+J" onClick={() => setView(view === 'queue' ? 'main' : 'queue')}>
          <Icon name="list" data-icon="inline-start" /> キュー{pending > 0 && <Badge className="ml-1 h-4 min-w-4 px-1">{pending}</Badge>}
        </Button>
        <Button variant={view === 'log' ? 'secondary' : 'outline'} size="lg" title="Ctrl+L" onClick={() => setView(view === 'log' ? 'main' : 'log')}><Icon name="log" data-icon="inline-start" /> ログ</Button>
        <Button variant="outline" size="lg" title="Ctrl+," onClick={() => setShowSettings(true)}><Icon name="settings" data-icon="inline-start" /> 設定</Button>
      </header>

      {err && (
        <div className="selectable flex items-center justify-between gap-3 border-b border-destructive/40 bg-destructive/10 px-3 py-1.5 text-destructive">
          <span>{err}</span>
          <Button variant="ghost" size="icon-sm" aria-label="閉じる" onClick={() => setErr('')}><Icon name="x" /></Button>
        </div>
      )}
      {!status.found && !showSettings && (
        <div className="flex items-center justify-between gap-3 border-b bg-muted px-3 py-1.5">
          <span>NVEncCが見つかりません。</span>
          <Button variant="outline" onClick={() => setShowSettings(true)}>設定を開く</Button>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <main className="flex min-w-0 flex-1 flex-col gap-2 overflow-auto bg-card px-4 py-3">
          {view === 'queue' && <QueueView jobs={jobs} running={running} />}
          {view === 'log' && <LogView />}
          {view === 'main' && !src && (
            <StartScreen recent={recent} onOpen={openSource} onPick={openPath} disabled={busy} found={status.found} onSettings={() => setShowSettings(true)} />
          )}
          {view === 'main' && src && (
            <>
              <section className="flex flex-col gap-1.5 border-b pb-3">
                <SrcLine label="ソース" top>
                  <div className="flex min-w-0 flex-col">
                    <b className="truncate text-[15px] font-semibold tracking-tight">{src.name}</b>
                    <span className="text-muted-foreground">
                      {src.width}×{src.height} · {src.codec} · {src.fps.toFixed(3).replace(/\.?0+$/, '')} fps
                      {src.duration > 0 && ` · ${fmtDur(src.duration)}`}
                      {src.size > 0 && ` · ${fmtSize(src.size)}`}
                      {src.interlaced && ' · インターレース'}
                    </span>
                    <span className="text-muted-foreground">
                      音声 {src.audio.length ? src.audio.map((a) => [a.language, a.codec, channelLabel(a.channels)].filter(Boolean).join(' ')).join(' / ') : 'なし'}
                      {src.subs.length > 0 && ` · 字幕 ${src.subs.length}`}
                    </span>
                  </div>
                </SrcLine>
                <SrcLine label="範囲">
                  <Input className="w-28 font-mono" value={rangeStart} placeholder="0:00:00" onChange={(e) => setRangeStart(e.target.value)} />
                  <span>～</span>
                  <Input className="w-28 font-mono" value={rangeEnd} placeholder={src.duration ? fmtDur(src.duration) : '最後まで'} onChange={(e) => setRangeEnd(e.target.value)} />
                  <Button variant="outline" onClick={() => setRangeOpen(true)}>エディタで指定...</Button>
                </SrcLine>
                <SrcLine label="プリセット">
                  <b className="font-semibold">{preset?.name}</b>
                  {modified && (
                    <>
                      <span className="text-muted-foreground">(変更あり)</span>
                      <Button variant="link" className="h-auto p-0" onClick={() => preset && applyPreset(preset)}>元に戻す</Button>
                    </>
                  )}
                </SrcLine>
                <SrcLine label="保存先">
                  <Input className="flex-1 font-mono" value={output} onChange={(e) => { setOutput(e.target.value); setOutputCustom(true) }} placeholder="ソースを開くと自動入力されます" />
                  <Button variant="outline" onClick={chooseOutput}>参照...</Button>
                </SrcLine>
              </section>

              <Tabs value={tab} onValueChange={(v) => setTab(v as string)} className="min-h-0 flex-1 gap-3">
                <TabsList variant="line" className="w-full justify-start border-b">
                  {TABS.map(([id, label]) => (
                    <TabsTrigger key={id} value={id} className="flex-none px-3">{label}</TabsTrigger>
                  ))}
                </TabsList>
                <TabsContent value="summary"><SummaryTab {...tabProps} /></TabsContent>
                <TabsContent value="dimensions"><DimensionsTab {...tabProps} /></TabsContent>
                <TabsContent value="filters"><FiltersTab {...tabProps} /></TabsContent>
                <TabsContent value="video"><VideoTab {...tabProps} /></TabsContent>
                <TabsContent value="audio"><AudioTab {...tabProps} /></TabsContent>
                <TabsContent value="subtitles"><SubtitlesTab {...tabProps} /></TabsContent>
              </Tabs>
            </>
          )}
        </main>

        <aside className="flex w-56 shrink-0 flex-col border-l bg-background">
          <div className="px-3 pt-3 pb-1 text-xs font-semibold">プリセット</div>
          <ScrollArea className="min-h-0 flex-1 px-1.5">
            {groups.map((g) => (
              <div key={g} className="pb-1">
                <div className="px-1.5 pt-2 pb-0.5 text-[11px] text-muted-foreground">{g}</div>
                {presets.filter((p) => p.category === g).map((p) => (
                  <button
                    key={p.id}
                    className={cn('flex h-7 w-full items-center rounded-md px-2 text-left hover:bg-muted', p.id === presetId && 'bg-primary/10 font-semibold text-primary hover:bg-primary/15')}
                    onClick={() => applyPreset(p)}
                    onDoubleClick={() => { applyPreset(p); if (canAdd) start() }}
                  >
                    <span className="truncate">{p.name}</span>
                    {p.id === defaultId && <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">既定</span>}
                  </button>
                ))}
              </div>
            ))}
          </ScrollArea>
          <div className="border-t p-2">
            {saving === null ? (
              <div className="flex gap-1.5">
                <Button variant="outline" className="flex-1" onClick={() => setSaving(preset && !preset.builtin ? preset.name : '')}><Icon name="save" data-icon="inline-start" /> 保存...</Button>
                <Button variant="outline" size="icon" onClick={setDefault} disabled={presetId === defaultId} title="選択中のプリセットを既定にする" aria-label="既定にする"><Icon name="pin" /></Button>
                <Button variant="outline" size="icon" onClick={deletePreset} disabled={!preset || preset.builtin} title="選択中のプリセットを削除" aria-label="プリセットを削除"><Icon name="trash" /></Button>
              </div>
            ) : (
              <form className="flex flex-col gap-1.5" onSubmit={(e) => { e.preventDefault(); savePreset(saving, !!preset && !preset.builtin && saving === preset.name) }}>
                <Input autoFocus value={saving} placeholder="プリセット名" onChange={(e) => setSaving(e.target.value)} />
                <div className="flex gap-1.5">
                  <Button type="submit" className="flex-1" disabled={!saving.trim()}>保存</Button>
                  <Button type="button" variant="outline" onClick={() => setSaving(null)}>取消</Button>
                </div>
              </form>
            )}
          </div>
        </aside>
      </div>

      <footer className="flex h-8 items-center gap-3 border-t bg-card px-3">
        {cur ? (
          <>
            <span className="truncate">{active.length > 1 ? `${active.length}件をエンコード中` : `${baseName(cur.input)} をエンコード中`} · {avg.toFixed(1)}%</span>
            <Progress value={avg} className="flex-1" />
            <span className="whitespace-nowrap text-muted-foreground">{sumFps.toFixed(1)} fps · {Math.round(sumKbps)} kbps · 残り {maxRemain || '-'}</span>
          </>
        ) : (
          <span className="truncate text-muted-foreground">{status.found ? `待機中 · ${status.version.replace(/ by .*/, '')}${status.gpu ? ' · ' + status.gpu.replace(/^#\d+:\s*/, '').replace(/\s*\(.*/, '') : ''}` : 'NVEncC未設定'}</span>
        )}
      </footer>

      <Toaster position="bottom-right" offset={44} />
      {confirmState && <ConfirmDialog c={confirmState} />}
      {rangeOpen && src && (
        <RangeEditor
          src={src}
          start={parseTime(rangeStart)}
          end={parseTime(rangeEnd)}
          status={status}
          onStatus={refreshStatus}
          onClose={() => setRangeOpen(false)}
          onApply={(s, e) => { setRangeStart(s > 0 ? fmtTime(s) : ''); setRangeEnd(e > 0 ? fmtTime(e) : ''); setRangeOpen(false) }}
        />
      )}
      {(folderDir !== null || dropFiles) && (
        <FolderDialog
          initialFiles={dropFiles ?? undefined}
          initialDir={folderDir ?? ''}
          defaultOutDir={settings.outputDir}
          baseOptions={o}
          presets={presets}
          presetId={presetId}
          modified={modified}
          status={status}
          onClose={() => { setFolderDir(null); setDropFiles(null) }}
          onAdd={(p: FolderPlan) => { setFolderDir(null); setDropFiles(null); batchAdd(p.files, p.outputFor, p) }}
        />
      )}
      {showSettings && (
        <SettingsDialog presets={presets} settings={settings} status={status} onSettings={setSettings} onStatus={refreshStatus} onClose={() => setShowSettings(false)} />
      )}
    </div>
  )
}

function SrcLine({ label, top, children }: { label: string; top?: boolean; children: React.ReactNode }) {
  return (
    <div className={cn('flex min-h-7 gap-3', top ? 'items-start' : 'items-center')}>
      <span className="w-16 shrink-0 text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-1 items-center gap-2">{children}</div>
    </div>
  )
}

function StartScreen({ recent, onOpen, onPick, disabled, found, onSettings }: {
  recent: string[]; onOpen: () => void; onPick: (p: string) => void; disabled: boolean; found: boolean; onSettings: () => void
}) {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-9 pb-[6vh]">
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">動画をエンコード</h1>
        <p className="text-sm text-balance text-muted-foreground">ファイルをここにドロップするか、ソースを開いてください。複数ファイルやフォルダをドロップすると、選択中のプリセットでまとめてキューに追加できます。</p>
        <div className="flex gap-2">
          <Button className="h-9 px-4 text-sm" onClick={onOpen} disabled={disabled}><Icon name="open" data-icon="inline-start" /> ソースを開く</Button>
          {!found && <Button variant="outline" className="h-9 px-4 text-sm" onClick={onSettings}>NVEncCを設定</Button>}
        </div>
      </div>
      {recent.length > 0 && (
        <div className="flex flex-col">
          <h4 className="mb-1 border-b pb-1 text-xs font-semibold text-muted-foreground">最近使ったファイル</h4>
          {recent.map((p) => (
            <button key={p} className="flex w-full flex-col items-start rounded-md px-2 py-1.5 text-left hover:bg-muted" onClick={() => onPick(p)} title={p}>
              <span className="max-w-full truncate">{baseName(p)}</span>
              <span className="max-w-full truncate text-[11px] text-muted-foreground">{p.slice(0, p.length - baseName(p).length - 1)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
