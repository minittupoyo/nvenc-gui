import { useEffect, useMemo, useState } from 'react'
import * as api from '../bindings/nvenc-gui/app'
import type { FolderFile, NVEncStatus, Options, Preset } from '../bindings/nvenc-gui/models'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FieldGroup } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { AudioTab, DimensionsTab, FiltersTab, SummaryTab, VideoTab } from './tabs'
import { Check, Choice, Row } from './ui'
import { baseName, fmtSize } from './util'

export interface FolderPlan {
  files: string[]
  outputFor: (input: string) => Promise<string>
  options: Options
  presetName: string
  allAudio: boolean
  allSubs: boolean
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v))
const SUB_TABS: [string, string][] = [['summary', 'サマリー'], ['dimensions', '寸法'], ['filters', 'フィルター'], ['video', 'ビデオ'], ['audio', '音声'], ['subtitles', '字幕']]

export function FolderDialog({ initialFiles, initialDir, defaultOutDir, baseOptions, presets, presetId: initialPresetId, modified, status, onClose, onAdd }: {
  initialFiles?: string[]
  initialDir: string
  defaultOutDir: string
  baseOptions: Options
  presets: Preset[]
  presetId: string
  modified: boolean
  status: NVEncStatus
  onClose: () => void
  onAdd: (plan: FolderPlan) => void
}) {
  const [opts, setOpts] = useState<Options>(() => clone(baseOptions))
  const [presetId, setPresetId] = useState(initialPresetId)
  const [dirty, setDirty] = useState(modified)
  const [allAudio, setAllAudio] = useState(false)
  const [allSubs, setAllSubs] = useState(false)
  const [subTab, setSubTab] = useState('video')
  const set = (p: Partial<Options>) => { setOpts((o) => ({ ...o, ...p })); setDirty(true) }
  const preset = presets.find((p) => p.id === presetId)
  const container = opts.container
  const [root, setRoot] = useState(initialDir)
  const [recursive, setRecursive] = useState(true)
  const [dest, setDest] = useState<'same' | 'custom'>(defaultOutDir ? 'custom' : 'same')
  const [outDir, setOutDir] = useState(defaultOutDir)
  const [keep, setKeep] = useState(true)
  const [skip, setSkip] = useState(true)
  const [files, setFiles] = useState<FolderFile[]>([])
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [scanning, setScanning] = useState(false)
  const [error, setError] = useState('')

  const listMode = !!initialFiles
  const effOut = dest === 'custom' ? outDir : ''

  useEffect(() => {
    if (initialFiles) {
      const f = initialFiles.map((p) => ({ path: p, rel: baseName(p), size: 0 }) as FolderFile)
      setFiles(f)
      setPicked(new Set(f.map((x) => x.path)))
      return
    }
    if (!root) return
    let cancelled = false
    setScanning(true)
    setError('')
    api.ScanFolder(root, recursive, effOut)
      .then((f) => {
        if (cancelled) return
        setFiles(f)
        setPicked(new Set(f.map((x) => x.path)))
      })
      .catch((e) => !cancelled && setError(String(e?.message ?? e)))
      .finally(() => !cancelled && setScanning(false))
    return () => { cancelled = true }
  }, [root, recursive, effOut])

  const browse = async (title: string, set: (d: string) => void) => {
    const d = await api.ChooseDirectory(title)
    if (d) set(d)
  }

  const chosen = useMemo(() => files.filter((f) => picked.has(f.path)), [files, picked])
  const toggle = (p: string) => setPicked((s) => {
    const n = new Set(s)
    n.has(p) ? n.delete(p) : n.add(p)
    return n
  })
  const canAdd = chosen.length > 0 && (dest === 'same' || !!outDir)

  const add = () =>
    onAdd({
      files: chosen.map((f) => f.path),
      outputFor: (input) => api.FolderOutput(input, listMode ? input.replace(/[\\/][^\\/]*$/, '') : root, effOut, !listMode && keep && recursive, container, skip),
      options: opts,
      presetName: (preset?.name ?? 'カスタム') + (dirty ? ' (変更あり)' : ''),
      allAudio,
      allSubs,
    })

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{listMode ? 'ファイルを追加' : 'フォルダを追加'}</DialogTitle>
          <DialogDescription>{listMode ? '選択した動画' : 'フォルダ内の動画'}を、「エンコード設定」の内容でキューに追加します。設定は、メイン画面の現在の内容から始まります。</DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="files" className="gap-3">
          <TabsList variant="line" className="w-full justify-start border-b">
            <TabsTrigger value="files" className="flex-none px-3">ファイル</TabsTrigger>
            <TabsTrigger value="settings" className="flex-none px-3">エンコード設定{dirty && ' *'}</TabsTrigger>
          </TabsList>
          <TabsContent value="files" className="h-[430px]">
        <FieldGroup className="gap-3">
          {!listMode && (
            <>
              <Row label="フォルダ">
                <Input readOnly value={root} placeholder="フォルダを選択" className="flex-1 font-mono" />
                <Button variant="outline" onClick={() => browse('動画フォルダを選択', setRoot)}>参照...</Button>
              </Row>
              <Row label="対象">
                <Check checked={recursive} onChange={setRecursive} label="サブフォルダを含める" />
              </Row>
            </>
          )}
          <Row label="保存先">
            <Choice value={dest} onChange={(v) => setDest(v as 'same' | 'custom')} options={[['same', 'ソースと同じ場所'], ['custom', '指定フォルダ']]} />
            {dest === 'custom' && (
              <>
                <Input readOnly value={outDir} placeholder="保存先フォルダ" className="min-w-0 flex-1 font-mono" />
                <Button variant="outline" onClick={() => browse('保存先フォルダを選択', setOutDir)}>参照...</Button>
              </>
            )}
          </Row>
          <Row label="オプション">
            {!listMode && <Check checked={keep} onChange={setKeep} disabled={dest !== 'custom' || !recursive} label="フォルダ構造を維持" />}
            <Check checked={skip} onChange={setSkip} label="同名の出力があるファイルはスキップ" />
          </Row>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <span className="flex-1 text-muted-foreground">
                {scanning ? <><Spinner className="inline size-3" /> 検索中...</> : `${files.length}件の動画 · ${chosen.length}件を選択`}
              </span>
              <Button variant="ghost" size="sm" disabled={!files.length} onClick={() => setPicked(new Set(files.map((f) => f.path)))}>すべて選択</Button>
              <Button variant="ghost" size="sm" disabled={!picked.size} onClick={() => setPicked(new Set())}>選択解除</Button>
            </div>
            <ScrollArea className="h-52 rounded-md border">
              {error && <p className="p-3 text-destructive">{error}</p>}
              {!error && !scanning && root && !listMode && files.length === 0 && <p className="p-3 text-muted-foreground">動画ファイルが見つかりません。</p>}
              {!root && !listMode && <p className="p-3 text-muted-foreground">フォルダを選択してください。</p>}
              <ul>
                {files.map((f) => (
                  <li key={f.path} className="flex items-center gap-2 border-b px-2 py-1 last:border-b-0">
                    <Checkbox checked={picked.has(f.path)} onCheckedChange={() => toggle(f.path)} aria-label={f.rel} />
                    <span className="min-w-0 flex-1 truncate" title={f.path}>{f.rel}</span>
                    {f.size > 0 && <span className="text-muted-foreground">{fmtSize(f.size)}</span>}
                  </li>
                ))}
              </ul>
            </ScrollArea>
          </div>
        </FieldGroup>

          </TabsContent>
          <TabsContent value="settings" className="h-[430px] overflow-auto">
            <FieldGroup className="gap-3">
              <Row label="プリセット">
                <Choice
                  value={presetId}
                  onChange={(id) => { const p = presets.find((x) => x.id === id); if (p) { setPresetId(id); setOpts(clone(p.options)); setDirty(false) } }}
                  options={presets.map((p) => [p.id, p.name] as [string, string])}
                  className="min-w-48"
                />
                {dirty && <span className="text-muted-foreground">(変更あり)</span>}
              </Row>
              <Tabs value={subTab} onValueChange={(v) => setSubTab(v as string)} className="gap-3">
                <TabsList variant="line" className="w-full justify-start border-b">
                  {SUB_TABS.map(([id, label]) => (
                    <TabsTrigger key={id} value={id} className="flex-none px-3">{label}</TabsTrigger>
                  ))}
                </TabsList>
                <TabsContent value="summary"><SummaryTab o={opts} set={set} src={null} status={status} cmd="" hideCommand /></TabsContent>
                <TabsContent value="dimensions"><DimensionsTab o={opts} set={set} src={null} status={status} cmd="" /></TabsContent>
                <TabsContent value="filters"><FiltersTab o={opts} set={set} src={null} status={status} cmd="" /></TabsContent>
                <TabsContent value="video"><VideoTab o={opts} set={set} src={null} status={status} cmd="" /></TabsContent>
                <TabsContent value="audio">
                  <div className="flex flex-col gap-3">
                    <AudioTab o={opts} set={set} src={null} status={status} cmd="" />
                    <Check checked={allAudio} onChange={setAllAudio} disabled={!opts.audio.length} label="すべての音声トラックに1行目の設定を適用する" />
                  </div>
                </TabsContent>
                <TabsContent value="subtitles">
                  <FieldGroup className="gap-3">
                    <Row label="字幕">
                      <Check checked={allSubs} onChange={setAllSubs} label="すべての字幕トラックをコピーする" />
                    </Row>
                    <p className="text-xs text-muted-foreground">フォルダ処理では字幕の個別選択と焼き込みはできません。必要な場合は、ファイルを個別に開いてください。</p>
                  </FieldGroup>
                </TabsContent>
              </Tabs>
            </FieldGroup>
          </TabsContent>
        </Tabs>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>キャンセル</Button>
          <Button disabled={!canAdd} onClick={add}>{chosen.length}件をキューに追加</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
