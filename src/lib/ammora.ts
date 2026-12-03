import { erc20Abi, parseAbiItem, zeroAddress, type Address, type Hex } from 'viem'
import {
  AmmoraV4LaunchCurveClient,
  buildAmmoraPortableWrapTransaction,
  defineAmmoraNativeAssetModel,
  getAmmoraV4ConfigAtBlock,
  getAmmoraV4NextConfigId,
  getAmmoraV4PredictedLaunchAtBlock,
  buildCreateAmmoraV4Launch,
  type AmmoraV4ConfigSnapshot,
  type AmmoraV4ExactInputQuote,
} from '@ammora-protocol/sdk'
import {
  CORE,
  CONFIG_REGISTRY,
  FACTORY,
  SCAN_START_BLOCK,
  nativeAssetModel,
  publicClient,
} from './chain'

/** `LaunchCreated` from `ammoraLaunchFactoryV4Abi` — the discovery source of truth. */
export const launchCreatedEvent = parseAbiItem(
  'event LaunchCreated(address indexed token, address indexed curve, address indexed creator, uint256 configId, bytes32 configHash, uint16 protocolVersion, string metadataURI)',
)

export const CHUNK_SIZE = 9_999n // GIWA Sepolia caps eth_getLogs at a 10,000 block range

export type Launch = {
  token: Address
  curve: Address
  creator: Address
  configId: bigint
  configHash: Hex
  protocolVersion: number
  metadataURI: string
  blockNumber: bigint
  transactionHash: Hex
  logIndex: number
  name?: string
  symbol?: string
  description?: string
  image?: string
}

export type Metadata = { name?: string; symbol?: string; description?: string; image?: string }

/** Decodes the inline `data:application/json` metadata creators attach to a launch. */
export function decodeMetadataURI(uri: string): Metadata {
  if (!uri.startsWith('data:application/json')) return {}
  try {
    const comma = uri.indexOf(',')
    if (comma < 0) return {}
    const header = uri.slice(0, comma)
    const body = uri.slice(comma + 1)
    const json = header.includes(';base64')
      ? new TextDecoder().decode(Uint8Array.from(atob(body), (c) => c.charCodeAt(0)))
      : decodeURIComponent(body)
    const parsed = JSON.parse(json) as Record<string, unknown>
    const pick = (key: string) => (typeof parsed[key] === 'string' ? (parsed[key] as string) : undefined)
    return {
      name: pick('name'),
      symbol: pick('symbol'),
      description: pick('description'),
      image: pick('image'),
    }
  } catch {
    return {}
  }
}

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++
      out[index] = await fn(items[index])
    }
  })
  await Promise.all(workers)
  return out
}

export type ScanPage = {
  launches: Launch[]
  cursor: bigint
  scannedFrom: bigint
  scannedTo: bigint
}

/**
 * Reads real `LaunchCreated` logs backwards from the head in 10k-block chunks.
 * Returns a cursor so the UI can page further into history without rescanning.
 */
