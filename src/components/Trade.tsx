import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { erc20Abi, parseUnits, type Hex } from 'viem'
import { classifyAmmoraV4ExactInputFill, parseAmmoraV4SwapReceipt, type AmmoraV4SwapReceipt } from '@ammora-protocol/sdk'
import type { CurveInfo, Launch, SwapPlan } from '../lib/ammora'
import { planSwap, readAllowance, readCurve, readEthBalance, wrapTransaction } from '../lib/ammora'
import { CHAIN_ID, EXPLORER, QUOTE_SYMBOL, explorerAddress, explorerTx, publicClient } from '../lib/chain'
import { getWalletClient, type Wallet } from '../hooks/useWallet'
import { bpsToPercent, formatUnits, shortAddress, statusLabel } from '../lib/format'
import { Badge, CopyButton, KeyValue, Monogram, Note, Progress, Spinner, Stat } from './ui'

type TxStep = 'idle' | 'simulating' | 'wrapping' | 'approving' | 'swapping' | 'confirming' | 'done' | 'error'

type TxState = {
  step: TxStep
  approveHash?: Hex
  swapHash?: Hex
  wrapHash?: Hex
  message?: string
  result?: AmmoraV4SwapReceipt
}

const SLIPPAGE_PRESETS = ['0.5', '1', '2']

/**
 * The SDK refuses a zero-address recipient, so an unsigned preview without a wallet is
 * planned for a clearly-labelled burner placeholder and rebuilt on connect.
 */
const PREVIEW_RECIPIENT = '0x000000000000000000000000000000000000dEaD' as const

