import { randomUUID } from 'node:crypto'
import { existsSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import express, { type ErrorRequestHandler } from 'express'
import multer from 'multer'
import { canvasWidths, type Asset, type CanvasWidth, type ProjectState } from '../../shared/types.js'
import { mapProjectAssets, mapProjectThemeAssets, projectAssetPath, studioDocument, tailwindRuntimePath } from '../../shared/render.js'
import { stylePresets } from '../../shared/presets.js'
import { maxDocumentChars, maxDocuments, type AttachedDocument } from '../../shared/ai.js'
import { extractDocument } from './documents.js'
import { generate, refine } from './ai.js'
import { assetAccess, assetWorkspace } from './asset-access.js'
import { closeExportBrowser, exportHtml, exportPdf, exportPng, exportPptx, renderState } from './export.js'
import { sectionHtml } from './html.js'
import { makeDemo } from './seed.js'
import { createShare, safeShareAsset, sharePath } from './share.js'
import {
  assetsPath, checkAssetQuota, createProject, currentWorkspace, defaultWorkspace, deleteProject, getConfig,
  HttpError, initStorage, inWorkspace, listProjects, listSnapshots, readProject, restoreSnapshot, safeId,
  safeWorkspace, saveConfig, saveProject, seedWorkspace, undoProject, writeAtomic,
} from './store.js'

const app = express()
const require = createRequire(import.meta.url)
const browserRuntime = require.resolve('@tailwindcss/browser')
const repo = resolve(dirname(browserRuntime), '../../../..')
const clientDist = join(repo, 'client', 'dist')
const publicMode = process.env.STUDIO_PUBLIC === '1'

app.disable('x-powered-by')
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1)
app.get('/api/health', (_req, res) => res.json({ ok: true, public: publicMode }))

if (publicMode) {
  const windowMs = 60_000
  const limit = 30
  const requestsByIp = new Map<string, number[]>()
  setInterval(() => {
    const cutoff = performance.now() - windowMs
    for (const [ip, timestamps] of requestsByIp) {
      if (timestamps.at(-1)! <= cutoff) requestsByIp.delete(ip)
    }
  }, windowMs).unref()

  app.all([
    '/api/projects/:id/ai/*action',
    '/api/projects/:id/export/*format',
    '/api/projects/:id/share',
    '/api/projects/:id/documents/extract',
  ], (req, res, next) => {
    const ip = req.ip ?? req.socket.remoteAddress ?? ''
    const now = performance.now()
    const recent = (requestsByIp.get(ip) ?? []).filter(time => time > now - windowMs)
    if (recent.length >= limit) {
      res.set('Retry-After', String(Math.ceil((recent[0] + windowMs - now) / 1000)))
      throw new HttpError(429, '请求过于频繁，请稍后再试')
    }
    recent.push(now)
    requestsByIp.set(ip, recent)
    next()
  })
}

app.use(express.json({ limit: '4mb' }))
app.get(tailwindRuntimePath, (_req, res) => res.sendFile(basename(browserRuntime), { root: dirname(browserRuntime) }))
app.use('/api', (req, res, next) => {
  const header = req.get('X-Studio-Workspace')
  if (header !== undefined && !safeWorkspace(header)) throw new HttpError(400, '工作区标识无效')
  const assetRequest = /^\/projects\/[^/]+\/assets\/[^/]+$/.test(req.path) && ['GET', 'HEAD'].includes(req.method)
  const assetScope = header === undefined && assetRequest && req.query.assetAccess !== undefined
    ? assetWorkspace(req.query.assetAccess) : undefined
  const renderRequest = /^\/projects\/[^/]+\/render$/.test(req.path) && typeof req.query.ticket === 'string'
  if (publicMode && header === undefined && !assetScope && !renderRequest) {
    throw new HttpError(400, '请提供工作区标识')
  }
  const workspace = header ?? assetScope ?? defaultWorkspace
  res.vary('X-Studio-Workspace').set('Cache-Control', 'private, no-store')
  if (header !== undefined) res.set('X-Studio-Asset-Access', assetAccess(workspace))
  res.locals.workspace = workspace
  inWorkspace(workspace, next)
})

