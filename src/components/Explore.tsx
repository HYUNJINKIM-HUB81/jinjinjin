import { useMemo, useState } from 'react'
import type { Launch } from '../lib/ammora'
import { explorerAddress } from '../lib/chain'
import { shortAddress, timeAgo } from '../lib/format'
import { Badge, CopyButton, Monogram, Spinner } from './ui'

export type ScanMeta = {
  to?: bigint
  from?: bigint
  done: boolean
}

type Props = {
  launches: Launch[]
  timestamps: Record<string, number>
  loading: boolean
  loadingOlder: boolean
  scanMeta: ScanMeta
  error?: string
  onRefresh: () => void
  onLoadOlder: () => void
  onSelect: (launch: Launch) => void
}

export function Explore({
  launches,
  timestamps,
  loading,
  loadingOlder,
  scanMeta,
  error,
  onRefresh,
  onLoadOlder,
  onSelect,
}: Props) {
  const [query, setQuery] = useState('')

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase()
    if (!term) return launches
    return launches.filter((launch) =>
      [launch.name, launch.symbol, launch.token, launch.curve, launch.creator, launch.configId.toString()]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(term)),
    )
  }, [launches, query])

  const configCount = useMemo(
    () => new Set(launches.map((launch) => launch.configId.toString())).size,
    [launches],
  )

  return (
    <section className="explore">
      <div className="explore-head">
        <div>
          <h2>Explore launches</h2>
          <p className="panel-sub">
            Every card is a real <span className="mono">LaunchCreated</span> log from the V4 factory, read from{' '}
            <span className="mono">sepolia-rpc.giwa.io</span> in 10,000-block chunks.
          </p>
        </div>
        <div className="explore-actions">
          <div className="search">
            <span className="search-icon" aria-hidden>
              ⌕
            </span>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search name, symbol, address or config"
              aria-label="Search launches"
            />
            {query ? (
              <button type="button" className="search-clear" onClick={() => setQuery('')} aria-label="Clear search">
                ×
              </button>
            ) : null}
          </div>
          <button type="button" className="btn btn-ghost" onClick={onRefresh} disabled={loading}>
            {loading ? <Spinner small /> : '↻'} Refresh
          </button>
        </div>
      </div>

      <div className="explore-stats">
        <span>
          <strong>{launches.length}</strong> launches scanned
        </span>
        <span>
          <strong>{configCount}</strong> configs in use
        </span>
        <span className="mono">
          blocks {scanMeta.from !== undefined ? scanMeta.from.toLocaleString('en-US') : '—'} →{' '}
          {scanMeta.to !== undefined ? scanMeta.to.toLocaleString('en-US') : '—'}
        </span>
        <span className="explore-stats-right">
          {filtered.length !== launches.length ? `${filtered.length} shown` : null}
        </span>
      </div>

      {error ? (
        <div className="note note-bad">
          <strong>Could not read launches</strong>
          <div>{error}</div>
        </div>
      ) : null}

      {loading && launches.length === 0 ? (
        <div className="card-grid">
          {Array.from({ length: 6 }).map((_, index) => (
            <div className="launch-card skeleton" key={index}>
              <div className="sk-row">
                <span className="sk sk-avatar" />
                <span className="sk sk-line" />
              </div>
              <span className="sk sk-block" />
              <span className="sk sk-block short" />
            </div>
          ))}
        </div>
      ) : null}

      {!loading && filtered.length === 0 && !error ? (
        <div className="empty">
          <p>{launches.length === 0 ? 'No launches found in the scanned range.' : 'No launch matches that search.'}</p>
          {launches.length === 0 ? (
            <button type="button" className="btn btn-ghost" onClick={onLoadOlder} disabled={loadingOlder}>
              Scan deeper into history
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="card-grid">
        {filtered.map((launch) => {
          const stamp = timestamps[launch.blockNumber.toString()]
          return (
            <article className="launch-card" key={launch.curve}>
              <div className="launch-top">
                <Monogram seed={launch.token} label={launch.symbol ?? launch.name ?? launch.token.slice(2, 4)} />
                <div className="launch-title">
                  <h3 title={launch.name ?? launch.token}>{launch.name ?? shortAddress(launch.token)}</h3>
                  <span className="launch-symbol mono">{launch.symbol ?? '—'}</span>
                </div>
                <Badge tone="neutral">cfg #{launch.configId.toString()}</Badge>
              </div>

              <div className="launch-meta">
                <span className="mono" title={launch.token}>
                  token {shortAddress(launch.token)}
                </span>
                <CopyButton value={launch.token} label="token address" />
              </div>
              <div className="launch-meta">
                <span className="mono">creator {shortAddress(launch.creator)}</span>
                <a
                  className="mini-link"
                  href={explorerAddress(launch.token)}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(event) => event.stopPropagation()}
                >
                  explorer ↗
                </a>
              </div>

              <div className="launch-foot">
                <span className="mono dim">
                  #{launch.blockNumber.toLocaleString('en-US')}
                  {stamp ? ` · ${timeAgo(stamp)}` : ''}
                </span>
                <button type="button" className="btn btn-mini" onClick={() => onSelect(launch)}>
                  Trade →
                </button>
              </div>
            </article>
          )
        })}
      </div>

      <div className="load-more">
        {scanMeta.done ? (
          <span className="dim">Reached the deployment start block — full history scanned.</span>
        ) : (
          <button type="button" className="btn btn-ghost" onClick={onLoadOlder} disabled={loadingOlder}>
            {loadingOlder ? <Spinner small /> : null} Load older launches
          </button>
        )}
      </div>
    </section>
  )
}
