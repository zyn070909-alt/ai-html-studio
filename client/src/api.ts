import { projectAssetPath } from '../../shared/render'
import type { Asset, StudioConfig } from '../../shared/types'

export type AIConfig = Pick<StudioConfig, 'baseUrl' | 'apiKey' | 'model'>
export type ServerConfig = Omit<StudioConfig, 'apiKey'> & { hasServerApiKey: boolean }
const aiConfigKey = 'studio-ai-config'
let assetAccess = ''

function workspaceId() {
  const key = 'studio-workspace-id'
  const stored = localStorage.getItem(key)
  if (stored && /^[a-zA-Z0-9_-]{8,64}$/.test(stored)) return stored
  const random = crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
    byte.toString(16).padStart(2, '0')).join('')
  const id = `ws_${random}`
  localStorage.setItem(key, id)
  return id
}

export function readAIConfig(): AIConfig | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(aiConfigKey) ?? 'null')
    if (value && typeof value.baseUrl === 'string' && typeof value.model === 'string' && typeof value.apiKey === 'string') {
      return { baseUrl: value.baseUrl, apiKey: value.apiKey, model: value.model }
    }
  } catch { /* Use the initial settings if the stored value is invalid. */ }
}

export function saveAIConfig({ baseUrl, apiKey, model }: AIConfig) {
  const settings = { baseUrl: baseUrl.trim().replace(/\/+$/, ''), apiKey: apiKey.trim(), model: model.trim() }
  if (Object.values(settings).some(value => /[^\x20-\x7e]/.test(value))) {
    throw new Error('API 地址、密钥和模型名称必须使用英文字符，并且不能换行')
  }
  localStorage.setItem(aiConfigKey, JSON.stringify(settings))
  return settings
}

export async function apiFetch(path: string, init?: RequestInit) {
  const headers = new Headers(init?.headers)
  headers.set('X-Studio-Workspace', workspaceId())
  const response = await fetch(`/api${path}`, { ...init, headers })
  assetAccess = response.headers.get('X-Studio-Asset-Access') ?? assetAccess
  return response
}

export function aiHeaders() {
  const settings = readAIConfig()
  if (!settings) return {}
  return Object.fromEntries(Object.entries({
    'X-AI-Base-Url': settings.baseUrl,
    'X-AI-Api-Key': settings.apiKey,
    'X-AI-Model': settings.model,
  }).filter(([, value]) => Boolean(value)))
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const form = body instanceof FormData
  const response = await apiFetch(path, {
    method,
    headers: body !== undefined && !form ? { 'Content-Type': 'application/json' } : undefined,
    body: body === undefined ? undefined : form ? body : JSON.stringify(body),
  })
  if (!response.ok) {
    const result = await response.json().catch(() => ({}))
    throw new Error(result.error ?? `请求失败（${response.status}）`)
  }
  return (response.status === 204 ? undefined : await response.json()) as T
}

export const projectPath = (id: string) => `/projects/${encodeURIComponent(id)}`
export function displayAssetUrl(id: string, filename: string) {
  return `${projectAssetPath(id, filename)}${assetAccess ? `?assetAccess=${assetAccess}` : ''}`
}
export const assetUrl = (id: string, asset: Asset) => displayAssetUrl(id, asset.filename)

export async function prepareImage(file: File) {
  const form = new FormData()
  form.append('file', file)
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (image.naturalWidth && image.naturalHeight) {
      form.append('width', String(image.naturalWidth))
      form.append('height', String(image.naturalHeight))
    }
  } finally {
    URL.revokeObjectURL(url)
  }
  return form
}
