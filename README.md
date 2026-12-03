# jinjinjin

A bonding-curve **launchpad and exchange** for **Ammora V4** on **GIWA Sepolia (chain 91342)**,
built for the Ammora Season 2 Builder Mission — *“Ship an exchange or launchpad with the Ammora SDK.”*

> **GIWA Sepolia Testnet Only · Built with @ammora-protocol/sdk 0.3.9**
> Testnet tokens and ETH have no value.

## What it does

| Tab | What happens on-chain |
| --- | --- |
| **Explore** | Reads real `LaunchCreated` logs from the V4 launch factory (`ammoraLaunchFactoryV4Abi`) over `eth_getLogs`, in 10,000-block chunks (GIWA Sepolia's RPC range cap), paging backwards from the head to the deployment start block. Names/symbols are decoded from the on-chain `metadataURI` data URI. |
| **Trade** | Reads live curve state with `AmmoraV4LaunchCurveClient`, quotes exact input from the curve at a pinned block, builds an authenticated unsigned `planSwapExactInput` (minimum output, deadline, approval requirement, calldata), and — with an injected wallet — wraps ETH→WETH when needed, sends an exact-amount `approve()` when needed, then the swap. The confirmed receipt is reconciled with `parseAmmoraV4SwapReceipt`. |
| **Launch** | Reads a registered Config from the V4 config registry (`getAmmoraV4ConfigAtBlock`), predicts the token/curve (`getAmmoraV4PredictedLaunchAtBlock`), builds the launch with `buildCreateAmmoraV4Launch`, `eth_call`-simulates it, then signs and sends it to the factory. The receipt is parsed with `parseAmmoraV4LaunchCreatedReceipt`. |

The header **Deployment & on-chain status** panel shows `giwaSepoliaAutoRouteDeployment`
(chain id, RPC, factory, config registry, fee policy, graduation adapter, native router, WETH)
plus a live `eth_chainId` / head-block / latency / factory-bytecode check.

## Stack

- Vite 8 + React 19 + TypeScript (strict, `tsc -b` clean)
- `@ammora-protocol/sdk@0.3.9` (exact) and `viem`
- No CLI-only modules (`dotenv`, `fs`, private keys) anywhere in `src/` — every write is signed by the
  connected browser wallet through `window.ethereum`.

## Run locally

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build into dist/
npm run preview    # serve dist/
```

If the TypeScript native compiler aborts with a thread-limit error in a constrained container,
build with `GOMAXPROCS=1 npm run build`.

## Live verification (read-only, no keys)

```bash
npm run verify:rpc
```

The script checks the SDK catalog, `eth_chainId`, factory bytecode, real `LaunchCreated` logs,
a Config snapshot, curve state, a live quote, an unsigned swap plan and launch prediction against
`https://sepolia-rpc.giwa.io`. It exits non-zero if any check fails.

## Deployment

`vite.config.ts` sets `base: './'`, so one `dist/` works unchanged on:

- **GitHub Pages** (project subpath, e.g. `https://<user>.github.io/jinjinjin-ammora/`)
- **Vercel** — framework preset *Vite*, build `npm run build`, output `dist`
- **Netlify** — build `npm run build`, publish `dist`

`dist/` is published to the `gh-pages` branch. `public/.nojekyll` is copied into `dist/` so the
`assets/` folder is served as-is.

## Contracts (from `giwaSepoliaAutoRouteDeployment`, slot `v4-auto-route-20260917`)

| Role | Address |
| --- | --- |
| Launch factory (V4) | `0x35353a2Dab7426EcCAe6f5FB267702a542ab68fA` |
| Config registry | `0x6d043014972b87406C4757a5f2d655A24e0b0aF9` |
| Fee policy | `0x17B44C14F640fD429740FA3220f47a567c62725C` |
| Graduation adapter | `0xF1A0f23036Aae88EEcecd1D9205Dd78c388fe263` |
| Wrapped native (quote asset) | `0x4200000000000000000000000000000000000006` |
| Explorer | https://sepolia-explorer.giwa.io |

## Notes and limits

- Discovery is a **bounded backward scan**, not a full index: “Load older launches” continues from
  the cursor until the deployment start block (36,220,000).
- Quotes are read at one explicit block; the swap is re-simulated (`eth_call`) before signing and
  the minimum output is enforced on-chain.
- Buys pay in WETH. jinjinjin offers a one-click SDK-built `deposit()` wrap when ETH is available.
- Launch creation uses an **already registered and enabled Config** (the form suggests configs seen
  in recent launches and validates the chosen id against the registry).
