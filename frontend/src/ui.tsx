import React from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Add01Icon, ArrowDown01Icon, Cancel01Icon, ComputerTerminal01Icon, Delete02Icon, Download04Icon, FloppyDiskIcon,
  Folder01Icon, FolderOpenIcon, PinIcon, LeftToRightListBulletIcon, PlayIcon, RefreshIcon, Settings02Icon, StopIcon,
} from '@hugeicons/core-free-icons'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { cn } from '@/lib/utils'

const ICONS = {
  open: FolderOpenIcon, plus: Add01Icon, play: PlayIcon, stop: StopIcon, list: LeftToRightListBulletIcon,
  log: ComputerTerminal01Icon, settings: Settings02Icon, download: Download04Icon, trash: Delete02Icon,
  retry: RefreshIcon, pin: PinIcon, x: Cancel01Icon, folder: Folder01Icon, save: FloppyDiskIcon, down: ArrowDown01Icon,
}
export type IconName = keyof typeof ICONS

export function Icon({ name, ...p }: { name: IconName } & Omit<React.ComponentProps<typeof HugeiconsIcon>, 'icon'>) {
  return <HugeiconsIcon icon={ICONS[name]} strokeWidth={2} {...p} />
}

// ラベル付きの設定行
export function Row({ label, children, top }: { label: string; children: React.ReactNode; top?: boolean }) {
  return (
    <Field orientation="horizontal" className={cn('min-h-7 gap-3', top ? 'items-start' : 'items-center')}>
      <FieldLabel className="w-32 flex-none! font-normal text-muted-foreground">{label}</FieldLabel>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{children}</div>
    </Field>
  )
}

type Opt = string | [string, string]

export function Choice({ value, onChange, options, disabled, className }: { value: string; onChange: (v: string) => void; options: Opt[]; disabled?: boolean; className?: string }) {
  const items = options.map((o) => (typeof o === 'string' ? { value: o, label: o || '-' } : { value: o[0], label: o[1] }))
  return (
    <Select items={items} value={value} disabled={disabled} onValueChange={(v) => v !== null && onChange(v as string)}>
      <SelectTrigger className={cn('min-w-28', className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {items.map((i) => (
            <SelectItem key={i.value} value={i.value}>{i.label}</SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

export function Num({ value, onChange, min, max, step, className, disabled }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; className?: string; disabled?: boolean }) {
  return (
    <Input
      type="number" className={cn('w-20', className)} value={Number.isFinite(value) ? value : ''} min={min} max={max} step={step} disabled={disabled}
      onChange={(e) => onChange(e.target.value === '' ? 0 : Number(e.target.value))}
    />
  )
}

export function Check({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <FieldLabel className="w-auto flex-none! items-center gap-2 font-normal">
      <Checkbox checked={checked} disabled={disabled} onCheckedChange={(v) => onChange(v)} />
      {label}
    </FieldLabel>
  )
}

export interface ConfirmState {
  title: string
  body: string
  ok: string
  danger?: boolean
  resolve: (v: boolean) => void
}

export function ConfirmDialog({ c }: { c: ConfirmState }) {
  return (
    <AlertDialog open onOpenChange={(o) => !o && c.resolve(false)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{c.title}</AlertDialogTitle>
          <AlertDialogDescription>{c.body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => c.resolve(false)}>キャンセル</AlertDialogCancel>
          <AlertDialogAction variant={c.danger ? 'destructive' : 'default'} onClick={() => c.resolve(true)}>{c.ok}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
