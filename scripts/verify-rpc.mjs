/**
 * Read-only live verification against GIWA Sepolia (chain 91342).
 *
 *   node scripts/verify-rpc.mjs [headChunks]
 *
 * Checks the installed SDK 0.3.9 exports against the live chain:
 *   1. deployment catalog (chain id, protocol version, factory bytecode)
 *   2. real `LaunchCreated` logs from the V4 factory
 *   3. a registered & enabled Config read through the SDK
 *   4. live curve state + exact-input quote + authenticated unsigned swap plan
 *   5. launch prediction (read-only)
 *
 * No private key, no dotenv, no writes. Exit code 0 only when every step passes.
 */
import {
  createPublicClient,
  defineChain,
  formatUnits,
  http,
  parseAbiItem,
} from 'viem'
import {
  AmmoraV4LaunchCurveClient,
  classifyAmmoraV4ExactInputFill,
  getAmmoraV4ConfigAtBlock,
  getAmmoraV4PredictedLaunchAtBlock,
  giwaSepoliaAutoRouteDeployment as deployment,
} from '@ammora-protocol/sdk'

const chunks = Number(process.argv[2] ?? '3')
const chain = defineChain({
  id: deployment.chain.id,
  name: deployment.chain.name,
  nativeCurrency: deployment.chain.nativeCurrency,
  rpcUrls: { default: { http: [deployment.chain.rpcUrls[0]] } },
  blockExplorers: { default: { name: 'GIWA Sepolia Explorer', url: deployment.chain.blockExplorerUrl } },
})
const client = createPublicClient({ chain, transport: http(deployment.chain.rpcUrls[0], { retryCount: 1 }) })
const core = {
  configRegistry: deployment.contracts.launch.configRegistry,
  launchFactory: deployment.contracts.launch.factory,
  graduationAdapter: deployment.contracts.launch.graduationAdapter,
  feePolicy: deployment.contracts.launch.feePolicy,
}
const event = parseAbiItem(
  'event LaunchCreated(address indexed token, address indexed curve, address indexed creator, uint256 configId, bytes32 configHash, uint16 protocolVersion, string metadataURI)',
)

let failures = 0
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures += 1
}

check('deployment chain id is 91342', deployment.chain.id === 91342, String(deployment.chain.id))
check('launch protocol version is 4', deployment.contracts.launch.protocolVersion === 4, `slot ${deployment.slot}`)

const [chainId, head] = await Promise.all([client.getChainId(), client.getBlockNumber()])
check('RPC eth_chainId', chainId === 91342, String(chainId))
const code = await client.getCode({ address: deployment.contracts.launch.factory })
check('launch factory has bytecode', Boolean(code && code !== '0x'), `head block ${head}`)

// 2. LaunchCreated logs, 10k-block chunks (the RPC limit on GIWA Sepolia).
const launches = []
for (let i = 0; i < chunks; i++) {
  const to = head - BigInt(i) * 9999n
  const from = to - 9998n
  const logs = await client.getLogs({
    address: deployment.contracts.launch.factory,
    event,
    fromBlock: from,
    toBlock: to,
  })
  launches.push(...logs)
}
check('eth_getLogs returns LaunchCreated events', launches.length > 0, `${launches.length} logs in ${chunks} chunks`)
if (launches.length === 0) {
  console.log('\nNo launch in the scanned window; cannot continue curve checks.')
  process.exit(1)
}
const newest = launches[launches.length - 1]
console.log(
  `      newest: ${newest.args.token} curve ${newest.args.curve} config #${newest.args.configId} block ${newest.blockNumber}`,
)

// 3. Config read through the SDK.
const snapshot = await getAmmoraV4ConfigAtBlock(client, core.configRegistry, newest.args.configId, head)
check('SDK reads the launch Config', snapshot.configId === newest.args.configId, `enabled=${snapshot.enabled}`)
check('Config hash matches the log', snapshot.configHash === newest.args.configHash)

// 4. Curve state, quote and an authenticated unsigned plan.
const curve = new AmmoraV4LaunchCurveClient(client, newest.args.curve, core)
const state = await curve.getState()
check('curve state reads', state.baseToken.toLowerCase() === newest.args.token.toLowerCase(), `status ${state.status}`)

const amountIn = 1_000_000_000_000_000n // 0.001 WETH
const quote = await curve.quoteExactInputAtBlock(amountIn, false, head)
check('live exact-input quote', quote.amountOut > 0n, `${formatUnits(quote.amountOut, 9, 6)} base out`)
const fill = classifyAmmoraV4ExactInputFill(quote, false)
console.log(`      fill=${fill.kind} fee=${quote.fee} asOfBlock=${quote.asOfBlock}`)

const plan = await curve.planSwapExactInput({
  includedAmountIn: amountIn,
  baseForQuote: false,
  allowPartialFill: fill.allowPartialFill,
  slippageBps: 100,
  recipient: '0x0000000000000000000000000000000000000001',
  deadline: BigInt(Math.floor(Date.now() / 1000) + 900),
})
check('unsigned swap plan builds', plan.transaction.data.startsWith('0xe955c786'), `minimumOut ${plan.quote.minimumAmountOut}`)
check(
  'approval requirement points at the curve',
  plan.approvalRequirement.spender.toLowerCase() === newest.args.curve.toLowerCase(),
  `${plan.approvalRequirement.token} → ${plan.approvalRequirement.spender}`,
)

// 5. Launch prediction (read-only; nonce-sensitive preview).
const predicted = await getAmmoraV4PredictedLaunchAtBlock(
  client,
  deployment.contracts.launch.factory,
  '0x0000000000000000000000000000000000000001',
  newest.args.configId,
  'data:application/json;base64,e30=',
  head,
)
check('launch prediction reads', Boolean(predicted.token && predicted.curve), `${predicted.token} / ${predicted.curve}`)

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`} · head block ${head}`)
process.exit(failures === 0 ? 0 : 1)