export async function scanLaunches(options: {
  latest: bigint
  from?: bigint
  maxChunks: number
  target?: number
}): Promise<ScanPage> {
  const { latest, maxChunks, target = Number.POSITIVE_INFINITY } = options
  const floor = SCAN_START_BLOCK
  let top = options.from ?? latest
  const found: Launch[] = []
  let scannedFrom = top
  let chunks = 0

  while (chunks < maxChunks && top >= floor) {
    const batch: Array<{ fromBlock: bigint; toBlock: bigint }> = []
    let next = top
    for (let i = 0; i < maxChunks - chunks && next >= floor; i++) {
      const from = next >= floor + CHUNK_SIZE ? next - CHUNK_SIZE + 1n : floor
      batch.push({ fromBlock: from, toBlock: next })
      next = from - 1n
    }
    if (batch.length === 0) break

    const results = await mapPool(batch, 6, (range) =>
      publicClient.getLogs({
        address: FACTORY,
        event: launchCreatedEvent,
        fromBlock: range.fromBlock,
        toBlock: range.toBlock,
      }),
    )

    for (const logs of results) {
      for (const log of logs) {
        const args = log.args
        if (!args.token || !args.curve || !args.creator || args.configId === undefined) continue
        const meta = decodeMetadataURI(args.metadataURI ?? '')
        found.push({
          token: args.token,
          curve: args.curve,
          creator: args.creator,
          configId: args.configId,
          configHash: args.configHash ?? '0x',
          protocolVersion: Number(args.protocolVersion ?? 0),
          metadataURI: args.metadataURI ?? '',
          blockNumber: log.blockNumber ?? 0n,
          transactionHash: log.transactionHash ?? '0x',
          logIndex: log.logIndex ?? 0,
          ...meta,
        })
      }
    }

    chunks += batch.length
    scannedFrom = batch[batch.length - 1].fromBlock
    top = scannedFrom - 1n
    if (found.length >= target) break
  }

  const unique = new Map<string, Launch>()
  for (const launch of found) {
    const key = launch.curve.toLowerCase()
    if (!unique.has(key)) unique.set(key, launch)
  }
  const launches = [...unique.values()].sort((a, b) =>
    a.blockNumber === b.blockNumber ? b.logIndex - a.logIndex : Number(b.blockNumber - a.blockNumber),
  )
  return { launches, cursor: top >= floor ? top : 0n, scannedFrom, scannedTo: options.from ?? latest }
}

/** Block timestamps for the given blocks (one RPC read per unique block, capped). */
export async function loadTimestamps(blocks: bigint[]): Promise<Record<string, number>> {
  const unique = [...new Set(blocks.map((b) => b.toString()))].slice(0, 96).map(BigInt)
  const entries = await mapPool(unique, 8, async (blockNumber) => {
    try {
      const block = await publicClient.getBlock({ blockNumber })
      return [blockNumber.toString(), Number(block.timestamp)] as const
    } catch {
      return [blockNumber.toString(), 0] as const
    }
  })
  return Object.fromEntries(entries)
}

export type CurveInfo = {
  client: AmmoraV4LaunchCurveClient
  state: Awaited<ReturnType<AmmoraV4LaunchCurveClient['getState']>>
  decimals: number
  symbol: string
  name: string
  quoteSymbol: string
  balanceBase: bigint
  balanceQuote: bigint
}

/** Reads the curve state plus token metadata for one launch. */
export async function readCurve(launch: Launch, account?: Address): Promise<CurveInfo> {
  const client = new AmmoraV4LaunchCurveClient(publicClient, launch.curve, CORE)
  const [state, decimals, symbol, name] = await Promise.all([
    client.getState(),
    publicClient
      .readContract({ address: launch.token, abi: erc20Abi, functionName: 'decimals' })
      .catch(() => launch.symbol ? 9 : 0),
    publicClient
      .readContract({ address: launch.token, abi: erc20Abi, functionName: 'symbol' })
      .catch(() => launch.symbol ?? ''),
    publicClient
      .readContract({ address: launch.token, abi: erc20Abi, functionName: 'name' })
      .catch(() => launch.name ?? ''),
  ])
  const [balanceBase, balanceQuote] = account
    ? await Promise.all([
        publicClient
          .readContract({ address: launch.token, abi: erc20Abi, functionName: 'balanceOf', args: [account] })
          .catch(() => 0n),
        publicClient
          .readContract({ address: state.quoteToken, abi: erc20Abi, functionName: 'balanceOf', args: [account] })
          .catch(() => 0n),
      ])
    : [0n, 0n]
  return {
    client,
    state,
    decimals: Number(decimals),
    symbol: symbol || launch.symbol || shortToken(launch.token),
    name: name || launch.name || symbol || 'Launch',
    quoteSymbol: 'WETH',
    balanceBase,
    balanceQuote,
  }
}

