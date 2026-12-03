import { useState, type ReactNode } from 'react'

export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode
  tone?: 'neutral' | 'good' | 'warn' | 'bad' | 'accent'
}) {
  return <span className={`badge badge-${tone}`}>{children}</span>
}

export function CopyButton({ value, label }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className="copy"
      title={`Copy ${label ?? value}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1200)
        } catch {
          setCopied(false)
        }
      }}
    >
      {copied ? 'copied' : 'copy'}
    </button>
  )
}

export function Spinner({ small }: { small?: boolean }) {
  return <span className={small ? 'spinner spinner-sm' : 'spinner'} aria-hidden />
}

export function Field({
  label,
  hint,
  children,
  suffix,
}: {
  label: string
  hint?: ReactNode
  children: ReactNode
  suffix?: ReactNode
}) {
  return (
    <label className="field">
      <span className="field-label">
        {label}
        {hint ? <span className="field-hint">{hint}</span> : null}
      </span>
      <span className="field-control">
        {children}
        {suffix ? <span className="field-suffix">{suffix}</span> : null}
      </span>
    </label>
  )
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {sub ? <span className="stat-sub">{sub}</span> : null}
    </div>
  )
}

export function Progress({ value }: { value: number }) {
  const clamped = Math.max(0, Math.min(100, value))
  return (
    <div className="progress" role="progressbar" aria-valuenow={Math.round(clamped)} aria-valuemin={0} aria-valuemax={100}>
      <div className="progress-fill" style={{ width: `${clamped}%` }} />
    </div>
  )
}

export function Note({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'warn' | 'bad' | 'good'
  title?: string
  children: ReactNode
}) {
  return (
    <div className={`note note-${tone}`}>
      {title ? <strong>{title}</strong> : null}
      <div>{children}</div>
    </div>
  )
}

export function KeyValue({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kv">
      <span className="kv-label">{label}</span>
      <span className="kv-value">{children}</span>
    </div>
  )
}

export function Monogram({ seed, label }: { seed: string; label: string }) {
  let hash = 0
  for (let i = 2; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) % 360
  const hue = hash
  return (
    <span
      className="monogram"
      style={{
        background: `linear-gradient(145deg, hsl(${hue} 70% 26%), hsl(${(hue + 48) % 360} 65% 16%))`,
      }}
      aria-hidden
    >
      {label.slice(0, 2).toUpperCase()}
    </span>
  )
}