export function Trade({
  launches,
  selected,
  onSelect,
  wallet,
}: {
  launches: Launch[]
  selected?: Launch
  onSelect: (launch: Launch) => void
  wallet: Wallet
}) {
  const [filter, setFilter] = useState('')
  const [curve, setCurve] = useState<CurveInfo>()
  const [curveError, setCurveError] = useState<string>()
  const [loadingCurve, setLoadingCurve] = useState(false)
  const [side, setSide] = useState<'buy' | 'sell'>('buy')
  const [amountText, setAmountText] = useState('')
  const [slippageText, setSlippageText] = useState('1')
  const [quote, setQuote] = useState<{ quote: SwapPlan['quote']; kind: string; block: bigint }>()
  const [plan, setPlan] = useState<SwapPlan>()
  const [quoteError, setQuoteError] = useState<string>()
  const [quoting, setQuoting] = useState(false)
  const [allowance, setAllowance] = useState<bigint>()
  const [ethBalance, setEthBalance] = useState<bigint>()
  const [tx, setTx] = useState<TxState>({ step: 'idle' })
  const requestRef = useRef(0)

  const baseForQuote = side === 'sell'

  const slippageBps = useMemo(() => {
    const value = Number(slippageText)
    if (!Number.isFinite(value) || value < 0 || value > 10) return 100
    return Math.round(value * 100)
  }, [slippageText])

  const loadCurve = useCallback(
    async (launch: Launch) => {
      setLoadingCurve(true)
      setCurveError(undefined)
      try {
        const info = await readCurve(launch, wallet.address)
        setCurve(info)
      } catch (cause) {
        setCurve(undefined)
        setCurveError(cause instanceof Error ? cause.message : 'Could not read this curve.')
      } finally {
        setLoadingCurve(false)
      }
    },
    [wallet.address],
  )

  const selectedCurve = selected?.curve

  useEffect(() => {
    setCurve(undefined)
    setQuote(undefined)
    setPlan(undefined)
    setAmountText('')
    setTx({ step: 'idle' })
  }, [selectedCurve])

  useEffect(() => {
    if (!selected) return
    void loadCurve(selected)
  }, [selected, loadCurve])

  useEffect(() => {
    if (!wallet.address) {
      setAllowance(undefined)
      setEthBalance(undefined)
      return
    }
    void readEthBalance(wallet.address).then(setEthBalance).catch(() => setEthBalance(undefined))
  }, [wallet.address])

  // Live quote + authenticated unsigned plan, debounced on amount/slippage/side changes.
  useEffect(() => {
    if (!curve || !selected) return
    const decimals = baseForQuote ? curve.decimals : 18
    let amountIn: bigint
    try {
      amountIn = parseUnits(amountText || '0', decimals)
    } catch {
      setQuote(undefined)
      setPlan(undefined)
      setQuoteError(`Amount has more than ${decimals} decimal places.`)
      return
    }
    if (amountIn <= 0n) {
      setQuote(undefined)
      setPlan(undefined)
      setQuoteError(undefined)
      setQuoting(false)
      return
    }
    const ticket = ++requestRef.current
    setQuoting(true)
    setQuoteError(undefined)

    const timer = window.setTimeout(async () => {
      try {
        const block = await publicClient.getBlockNumber()
        const live = await curve.client.quoteExactInputAtBlock(amountIn, baseForQuote, block)
        if (ticket !== requestRef.current) return
        if (live.amountOut === 0n) throw new Error('The curve returns 0 for this amount — try a larger input.')
        const fill = classifyAmmoraV4ExactInputFill(live, baseForQuote)
        const unsigned = await planSwap(curve.client, {
          amountIn,
          baseForQuote,
          slippageBps,
          recipient: wallet.address ?? PREVIEW_RECIPIENT,
          deadline: BigInt(Math.floor(Date.now() / 1000) + 900),
          allowPartialFill: fill.kind === 'graduation-boundary',
        })
        if (ticket !== requestRef.current) return
        setQuote({ quote: unsigned.quote, kind: fill.kind, block })
        setPlan(unsigned)
      } catch (cause) {
        if (ticket !== requestRef.current) return
        setQuote(undefined)
        setPlan(undefined)
        setQuoteError(cause instanceof Error ? cause.message.split('\n')[0] : 'Quote failed.')
      } finally {
        if (ticket === requestRef.current) setQuoting(false)
      }
    }, 350)

    return () => window.clearTimeout(timer)
  }, [amountText, baseForQuote, curve, selected, slippageBps, wallet.address])

  useEffect(() => {
    if (!curve || !plan || !wallet.address) {
      setAllowance(undefined)
      return
    }
    let live = true
    void readAllowance(plan.approvalRequirement.token, wallet.address, plan.approvalRequirement.spender)
      .then((value) => live && setAllowance(value))
      .catch(() => live && setAllowance(undefined))
    return () => {
      live = false
    }
  }, [curve, plan, wallet.address])

  const tokenInDecimals = baseForQuote ? curve?.decimals ?? 0 : 18
  const tokenOutDecimals = baseForQuote ? 18 : curve?.decimals ?? 0
  const tokenInSymbol = baseForQuote ? curve?.symbol ?? 'TOKEN' : QUOTE_SYMBOL
  const tokenOutSymbol = baseForQuote ? QUOTE_SYMBOL : curve?.symbol ?? 'TOKEN'

  const balanceIn = baseForQuote ? curve?.balanceBase ?? 0n : curve?.balanceQuote ?? 0n
  const shortfall = plan && balanceIn < plan.approvalRequirement.amount ? plan.approvalRequirement.amount - balanceIn : 0n
  const needsApproval = allowance !== undefined && plan !== undefined && allowance < plan.approvalRequirement.amount
  const needsWrap = !baseForQuote && shortfall > 0n && ethBalance !== undefined && ethBalance >= shortfall
  const insufficient =
    Boolean(wallet.address) && plan !== undefined && balanceIn < plan.approvalRequirement.amount && !needsWrap

  const graduationPct = curve
    ? Number((curve.state.quoteReserve * 10_000n) / (curve.state.migrationQuoteThreshold || 1n)) / 100
    : 0

  const filteredLaunches = useMemo(() => {
    const term = filter.trim().toLowerCase()
    if (!term) return launches
    return launches.filter((launch) =>
      [launch.name, launch.symbol, launch.token, launch.configId.toString()]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term)),
    )
  }, [filter, launches])

  const setMax = () => {
    if (!curve) return
    const decimals = baseForQuote ? curve.decimals : 18
    const raw = baseForQuote ? curve.balanceBase : curve.balanceQuote
    if (raw === 0n) return
    setAmountText(formatUnits(raw, decimals, decimals).replace(/,/g, ''))
  }

  const refreshAfterTx = async () => {
    if (selected) await loadCurve(selected)
    if (wallet.address) await readEthBalance(wallet.address).then(setEthBalance).catch(() => undefined)
  }

  const runWrap = async () => {
    if (!wallet.address) return
    if (!plan) return
    const amount = shortfall > 0n ? shortfall : plan.approvalRequirement.amount
    setTx({ step: 'wrapping' })
    try {
      const wrap = wrapTransaction(amount)
      const client = getWalletClient(wallet.address)
      const hash = await client.sendTransaction({
        account: wallet.address,
        chain: client.chain,
        to: wrap.to,
        data: wrap.data,
        value: wrap.value,
      })
      setTx({ step: 'wrapping', wrapHash: hash })
      const receipt = await publicClient.waitForTransactionReceipt({ hash })
      if (receipt.status !== 'success') throw new Error('The wrap transaction reverted.')
      setTx({ step: 'idle', wrapHash: hash, message: 'Wrapped ETH into WETH.' })
      await refreshAfterTx()
    } catch (cause) {
      setTx({ step: 'error', message: cause instanceof Error ? cause.message.split('\n')[0] : 'Wrap failed.' })
    }
  }

  const runSwap = async () => {
    if (!curve || !plan || !selected) return
    if (!wallet.address) {
      await wallet.connect()
      return
    }
    if (wallet.chainId !== undefined && wallet.chainId !== CHAIN_ID) {
      await wallet.ensureChain().catch(() => undefined)
    }
    const client = getWalletClient(wallet.address)
    const { transaction, approvalRequirement } = plan
    try {
      setTx({ step: 'simulating' })
      await publicClient.call({
        account: wallet.address,
        to: transaction.to,
        data: transaction.data,
        value: transaction.value ?? 0n,
      })

      let approveHash: Hex | undefined
      if (needsApproval) {
        setTx({ step: 'approving' })
        approveHash = await client.writeContract({
          account: wallet.address,
          chain: client.chain,
          address: approvalRequirement.token,
          abi: erc20Abi,
          functionName: 'approve',
          args: [approvalRequirement.spender, approvalRequirement.amount],
        })
        const approveReceipt = await publicClient.waitForTransactionReceipt({ hash: approveHash })
        if (approveReceipt.status !== 'success') throw new Error('The approval transaction reverted.')
        setAllowance(approvalRequirement.amount)
      }

      setTx({ step: 'swapping', approveHash })
      const hash = await client.sendTransaction({
        account: wallet.address,
        chain: client.chain,
        to: transaction.to,
        data: transaction.data,
        value: transaction.value ?? 0n,
      })
      setTx({ step: 'confirming', approveHash, swapHash: hash })
      const receipt = await publicClient.waitForTransactionReceipt({ hash })
      if (receipt.status !== 'success') throw new Error('The swap transaction reverted.')
      const parsed = parseAmmoraV4SwapReceipt(receipt, selected.curve, {
        trader: wallet.address,
        recipient: wallet.address,
        baseForQuote,
        requestedAmountIn: plan.quote.amountIn,
        minimumAmountOut: plan.quote.minimumAmountOut,
      })
      setTx({ step: 'done', approveHash, swapHash: hash, result: parsed })
      await refreshAfterTx()
    } catch (cause) {
      const message = cause instanceof Error ? cause.message.split('\n')[0] : 'Swap failed.'
      setTx((prev) => ({ ...prev, step: 'error', message }))
    }
  }

  const busy = ['simulating', 'approving', 'swapping', 'confirming', 'wrapping'].includes(tx.step)

  return (
    <section className="trade">
      <aside className="market-list">
        <div className="market-list-head">
          <h2>Markets</h2>
          <span className="dim mono">{launches.length}</span>
        </div>
        <input
          className="market-search"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Filter launches"
          aria-label="Filter markets"
        />
        <div className="market-rows">
          {filteredLaunches.length === 0 ? <p className="dim pad">No markets yet — refresh Explore.</p> : null}
          {filteredLaunches.map((launch) => {
            const active = selected?.curve.toLowerCase() === launch.curve.toLowerCase()
            return (
              <button
                key={launch.curve}
                type="button"
                className={`market-row ${active ? 'is-active' : ''}`}
                onClick={() => onSelect(launch)}
              >
                <Monogram seed={launch.token} label={launch.symbol ?? launch.name ?? launch.token.slice(2, 4)} />
                <span className="market-row-text">
                  <span className="market-row-name">{launch.name ?? shortAddress(launch.token)}</span>
                  <span className="market-row-sub mono">
                    {launch.symbol ?? '—'} · #{launch.blockNumber.toLocaleString('en-US')}
                  </span>
                </span>
                <span className="market-row-cfg mono">#{launch.configId.toString()}</span>
              </button>
            )
          })}
        </div>
      </aside>

      <div className="trade-main">
        {!selected ? (
          <div className="panel empty-panel">
            <h2>Pick a launch to trade</h2>
            <p className="dim">
              Choose a token from the market list, or open one from Explore. Quotes come from the live V4 bonding
              curve at the current block.
            </p>
          </div>
        ) : loadingCurve && !curve ? (
          <div className="panel empty-panel">
            <Spinner />
            <p className="dim">Reading curve state for {selected.name ?? shortAddress(selected.token)}…</p>
          </div>
        ) : curveError ? (
          <div className="panel empty-panel">
            <Note tone="bad" title="Curve read failed">
              {curveError}
            </Note>
            <button type="button" className="btn btn-ghost" onClick={() => void loadCurve(selected)}>
              Retry
            </button>
          </div>
        ) : curve ? (
          <>
            <div className="panel token-head">
              <div className="token-title">
                <Monogram seed={curve.state.baseToken} label={curve.symbol} />
                <div>
                  <h2>{curve.name}</h2>
                  <div className="token-sub">
                    <span className="mono">{curve.symbol}</span>
                    <span className="dim">·</span>
                    <a href={explorerAddress(curve.state.baseToken)} target="_blank" rel="noreferrer" className="mono">
                      {shortAddress(curve.state.baseToken)}
                    </a>
                    <CopyButton value={curve.state.baseToken} label="token" />
                  </div>
                </div>
              </div>
              <div className="token-chips">
                <Badge tone={curve.state.status === 1 ? 'good' : curve.state.status === 2 ? 'warn' : 'neutral'}>
                  {statusLabel(curve.state.status)}
                </Badge>
                <Badge tone="neutral">config #{curve.state.configId.toString()}</Badge>
                <Badge tone="neutral">fee {bpsToPercent(curve.state.currentFeeBps)}</Badge>
              </div>
            </div>

            <div className="panel curve-panel">
              <div className="stat-grid">
                <Stat
                  label={`${QUOTE_SYMBOL} reserve`}
                  value={formatUnits(curve.state.quoteReserve, 18, 6)}
                  sub="quote held by the curve"
                />
                <Stat
                  label={`${curve.symbol} reserve`}
                  value={formatUnits(curve.state.baseReserve, curve.decimals, 2)}
                  sub="base tokens on the curve"
                />
                <Stat
                  label="Graduation"
                  value={`${graduationPct.toFixed(2)}%`}
                  sub={`threshold ${formatUnits(curve.state.migrationQuoteThreshold, 18, 4)} ${QUOTE_SYMBOL}`}
                />
                <Stat label="Curve" value={<span className="mono small">{shortAddress(curve.state.baseToken)}</span>} sub="read at one explicit block" />
              </div>
              <Progress value={graduationPct} />
              <div className="curve-foot mono dim">
                as of block #{curve.state.asOfBlock.toLocaleString('en-US')} · creator{' '}
                {shortAddress(curve.state.creator)} · curve {shortAddress(selected.curve)}
              </div>
            </div>

            <div className="panel order-panel">
              <div className="side-toggle">
                <button
                  type="button"
                  className={`side ${!baseForQuote ? 'is-on' : ''}`}
                  onClick={() => {
                    setSide('buy')
                    setAmountText('')
                  }}
                >
                  Buy {curve.symbol}
                </button>
                <button
                  type="button"
                  className={`side ${baseForQuote ? 'is-on' : ''}`}
                  onClick={() => {
                    setSide('sell')
                    setAmountText('')
                  }}
                >
                  Sell {curve.symbol}
                </button>
              </div>

              <div className="amount-box">
                <div className="amount-head">
                  <span className="field-label">You pay</span>
                  <span className="dim mono small">
                    balance {formatUnits(balanceIn, tokenInDecimals, 6)} {tokenInSymbol}
                  </span>
                </div>
                <div className="amount-row">
                  <input
                    value={amountText}
                    onChange={(event) => setAmountText(event.target.value.replace(',', '.'))}
                    placeholder="0.0"
                    inputMode="decimal"
                    aria-label={`Amount of ${tokenInSymbol}`}
                  />
                  <span className="amount-symbol mono">{tokenInSymbol}</span>
                  <button type="button" className="max-btn" onClick={setMax}>
                    MAX
                  </button>
                </div>
              </div>

              <div className="quote-box">
                <div className="quote-head">
                  <span className="field-label">You receive</span>
                  {quoting ? <Spinner small /> : null}
                </div>
                {quote ? (
                  <>
                    <div className="quote-out mono">
                      ≈ {formatUnits(quote.quote.amountOut, tokenOutDecimals, 6)}{' '}
                      <span className="dim">{tokenOutSymbol}</span>
                    </div>
                    <div className="quote-rows">
                      <div className="quote-row">
                        <span>Minimum received</span>
                        <span className="mono">
                          {formatUnits(quote.quote.minimumAmountOut, tokenOutDecimals, 6)} {tokenOutSymbol}
                        </span>
                      </div>
                      <div className="quote-row">
                        <span>Rate</span>
                        <span className="mono">
                          1 {tokenInSymbol} ={' '}
                          {formatUnits(
                            (quote.quote.amountOut * 10n ** BigInt(tokenInDecimals)) / (quote.quote.amountIn || 1n),
                            tokenOutDecimals,
                            6,
                          )}{' '}
                          {tokenOutSymbol}
                        </span>
                      </div>
                      <div className="quote-row">
                        <span>Curve fee</span>
                        <span className="mono">
                          {formatUnits(quote.quote.fee, tokenInDecimals, 6)} {tokenInSymbol} (
                          {bpsToPercent(curve.state.currentFeeBps)})
                        </span>
                      </div>
                      <div className="quote-row">
                        <span>Quoted at block</span>
                        <span className="mono">#{quote.block.toLocaleString('en-US')}</span>
                      </div>
                    </div>
                    {quote.kind !== 'full' ? (
                      <Note tone="warn" title={`Fill classified as ${quote.kind}`}>
                        {quote.kind === 'graduation-boundary'
                          ? 'This buy reaches the terminal launch-curve boundary. The plan is allowed to consume only the fillable part and refund the rest.'
                          : 'This order would not fill completely on the curve. Ordinary orders stay strict — lower the amount.'}
                      </Note>
                    ) : null}
                  </>
                ) : (
                  <div className="quote-out dim">{quoteError ?? 'Enter an amount to fetch a live quote.'}</div>
                )}
              </div>

              <div className="slippage-row">
                <span className="field-label">Slippage</span>
                <div className="slippage-options">
                  {SLIPPAGE_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`chip ${slippageText === preset ? 'is-on' : ''}`}
                      onClick={() => setSlippageText(preset)}
                    >
                      {preset}%
                    </button>
                  ))}
                  <input
                    className="slippage-input mono"
                    value={slippageText}
                    onChange={(event) => setSlippageText(event.target.value.replace(',', '.'))}
                    aria-label="Custom slippage percent"
                  />
                </div>
              </div>

              {needsApproval && plan ? (
                <Note tone="info" title="ERC-20 approval required">
                  Approve{' '}
                  <span className="mono">
                    {formatUnits(plan.approvalRequirement.amount, tokenInDecimals, 6)} {tokenInSymbol}
                  </span>{' '}
                  to the curve <span className="mono">{shortAddress(plan.approvalRequirement.spender)}</span> before the
                  swap. jinjinjin sends an exact-amount <span className="mono">approve()</span> first, then the swap.
                </Note>
              ) : null}

              {needsWrap && plan ? (
                <Note tone="info" title={`Wrap ETH → ${QUOTE_SYMBOL} first`}>
                  The curve's quote asset is {QUOTE_SYMBOL}. You hold {formatUnits(ethBalance ?? 0n, 18, 4)} ETH and need{' '}
                  {formatUnits(shortfall, 18, 6)} {QUOTE_SYMBOL}. Wrap it in one click.
                  <div className="note-actions">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => void runWrap()} disabled={busy}>
                      Wrap {formatUnits(shortfall, 18, 6)} ETH
                    </button>
                  </div>
                </Note>
              ) : null}

              {insufficient && plan ? (
                <Note tone="bad" title={`Not enough ${tokenInSymbol}`}>
                  You need {formatUnits(plan.approvalRequirement.amount, tokenInDecimals, 6)} {tokenInSymbol} but hold{' '}
                  {formatUnits(balanceIn, tokenInDecimals, 6)}.{' '}
                  {!baseForQuote ? 'Wrap ETH into WETH or top up from a faucet.' : 'Buy some on the curve first.'}
                </Note>
              ) : null}

              {plan ? (
                <details className="tx-details">
                  <summary>Transaction &amp; approval details</summary>
                  <div className="tx-details-body">
                    <KeyValue label="Action">
                      <span className="mono">
                        swapExactInput({formatUnits(plan.quote.amountIn, tokenInDecimals, 6)}, {formatUnits(plan.quote.minimumAmountOut, tokenOutDecimals, 6)},{' '}
                        {String(baseForQuote)}, {String(quote?.kind === 'graduation-boundary')})
                      </span>
                    </KeyValue>
                    <KeyValue label="To (curve)">
                      <span className="mono">{plan.transaction.to}</span>
                    </KeyValue>
                    <KeyValue label="Value">
                      <span className="mono">{plan.transaction.value ?? 0n} wei</span>
                    </KeyValue>
                    <KeyValue label="Recipient">
                      <span className="mono">{wallet.address ?? `${PREVIEW_RECIPIENT} (preview — connect to set yours)`}</span>
                    </KeyValue>
                    <KeyValue label="Approval">
                      <span className="mono">
                        {formatUnits(plan.approvalRequirement.amount, tokenInDecimals, 6)} {tokenInSymbol} →{' '}
                        {shortAddress(plan.approvalRequirement.spender)}
                        {allowance !== undefined
                          ? ` · allowance ${formatUnits(allowance, tokenInDecimals, 4)}`
                          : ''}
                      </span>
                    </KeyValue>
                    <KeyValue label="Calldata">
                      <span className="mono wrap">{plan.transaction.data.slice(0, 42)}…</span>
                    </KeyValue>
                  </div>
                </details>
              ) : null}

              <button
                type="button"
                className="btn btn-primary btn-block"
                disabled={busy || !plan || (quote !== undefined && quote.kind === 'partial') || insufficient}
                onClick={() => void runSwap()}
              >
                {busy ? <Spinner small /> : null}
                {tx.step === 'simulating' && 'Simulating…'}
                {tx.step === 'approving' && 'Waiting for approval…'}
                {tx.step === 'swapping' && 'Confirm in your wallet…'}
                {tx.step === 'confirming' && 'Confirming on-chain…'}
                {tx.step === 'wrapping' && 'Wrapping ETH…'}
                {!busy &&
                  (!wallet.address
                    ? plan
                      ? `Connect wallet to ${baseForQuote ? 'sell' : 'buy'}`
                      : 'Connect wallet'
                    : !plan
                      ? 'Enter an amount'
                      : insufficient
                        ? `Insufficient ${tokenInSymbol}`
                        : needsWrap
                        ? 'Wrap ETH first'
                        : `${baseForQuote ? 'Sell' : 'Buy'} ${curve.symbol}`)}
              </button>

              {!wallet.address ? (
                <p className="foot-note dim">
                  Unsigned preview built by the SDK for placeholder recipient {shortAddress(PREVIEW_RECIPIENT)} — connect a
                  wallet and it is rebuilt for your own address before anything is signed.
                </p>
              ) : null}

              {tx.step === 'error' ? (
                <Note tone="bad" title="Transaction failed">
                  {tx.message}
                </Note>
              ) : null}

              {tx.approveHash || tx.swapHash || tx.wrapHash ? (
                <div className="tx-hashes">
                  {tx.wrapHash ? (
                    <a href={explorerTx(tx.wrapHash)} target="_blank" rel="noreferrer" className="mono">
                      wrap tx ↗ {shortAddress(tx.wrapHash)}
                    </a>
                  ) : null}
                  {tx.approveHash ? (
                    <a href={explorerTx(tx.approveHash)} target="_blank" rel="noreferrer" className="mono">
                      approve tx ↗ {shortAddress(tx.approveHash)}
                    </a>
                  ) : null}
                  {tx.swapHash ? (
                    <a href={explorerTx(tx.swapHash)} target="_blank" rel="noreferrer" className="mono">
                      swap tx ↗ {shortAddress(tx.swapHash)}
                    </a>
                  ) : null}
                </div>
              ) : null}

              {tx.step === 'done' && tx.result ? (
                <Note tone="good" title="Swap confirmed">
                  <div className="result-grid">
                    <span>Spent</span>
                    <span className="mono">
                      {formatUnits(tx.result.consumedAmountIn, tokenInDecimals, 6)} {tokenInSymbol}
                    </span>
                    <span>Received</span>
                    <span className="mono">
                      {formatUnits(tx.result.amountOut, tokenOutDecimals, 6)} {tokenOutSymbol}
                    </span>
                    <span>Refunded</span>
                    <span className="mono">
                      {formatUnits(tx.result.amountLeft, tokenInDecimals, 6)} {tokenInSymbol}
                    </span>
                    <span>Block</span>
                    <span className="mono">#{tx.result.receiptBlockNumber.toLocaleString('en-US')}</span>
                  </div>
                  <a href={`${EXPLORER}/tx/${tx.swapHash}`} target="_blank" rel="noreferrer" className="mini-link">
                    view on explorer ↗
                  </a>
                </Note>
              ) : null}
            </div>
          </>
        ) : null}
      </div>
    </section>
  )
}
