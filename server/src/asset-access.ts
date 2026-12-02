import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { defaultWorkspace, HttpError, safeWorkspace } from './store.js'

// Image elements and sandboxed canvases cannot supply the workspace header.
// This opaque credential grants read access only on the asset route.
const key = randomBytes(32)

export function assetAccess(workspace: string) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  return Buffer.concat([nonce, cipher.update(workspace, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64url')
}

export function assetWorkspace(value: unknown) {
  if (typeof value === 'string' && /^[\w-]{46,123}$/.test(value)) {
    try {
      const bytes = Buffer.from(value, 'base64url')
      const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
      decipher.setAuthTag(bytes.subarray(-16))
      const workspace = Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString('utf8')
      if (workspace === defaultWorkspace || safeWorkspace(workspace)) return workspace
    } catch { /* Invalid or expired credential. */ }
  }
  throw new HttpError(404, '找不到素材')
}
