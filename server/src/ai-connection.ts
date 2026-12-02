import { lookup } from 'node:dns'
import { lookup as resolveHost } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import type { Request } from 'express'
import { Agent } from 'undici'
import type { StudioConfig } from '../../shared/types.js'
import { HttpError } from './store.js'

const nonPublic = new BlockList()
for (const [network, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) nonPublic.addSubnet(network, bits)
for (const [network, bits] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
] as const) nonPublic.addSubnet(network, bits, 'ipv6')
const globalIPv6 = new BlockList()
globalIPv6.addSubnet('2000::', 3, 'ipv6')

function publicAddress(address: string, family: number) {
  return family === 4 ? !nonPublic.check(address, 'ipv4') :
    family === 6 && globalIPv6.check(address, 'ipv6') && !nonPublic.check(address, 'ipv6')
}

const publicDispatcher = new Agent({
  connect: {
    // Use the checked DNS answers for the actual connection.
    lookup(host, options, callback) {
      lookup(host, { ...options, all: true }, (error, answers) => {
        if (error) return callback(error, '')
        const allowed = answers.filter(answer => publicAddress(answer.address, answer.family))
        if (!allowed.length) return callback(new Error('AI endpoint must resolve to a public address'), '')
        if (options.all) return callback(null, allowed)
        const [{ address, family }] = allowed
        callback(null, address, family)
      })
    },
  },
})

export async function connectionOptions(config: StudioConfig, req: Request) {
  const baseUrl = req.get('X-AI-Base-Url')?.trim() || config.baseUrl
  const apiKey = req.get('X-AI-Api-Key')?.trim() || config.apiKey
  const model = req.get('X-AI-Model')?.trim() || config.model
  const override = baseUrl !== config.baseUrl
  const publicMode = process.env.STUDIO_PUBLIC === '1'
  if (publicMode || override) {
    const url = URL.canParse(baseUrl) ? new URL(baseUrl) : undefined
    const badUrl = () => new HttpError(400, publicMode
      ? '公网模式下，API Base URL 必须是可解析到公网 IP 的 HTTPS 地址'
      : 'API Base URL 必须是有效的 HTTP 或 HTTPS 地址')
    if (!url || (url.protocol !== 'https:' && (publicMode || url.protocol !== 'http:')) ||
        url.username || url.password || url.search || url.hash) throw badUrl()
    if (publicMode) {
      const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
      if (host === 'localhost' || host.endsWith('.localhost')) throw badUrl()
      const family = isIP(host)
      const addresses = family ? [{ address: host, family }] :
        await resolveHost(host, { all: true }).catch(() => { throw badUrl() })
      if (!addresses.length || addresses.some(({ address, family }) => !publicAddress(address, family))) throw badUrl()
    }
  }
  if (override && !req.get('X-AI-Api-Key')?.trim()) throw new HttpError(400, '使用自定义 API Base URL 时请填写自己的 API Key')
  const request: typeof fetch = (input, init) => {
    const options = { ...init, redirect: 'error' as const, ...(publicMode ? { dispatcher: publicDispatcher } : {}) }
    return fetch(input, options)
  }
  return { baseUrl, apiKey, model, request }
}
