import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AmmoraV4ConfigSnapshot, AmmoraV4LaunchReceipt } from '@ammora-protocol/sdk'
import { parseAmmoraV4LaunchCreatedReceipt } from '@ammora-protocol/sdk'
import type { Hex } from 'viem'
import type { Launch } from '../lib/ammora'
import {
  buildLaunchTransaction,
  buildMetadataURI,
  predictLaunch,
  readConfig,
  nextConfigId as readNextConfigId,
} from '../lib/ammora'
import { CHAIN_ID, EXPLORER, FACTORY, explorerAddress, explorerTx, publicClient } from '../lib/chain'
import { getWalletClient, type Wallet } from '../hooks/useWallet'
import { bpsToPercent, formatUnits, shortAddress } from '../lib/format'
import { Badge, CopyButton, KeyValue, Note, Spinner } from './ui'

type Step = 'idle' | 'reviewing' | 'ready' | 'creating' | 'confirming' | 'done' | 'error'

export function LaunchTab({
  launches,
  wallet,
  onOpenToken,
}: {
  launches: Launch[]
  wallet: Wallet
  onOpenToken: (launch: Launch) => void
}) {
  const [name, setName] = useState('')
  const [symbol, setSymbol] = useState('')
  const [description, setDescription] = useState('')
  const [metadataOverride, setMetadataOverride] = useState('')
  const [configIdText, setConfigIdText] = useState('1')
  const [config, setConfig] = useState<AmmoraV4ConfigSnapshot>()
  const [configError, setConfigError] = useState<string>()
  const [loadingConfig, setLoadingConfig] = useState(false)
  const [registryHead, setRegistryHead] = useState<bigint>()
  const [review, setReview] = useState<{
    data: Hex
    value: bigint
    predicted?: { token: string; curve: string; asOfBlock: bigint }
    simulated: boolean
  }>()
  const [step, setStep] = useState<Step>('idle')
  const [hash, setHash] = useState<Hex>()
  const [created, setCreated] = useState<AmmoraV4LaunchReceipt>()
  const [error, setError] = useState<string>()

  const configSuggestions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const launch of launches) {
      const key = launch.configId.toString()
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)
  }, [launches])

  useEffect(() => {
    void readNextConfigId()
      .then((value) => setRegistryHead(value))
      .catch(() => setRegistryHead(undefined))
  }, [])

  useEffect(() => {
    const id = configIdText.trim()
    if (!/^\d+$/.test(id)) {
      setConfig(undefined)
      setConfigError('Config ID must be a positive integer.')
      return
    }
    let live = true
    setLoadingConfig(true)
    setConfigError(undefined)
    setReview(undefined)
    setStep('idle')
    const timer = window.setTimeout(() => {
      void readConfig(BigInt(id))
        .then((snapshot) => {
          if (!live) return
          setConfig(snapshot)
        })
        .catch((cause) => {
          if (!live) return
          setConfig(undefined)
          setConfigError(cause instanceof Error ? cause.message.split('\n')[0] : 'Config read failed.')
        })
        .finally(() => live && setLoadingConfig(false))
    }, 300)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [configIdText])

  const metadataURI = useMemo(
    () => (metadataOverride.trim() ? metadataOverride.trim() : buildMetadataURI(name.trim(), symbol.trim(), description.trim())),
    [description, metadataOverride, name, symbol],
  )

  const validForm = name.trim().length >= 2 && symbol.trim().length >= 2 && symbol.trim().length <= 12

  const buildReview = useCallback(async () => {
    if (!config || !validForm) return
    setError(undefined)
    setStep('reviewing')
    try {
      if (!config.enabled) throw new Error(`Config #${config.configId} is disabled in the registry — pick another.`)
      const transaction = buildLaunchTransaction({
        name: name.trim(),
        symbol: symbol.trim().toUpperCase(),
        metadataURI,
        tokenDecimals: config.config.tokenDecimals,
        configId: config.configId,
        poolCreationFee: config.config.poolCreationFee,
      })
      let predicted: { token: string; curve: string; asOfBlock: bigint } | undefined
      let simulated = false
      if (wallet.address) {
        const prediction = await predictLaunch({
          creator: wallet.address,
          configId: config.configId,
          metadataURI,
        })
        predicted = { token: prediction.token, curve: prediction.curve, asOfBlock: prediction.asOfBlock }
        await publicClient.call({
          account: wallet.address,
          to: FACTORY,
          data: transaction.data,
          value: transaction.value,
        })
        simulated = true
      }
      setReview({ data: transaction.data, value: transaction.value, predicted, simulated })
      setStep('ready')
    } catch (cause) {
      setReview(undefined)
      setStep('error')
      setError(cause instanceof Error ? cause.message.split('\n')[0] : 'Could not prepare this launch.')
    }
  }, [config, metadataURI, name, symbol, validForm, wallet.address])

  const create = async () => {
    if (!review || !config) return
    if (!wallet.address) {
      await wallet.connect()
      return
    }
    if (wallet.chainId !== undefined && wallet.chainId !== CHAIN_ID) {
      await wallet.ensureChain().catch(() => undefined)
    }
    setError(undefined)
    setStep('creating')
    try {
      const client = getWalletClient(wallet.address)
      const txHash = await client.sendTransaction({
        account: wallet.address,
        chain: client.chain,
        to: FACTORY,
        data: review.data,
        value: review.value,
      })
      setHash(txHash)
      setStep('confirming')
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash })
      if (receipt.status !== 'success') throw new Error('The launch transaction reverted.')
      const parsed = parseAmmoraV4LaunchCreatedReceipt(receipt, FACTORY)
      setCreated(parsed)
      setStep('done')
    } catch (cause) {
      setStep('error')
      setError(cause instanceof Error ? cause.message.split('\n')[0] : 'Launch failed.')
    }
  }

  const openCreated = () => {
    if (!created) return
    const launch: Launch = {
      token: created.token,
      curve: created.curve,
      creator: created.creator,
      configId: created.configId,
      configHash: created.configHash,
      protocolVersion: created.protocolVersion,
      metadataURI: created.metadataURI,
      blockNumber: created.receiptBlockNumber,
      transactionHash: hash ?? '0x',
      logIndex: 0,
      name: name.trim(),
      symbol: symbol.trim().toUpperCase(),
      description: description.trim(),
    }
    onOpenToken(launch)
  }

  const busy = step === 'reviewing' || step === 'creating' || step === 'confirming'

  return (
    <section className="launch-tab">
      <div className="panel launch-form">
        <div className="panel-head">
          <div>
            <h2>Launch a token</h2>
            <p className="panel-sub">
              Builds a real V4 launch with <span className="mono">buildCreateAmmoraV4Launch</span> from a registered
              Config, signs it in your wallet and sends it to the factory.
            </p>
          </div>
          <Badge tone="neutral">V4 · {FACTORY.slice(0, 6)}…</Badge>
        </div>

        <div className="form-grid">
          <label className="field">
            <span className="field-label">Token name</span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Jinjinjin Test Token"
              maxLength={48}
            />
          </label>
          <label className="field">
            <span className="field-label">Symbol</span>
            <input
              value={symbol}
              onChange={(event) => setSymbol(event.target.value.toUpperCase())}
              placeholder="JJJ"
              maxLength={12}
            />
          </label>
        </div>

        <label className="field">
          <span className="field-label">
            Description <span className="field-hint">stored in the on-chain metadata URI</span>
          </span>
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="A testnet launch created with the Ammora SDK."
            rows={2}
          />
        </label>

        <label className="field">
          <span className="field-label">
            Metadata URI <span className="field-hint">leave empty to embed the inline data URI above</span>
          </span>
          <input
            value={metadataOverride}
            onChange={(event) => setMetadataOverride(event.target.value)}
            placeholder="ipfs://… or https://…"
          />
        </label>

        <div className="field">
          <span className="field-label">
            Launch Config{' '}
            <span className="field-hint">
              {registryHead !== undefined ? `registry head #${registryHead.toString()} (next id)` : 'reading registry…'}
            </span>
          </span>
          <input
            value={configIdText}
            onChange={(event) => setConfigIdText(event.target.value.replace(/[^\d]/g, ''))}
            className="mono"
            aria-label="Config ID"
          />
          {configSuggestions.length > 0 ? (
            <div className="chips">
              {configSuggestions.map(([id, count]) => (
                <button
                  key={id}
                  type="button"
                  className={`chip ${configIdText === id ? 'is-on' : ''}`}
                  onClick={() => setConfigIdText(id)}
                >
                  cfg #{id} <span className="dim">·{count}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="config-card">
          {loadingConfig ? (
            <div className="config-loading">
              <Spinner small /> reading config #{configIdText}…
            </div>
          ) : configError ? (
            <p className="inline-error">{configError}</p>
          ) : config ? (
            <>
              <div className="config-head">
                <strong>Config #{config.configId.toString()}</strong>
                <Badge tone={config.enabled ? 'good' : 'bad'}>{config.enabled ? 'enabled' : 'disabled'}</Badge>
              </div>
              <div className="config-rows">
                <KeyValue label="Token decimals">{config.config.tokenDecimals}</KeyValue>
                <KeyValue label="Quote token">
                  <span className="mono">{shortAddress(config.config.quoteToken)} (WETH)</span>
                </KeyValue>
                <KeyValue label="Pool creation fee">
                  {formatUnits(config.config.poolCreationFee, 18, 6)} ETH
                </KeyValue>
                <KeyValue label="Total supply">
                  {formatUnits(config.config.totalSupply, config.config.tokenDecimals, 0)} {symbol || 'tokens'}
                </KeyValue>
                <KeyValue label="Graduation threshold">
                  {formatUnits(config.config.migrationQuoteThreshold, 18, 4)} WETH
                </KeyValue>
                <KeyValue label="Fee at launch">{bpsToPercent(config.config.cliffFeeBps)}</KeyValue>
                <KeyValue label="Owner">
                  <span className="mono">{shortAddress(config.identity.owner)}</span>
                </KeyValue>
                <KeyValue label="Config hash">
                  <span className="mono">{shortAddress(config.configHash)}</span> <CopyButton value={config.configHash} />
                </KeyValue>
              </div>
            </>
          ) : null}
        </div>

        <div className="form-actions">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => void buildReview()}
            disabled={!config || !validForm || busy}
          >
            {step === 'reviewing' ? <Spinner small /> : null} Review launch
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void create()}
            disabled={!review || busy || step === 'done'}
          >
            {busy && step !== 'reviewing' ? <Spinner small /> : null}
            {!wallet.address ? 'Connect wallet to launch' : step === 'creating' ? 'Confirm in wallet…' : step === 'confirming' ? 'Confirming…' : 'Create launch'}
          </button>
        </div>

        {!validForm ? <p className="foot-note dim">Name (2+ chars) and symbol (2–12 chars) are required.</p> : null}

        {error ? (
          <Note tone="bad" title="Launch failed">
            {error}
          </Note>
        ) : null}
      </div>

      <div className="launch-side">
        <div className="panel">
          <h3 className="side-title">Review</h3>
          {!review ? (
            <p className="dim small">
              Review builds the calldata, reads the Config at a confirmed block and (with a wallet) simulates the call
              and predicts the token/curve addresses.
            </p>
          ) : (
            <div className="review-body">
              <KeyValue label="Factory">
                <span className="mono">{shortAddress(FACTORY)}</span>
              </KeyValue>
              <KeyValue label="Pool creation fee">{formatUnits(review.value, 18, 6)} ETH</KeyValue>
              <KeyValue label="Token decimals">{config?.config.tokenDecimals}</KeyValue>
              <KeyValue label="Metadata">
                <span className="mono">
                  {metadataOverride.trim() ? 'external URI' : 'inline data URI'} · {metadataURI.length} chars
                </span>
              </KeyValue>
              {review.predicted ? (
                <>
                  <KeyValue label="Predicted token">
                    <span className="mono">{review.predicted.token}</span>{' '}
                    <CopyButton value={review.predicted.token} />
                  </KeyValue>
                  <KeyValue label="Predicted curve">
                    <span className="mono">{review.predicted.curve}</span>{' '}
                    <CopyButton value={review.predicted.curve} />
                  </KeyValue>
                  <p className="foot-note dim">
                    Predictions are nonce-sensitive — the confirmed <span className="mono">LaunchCreated</span> receipt
                    is the final identity.
                  </p>
                </>
              ) : (
                <p className="foot-note dim">Connect a wallet to simulate the call and predict the addresses.</p>
              )}
              <KeyValue label="Calldata">
                <span className="mono wrap">{review.data.slice(0, 42)}…</span>
              </KeyValue>
              {review.simulated ? <Badge tone="good">eth_call simulation passed</Badge> : null}
            </div>
          )}
        </div>

        {step === 'done' && created ? (
          <div className="panel success-panel">
            <h3 className="side-title">Launch created</h3>
            <p className="small">
              {name} ({symbol}) is live on GIWA Sepolia at block #{created.receiptBlockNumber.toLocaleString('en-US')}.
            </p>
            <KeyValue label="Token">
              <a href={explorerAddress(created.token)} target="_blank" rel="noreferrer" className="mono">
                {shortAddress(created.token)}
              </a>
            </KeyValue>
            <KeyValue label="Curve">
              <a href={explorerAddress(created.curve)} target="_blank" rel="noreferrer" className="mono">
                {shortAddress(created.curve)}
              </a>
            </KeyValue>
            {hash ? (
              <a href={explorerTx(hash)} target="_blank" rel="noreferrer" className="mini-link">
                transaction ↗
              </a>
            ) : null}
            <button type="button" className="btn btn-primary btn-block" onClick={openCreated}>
              Trade {symbol} →
            </button>
          </div>
        ) : null}

        <div className="panel hints">
          <h3 className="side-title">Testnet checklist</h3>
          <ul className="hint-list">
            <li>
              Need gas? Bridge or faucet ETH to GIWA Sepolia (chain {CHAIN_ID}) — the explorer is{' '}
              <a href={EXPLORER} target="_blank" rel="noreferrer">
                sepolia-explorer.giwa.io
              </a>
              .
            </li>
            <li>
              Only <em>enabled</em> Configs can mint a launch. Currently {registryHead !== undefined ? Number(registryHead) - 1 : '—'} Configs are registered.
            </li>
            <li>The quote asset is WETH, so buys wrap ETH first — jinjinjin builds the deposit with the SDK.</li>
            <li>Everything here is testnet-only and has no real value.</li>
          </ul>
        </div>
      </div>
    </section>
  )
}
