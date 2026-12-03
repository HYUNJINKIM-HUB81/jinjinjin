import { useCallback, useEffect, useMemo, useState } from 'react'
import { DeploymentPanel } from './components/DeploymentPanel'
import { Explore, type ScanMeta } from './components/Explore'
import { Header } from './components/Header'
import { LaunchTab } from './components/LaunchTab'
import { Trade } from './components/Trade'
import { useNetwork } from './hooks/useNetwork'
import { useWallet } from './hooks/useWallet'
import { hydrateTokenMeta, loadTimestamps, scanLaunches, type Launch } from './lib/ammora'
import { deployment, publicClient } from './lib/chain'

type Tab = 'explore' | 'trade' | 'launch'

const TABS: Array<{ id: Tab; label: string; hint: string }> = [
  { id: 'explore', label: 'Explore', hint: 'discover launches' },
  { id: 'trade', label: 'Trade', hint: 'bonding curve' },
  { id: 'launch', label: 'Launch', hint: 'create a token' },
]

export default function App() {
  const wallet = useWallet()
  const network = useNetwork()
  const [tab, setTab] = useState<Tab>('explore')
  const [launches, setLaunches] = useState<Launch[]>([])
  const [timestamps, setTimestamps] = useState<Record<string, number>>({})
  const [cursor, setCursor] = useState<bigint | undefined>()
  const [scanMeta, setScanMeta] = useState<ScanMeta>({ done: false })
  const [loading, setLoading] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [error, setError] = useState<string>()
  const [selected, setSelected] = useState<Launch>()

  const mergeTimestamps = useCallback(async (incoming: Launch[]) => {
    const map = await loadTimestamps(incoming.map((launch) => launch.blockNumber))
    setTimestamps((prev) => ({ ...prev, ...map }))
  }, [])

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(undefined)
    try {
      const latest = await publicClient.getBlockNumber()
      const page = await scanLaunches({ latest, maxChunks: 12, target: 120 })
      const hydrated = await hydrateTokenMeta(page.launches)
      setLaunches(hydrated)
      setCursor(page.cursor === 0n ? 0n : page.cursor)
      setScanMeta({ to: page.scannedTo, from: page.scannedFrom, done: page.cursor === 0n })
      await mergeTimestamps(page.launches)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message.split('\n')[0] : 'Could not read LaunchCreated logs.')
    } finally {
      setLoading(false)
    }
  }, [mergeTimestamps])

  const loadOlder = useCallback(async () => {
    if (loadingOlder || !cursor || cursor === 0n) return
    setLoadingOlder(true)
    setError(undefined)
    try {
      const page = await scanLaunches({ from: cursor, latest: cursor, maxChunks: 12, target: 120 })
      const hydrated = await hydrateTokenMeta(page.launches)
      setLaunches((prev) => {
        const seen = new Set(prev.map((launch) => launch.curve.toLowerCase()))
        return [...prev, ...hydrated.filter((launch) => !seen.has(launch.curve.toLowerCase()))]
      })
      setCursor(page.cursor === 0n ? 0n : page.cursor)
      setScanMeta((prev) => ({ to: prev.to, from: page.scannedFrom, done: page.cursor === 0n }))
      await mergeTimestamps(page.launches)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message.split('\n')[0] : 'Could not scan deeper history.')
    } finally {
      setLoadingOlder(false)
    }
  }, [cursor, loadingOlder, mergeTimestamps])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const openLaunch = useCallback((launch: Launch) => {
    setSelected(launch)
    setTab('trade')
  }, [])

  const openNewToken = useCallback(
    (launch: Launch) => {
      setLaunches((prev) => [launch, ...prev.filter((item) => item.curve.toLowerCase() !== launch.curve.toLowerCase())])
      void mergeTimestamps([launch])
      openLaunch(launch)
    },
    [mergeTimestamps, openLaunch],
  )

  const stats = useMemo(
    () => ({
      launches: launches.length,
      configs: new Set(launches.map((launch) => launch.configId.toString())).size,
    }),
    [launches],
  )

  return (
    <div className="app">
      <div className="bg-orbs" aria-hidden />
      <Header network={network} wallet={wallet} />

      <main className="main">
        <section className="hero">
          <div className="hero-copy">
            <span className="eyebrow">
              <span className="eyebrow-dot" aria-hidden /> Ammora Season 2 · Builder Mission
            </span>
            <h1>
              Launch, trade and graduate
              <br />
              on the <span className="grad">bonding curve</span>.
            </h1>
            <p>
              jinjinjin is a launchpad and exchange for Ammora V4 on GIWA Sepolia. Discovery reads real{' '}
              <span className="mono">LaunchCreated</span> logs, quotes come from the live curve, and every swap and
              launch is signed by your own wallet.
            </p>
            <div className="hero-actions">
              <button type="button" className="btn btn-primary" onClick={() => setTab('explore')}>
                Explore launches
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setTab('launch')}>
                Create a token
              </button>
            </div>
          </div>
          <div className="hero-side">
            <div className="hero-stat">
              <span className="hero-stat-label">launches scanned</span>
              <span className="hero-stat-value mono">{stats.launches}</span>
            </div>
            <div className="hero-stat">
              <span className="hero-stat-label">configs in use</span>
              <span className="hero-stat-value mono">{stats.configs}</span>
            </div>
            <div className="hero-stat">
              <span className="hero-stat-label">head block</span>
              <span className="hero-stat-value mono">
                {network.blockNumber !== undefined ? network.blockNumber.toLocaleString('en-US') : '—'}
              </span>
            </div>
            <div className="hero-stat">
              <span className="hero-stat-label">protocol</span>
              <span className="hero-stat-value mono">V{deployment.contracts.launch.protocolVersion} · 0.3.9</span>
            </div>
          </div>
        </section>

        <DeploymentPanel network={network} />

        <nav className="tabs" aria-label="Sections">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`tab ${tab === item.id ? 'is-on' : ''}`}
              onClick={() => setTab(item.id)}
            >
              <span className="tab-label">{item.label}</span>
              <span className="tab-hint">{item.hint}</span>
            </button>
          ))}
        </nav>

        {tab === 'explore' ? (
          <Explore
            launches={launches}
            timestamps={timestamps}
            loading={loading}
            loadingOlder={loadingOlder}
            scanMeta={scanMeta}
            error={error}
            onRefresh={() => void refresh()}
            onLoadOlder={() => void loadOlder()}
            onSelect={openLaunch}
          />
        ) : null}

        {tab === 'trade' ? (
          <Trade launches={launches} selected={selected} onSelect={openLaunch} wallet={wallet} />
        ) : null}

        {tab === 'launch' ? <LaunchTab launches={launches} wallet={wallet} onOpenToken={openNewToken} /> : null}
      </main>

      <footer className="footer">
        <div className="footer-inner">
          <span className="footer-brand">
            <span className="brand-mark small">j</span> jinjinjin
          </span>
          <span className="testnet-note">GIWA Sepolia Testnet Only · Built with @ammora-protocol/sdk 0.3.9</span>
          <span className="dim small">
            Testnet tokens and ETH have no value. Contract addresses come from{' '}
            <span className="mono">giwaSepoliaAutoRouteDeployment</span>.
          </span>
        </div>
      </footer>
    </div>
  )
}
