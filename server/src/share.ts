import { randomBytes, randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { mapProjectAssets, mapProjectThemeAssets, studioDocument } from '../../shared/render.js'
import type { ProjectState } from '../../shared/types.js'
import { htmlExcerpt, sectionHtml } from './html.js'
import { assetsPath, HttpError, root, writeAtomic } from './store.js'

const sharesPath = join(root, 'shares')
export const safeShareAsset = (name: string) => /^[a-z0-9][a-z0-9.-]{0,119}\.(?:png|jpe?g|webp|gif|svg|avif|bmp|ico)$/i.test(name)

export function sharePath(id: string) {
  if (!/^[a-f0-9]{20}$/.test(id)) throw new HttpError(404, '找不到分享页面')
  return join(sharesPath, id)
}

function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

export function createShare(state: ProjectState) {
  const shareId = randomBytes(10).toString('hex')
  const url = `/s/${shareId}`
  const { project } = state
  const used = new Set<string>()
  const assetUrl = (filename: string) => {
    if (!safeShareAsset(filename)) throw new HttpError(400, '素材文件名无效')
    used.add(filename)
    return `${url}/assets/${filename}`
  }
  const blocks = Object.fromEntries(project.blockOrder.map(id => [
    id, mapProjectAssets(sectionHtml(state.blocks[id], id, 'share'), project, assetUrl),
  ]))
  const themeVars = mapProjectThemeAssets(project, assetUrl)
  const title = escapeHtml(project.title)
  const description = escapeHtml(htmlExcerpt(Object.values(blocks).join('\n'), 180) || project.title)
  const html = studioDocument({ project: { ...project, themeVars }, blocks }, '', randomUUID(), undefined, {
    head: `<title>${title}</title><meta property="og:title" content="${title}"><meta property="og:description" content="${description}">`,
    footer: '<footer id="studio-share-footer"><a href="/">由 AI HTML Studio 创作 · 免费制作同款 →</a></footer>',
  })
  mkdirSync(sharesPath, { recursive: true })
  const staging = mkdtempSync(join(sharesPath, '.tmp-'))
  try {
    const assets = join(staging, 'assets')
    mkdirSync(assets)
    for (const filename of used) copyFileSync(join(assetsPath(project.id), filename), join(assets, filename))
    writeAtomic(join(staging, 'index.html'), html)
    renameSync(staging, sharePath(shareId))
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
  return { shareId, url }
}
