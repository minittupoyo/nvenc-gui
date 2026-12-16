import React, { useState } from 'react'
import type { Options, MediaInfo, NVEncStatus } from '../bindings/nvenc-gui/models'
import { Button } from '@/components/ui/button'
import { FieldGroup } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Slider } from '@/components/ui/slider'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Check, Choice, Icon, Num, Row } from './ui'
import { AUDIO_CODECS, CODEC_LABEL, LAYOUTS, LEVELS, PROFILES, channelLabel, cropped, even, summarize } from './util'

export interface TabProps {
  o: Options
  set: (p: Partial<Options>) => void
  src: MediaInfo | null
  status: NVEncStatus
  cmd: string
  hideCommand?: boolean
}

const Hint = ({ children }: { children: React.ReactNode }) => <span className="text-xs text-muted-foreground">{children}</span>
const Heading = ({ children }: { children: React.ReactNode }) => (
  <h4 className="border-b pb-1 text-xs font-semibold text-muted-foreground">{children}</h4>
)

export function SummaryTab({ o, set, src, cmd, hideCommand }: TabProps) {
  return (
    <FieldGroup className="max-w-3xl gap-3">
      <Row label="フォーマット">
        <Choice value={o.container} onChange={(v) => set({ container: v })} options={[['mkv', 'MKV'], ['mp4', 'MP4']]} />
      </Row>
      <Row label="オプション">
        <Check checked={o.chapters} onChange={(v) => set({ chapters: v })} label="チャプターを保持する" />
      </Row>
      <Row label="設定">
        <span className="text-muted-foreground">{summarize(o)}</span>
      </Row>
      {src?.probe === 'nvencc' && (
        <Alert>
          <AlertDescription>ffprobeが見つからないため、ソース情報は簡易表示です。ffprobeをNVEncCと同じフォルダかPATH上に置くと、再生時間や言語を表示できます。</AlertDescription>
        </Alert>
      )}
      {!hideCommand && (
        <Row label="コマンド" top>
          <Textarea readOnly rows={6} value={cmd} className="selectable font-mono" />
        </Row>
      )}
    </FieldGroup>
  )
}

export function DimensionsTab({ o, set, src }: TabProps) {
  const [keep, setKeep] = useState(true)
  const c = src ? cropped(src, o) : null
  // ソース未指定(フォルダ処理)では片方だけ指定し、もう片方は自動(0)にする
  const setW = (w: number) => (keep ? set({ width: w, height: c && w > 0 ? even((w * c.h) / c.w) : 0 }) : set({ width: w }))
  const setH = (h: number) => (keep ? set({ height: h, width: c && h > 0 ? even((h * c.w) / c.h) : 0 }) : set({ height: h }))
  const crop = (k: 'cropTop' | 'cropBottom' | 'cropLeft' | 'cropRight') => (v: number) => set({ [k]: Math.max(0, v) } as Partial<Options>)
  const outW = o.width > 0 ? o.width : c?.w
  const outH = o.height > 0 ? o.height : c?.h
  return (
    <FieldGroup className="max-w-3xl gap-3">
      <Row label="解像度">
        <Num value={o.width} onChange={setW} min={0} step={2} />
        <span>×</span>
        <Num value={o.height} onChange={setH} min={0} step={2} />
        <Check checked={keep} onChange={setKeep} label="縦横比を維持" />
        {!src && keep && <Hint>片方のみ指定すると、もう片方は自動になります</Hint>}
        <Button variant="outline" onClick={() => set({ width: 0, height: 0 })} disabled={!o.width}>ソースと同じ</Button>
      </Row>
      <Row label="拡大縮小方式">
        <Choice value={o.resizeAlgo} onChange={(v) => set({ resizeAlgo: v })} options={['auto', 'bilinear', 'bicubic', 'lanczos3', 'spline36']} />
      </Row>
      <Row label="クロップ" top>
        <div className="grid grid-cols-3 items-center justify-items-center gap-1">
          <span />
          <Num value={o.cropTop} onChange={crop('cropTop')} min={0} className="w-16" />
          <span />
          <Num value={o.cropLeft} onChange={crop('cropLeft')} min={0} className="w-16" />
          <Hint>px</Hint>
          <Num value={o.cropRight} onChange={crop('cropRight')} min={0} className="w-16" />
          <span />
          <Num value={o.cropBottom} onChange={crop('cropBottom')} min={0} className="w-16" />
          <span />
        </div>
      </Row>
      <Row label="回転">
        <Choice value={String(o.rotation)} onChange={(v) => set({ rotation: Number(v) })} options={[['0', 'なし'], ['90', '90°'], ['180', '180°'], ['270', '270°']]} />
        <Check checked={o.flipX} onChange={(v) => set({ flipX: v })} label="左右反転" />
        <Check checked={o.flipY} onChange={(v) => set({ flipY: v })} label="上下反転" />
      </Row>
      {src && (
        <Row label="出力サイズ">
          <span className="text-muted-foreground">{src.width}×{src.height} → {outW}×{outH}</span>
        </Row>
      )}
    </FieldGroup>
  )
}

