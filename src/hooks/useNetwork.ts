import { useCallback, useEffect, useRef, useState } from 'react'
import { FACTORY, publicClient } from '../lib/chain'

export type NetworkState = {
  status: 'checking' | 'live' | 'down'
  chainId?: number
  blockNumber?: bigint
  latencyMs?: number
  factoryCode?: boolean
  updatedAt?: number
  error?: string
}

const POLL_MS = 12_000

export function useNetwork(): NetworkState & { refresh: () => void } {
  const [state, setState] = useState<NetworkState>({ status: 'checking' })
  const busy = useRef(false)

  const poll = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    const started = performance.now()
    try {
      const [chainId, blockNumber] = await Promise.all([
        publicClient.getChainId(),
        publicClient.getBlockNumber(),
      ])
      let factoryCode: boolean | undefined
      try {
        const code = await publicClient.getCode({ address: FACTORY })
        factoryCode = Boolean(code && code !== '0x')
      } catch {
        factoryCode = undefined
      }
      setState({
        status: 'live',
        chainId,
        blockNumber,
        latencyMs: Math.round(performance.now() - started),
        factoryCode,
        updatedAt: Date.now(),
      })
    } catch (cause) {
      setState((prev) => ({
        ...prev,
        status: 'down',
        latencyMs: Math.round(performance.now() - started),
        error: cause instanceof Error ? cause.message : 'RPC request failed',
      }))
    } finally {
      busy.current = false
    }
  }, [])

  useEffect(() => {
    void poll()
    const timer = window.setInterval(() => void poll(), POLL_MS)
    return () => window.clearInterval(timer)
  }, [poll])

  return { ...state, refresh: () => void poll() }
}