const bad = (message: string): never => { throw new HttpError(400, message) }
const object = (value: unknown): Record<string, unknown> => {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return bad('请求内容必须是对象')
}
function string(value: unknown, label: string, max = 120): string {
  if (typeof value === 'string' && value.length <= max) return value
  return bad(`${label}格式无效`)
}
function title(value: unknown) {
  return string(value, '标题').trim() || bad('请输入标题')
}
function width(value: unknown): CanvasWidth {
  if (canvasWidths.includes(value as CanvasWidth)) return value as CanvasWidth
  return bad('不支持此画布宽度')
}
function blockExists(state: ProjectState, id: string) {
  if (!safeId(id) || !Object.hasOwn(state.blocks, id)) throw new HttpError(404, '找不到区块')
}
function section(value: unknown, id: string) {
  return sectionHtml(string(value, '区块 HTML', 3_000_000), id)
}

app.get('/api/projects', (_req, res) => {
  seedWorkspace(() => makeDemo(repo))
  res.json(listProjects())
})
app.post('/api/projects', (req, res) => {
  const body = object(req.body)
  const now = new Date().toISOString()
  const id = randomUUID()
  const blockId = randomUUID()
  const state: ProjectState = {
    project: {
      id, title: title(body.title), canvasWidth: width(body.canvasWidth ?? 750),
      themeVars: {}, blockOrder: [blockId], blockTitles: { [blockId]: '开篇' },
      sliceLines: [], assets: [], createdAt: now, updatedAt: now,
    },
    blocks: {
      [blockId]: `<section data-block-id="${blockId}" class="px-16 py-24"><h1 class="text-5xl font-bold">在这里写下标题</h1><p class="mt-6 text-xl text-[var(--text-muted)]">双击这段文字开始编辑。</p></section>`,
    },
  }
  createProject(state)
  res.status(201).json(state)
})
app.get('/api/projects/:id', (req, res) => res.json(readProject(req.params.id)))
function renderPort() {
  const address = listener.address()
  if (!address || typeof address === 'string') throw new HttpError(500, '导出服务尚未启动。')
  return address.port
}
function exportLines(body: Record<string, unknown>, project: ProjectState['project']): number[] {
  const lines = body.sliceLines === undefined ? project.sliceLines ?? [] : body.sliceLines
  if (!Array.isArray(lines) || lines.some(line => typeof line !== 'number' || !Number.isFinite(line))) {
    return bad('裁切线位置无效')
  }
  return lines
}

app.get('/api/projects/:id/render', (req, res) => {
  const { state, workspace } = renderState(req.params.id, typeof req.query.ticket === 'string' ? req.query.ticket : undefined)
  const origin = `http://127.0.0.1:${renderPort()}`
  const access = assetAccess(workspace)
  const { project } = state
  const assetUrl = (filename: string) => `${projectAssetPath(project.id, filename)}?assetAccess=${access}`
  const render = {
    project: { ...project, themeVars: mapProjectThemeAssets(project, assetUrl) },
    blocks: Object.fromEntries(Object.entries(state.blocks).map(([id, html]) => [id, mapProjectAssets(html, project, assetUrl)])),
  }
  res.type('html').send(studioDocument(render, origin, randomUUID()))
})
app.post('/api/projects/:id/export/png', (req, res) => {
  const state = readProject(req.params.id)
  const body = object(req.body ?? {})
  const scale = body.scale === undefined ? getConfig().exportScale : body.scale
  if (scale !== 2 && scale !== 3) return bad('导出倍率必须为 2× 或 3×')
  return exportPng(res, renderPort(), state, scale, exportLines(body, state.project))
})
app.post('/api/projects/:id/export/pdf', (req, res) => {
  const state = readProject(req.params.id)
  const body = object(req.body ?? {})
  const mode = body.mode === undefined ? 'seamless' : body.mode
  if (mode !== 'seamless' && mode !== 'paged') return bad('PDF 分页模式无效')
  return exportPdf(res, renderPort(), state, mode, exportLines(body, state.project))
})
app.post('/api/projects/:id/export/html', (req, res) => exportHtml(res, renderPort(), readProject(req.params.id)))
app.post('/api/projects/:id/export/pptx', (req, res) => {
  const state = readProject(req.params.id)
  const body = object(req.body ?? {})
  const mode = body.mode === undefined ? 'sliced' : body.mode
  if (mode !== 'sliced' && mode !== 'seamless') return bad('PPTX 分页模式无效')
  return exportPptx(res, renderPort(), state, mode, exportLines(body, state.project))
})
app.post('/api/projects/:id/share', (req, res) => res.status(201).json(createShare(readProject(req.params.id))))

