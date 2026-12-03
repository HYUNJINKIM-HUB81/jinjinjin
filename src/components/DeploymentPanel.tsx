import type { NetworkState } from '../hooks/useNetwork'
import {
  CHAIN_ID,
  CORE,
  EXPLORER,
  FACTORY,
  RPC_URL,
  SCAN_START_BLOCK,
  WETH,
  deployment,
  explorerAddress,
} from '../lib/chain'
import { Badge, CopyButton, KeyValue } from './ui'

function Addr({ value }: { value: string }) {
  return (
    <span className="addr">
      <a href={explorerAddress(value)} target="_blank" rel="noreferrer" className="mono">
        {value}
      </a>
      <CopyButton value={value} />
    </span>
  )
}

export function DeploymentPanel({ network }: { network: NetworkState }) {
  const live = network.status === 'live'
  const chainOk = network.chainId === CHAIN_ID

  return (
    <section className="panel deploy-panel">
      <div className="panel-head">
        <div>
          <h2>Deployment &amp; on-chain status</h2>
          <p className="panel-sub">
            Read directly from <span className="mono">giwaSepoliaAutoRouteDeployment</span> in
            @ammora-protocol/sdk 0.3.9 — protocol version {deployment.contracts.launch.protocolVersion}, slot{' '}
            <span className="mono">{deployment.slot}</span>.
          </p>
        </div>
        <Badge tone={live ? (chainOk ? 'good' : 'bad') : 'warn'}>
          {live ? (chainOk ? 'RPC live' : 'wrong chain') : network.status === 'down' ? 'RPC down' : 'checking'}
        </Badge>
      </div>

      <div className="deploy-grid">
        <div className="deploy-col">
          <KeyValue label="Network">
            {deployment.chain.name} <span className="muted">· testnet</span>
          </KeyValue>
          <KeyValue label="Chain ID">
            <span className="mono">{CHAIN_ID}</span> <span className="muted">(0x{CHAIN_ID.toString(16)})</span>
          </KeyValue>
          <KeyValue label="RPC">
            <span className="addr">
              <a href={RPC_URL} target="_blank" rel="noreferrer" className="mono">
                {RPC_URL}
              </a>
              <CopyButton value={RPC_URL} />
            </span>
          </KeyValue>
          <KeyValue label="Explorer">
            <a href={EXPLORER} target="_blank" rel="noreferrer" className="mono">
              {EXPLORER.replace('https://', '')}
            </a>
          </KeyValue>
          <KeyValue label="Launch factory (V4)">
            <Addr value={FACTORY} />
          </KeyValue>
          <KeyValue label="Config registry">
            <Addr value={CORE.configRegistry} />
          </KeyValue>
        </div>
        <div className="deploy-col">
          <KeyValue label="Fee policy">
            <Addr value={CORE.feePolicy} />
          </KeyValue>
          <KeyValue label="Graduation adapter">
            <Addr value={CORE.graduationAdapter} />
          </KeyValue>
          <KeyValue label="First-buy executor">
            <Addr value={deployment.contracts.launch.firstBuyExecutor} />
          </KeyValue>
          <KeyValue label="Native router">
            <Addr value={deployment.contracts.routers.native} />
          </KeyValue>
          <KeyValue label="Wrapped native (quote)">
            <Addr value={WETH} />
          </KeyValue>
          <KeyValue label="Discovery start block">
            <span className="mono">{SCAN_START_BLOCK.toLocaleString('en-US')}</span>
          </KeyValue>
        </div>
      </div>

      <div className="status-strip">
        <div className="status-item">
          <span className="status-k">eth_chainId</span>
          <span className={`status-v mono ${chainOk ? 'ok' : 'bad'}`}>
            {network.chainId ?? '—'}
            {chainOk ? ' ✓' : ''}
          </span>
        </div>
        <div className="status-item">
          <span className="status-k">head block</span>
          <span className="status-v mono">{network.blockNumber?.toLocaleString('en-US') ?? '—'}</span>
        </div>
        <div className="status-item">
          <span className="status-k">round-trip</span>
          <span className="status-v mono">{network.latencyMs !== undefined ? `${network.latencyMs} ms` : '—'}</span>
        </div>
        <div className="status-item">
          <span className="status-k">factory bytecode</span>
          <span className={`status-v mono ${network.factoryCode ? 'ok' : network.factoryCode === false ? 'bad' : ''}`}>
            {network.factoryCode === undefined ? '—' : network.factoryCode ? 'deployed ✓' : 'missing ✕'}
          </span>
        </div>
        <div className="status-item">
          <span className="status-k">updated</span>
          <span className="status-v mono">
            {network.updatedAt ? new Date(network.updatedAt).toLocaleTimeString('en-GB') : '—'}
          </span>
        </div>
      </div>
      {network.error ? <p className="inline-error">{network.error}</p> : null}
    </section>
  )
}
