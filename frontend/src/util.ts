import type { Options, MediaInfo } from '../bindings/nvenc-gui/models'

export const fmtDur = (sec: number) => {
  if (!isFinite(sec) || sec < 0) sec = 0
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = Math.floor(sec % 60)
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export const fmtSize = (b: number) => {
  if (b >= 1 << 30) return (b / (1 << 30)).toFixed(2) + ' GB'
  if (b >= 1 << 20) return (b / (1 << 20)).toFixed(1) + ' MB'
  return Math.round(b / 1024) + ' KB'
}

// "1:23:45.5" / "83" -> seconds. 空文字は0
export const parseTime = (s: string) => {
  const parts = s.trim().split(':').map(Number)
  if (!s.trim() || parts.some(isNaN)) return 0
  return parts.reduce((acc, v) => acc * 60 + v, 0)
}

export const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p

export const CODEC_LABEL: Record<string, string> = { h264: 'H.264', hevc: 'H.265 (HEVC)', av1: 'AV1' }

export const PROFILES: Record<string, string[]> = {
  h264: ['', 'baseline', 'main', 'high', 'high444'],
  hevc: ['', 'main', 'main10', 'main444'],
  av1: ['', 'main', 'high'],
}

export const LEVELS: Record<string, string[]> = {
  h264: ['', '3', '3.1', '4', '4.1', '4.2', '5', '5.1', '5.2', '6', '6.1', '6.2'],
  hevc: ['', '3', '3.1', '4', '4.1', '5', '5.1', '5.2', '6', '6.1', '6.2'],
  av1: ['', '4.0', '4.1', '5.0', '5.1', '5.2', '6.0', '6.1', '6.2'],
}

export const AUDIO_CODECS: [string, string][] = [
  ['copy', 'パススルー'],
  ['aac', 'AAC'],
  ['ac3', 'AC3'],
  ['eac3', 'E-AC3'],
  ['libopus', 'Opus'],
  ['flac', 'FLAC'],
  ['libmp3lame', 'MP3'],
]

export const LAYOUTS: [string, string][] = [
  ['', 'ソースと同じ'],
  ['mono', 'モノラル'],
  ['stereo', 'ステレオ'],
  ['5.1', '5.1ch'],
]

export const channelLabel = (n: number) =>
  ({ 1: 'モノラル', 2: 'ステレオ', 6: '5.1ch', 8: '7.1ch' } as Record<number, string>)[n] ?? (n ? `${n}ch` : '')

export const summarize = (o: Options) => {
  const rc =
    o.rateControl === 'quality' ? `品質 ${o.quality}` :
    o.rateControl === 'cqp' ? `QP ${o.quality}` :
    `${o.rateControl.toUpperCase()} ${o.bitrate}kbps`
  const res = o.width > 0 ? `${o.width}x${o.height}` : ''
  return [o.container.toUpperCase(), CODEC_LABEL[o.codec] + (o.bitDepth === 10 ? ' 10bit' : ''), o.preset, rc, res].filter(Boolean).join(' / ')
}

export const cropped = (m: MediaInfo, o: Options) => ({
  w: Math.max(2, m.width - o.cropLeft - o.cropRight),
  h: Math.max(2, m.height - o.cropTop - o.cropBottom),
})

export const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

// h:mm:ss.mmm
export const fmtTime = (sec: number) => {
  sec = Math.max(0, sec)
  const ms = Math.round(sec * 1000)
  const h = Math.floor(ms / 3600000)
  const m = Math.floor((ms % 3600000) / 60000)
  const s = Math.floor((ms % 60000) / 1000)
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`
}
