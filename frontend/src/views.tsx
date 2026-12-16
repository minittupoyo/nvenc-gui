import { useEffect, useRef, useState } from 'react'
import { Events } from '@wailsio/runtime'
import * as api from '../bindings/nvenc-gui/app'
import type { DownloadProgress, Job, NVEncStatus, Preset, ReleaseInfo, Settings } from '../bindings/nvenc-gui/models'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Separator } from '@/components/ui/separator'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Choice, Icon } from './ui'
import { baseName, fmtDur, fmtSize } from './util'

const STATUS: Record<string, { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }> = {
  pending: { label: '待機中', variant: 'outline' },
  running: { label: 'エンコード中', variant: 'default' },
  done: { label: '完了', variant: 'secondary' },
  failed: { label: '失敗', variant: 'destructive' },
  canceled: { label: '中止', variant: 'outline' },
}

function ViewHead({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 pb-3">
      <h2 className="flex-1 text-sm font-semibold">{title}</h2>
      {children}
    </div>
  )
}

export function QueueView({ jobs, running }: { jobs: Job[]; running: boolean }) {
  const finished = jobs.some((j) => j.status !== 'pending' && j.status !== 'running')
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ViewHead title="キュー">
        <Button variant="outline" onClick={() => api.ClearFinished()} disabled={!finished}>完了した項目を消去</Button>
      </ViewHead>
      {jobs.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>キューは空です</EmptyTitle>
            <EmptyDescription>「キューに追加」でエンコード待ちの項目を登録できます。</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className="flex flex-col overflow-auto border-t">
          {jobs.map((j) => {
            const st = STATUS[j.status]
            return (
              <li key={j.id} className="flex items-start gap-3 border-b px-1 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{baseName(j.input)}</div>
                  <div className="truncate text-muted-foreground">{j.presetName} — {j.summary}</div>
                  <div className="selectable truncate font-mono text-[11px] text-muted-foreground">{j.output}</div>
                  {j.status === 'running' && (
                    <div className="mt-2 flex flex-col gap-1">
                      <Progress value={j.progress} />
                      <div className="text-muted-foreground">{j.progress.toFixed(1)}% · {j.fps.toFixed(1)} fps · {Math.round(j.kbps)} kbps · 残り {j.remain}</div>
                    </div>
                  )}
                  {j.status === 'failed' && <div className="selectable text-destructive">{j.error}</div>}
                  {j.status === 'done' && <div className="text-muted-foreground">所要時間 {fmtDur(j.elapsed)}</div>}
                </div>
                <Badge variant={st.variant}>{st.label}</Badge>
                <div className="flex w-[60px] justify-end">
                  {j.status === 'done' && <Button variant="ghost" size="icon" title="フォルダを開く" onClick={() => api.Reveal(j.output)}><Icon name="folder" /></Button>}
                  {(j.status === 'failed' || j.status === 'canceled') && <Button variant="ghost" size="icon" title="再試行" onClick={() => api.RetryJob(j.id)}><Icon name="retry" /></Button>}
                  {j.status === 'running' && <Button variant="ghost" size="icon" title="このジョブを中止" aria-label="中止" onClick={() => api.CancelJob(j.id)}><Icon name="stop" /></Button>}
                  {j.status !== 'running' && <Button variant="ghost" size="icon" title="削除" onClick={() => api.RemoveJob(j.id)}><Icon name="trash" /></Button>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {!running && jobs.some((j) => j.status === 'pending') && <p className="py-3 text-muted-foreground">ツールバーの「開始」でキューを実行します。</p>}
    </div>
  )
}

export function LogView() {
  const [text, setText] = useState('')
  const ref = useRef<HTMLPreElement>(null)
  useEffect(() => {
    api.GetLog().then(setText)
    return Events.On('log', (e: any) => setText((t) => (t ? t + '\n' : '') + e.data))
  }, [])
  useEffect(() => {
    const el = ref.current
    if (el) el.scrollTop = el.scrollHeight
  }, [text])
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ViewHead title="アクティビティログ">
        <Button variant="outline" onClick={() => navigator.clipboard.writeText(text)}>コピー</Button>
        <Button variant="outline" onClick={() => { api.ClearLog(); setText('') }}>消去</Button>
      </ViewHead>
      <pre ref={ref} className="flex-1 overflow-auto whitespace-pre-wrap break-all rounded-md border bg-card p-2 font-mono text-[11px]">{text}</pre>
    </div>
  )
}

export function SettingsDialog({ settings, status, presets, onClose, onSettings, onStatus }: {
  settings: Settings
  presets: Preset[]
  status: NVEncStatus
  onClose: () => void
  onSettings: (s: Settings) => void
  onStatus: () => void
}) {
  const [rel, setRel] = useState<ReleaseInfo | null>(null)
  const [relErr, setRelErr] = useState('')
  const [dl, setDl] = useState<DownloadProgress | null>(null)
  const busy = dl?.phase === 'download' || dl?.phase === 'extract'

  useEffect(() => {
    api.LatestRelease().then(setRel).catch((e) => setRelErr(String(e?.message ?? e)))
    return Events.On('download', (e: any) => {
      const p = e.data as DownloadProgress
      setDl(p)
      if (p.phase === 'done') onStatus()
    })
  }, [])

  const save = (p: Partial<Settings>) => {
    const s = { ...settings, ...p }
    onSettings(s)
    api.SaveSettings(s)
  }
  const pct = dl && dl.total > 0 ? (dl.done / dl.total) * 100 : 0

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>設定</DialogTitle>
          <DialogDescription className="sr-only">NVEncCと出力先の設定</DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="tools" className="gap-3">
          <TabsList variant="line" className="w-full justify-start border-b">
            <TabsTrigger value="tools" className="flex-none px-3">ツール</TabsTrigger>
            <TabsTrigger value="general" className="flex-none px-3">エンコードと出力</TabsTrigger>
          </TabsList>
          <TabsContent value="tools" className="overflow-y-auto pr-1" style={{ height: 400 }}>
        <FieldGroup className="gap-3">
          <h3 className="text-xs font-semibold">NVEncC</h3>
          <dl className="selectable grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1">
            <dt className="text-muted-foreground">状態</dt>
            <dd>{status.found ? status.version : <span className="text-destructive">見つかりません</span>}</dd>
            <dt className="text-muted-foreground">パス</dt>
            <dd className="break-all font-mono text-[11px]">{status.path || '-'}</dd>
            {status.found && (
              <>
                <dt className="text-muted-foreground">GPU</dt><dd>{status.gpu || '-'}</dd>
                <dt className="text-muted-foreground">エンコーダー</dt><dd>{status.codecs.join(', ') || '-'}</dd>
              </>
            )}
            {status.error && <><dt /><dd className="text-destructive">{status.error}</dd></>}
          </dl>
          <div>
            <Button variant="outline" disabled={busy} onClick={async () => { await api.BrowseNVEnc(); onStatus() }}>場所を指定...</Button>
          </div>

          <div className="flex flex-col items-start gap-2 rounded-md border p-3">
            <div>
              {rel ? <>最新版: <b>{rel.tag}</b> ({fmtSize(rel.size)})</> : relErr ? <span className="text-destructive">{relErr}</span> : <span className="text-muted-foreground">最新版を確認中...</span>}
            </div>
            {busy ? (
              <>
                <Progress value={pct} className="w-full" />
                <div className="text-muted-foreground">{dl!.phase === 'download' ? 'ダウンロード中' : '展開中'} {fmtSize(dl!.done)} / {fmtSize(dl!.total)}</div>
                <Button variant="outline" onClick={() => api.CancelDownload()}>キャンセル</Button>
              </>
            ) : (
              <>
                <Button disabled={!rel} onClick={() => { setDl({ phase: 'download', done: 0, total: rel!.size, error: '', path: '' } as DownloadProgress); api.DownloadNVEnc().catch(() => {}) }}>
                  {!rel ? <Spinner data-icon="inline-start" /> : <Icon name="download" data-icon="inline-start" />}
                  {status.found ? '最新版を再ダウンロード' : 'ダウンロード'}
                </Button>
                {dl?.phase === 'error' && <div className="text-destructive">{dl.error}</div>}
                {dl?.phase === 'done' && <div className="text-muted-foreground">インストールしました。</div>}
              </>
            )}
            <p className="text-xs text-muted-foreground">NVEncCはGitHub (rigaya/NVEnc) の公式リリースから取得し、アプリのデータフォルダに展開します。</p>
          </div>

          <Separator />
          <h3 className="text-xs font-semibold">FFmpeg</h3>
          <FFmpegInstall ffmpeg={status.ffmpeg} ffprobe={status.ffprobe} onDone={onStatus} />
        </FieldGroup>
          </TabsContent>
          <TabsContent value="general" style={{ height: 400 }}>
        <FieldGroup className="gap-3">
          <h3 className="text-xs font-semibold">エンコード</h3>
          <Field orientation="horizontal">
            <FieldLabel className="w-24 flex-none! font-normal text-muted-foreground">既定のプリセット</FieldLabel>
            <Choice
              value={presets.some((p) => p.id === settings.defaultPreset) ? settings.defaultPreset : presets[0]?.id ?? ''}
              onChange={(v) => save({ defaultPreset: v })}
              options={presets.map((p) => [p.id, p.name] as [string, string])}
              className="min-w-48"
            />
            <span className="text-xs text-muted-foreground">起動時に選択されます。</span>
          </Field>
          <Field orientation="horizontal">
            <FieldLabel className="w-24 flex-none! font-normal text-muted-foreground">同時ジョブ数</FieldLabel>
            <Choice
              value={String(settings.maxParallel || 1)}
              onChange={(v) => save({ maxParallel: Number(v) })}
              options={[1, 2, 3, 4, 5, 6, 7, 8].map((n) => [String(n), `${n}`] as [string, string])}
              className="min-w-20"
            />
            <span className="text-xs text-muted-foreground">実行中でも次のジョブから反映されます。GPUのエンコーダーセッション数を超えると失敗します。</span>
          </Field>

          <Separator />
          <h3 className="text-xs font-semibold">出力</h3>
          <Field orientation="horizontal">
            <FieldLabel className="w-24 flex-none! font-normal text-muted-foreground">保存先フォルダ</FieldLabel>
            <Input value={settings.outputDir} placeholder="ソースと同じフォルダ" onChange={(e) => save({ outputDir: e.target.value })} />
            <Button variant="outline" onClick={async () => { const d = await api.ChooseDirectory('保存先フォルダ'); if (d) save({ outputDir: d }) }}>参照...</Button>
          </Field>
          <Field orientation="horizontal">
            <FieldLabel className="w-24 flex-none! font-normal text-muted-foreground">サブフォルダ</FieldLabel>
            <Input value={settings.outputSubdir} placeholder="なし" onChange={(e) => save({ outputSubdir: e.target.value })} />
          </Field>
          <Field orientation="horizontal">
            <FieldLabel className="w-24 flex-none! font-normal text-muted-foreground">ファイル名</FieldLabel>
            <Input value={settings.autoNameFormat} placeholder="{source}" onChange={(e) => save({ autoNameFormat: e.target.value })} />
          </Field>
          <p className="pl-27 text-xs text-muted-foreground">サブフォルダとファイル名には {'{source}'} {'{preset}'} {'{codec}'} {'{date}'} {'{time}'} を使えます。例: {'{source} [{preset}]'}</p>
        </FieldGroup>
          </TabsContent>
        </Tabs>

        <DialogFooter>
          <Button onClick={onClose} disabled={busy}>閉じる</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// 範囲エディタに必要なFFmpegの状態表示とダウンロード
export function FFmpegInstall({ ffmpeg, ffprobe, onDone }: { ffmpeg: string; ffprobe: string; onDone: () => void }) {
  const [rel, setRel] = useState<ReleaseInfo | null>(null)
  const [dl, setDl] = useState<DownloadProgress | null>(null)
  const busy = dl?.phase === 'download' || dl?.phase === 'extract'
  const ok = !!ffmpeg && !!ffprobe

  useEffect(() => {
    if (!ok) api.LatestFFmpeg().then(setRel).catch(() => {})
    return Events.On('download-ffmpeg', (e: any) => {
      const p = e.data as DownloadProgress
      setDl(p)
      if (p.phase === 'done') onDone()
    })
  }, [])

  const pct = dl && dl.total > 0 ? (dl.done / dl.total) * 100 : 0
  return (
    <div className="flex flex-col items-start gap-2">
      {ok ? (
        <div className="selectable break-all font-mono text-[11px] text-muted-foreground">{ffmpeg}</div>
      ) : (
        <>
          <p className="text-muted-foreground">動画範囲エディタのプレビューと、再生時間・言語などのソース情報に、ffmpegとffprobeを使います。</p>
          {busy ? (
            <>
              <Progress value={pct} className="w-full" />
              <div className="text-muted-foreground">{dl!.phase === 'download' ? 'ダウンロード中' : '展開中'} {fmtSize(dl!.done)} / {fmtSize(dl!.total)}</div>
              <Button variant="outline" onClick={() => api.CancelFFmpegDownload()}>キャンセル</Button>
            </>
          ) : (
            <>
              <Button disabled={!rel} onClick={() => { setDl({ phase: 'download', done: 0, total: rel!.size, error: '', path: '' } as DownloadProgress); api.DownloadFFmpeg().catch(() => {}) }}>
                {!rel ? <Spinner data-icon="inline-start" /> : <Icon name="download" data-icon="inline-start" />}
                FFmpegをダウンロード{rel && ` (${fmtSize(rel.size)})`}
              </Button>
              {dl?.phase === 'error' && <div className="text-destructive">{dl.error}</div>}
              <p className="text-xs text-muted-foreground">BtbN/FFmpeg-Builds (LGPL版) をアプリのデータフォルダに展開します。PATH上や、NVEncCと同じフォルダにあるものも使えます。</p>
            </>
          )}
        </>
      )}
    </div>
  )
}
