import { useCallback, useEffect, useRef, useState } from 'react'
import * as api from '../bindings/nvenc-gui/app'
import type { MediaInfo, NVEncStatus } from '../bindings/nvenc-gui/models'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { FFmpegInstall } from './views'
import { fmtTime, parseTime } from './util'

const THUMBS = 16
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export function RangeEditor({ src, start, end, status, onStatus, onApply, onClose }: {
  src: MediaInfo
  start: number
  end: number // 0 = 最後まで
  status: NVEncStatus
  onStatus: () => void
  onApply: (start: number, end: number) => void
  onClose: () => void
}) {
  const dur = src.duration
  const fps = src.fps > 0 ? src.fps : 30
  const frame = 1 / fps
  const ready = !!status.ffmpeg && dur > 0

  const [a, setA] = useState(clamp(start, 0, dur))
  const [b, setB] = useState(end > 0 ? clamp(end, 0, dur) : dur)
  const [head, setHead] = useState(clamp(start, 0, dur))
  const [img, setImg] = useState('')
  const [loading, setLoading] = useState(false)
  const [thumbs, setThumbs] = useState<string[]>([])
  const track = useRef<HTMLDivElement>(null)
  const drag = useRef<'a' | 'b' | 'head' | null>(null)
  const token = useRef(0)

  // プレビュー(連続操作中は最後の位置だけ取得する)
  useEffect(() => {
    if (!ready) return
    const my = ++token.current
    setLoading(true)
    const id = setTimeout(() => {
      api.Frame(src.path, head, 960)
        .then((u) => my === token.current && setImg(u))
        .catch(() => {})
        .finally(() => my === token.current && setLoading(false))
    }, 100)
    return () => clearTimeout(id)
  }, [head, ready, src.path])

  // タイムラインのサムネイル
  useEffect(() => {
    if (!ready) return
    let dead = false
    setThumbs(Array(THUMBS).fill(''))
    for (let i = 0; i < THUMBS; i++) {
      api.Frame(src.path, ((i + 0.5) / THUMBS) * dur, 200)
        .then((u) => !dead && setThumbs((t) => t.map((x, k) => (k === i ? u : x))))
        .catch(() => {})
    }
    return () => { dead = true }
  }, [ready, src.path, dur])

  const timeAt = (clientX: number) => {
    const r = track.current!.getBoundingClientRect()
    return clamp(((clientX - r.left) / r.width) * dur, 0, dur)
  }

  const moveA = (t: number) => { const v = clamp(t, 0, b - frame); setA(v); setHead(v) }
  const moveB = (t: number) => { const v = clamp(t, a + frame, dur); setB(v); setHead(clamp(v - frame, 0, dur)) }

  const onMove = (e: React.PointerEvent) => {
    if (!drag.current) return
    const t = timeAt(e.clientX)
    if (drag.current === 'a') moveA(t)
    else if (drag.current === 'b') moveB(t)
    else setHead(t)
  }
  const onDown = (e: React.PointerEvent) => {
    const kind = (e.target as HTMLElement).dataset.handle as 'a' | 'b' | undefined
    drag.current = kind ?? 'head'
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    onMove(e)
  }
  const onUp = () => { drag.current = null }

  const step = useCallback((d: number) => setHead((h) => clamp(h + d, 0, dur)), [dur])

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return
      const big = e.shiftKey ? 1 : e.ctrlKey ? 10 : frame
      if (e.key === 'ArrowRight') { e.preventDefault(); step(big) }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-big) }
      else if (e.key.toLowerCase() === 'i') moveA(head)
      else if (e.key.toLowerCase() === 'o') moveB(head + frame)
      else if (e.key === 'Home') setHead(0)
      else if (e.key === 'End') setHead(dur)
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  })

  const pct = (t: number) => `${(t / dur) * 100}%`
  const commitText = (set: (t: number) => void) => (e: React.FocusEvent<HTMLInputElement>) => { set(parseTime(e.target.value)) }
  const whole = a <= 0.0005 && b >= dur - 0.0005

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>範囲を指定</DialogTitle>
          <DialogDescription>タイムラインをドラッグして位置を確認し、開始点と終了点を決めます。</DialogDescription>
        </DialogHeader>

        {!ready ? (
          <div className="flex flex-col gap-3 py-4">
            {dur <= 0 && <p className="text-destructive">このソースは再生時間を取得できないため、範囲エディタを使えません。ffprobeを用意してから、もう一度ソースを開いてください。</p>}
            <FFmpegInstall ffmpeg={status.ffmpeg} ffprobe={status.ffprobe} onDone={onStatus} />
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="relative flex h-[340px] items-center justify-center overflow-hidden rounded-md bg-black">
              {img && <img src={img} alt="プレビュー" className="max-h-full max-w-full object-contain" draggable={false} />}
              {loading && <Spinner className="absolute top-2 right-2 text-white/80" />}
              <span className="absolute bottom-2 left-2 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[11px] text-white">{fmtTime(head)}</span>
            </div>

            <div
              ref={track}
              className="relative h-16 touch-none select-none"
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
            >
              <div className="pointer-events-none absolute inset-0 flex overflow-hidden rounded-md border bg-muted">
                {thumbs.map((u, i) => (
                  <div key={i} className="h-full flex-1 overflow-hidden bg-muted">
                    {u && <img src={u} alt="" className="h-full w-full object-cover" draggable={false} />}
                  </div>
                ))}
              </div>
              <div className="pointer-events-none absolute inset-y-0 left-0 rounded-l-md bg-background/70" style={{ width: pct(a) }} />
              <div className="pointer-events-none absolute inset-y-0 right-0 rounded-r-md bg-background/70" style={{ width: `calc(100% - ${pct(b)})` }} />
              <div className="pointer-events-none absolute inset-y-0 border-y-2 border-primary" style={{ left: pct(a), width: `calc(${pct(b)} - ${pct(a)})` }} />
              <div data-handle="a" className="absolute inset-y-0 w-2.5 -translate-x-full cursor-ew-resize rounded-l-sm bg-primary" style={{ left: pct(a) }} />
              <div data-handle="b" className="absolute inset-y-0 w-2.5 cursor-ew-resize rounded-r-sm bg-primary" style={{ left: pct(b) }} />
              <div className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgba(0,0,0,.6)]" style={{ left: pct(head) }} />
            </div>
            <div className="-mt-2 flex justify-between font-mono text-[11px] text-muted-foreground">
              <span>0:00:00</span><span>{fmtTime(dur)}</span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button variant="outline" onClick={() => step(-10)}>-10秒</Button>
              <Button variant="outline" onClick={() => step(-1)}>-1秒</Button>
              <Button variant="outline" onClick={() => step(-frame)}>-1フレーム</Button>
              <Button variant="outline" onClick={() => step(frame)}>+1フレーム</Button>
              <Button variant="outline" onClick={() => step(1)}>+1秒</Button>
              <Button variant="outline" onClick={() => step(10)}>+10秒</Button>
              <span className="flex-1" />
              <Button onClick={() => moveA(head)} title="I">開始点に設定</Button>
              <Button onClick={() => moveB(head + frame)} title="O">終了点に設定</Button>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-muted-foreground">開始
                <Input key={'a' + a} className="w-28 font-mono" defaultValue={fmtTime(a)} onBlur={commitText(moveA)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
              </label>
              <label className="flex items-center gap-2 text-muted-foreground">終了
                <Input key={'b' + b} className="w-28 font-mono" defaultValue={fmtTime(b)} onBlur={commitText((t) => moveB(t))} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
              </label>
              <span>長さ <b className="font-mono">{fmtTime(b - a)}</b></span>
              <span className="text-xs text-muted-foreground">← → : 1フレーム / Shift : 1秒 / Ctrl : 10秒 / I・O : 開始点・終了点</span>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" disabled={!ready || whole} onClick={() => { setA(0); setB(dur); setHead(0) }}>全体に戻す</Button>
          <span className="flex-1" />
          <Button variant="outline" onClick={onClose}>キャンセル</Button>
          <Button disabled={!ready} onClick={() => onApply(a <= 0.0005 ? 0 : a, b >= dur - 0.0005 ? 0 : b)}>適用</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
