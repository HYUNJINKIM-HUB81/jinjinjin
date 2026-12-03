/** Numeric and text formatting shared by every panel. */

export function formatUnits(value: bigint, decimals: number, maxFractionDigits = 6): string {
  const negative = value < 0n
  const abs = negative ? -value : value
  const base = 10n ** BigInt(decimals)
  const whole = abs / base
  let fraction = (abs % base).toString().padStart(decimals, '0')
  fraction = fraction.slice(0, maxFractionDigits).replace(/0+$/, '')
  const wholeText = whole.toLocaleString('en-US')
  const sign = negative ? '-' : ''
  return fraction ? `${sign}${wholeText}.${fraction}` : `${sign}${wholeText}`
}

export function compact(value: bigint, decimals: number): string {
  const asNumber = Number(value) / 10 ** decimals
  if (!Number.isFinite(asNumber)) return formatUnits(value, decimals, 2)
  if (asNumber >= 1_000_000) return `${(asNumber / 1_000_000).toFixed(2)}M`
  if (asNumber >= 1_000) return `${(asNumber / 1_000).toFixed(2)}K`
  if (asNumber >= 1) return asNumber.toFixed(2)
  if (asNumber === 0) return '0'
  return asNumber.toPrecision(4)
}

export function shortAddress(address?: string | null): string {
  if (!address) return '—'
  return `${address.slice(0, 6)}…${address.slice(-4)}`
}

export function timeAgo(unixSeconds?: number): string {
  if (!unixSeconds) return '—'
  const seconds = Math.max(0, Math.floor(Date.now() / 1000) - unixSeconds)
  if (seconds < 60) return `${seconds}s ago`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`
  return `${Math.floor(seconds / 86_400)}d ago`
}

export function percent(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return '—'
  return `${value.toFixed(digits)}%`
}

export function bpsToPercent(bps: number, digits = 2): string {
  return `${(bps / 100).toFixed(digits)}%`
}

export const STATUS_LABELS: Record<number, string> = {
  0: 'Not started',
  1: 'Trading',
  2: 'Ready to migrate',
  3: 'Migrated',
}

export function statusLabel(status: number): string {
  return STATUS_LABELS[status] ?? `Status ${status}`
}