app.get('/s/:shareId', (req, res) => {
  res.set({
    'Content-Security-Policy': 'sandbox allow-scripts; frame-ancestors \'none\'',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  }).sendFile('index.html', { root: sharePath(req.params.shareId) })
})
app.get('/s/:shareId/assets/:filename', (req, res) => {
  const { shareId, filename } = req.params
  if (!safeShareAsset(filename)) throw new HttpError(404, '找不到素材')
  res.set({
    'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
    'X-Content-Type-Options': 'nosniff',
  }).sendFile(filename, { root: join(sharePath(shareId), 'assets') })
})

app.patch('/api/projects/:id', (req, res) => {
  const previous = readProject(req.params.id)
  const next = structuredClone(previous)
  const { project } = next
  const body = object(req.body)
  if ('title' in body) project.title = title(body.title)
  if ('canvasWidth' in body) project.canvasWidth = width(body.canvasWidth)
  if ('themeVars' in body) {
    project.themeVars = Object.fromEntries(Object.entries(object(body.themeVars)).map(([key, value]) => {
      if (!/^--[\w-]+$/.test(key)) return bad('主题变量名称无效')
      return [key, string(value, '主题变量', 500)]
    }))
  }
  if ('blockTitles' in body) {
    for (const [id, value] of Object.entries(object(body.blockTitles))) {
      blockExists(previous, id)
      project.blockTitles[id] = title(value)
    }
  }
  if ('sliceLines' in body) {
    const lines = body.sliceLines
    if (!Array.isArray(lines) || lines.some(line => typeof line !== 'number' || !Number.isFinite(line) || line < 0)) {
      return bad('裁切线位置无效')
    }
    project.sliceLines = lines
  }
  const label = 'sliceLines' in body ? '调整裁切线' : 'themeVars' in body ? '修改外观' : undefined
  res.json(saveProject(next, previous, label))
})
app.delete('/api/projects/:id', (req, res) => {
  deleteProject(req.params.id)
  res.status(204).end()
})

app.put('/api/projects/:id/blocks-order', (req, res) => {
  const previous = readProject(req.params.id)
  const next = structuredClone(previous)
  const { blockOrder } = object(req.body)
  if (!Array.isArray(blockOrder) || blockOrder.length !== previous.project.blockOrder.length ||
      new Set(blockOrder).size !== blockOrder.length ||
      blockOrder.some(id => typeof id !== 'string' || !Object.hasOwn(previous.blocks, id))) {
    return bad('区块顺序必须包含每个区块一次')
  }
  next.project.blockOrder = blockOrder
  res.json(saveProject(next, previous, '调整区块顺序'))
})
app.put('/api/projects/:id/blocks/:blockId', (req, res) => {
  const { id, blockId } = req.params
  const previous = readProject(id)
  blockExists(previous, blockId)
  const next = structuredClone(previous)
  next.blocks[blockId] = section(object(req.body).html, blockId)
  res.json(saveProject(next, previous, '修改区块'))
})
app.post('/api/projects/:id/blocks', (req, res) => {
  const previous = readProject(req.params.id)
  const next = structuredClone(previous)
  const body = object(req.body ?? {})
  const blockId = randomUUID()
  const sourceId = body.duplicateFrom === undefined ? undefined : string(body.duplicateFrom, '区块编号')
  if (sourceId !== undefined) blockExists(previous, sourceId)
  const { blockOrder, blockTitles } = next.project
  blockOrder.splice(sourceId ? blockOrder.indexOf(sourceId) + 1 : blockOrder.length, 0, blockId)
  blockTitles[blockId] = body.title !== undefined ? title(body.title) :
    sourceId ? `${blockTitles[sourceId]}（副本）`.slice(0, 120) : '新区块'
  const html = sourceId ? previous.blocks[sourceId] :
    body.html ?? '<section class="px-16 py-16"><h2 class="text-3xl font-bold">新区块</h2><p class="mt-4 text-lg">双击这里编辑文字。</p></section>'
  next.blocks[blockId] = section(html, blockId)
  res.status(201).json({ ...saveProject(next, previous, sourceId ? '复制区块' : '添加区块'), blockId })
})
app.delete('/api/projects/:id/blocks/:blockId', (req, res) => {
  const { id, blockId } = req.params
  const previous = readProject(id)
  blockExists(previous, blockId)
  const next = structuredClone(previous)
  next.project.blockOrder = next.project.blockOrder.filter(block => block !== blockId)
  delete next.project.blockTitles[blockId]
  delete next.blocks[blockId]
  res.json(saveProject(next, previous, '删除区块'))
})

