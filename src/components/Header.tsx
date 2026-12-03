import type { NetworkState } from '../hooks/useNetwork'
import type { Wallet } from '../hooks/useWallet'
import { CHAIN_ID } from '../lib/chain'
import { shortAddress } from '../lib/format'
import { Spinner } from './ui'

export function Header({ network, wallet }: { network: NetworkState; wallet: Wallet }) {
  const live = network.status === 'live'
  const wrongChain = wallet.status === 'connected' && wallet.chainId !== undefined && wallet.chainId !== CHAIN_ID

  return (
    <header className="header">
      <div className="header-inner">
        <div className="brand">
          <span className="brand-mark">j</span>
          <span className="brand-text">
            <span className="brand-name">jinjinjin</span>
            <span className="brand-sub">launchpad · exchange</span>
          </span>
        </div>

        <div className="header-right">
          <div className={`net-pill ${live ? 'is-live' : network.status === 'down' ? 'is-down' : ''}`}>
            <span className="pulse" aria-hidden />
            <span className="net-pill-main">
              {network.status === 'checking' && 'connecting…'}
              {network.status === 'down' && 'RPC unreachable'}
              {live && `GIWA Sepolia · ${CHAIN_ID}`}
            </span>
            {live && network.blockNumber !== undefined ? (
              <span className="net-pill-sub mono">#{network.blockNumber.toLocaleString('en-US')}</span>
            ) : null}
          </div>

          {wrongChain ? (
            <button
              type="button"
              className="btn btn-warn"
              onClick={() => void wallet.ensureChain().catch(() => undefined)}
            >
              Switch to {CHAIN_ID}
            </button>
          ) : null}

          {wallet.status === 'connected' && wallet.address ? (
            <button type="button" className="btn btn-wallet is-on" onClick={wallet.disconnect} title="Disconnect wallet">
              <span className="dot dot-good" aria-hidden />
              <span className="mono">{shortAddress(wallet.address)}</span>
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-wallet"
              onClick={() => void wallet.connect()}
              disabled={wallet.status === 'connecting'}
            >
              {wallet.status === 'connecting' ? <Spinner small /> : null}
              {wallet.hasProvider ? 'Connect wallet' : 'Install a wallet'}
            </button>
          )}
        </div>
      </div>
      {wallet.error ? <div className="header-error">{wallet.error}</div> : null}
    </header>
  )
}