const LEVEL_OPTS: [string, string][] = [['weak', '弱'], ['medium', '中'], ['strong', '強']]

export function FiltersTab({ o, set }: TabProps) {
  return (
    <FieldGroup className="max-w-3xl gap-3">
      <Row label="インターレース解除">
        <Choice value={o.deinterlace} onChange={(v) => set({ deinterlace: v })} options={[['off', 'オフ'], ['yadif', 'Yadif'], ['bwdif', 'Bwdif'], ['nnedi', 'NNEDI'], ['hw-adaptive', 'ハードウェア (アダプティブ)'], ['hw-bob', 'ハードウェア (Bob)']]} />
      </Row>
      <Row label="ノイズ除去">
        <Choice value={o.denoise} onChange={(v) => set({ denoise: v })} options={[['off', 'オフ'], ['knn', 'KNN'], ['pmd', 'PMD'], ['dct', 'DCT']]} />
        <Choice value={o.denoiseLevel} onChange={(v) => set({ denoiseLevel: v })} options={LEVEL_OPTS} disabled={o.denoise === 'off'} className="min-w-20" />
      </Row>
      <Row label="シャープ化">
        <Choice value={o.sharpen} onChange={(v) => set({ sharpen: v })} options={[['off', 'オフ'], ['unsharp', 'アンシャープ'], ['edgelevel', 'エッジ強調']]} />
        <Choice value={o.sharpenLevel} onChange={(v) => set({ sharpenLevel: v })} options={LEVEL_OPTS} disabled={o.sharpen === 'off'} className="min-w-20" />
      </Row>
      <Row label="バンディング除去">
        <Check checked={o.deband} onChange={(v) => set({ deband: v })} label="有効" />
      </Row>
    </FieldGroup>
  )
}

function Range({ min, max, step, value, onValueChange }: { min: number; max: number; step: number; value: number[]; onValueChange: (v: number | readonly number[]) => void }) {
  return (
    <div className="w-52 shrink-0">
      <Slider min={min} max={max} step={step} value={value} onValueChange={onValueChange} />
    </div>
  )
}

const PRESETS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7']