function updateAsset(asset: Asset, values: Record<string, unknown>) {
  if ('caption' in values) asset.caption = string(values.caption, '描述', 300).replace(/[\r\n]+/g, ' ')
  for (const key of ['width', 'height'] as const) {
    if (!(key in values)) continue
    const dimension = Number(values[key])
    if (!Number.isInteger(dimension) || dimension <= 0 || dimension > 100_000 ||
        !['number', 'string'].includes(typeof values[key])) return bad('图片尺寸无效')
    asset[key] = dimension
  }
}

const imageTypes: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/svg+xml': 'svg', 'image/avif': 'avif', 'image/bmp': 'bmp', 'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
}
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 1, fields: 3, fieldSize: 1024 },
})
const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0, parts: 1 },
}).single('file')
app.post<{ id: string }>('/api/projects/:id/documents/extract', (req, res, next) => {
  readProject(req.params.id)
  documentUpload(req, res, error => {
    if (error instanceof multer.MulterError) {
      return next(new HttpError(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400, '请选择一个不超过 10 MB 的文档'))
    }
    next(error)
  })
}, async (req, res) => {
  res.json(await extractDocument(req.file))
})

app.post<{ id: string }>('/api/projects/:id/assets', upload.single('file'), (req, res) => inWorkspace(res.locals.workspace, () => {
  const previous = readProject(req.params.id)
  const file = req.file
  if (!file || !Object.hasOwn(imageTypes, file.mimetype) || !file.size) return bad('请选择支持的图片文件')
  checkAssetQuota(file.size)
  const id = randomUUID()
  const asset: Asset = {
    id, filename: `${id}.${imageTypes[file.mimetype]}`,
    originalName: Buffer.from(file.originalname, 'latin1').toString('utf8'),
  }
  updateAsset(asset, object(req.body))
  const next = structuredClone(previous)
  next.project.assets.push(asset)
  const path = join(assetsPath(req.params.id), asset.filename)
  writeAtomic(path, file.buffer)
  try {
    res.status(201).json({ ...saveProject(next, previous), assetId: id })
  } catch (error) {
    rmSync(path, { force: true })
    throw error
  }
}))
app.patch('/api/projects/:id/assets/:assetId', (req, res) => {
  const previous = readProject(req.params.id)
  const next = structuredClone(previous)
  const asset = next.project.assets.find(item => item.id === req.params.assetId)
  if (!asset) throw new HttpError(404, '找不到素材')
  updateAsset(asset, object(req.body))
  res.json(saveProject(next, previous))
})
app.get('/api/projects/:id/assets/:filename', (req, res) => {
  const { id, filename } = req.params
  const { project } = readProject(id)
  if (!project.assets.some(asset => asset.filename === filename)) throw new HttpError(404, '找不到素材')
  res.set({
    'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
    'X-Content-Type-Options': 'nosniff',
  }).sendFile(filename, { root: assetsPath(id) })
})

app.get('/api/projects/:id/snapshots', (req, res) => res.json(listSnapshots(req.params.id)))
app.post('/api/projects/:id/snapshots/:snapshotId/restore', (req, res) => {
  res.json(restoreSnapshot(req.params.id, req.params.snapshotId))
})
app.post('/api/projects/:id/undo', (req, res) => res.json(undoProject(req.params.id)))
function attachedAssets(state: ProjectState, value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) return bad('图片附件必须是数组')
  const available = new Set(state.project.assets.map(asset => asset.id))
  const ids = value.map(id => string(id, '图片编号'))
  if (ids.some(id => !available.has(id))) return bad('找不到项目中的图片附件')
  return [...new Set(ids)]
}