/** Reads ERC-20 name/symbol for launches whose metadata URI carries no inline JSON. */
export async function hydrateTokenMeta(launches: Launch[], limit = 24): Promise<Launch[]> {
  const missing = launches.filter((launch) => !launch.name || !launch.symbol).slice(0, limit)
  if (missing.length === 0) return launches
  const resolved = await mapPool(missing, 5, async (launch) => {
    const [name, symbol] = await Promise.all([
      publicClient
        .readContract({ address: launch.token, abi: erc20Abi, functionName: 'name' })
        .catch(() => undefined),
      publicClient
        .readContract({ address: launch.token, abi: erc20Abi, functionName: 'symbol' })
        .catch(() => undefined),
    ])
    return { curve: launch.curve.toLowerCase(), name, symbol }
  })
  const byCurve = new Map(resolved.map((entry) => [entry.curve, entry]))
  return launches.map((launch) => {
    const extra = byCurve.get(launch.curve.toLowerCase())
    if (!extra) return launch
    return { ...launch, name: launch.name ?? extra.name, symbol: launch.symbol ?? extra.symbol }
  })
}

export function shortToken(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`
}

/** Live exact-input quote straight from the curve (no wallet needed). */
export async function quoteCurve(
  client: AmmoraV4LaunchCurveClient,
  amountIn: bigint,
  baseForQuote: boolean,
  blockNumber: bigint,
): Promise<AmmoraV4ExactInputQuote> {
  return client.quoteExactInputAtBlock(amountIn, baseForQuote, blockNumber)
}

export type SwapPlan = Awaited<ReturnType<AmmoraV4LaunchCurveClient['planSwapExactInput']>>

/** Authenticated unsigned swap plan: quote, minimum output, approval and calldata. */
export async function planSwap(
  client: AmmoraV4LaunchCurveClient,
  params: {
    amountIn: bigint
    baseForQuote: boolean
    slippageBps: number
    recipient: Address
    deadline: bigint
    allowPartialFill: boolean
  },
): Promise<SwapPlan> {
  return client.planSwapExactInput({
    includedAmountIn: params.amountIn,
    baseForQuote: params.baseForQuote,
    allowPartialFill: params.allowPartialFill,
    slippageBps: params.slippageBps,
    recipient: params.recipient ?? zeroAddress,
    deadline: params.deadline,
  })
}

export async function readAllowance(token: Address, owner: Address, spender: Address): Promise<bigint> {
  return publicClient.readContract({
    address: token,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [owner, spender],
  })
}

export async function readEthBalance(address: Address): Promise<bigint> {
  return publicClient.getBalance({ address })
}

export function wrapTransaction(amountNative: bigint) {
  return buildAmmoraPortableWrapTransaction(defineAmmoraNativeAssetModel(nativeAssetModel), amountNative)
}

export async function readConfig(configId: bigint, blockNumber?: bigint): Promise<AmmoraV4ConfigSnapshot> {
  const block = blockNumber ?? (await publicClient.getBlockNumber())
  return getAmmoraV4ConfigAtBlock(publicClient, CONFIG_REGISTRY, configId, block)
}

export async function nextConfigId(blockNumber?: bigint): Promise<bigint> {
  const block = blockNumber ?? (await publicClient.getBlockNumber())
  return getAmmoraV4NextConfigId(publicClient, CONFIG_REGISTRY, block)
}

export async function predictLaunch(params: {
  creator: Address
  configId: bigint
  metadataURI: string
}): Promise<{ token: Address; curve: Address; asOfBlock: bigint }> {
  const block = await publicClient.getBlockNumber()
  return getAmmoraV4PredictedLaunchAtBlock(
    publicClient,
    FACTORY,
    params.creator,
    params.configId,
    params.metadataURI,
    block,
  )
}

export function buildLaunchTransaction(params: {
  name: string
  symbol: string
  metadataURI: string
  tokenDecimals: number
  configId: bigint
  poolCreationFee: bigint
}) {
  return buildCreateAmmoraV4Launch(
    {
      name: params.name,
      symbol: params.symbol,
      metadataURI: params.metadataURI,
      creatorMetadataURI: params.metadataURI,
      tokenDecimals: params.tokenDecimals,
    },
    params.configId,
    params.poolCreationFee,
  )
}

/** Builds an inline metadata URI so a launch always carries readable name/symbol. */
export function buildMetadataURI(name: string, symbol: string, description: string): string {
  const json = JSON.stringify({ name, symbol, description })
  return `data:application/json;base64,${btoa(unescape(encodeURIComponent(json)))}`
}