export function VideoTab({ o, set, status }: TabProps) {
  const supported = (c: string) => !status.found || status.codecs.some((x) => x.toLowerCase().includes(c === 'hevc' ? '265' : c === 'h264' ? '264' : 'av1'))
  const onCodec = (c: string) => set({ codec: c, profile: '', level: '', ...(c === 'h264' ? { bitDepth: 8 } : {}) })
  const pi = Math.max(0, PRESETS.indexOf(o.preset))
  const q = o.rateControl === 'quality' || o.rateControl === 'cqp'
  const qMin = o.rateControl === 'cqp' ? 0 : 1
  const qMax = o.codec === 'av1' ? 63 : 51
  return (
    <div className="grid max-w-5xl grid-cols-2 gap-x-10 gap-y-3">
      <FieldGroup className="gap-3">
        <Heading>エンコーダー</Heading>
        <Row label="ビデオコーデック">
          <Choice value={o.codec} onChange={onCodec} options={Object.keys(CODEC_LABEL).map((c) => [c, CODEC_LABEL[c] + (supported(c) ? '' : ' (非対応)')] as [string, string])} />
        </Row>
        <Row label="ビット深度">
          <Choice value={String(o.bitDepth)} onChange={(v) => set({ bitDepth: Number(v) })} options={[['8', '8bit'], ['10', '10bit']]} disabled={o.codec === 'h264'} className="min-w-20" />
        </Row>
        <Row label="デコーダー">
          <Choice value={o.decoder} onChange={(v) => set({ decoder: v })} options={[['hw', 'ハードウェア (NVDEC)'], ['sw', 'ソフトウェア']]} />
        </Row>
        <Row label="エンコード速度">
          <Range min={0} max={6} step={1} value={[pi]} onValueChange={(v) => set({ preset: PRESETS[(v as number[])[0]] })} />
          <span className="w-6 text-right font-medium">{o.preset}</span>
          <Hint>P1 高速 — P7 高画質</Hint>
        </Row>
        <Row label="チューニング">
          <Choice value={o.tune} onChange={(v) => set({ tune: v })} options={[['', '自動'], ['hq', '高画質'], ['uhq', '超高画質'], ['lowlatency', '低遅延'], ['lossless', 'ロスレス']]} />
        </Row>
        <Row label="プロファイル">
          <Choice value={o.profile} onChange={(v) => set({ profile: v })} options={PROFILES[o.codec].map((p) => [p, p || '自動'] as [string, string])} />
        </Row>
        <Row label="レベル">
          <Choice value={o.level} onChange={(v) => set({ level: v })} options={LEVELS[o.codec].map((p) => [p, p || '自動'] as [string, string])} />
        </Row>
      </FieldGroup>
      <FieldGroup className="gap-3">
        <Heading>画質</Heading>
        <Row label="方式">
          <Choice value={o.rateControl} onChange={(v) => set({ rateControl: v })} options={[['quality', '品質指定 (QVBR)'], ['vbr', 'ビットレート指定 (VBR)'], ['cbr', '固定ビットレート (CBR)'], ['cqp', '固定QP']]} />
        </Row>
        {q ? (
          <Row label={o.rateControl === 'cqp' ? 'QP' : '品質'}>
            <Range min={qMin} max={qMax} step={1} value={[o.quality]} onValueChange={(v) => set({ quality: (v as number[])[0] })} />
            <span className="w-6 text-right font-medium">{o.quality}</span>
            <Hint>小さいほど高画質</Hint>
          </Row>
        ) : (
          <Row label="ビットレート (kbps)">
            <Num value={o.bitrate} onChange={(v) => set({ bitrate: v })} min={1} step={100} className="w-24" />
          </Row>
        )}
        {o.rateControl !== 'cbr' && o.rateControl !== 'cqp' && (
          <Row label="最大ビットレート">
            <Num value={o.maxBitrate} onChange={(v) => set({ maxBitrate: v })} min={0} step={100} className="w-24" />
            <Hint>kbps / 0で自動</Hint>
          </Row>
        )}
        <Row label="マルチパス">
          <Choice value={o.multipass} onChange={(v) => set({ multipass: v })} disabled={o.rateControl === 'cqp'} options={[['none', 'なし'], ['2pass-quarter', '2パス (1/4解像度)'], ['2pass-full', '2パス (フル)']]} />
        </Row>
        <Heading>詳細</Heading>
        <Row label="Bフレーム">
          <Num value={o.bframes} onChange={(v) => set({ bframes: v })} min={-1} max={7} className="w-16" />
          <Hint>-1で自動</Hint>
        </Row>
        <Row label="参照フレーム">
          <Num value={o.refFrames} onChange={(v) => set({ refFrames: v })} min={0} max={16} className="w-16" />
          <Hint>0で自動</Hint>
        </Row>
        <Row label="先読み">
          <Num value={o.lookahead} onChange={(v) => set({ lookahead: v })} min={0} max={32} className="w-16" />
          <Hint>0でオフ</Hint>
        </Row>
        <Row label="適応量子化">
          <Choice value={o.aq} onChange={(v) => set({ aq: v })} options={[['off', 'オフ'], ['spatial', '空間'], ['temporal', '空間+時間']]} />
          <Num value={o.aqStrength} onChange={(v) => set({ aqStrength: v })} min={0} max={15} className="w-14" disabled={o.aq === 'off'} />
        </Row>
        <Row label="GOP長">
          <Num value={o.gopLen} onChange={(v) => set({ gopLen: v })} min={0} />
          <Hint>0で自動</Hint>
        </Row>
      </FieldGroup>
      <FieldGroup className="col-span-2">
        <Row label="追加オプション">
          <Input className="font-mono" value={o.extra} placeholder="NVEncCに渡す追加の引数" onChange={(e) => set({ extra: e.target.value })} />
        </Row>
      </FieldGroup>
    </div>
  )
}

