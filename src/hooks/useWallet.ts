import { useCallback, useEffect, useMemo, useState } from 'react'
import { createWalletClient, custom, type Address, type WalletClient } from 'viem'
import { chain, chainParam } from '../lib/chain'

type Eip1193Provider = {
  request: (args: { method: string; params?: unknown }) => Promise<unknown>
  on?: (event: string, handler: (...args: unknown[]) => void) => void
  removeListener?: (event: string, handler: (...args: unknown[]) => void) => void
}

declare global {
  interface Window {
    ethereum?: Eip1193Provider
  }
}

export type WalletStatus = 'idle' | 'connecting' | 'connected'

export type Wallet = {
  address?: Address
  chainId?: number
  status: WalletStatus
  error?: string
  hasProvider: boolean
  connect: () => Promise<void>
  disconnect: () => void
  ensureChain: () => Promise<void>
}

export function getWalletClient(account: Address): WalletClient {
  const provider = window.ethereum
  if (!provider) throw new Error('No injected wallet found in this browser.')
  return createWalletClient({ account, chain, transport: custom(provider) })
}

export function useWallet(): Wallet {
  const [address, setAddress] = useState<Address>()
  const [chainId, setChainId] = useState<number>()
  const [status, setStatus] = useState<WalletStatus>('idle')
  const [error, setError] = useState<string>()
  const [hasProvider, setHasProvider] = useState(false)

  useEffect(() => {
    const provider = window.ethereum
    setHasProvider(Boolean(provider))
    if (!provider?.on) return
    const onAccounts = (...args: unknown[]) => {
      const accounts = (args[0] as string[] | undefined) ?? []
      setAddress(accounts[0] as Address | undefined)
      if (!accounts[0]) setStatus('idle')
    }
    const onChain = (...args: unknown[]) => {
      const next = args[0] as string | undefined
      setChainId(next ? Number.parseInt(next, 16) : undefined)
    }
    provider.on('accountsChanged', onAccounts)
    provider.on('chainChanged', onChain)
    return () => {
      provider.removeListener?.('accountsChanged', onAccounts)
      provider.removeListener?.('chainChanged', onChain)
    }
  }, [])

  const ensureChain = useCallback(async () => {
    const provider = window.ethereum
    if (!provider) throw new Error('No injected wallet found in this browser.')
    const current = (await provider.request({ method: 'eth_chainId' })) as string
    if (Number.parseInt(current, 16) === chain.id) {
      setChainId(chain.id)
      return
    }
    try {
      await provider.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: chainParam.chainId }],
      })
    } catch (switchError) {
      const code = (switchError as { code?: number }).code
      // 4902 = chain unknown to the wallet; register GIWA Sepolia, then switch again.
      if (code !== 4902) throw switchError
      await provider.request({ method: 'wallet_addEthereumChain', params: [chainParam] })
      await provider.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: chainParam.chainId }],
      })
    }
    setChainId(chain.id)
  }, [])

  const connect = useCallback(async () => {
    setError(undefined)
    const provider = window.ethereum
    if (!provider) {
      setError('No injected wallet (MetaMask, Rabby, …) found in this browser.')
      return
    }
    setStatus('connecting')
    try {
      const client = createWalletClient({ chain, transport: custom(provider) })
      const accounts = await client.requestAddresses()
      if (!accounts[0]) throw new Error('The wallet returned no account.')
      setAddress(accounts[0])
      await ensureChain()
      const live = (await provider.request({ method: 'eth_chainId' })) as string
      setChainId(Number.parseInt(live, 16))
      setStatus('connected')
    } catch (cause) {
      setStatus('idle')
      setError(cause instanceof Error ? cause.message : 'Wallet connection was rejected.')
    }
  }, [ensureChain])

  const disconnect = useCallback(() => {
    setAddress(undefined)
    setStatus('idle')
    setError(undefined)
  }, [])

  return useMemo(
    () => ({ address, chainId, status, error, hasProvider, connect, disconnect, ensureChain }),
    [address, chainId, status, error, hasProvider, connect, disconnect, ensureChain],
  )
}