function attachedDocuments(value: unknown): AttachedDocument[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > maxDocuments) return bad(`每次最多附加 ${maxDocuments} 个文档`)
  return value.map(item => {
    const { name, text } = object(item)
    return {
      name: string(name, '文档名称', 255).trim() || bad('文档名称不能为空'),
      text: string(text, '文档正文', maxDocumentChars).trim() || bad('文档正文不能为空'),
    }
  })
}

app.post('/api/projects/:id/ai/generate', (req, res) => {
  const body = object(req.body)
  const { prompt, presetId, mode = 'replace', attachedAssetIds } = body
  if (mode !== 'replace' && mode !== 'append') return bad('生成模式无效')
  const preset = stylePresets.find(item => item.id === presetId)
  if (presetId !== undefined && !preset) return bad('找不到风格预设')
  const instruction = string(prompt, '生成指令', 20_000).trim() || bad('请输入生成指令')
  const state = readProject(req.params.id)
  return generate(res, state, instruction, mode, attachedAssets(state, attachedAssetIds), attachedDocuments(body.attachedDocuments), preset)
})
app.post('/api/projects/:id/ai/refine', (req, res) => {
  const state = readProject(req.params.id)
  const body = object(req.body)
  const blockId = string(body.blockId, '区块编号')
  blockExists(state, blockId)
  const prompt = string(body.prompt, '精修指令', 20_000).trim() || bad('请输入精修指令')
  return refine(res, state, blockId, prompt, attachedAssets(state, body.attachedAssetIds), attachedDocuments(body.attachedDocuments))
})
function configResponse() {
  const { apiKey, ...config } = getConfig()
  return { ...config, hasServerApiKey: Boolean(apiKey.trim()) }
}
app.get('/api/config', (_req, res) => res.json(configResponse()))
app.put('/api/config', (req, res) => {
  if (currentWorkspace() !== defaultWorkspace) throw new HttpError(403, '请在浏览器设置中保存个人 API 配置')
  const body = object(req.body)
  const config = getConfig()
  for (const field of ['baseUrl', 'apiKey', 'model'] as const) {
    if (field in body) config[field] = string(body[field], field, 2048).trim()
  }
  if ('exportScale' in body) {
    if (body.exportScale !== 2 && body.exportScale !== 3) return bad('不支持此导出倍率')
    config.exportScale = body.exportScale
  }
  if ('exportFormat' in body) {
    if (body.exportFormat !== 'png' && body.exportFormat !== 'pdf' && body.exportFormat !== 'html') return bad('不支持此导出格式')
    config.exportFormat = body.exportFormat
  }
  saveConfig(config)
  res.json(configResponse())
})

app.use('/api', (_req, res) => res.status(404).json({ error: '找不到 API' }))
if (existsSync(clientDist)) app.use(express.static(clientDist))
const handleError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error)
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message })
  if (error instanceof multer.MulterError) return res.status(400).json({ error: '上传失败，请选择一张不超过 20 MB 的图片' })
  if (error.type === 'entity.parse.failed') return res.status(400).json({ error: '请求不是有效的 JSON' })
  if (error.status === 404) return res.status(404).json({ error: '找不到文件' })
  if (error.status === 413) return res.status(413).json({ error: '请求内容过大' })
  console.error(error)
  res.status(500).json({ error: '无法完成操作，请检查本地存储' })
}
app.use(handleError)

initStorage()
if (!publicMode) seedWorkspace(() => makeDemo(repo))
const port = Number(process.env.PORT || 3001)
const host = process.env.HOST || (publicMode ? '0.0.0.0' : '127.0.0.1')
const listener = app.listen(port, host, () => console.log(`AI HTML Studio API listening on http://${host}:${renderPort()}`))

let stopping = false
function shutdown() {
  if (stopping) return
  stopping = true
  const deadline = setTimeout(() => listener.closeAllConnections(), 10_000).unref()
  listener.close(() => {
    clearTimeout(deadline)
    void closeExportBrowser()
  })
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