export function AudioTab({ o, set, src }: TabProps) {
  const tracks = src?.audio ?? []
  const upd = (i: number, p: Partial<Options['audio'][number]>) => set({ audio: o.audio.map((t, k) => (k === i ? { ...t, ...p } : t)) })
  const addTrack = (n: number) => ({ track: n, codec: 'aac', bitrate: 160, layout: 'stereo', samplerate: 0 })
  const label = (n: number) => {
    const t = tracks.find((x) => x.index === n)
    if (!t) return `トラック ${n}`
    return [`${n}`, t.language, t.codec, channelLabel(t.channels), t.title].filter(Boolean).join(' · ')
  }
  const nums = src ? (tracks.length ? tracks.map((t) => t.index) : [1]) : [1, 2, 3, 4, 5, 6, 7, 8]
  const tracksOpts: [string, string][] = nums.map((n) => [String(n), label(n)])
  const used = new Set(o.audio.map((t) => t.track))
  const next = tracksOpts.map(([v]) => Number(v)).find((n) => !used.has(n))
  return (
    <div className="flex max-w-4xl flex-col gap-3">
      {o.audio.length === 0 ? (
        <p className="text-muted-foreground">音声トラックは出力されません。</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>ソース</TableHead><TableHead>コーデック</TableHead><TableHead>ビットレート</TableHead><TableHead>ミックスダウン</TableHead><TableHead>サンプルレート</TableHead><TableHead className="w-8" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {o.audio.map((t, i) => {
              const copy = t.codec === 'copy'
              return (
                <TableRow key={i}>
                  <TableCell><Choice value={String(t.track)} onChange={(v) => upd(i, { track: Number(v) })} options={tracksOpts} className="max-w-56" /></TableCell>
                  <TableCell><Choice value={t.codec} onChange={(v) => upd(i, { codec: v })} options={AUDIO_CODECS} /></TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      <Num value={t.bitrate} onChange={(v) => upd(i, { bitrate: v })} min={0} step={16} className="w-16" disabled={copy || t.codec === 'flac'} />
                      <Hint>kbps</Hint>
                    </div>
                  </TableCell>
                  <TableCell><Choice value={t.layout} onChange={(v) => upd(i, { layout: v })} options={LAYOUTS} disabled={copy} /></TableCell>
                  <TableCell><Choice value={String(t.samplerate)} onChange={(v) => upd(i, { samplerate: Number(v) })} disabled={copy} options={[['0', '自動'], ['44100', '44.1 kHz'], ['48000', '48 kHz']]} /></TableCell>
                  <TableCell>
                    <Button variant="ghost" size="icon" aria-label="削除" onClick={() => set({ audio: o.audio.filter((_, k) => k !== i) })}><Icon name="x" /></Button>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      )}
      <div className="flex gap-2">
        <Button variant="outline" disabled={next === undefined} onClick={() => set({ audio: [...o.audio, addTrack(next ?? 1)] })}>トラックを追加</Button>
        <Button variant="outline" disabled={!tracks.length || tracks.length === o.audio.length} onClick={() => set({ audio: tracks.map((t) => o.audio.find((a) => a.track === t.index) ?? addTrack(t.index)) })}>すべて追加</Button>
        <Button variant="outline" disabled={!o.audio.length} onClick={() => set({ audio: [] })}>すべて削除</Button>
      </div>
    </div>
  )
}

export function SubtitlesTab({ o, set, src }: TabProps) {
  const subs = src?.subs ?? []
  if (!src) return <p className="text-muted-foreground">ソースを開くと字幕トラックが表示されます。</p>
  if (!subs.length) return <p className="text-muted-foreground">字幕トラックがありません。</p>
  const toggle = (n: number) => set({ subCopy: o.subCopy.includes(n) ? o.subCopy.filter((x) => x !== n) : [...o.subCopy, n].sort() })
  return (
    <div className="flex max-w-3xl flex-col gap-3">
      <Table>
        <TableHeader>
          <TableRow><TableHead>ソース</TableHead><TableHead className="w-20">コピー</TableHead><TableHead className="w-20">焼き込み</TableHead></TableRow>
        </TableHeader>
        <TableBody>
          <RadioGroup value={String(o.subBurn)} onValueChange={(v) => set({ subBurn: Number(v) })} className="contents">
            {subs.map((s) => (
              <TableRow key={s.index}>
                <TableCell>{[s.index, s.language, s.codec, s.title].filter(Boolean).join(' · ')}</TableCell>
                <TableCell><Checkbox checked={o.subCopy.includes(s.index)} onCheckedChange={() => toggle(s.index)} aria-label="コピー" /></TableCell>
                <TableCell><RadioGroupItem value={String(s.index)} aria-label="焼き込み" /></TableCell>
              </TableRow>
            ))}
          </RadioGroup>
        </TableBody>
      </Table>
      <div className="flex items-center gap-3">
        <Button variant="outline" disabled={o.subBurn === 0} onClick={() => set({ subBurn: 0 })}>焼き込みを解除</Button>
        <Hint>焼き込みは映像に字幕を直接描画します。MP4では画像字幕のコピーができません。</Hint>
      </div>
    </div>
  )
}
