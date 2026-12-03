import { createPublicClient, defineChain, http, type Address, type PublicClient } from 'viem'
import { giwaSepoliaAutoRouteDeployment, type AmmoraV4CoreAddresses } from '@ammora-protocol/sdk'

/** The reviewed Ammora V4 auto-route deployment for GIWA Sepolia (chain 91342). */
export const deployment = giwaSepoliaAutoRouteDeployment

export const RPC_URL = deployment.chain.rpcUrls[0]
export const EXPLORER = deployment.chain.blockExplorerUrl
export const CHAIN_ID = deployment.chain.id

export const chain = defineChain({
  id: deployment.chain.id,
  name: deployment.chain.name,
  nativeCurrency: deployment.chain.nativeCurrency,
  rpcUrls: { default: { http: [RPC_URL] } },
  blockExplorers: { default: { name: 'GIWA Sepolia Explorer', url: EXPLORER } },
  testnet: true,
})

export const publicClient: PublicClient = createPublicClient({
  chain,
  transport: http(RPC_URL, { retryCount: 2, timeout: 30_000 }),
})

/** V4 core bindings every curve read/plan is verified against. */
export const CORE: AmmoraV4CoreAddresses = {
  configRegistry: deployment.contracts.launch.configRegistry,
  launchFactory: deployment.contracts.launch.factory,
  graduationAdapter: deployment.contracts.launch.graduationAdapter,
  feePolicy: deployment.contracts.launch.feePolicy,
}

export const FACTORY = deployment.contracts.launch.factory as Address
export const CONFIG_REGISTRY = deployment.contracts.launch.configRegistry as Address
export const WETH = deployment.contracts.tokens.wrappedNative as Address
export const QUOTE_SYMBOL = 'WETH'
export const QUOTE_DECIMALS = 18
export const SCAN_START_BLOCK = deployment.startBlock

export const chainParam = {
  chainId: `0x${CHAIN_ID.toString(16)}`,
  chainName: deployment.chain.name,
  nativeCurrency: deployment.chain.nativeCurrency,
  rpcUrls: [RPC_URL],
  blockExplorerUrls: [EXPLORER],
}

export const explorerTx = (hash: string) => `${EXPLORER}/tx/${hash}`
export const explorerAddress = (address: string) => `${EXPLORER}/address/${address}`

/** WETH wrap model used with `buildAmmoraPortableWrapTransaction`. */
export const nativeAssetModel = {
  kind: 'WRAPPED_ERC20',
  nativeDecimals: deployment.chain.nativeCurrency.decimals,
  wrappedToken: WETH,
  wrappedTokenDecimals: QUOTE_DECIMALS,
  nativeRouter: deployment.contracts.routers.native as Address,
} as const
