import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { ZipArchive } from 'archiver'
import type { Response } from 'express'
import { PDFDocument } from 'pdf-lib'
import puppeteer, { TimeoutError, type Browser, type CDPSession, type Page } from 'puppeteer-core'
import { sliceIntervals } from '../../shared/render.js'
import type { ProjectState } from '../../shared/types.js'
import { createPptx } from './pptx.js'
import { assetsPath, currentWorkspace, HttpError, readProject } from './store.js'

const renderTickets = new Map<string, { state: ProjectState; workspace: string }>()
const viewportLimit = 4096
const pngPixelLimit = 16000
const printOptions = {
  printBackground: true,
  margin: { top: 0, right: 0, bottom: 0, left: 0 },
}

function exportLimit(name: string, fallback: number, minimum: number) {
  const value = Number(process.env[name] ?? fallback)
  return Number.isSafeInteger(value) && value >= minimum ? value : fallback
}

const exportConcurrency = exportLimit('EXPORT_CONCURRENCY', 2, 1)
const exportMaxQueue = exportLimit('EXPORT_MAX_QUEUE', 10, 0)
const waiting: Array<() => void> = []
let active = 0
let browserPromise: Promise<Browser> | undefined
let browserClosing: Promise<void> | undefined
let idleTimer: NodeJS.Timeout | undefined
let shuttingDown = false

async function launchBrowser() {
  const executablePath = await chromePath()
  return puppeteer.launch({
    executablePath, headless: true, defaultViewport: null, timeout: 15_000,
    handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
    args: process.platform === 'linux'
      ? ['--disable-dev-shm-usage', ...(process.env.STUDIO_DOCKER === '1' || process.getuid?.() === 0 ? ['--no-sandbox'] : [])]
      : [],
  }).catch(error => {
    console.error(error)
    throw new HttpError(500, '无法启动 Chrome 或 Chromium，请检查浏览器安装和 CHROME_PATH。')
  })
}

async function sharedBrowser() {
  await browserClosing
  if (shuttingDown) throw new HttpError(503, '导出服务正在关闭')
  const pending = browserPromise ??= launchBrowser()
  try {
    const browser = await pending
    if (browser.connected) return browser
  } catch (error) {
    if (browserPromise === pending) browserPromise = undefined
    throw error
  }
  if (browserPromise === pending) await closeBrowser()
  return sharedBrowser()
}

async function closeBrowser() {
  const pending = browserPromise
  if (!pending) return browserClosing
  browserPromise = undefined
  browserClosing = pending.then(browser => browser.close()).catch(error => console.error(error))
    .finally(() => { browserClosing = undefined })
  await browserClosing
}

export async function closeExportBrowser() {
  shuttingDown = true
  clearTimeout(idleTimer)
  for (const wake of waiting.splice(0)) wake()
  await closeBrowser()
}

async function acquireExport(signal: AbortSignal) {
  if (active < exportConcurrency) {
    clearTimeout(idleTimer)
    active++
    return
  }
  if (waiting.length >= exportMaxQueue) throw new HttpError(429, '当前导出请求较多，请稍后再试')
  await new Promise<void>((resolve, reject) => {
    const wake = () => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }
    const cancel = () => {
      waiting.splice(waiting.indexOf(wake), 1)
      reject(signal.reason)
    }
    waiting.push(wake)
    signal.addEventListener('abort', cancel, { once: true })
  })
  if (shuttingDown) throw new HttpError(503, '导出服务正在关闭')
}

function releaseExport() {
  const next = waiting.shift()
  if (next) next()
  else if (--active === 0 && !shuttingDown) {
    idleTimer = setTimeout(() => { void closeBrowser() }, 5 * 60_000).unref()
  }
}

export function renderState(id: string, ticket: string | undefined) {
  if (!ticket) return { state: readProject(id), workspace: currentWorkspace() }
  const render = renderTickets.get(ticket)
  if (render?.state.project.id !== id) throw new HttpError(404, '找不到导出画布。')
  return render
}

export async function chromePath() {
  const windowsRoots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
    .filter((path): path is string => Boolean(path))
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/opt/google/chrome/chrome', '/snap/bin/chromium',
    ...windowsRoots.flatMap(root => [
      join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(root, 'Chromium', 'Application', 'chrome.exe'),
    ]),
  ]
  for (const path of candidates) {
    if (!path) continue
    try {
      await access(path, constants.X_OK)
      if ((await stat(path)).isFile()) return path
    } catch { /* Try the next installed browser. */ }
  }
  throw new HttpError(500, '未找到 Chrome 或 Chromium，请安装浏览器或通过 CHROME_PATH 指定可执行文件。')
}

async function nextFrames(page: Page) {
  await page.evaluate(() => new Promise<void>(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  }))
}

async function withRender<T>(
  res: Response, port: number, state: ProjectState, scale: number,
  run: (page: Page, height: number, cdp: CDPSession) => Promise<T>,
) {
  const { id, canvasWidth } = state.project
  const origin = `http://127.0.0.1:${port}`
  const projectPath = `/api/projects/${encodeURIComponent(id)}`
  const renderPath = `${projectPath}/render`
  const abort = new AbortController()
  const onClose = () => abort.abort()
  let acquired = false
  res.once('close', onClose)
  try {
    if (res.destroyed) return
    if (shuttingDown) throw new HttpError(503, '导出服务正在关闭')
    await acquireExport(abort.signal)
    acquired = true
    abort.signal.throwIfAborted()
    const browser = await sharedBrowser()
    abort.signal.throwIfAborted()
    const context = await browser.createBrowserContext()
    let closePage: (() => Promise<void> | undefined) | undefined
    try {
      const page = await context.newPage()
      let closingPage: Promise<void> | undefined
      closePage = () => {
        if (!page.isClosed()) closingPage ??= page.close().catch(error => {
          if (browser.connected) console.error(error)
        })
        return closingPage
      }
      abort.signal.addEventListener('abort', closePage, { once: true })
      abort.signal.throwIfAborted()
      await page.setRequestInterception(true)
      page.on('request', request => {
        const url = URL.canParse(request.url()) ? new URL(request.url()) : undefined
        const allowed = url && (url.protocol === 'data:' || url.protocol === 'blob:' ||
          (url.origin === origin && !url.username && !url.password &&
            (url.pathname === renderPath || url.pathname.startsWith(`${projectPath}/assets/`) ||
              url.pathname.startsWith('/api/vendor/'))))
        return allowed ? request.continue() : request.abort('blockedbyclient')
      })
      const cdp = await page.createCDPSession()
      const setMetrics = (height: number) => cdp.send('Emulation.setDeviceMetricsOverride', {
        width: canvasWidth, height, deviceScaleFactor: scale, mobile: false,
      })
      let viewportHeight = 520
      await setMetrics(viewportHeight)
      // Render the revision captured when the export request began.
      const ticket = randomUUID()
      renderTickets.set(ticket, { state, workspace: currentWorkspace() })
      try {
        const response = await page.goto(
          `${origin}${renderPath}?ticket=${ticket}`,
          { waitUntil: 'domcontentloaded', timeout: 15_000 },
        )
        if (!response?.ok()) throw new HttpError(500, '无法打开用于导出的项目画布。')
      } finally {
        renderTickets.delete(ticket)
      }

      // The browser runtime appends its compiled stylesheet to the head.
      await page.waitForFunction(() => Array.from(document.head.querySelectorAll('style'))
        .some(style => !style.id && style.sheet && style.textContent?.trim()), { timeout: 10_000 })
        .catch(() => { throw new HttpError(500, 'Tailwind 样式编译超时，无法导出画布。') })
      await page.evaluate(() => {
        for (const img of Array.from(document.images)) {
          if (img.loading === 'lazy') img.loading = 'eager'
        }
      })
      await Promise.all([
        page.evaluate(() => document.fonts.ready.then(() => undefined)),
        page.waitForFunction(() => Array.from(document.images).every(img => img.complete), { timeout: 5000 })
          .catch(error => { if (!(error instanceof TimeoutError)) throw error }),
      ])
      await nextFrames(page)

      const measure = () => page.evaluate(() => {
        const content = document.getElementById('studio-content')!
        const naturalHeight = Math.ceil(Math.max(content.getBoundingClientRect().bottom, content.scrollHeight))
        const documentHeight = document.documentElement.scrollHeight
        return Math.max(1, naturalHeight, documentHeight > innerHeight ? documentHeight : 0)
      })
      let height = await measure()
      // Viewport-height units can change the document after updating the metrics.
      for (let attempt = 0; attempt < 4 && viewportHeight !== Math.min(height, viewportLimit); attempt++) {
        viewportHeight = Math.min(height, viewportLimit)
        await setMetrics(viewportHeight)
        await nextFrames(page)
        height = await measure()
      }
      return await run(page, height, cdp)
    } finally {
      if (closePage) {
        abort.signal.removeEventListener('abort', closePage)
        await closePage()
      }
      await context.close().catch(error => { if (browser.connected) console.error(error) })
    }
  } catch (error) {
    if (!abort.signal.aborted) throw error
  } finally {
    res.off('close', onClose)
    if (acquired) releaseExport()
  }
}

function attachment(res: Response, title: string, extension: string, type: string) {
  const filename = Buffer.from(title.replace(/[\\/\u0000-\u001f\u007f]/g, '_')).toString('utf8')
  const encoded = encodeURIComponent(`${filename}.${extension}`)
    .replace(/['()*]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
  res.type(type).set('Content-Disposition', `attachment; filename="export.${extension}"; filename*=UTF-8''${encoded}`)
}

export async function exportPng(res: Response, port: number, state: ProjectState, scale: 2 | 3, lines: number[]) {
  const { title, canvasWidth } = state.project
  let directory: string | undefined
  try {
    const output = await withRender(res, port, state, scale, async (_page, height, cdp) => {
      const intervals = sliceIntervals(lines, height)
      const oversized = intervals.findIndex(({ start, end }) => (end - start) * scale > pngPixelLimit)
      if (oversized >= 0) {
        const { start, end } = intervals[oversized]
        throw new HttpError(400, `第 ${oversized + 1} 张分图高 ${end - start} px，${scale}× 导出超过 16000 px。请添加裁切线或降低倍率。`)
      }

      async function capture({ start, end }: (typeof intervals)[number]) {
        const { data } = await cdp.send('Page.captureScreenshot', {
          format: 'png', fromSurface: true, captureBeyondViewport: true,
          clip: { x: 0, y: start, width: canvasWidth, height: end - start, scale: 1 },
        })
        return Buffer.from(data, 'base64')
      }

      if (intervals.length === 1) return { image: await capture(intervals[0]) }

      const workdir = await mkdtemp(join(tmpdir(), 'studio-png-'))
      directory = workdir
      const files: string[] = []
      for (const [index, interval] of intervals.entries()) {
        if (res.destroyed) return
        const name = `${String(index + 1).padStart(2, '0')}.png`
        await writeFile(join(workdir, name), await capture(interval))
        files.push(name)
      }
      return { files, workdir }
    })
    if (!output || res.destroyed) return
    if (output.image) {
      attachment(res, title, 'png', 'image/png')
      res.send(output.image)
      return
    }

    attachment(res, title, 'zip', 'application/zip')
    const zip = new ZipArchive({ store: true, statConcurrency: 1 })
    const stream = pipeline(zip, res)
    try {
      for (const name of output.files) zip.file(join(output.workdir, name), { name })
      await Promise.all([zip.finalize(), stream])
    } finally {
      zip.destroy()
    }
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true })
  }
}

export async function exportPdf(
  res: Response, port: number, state: ProjectState, mode: 'seamless' | 'paged', lines: number[],
) {
  const { canvasWidth, title } = state.project
  const pdf = await withRender(res, port, state, 1, async (page, height) => {
    await page.emulateMediaType('screen')
    await page.evaluate(() => { document.documentElement.style.printColorAdjust = 'exact' })
    const print = (pageHeight: number) => page.pdf({
      ...printOptions, width: `${canvasWidth}px`, height: `${pageHeight}px`, pageRanges: '1',
    })
    if (mode === 'seamless') return print(height)

    // Print each clipped interval at its original scale so text and vector art stay selectable.
    await page.evaluate(() => {
      const viewport = document.createElement('div')
      viewport.id = 'studio-print-slice'
      viewport.style.cssText = 'position:relative; overflow:hidden; print-color-adjust:exact'
      const content = document.getElementById('studio-content')!
      content.style.cssText = 'position:absolute; width:100%'
      content.before(viewport)
      viewport.append(content)
    })
    const output = await PDFDocument.create()
    for (const { start, end } of sliceIntervals(lines, height)) {
      await page.evaluate(({ start, end }) => {
        document.getElementById('studio-print-slice')!.style.height = `${end - start}px`
        document.getElementById('studio-content')!.style.top = `-${start}px`
      }, { start, end })
      const slice = await PDFDocument.load(await print(end - start))
      const [sheet] = await output.copyPages(slice, [0])
      output.addPage(sheet)
    }
    return output.save()
  })
  if (!pdf || res.destroyed) return
  attachment(res, title, 'pdf', 'application/pdf')
  res.send(Buffer.from(pdf))
}

export async function exportPptx(
  res: Response, port: number, state: ProjectState, mode: 'sliced' | 'seamless', lines: number[],
) {
  const { canvasWidth, title } = state.project
  const output = await withRender(res, port, state, 2, (page, height, cdp) =>
    createPptx(page, cdp, canvasWidth, height, title, mode, lines))
  if (!output || res.destroyed) return
  attachment(res, title, 'pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation')
  res.send(output)
}

const mimeTypes: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml',
  avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon',
}

export async function exportHtml(res: Response, port: number, state: ProjectState) {
  const { id, title, assets } = state.project
  const assetPrefix = `/api/projects/${encodeURIComponent(id)}/assets/`
  const html = await withRender(res, port, state, 1, page => page.evaluate(prefix => {
    document.head.querySelector('style:not([id])')!.id = 'studio-tailwind'

    // Arbitrary Tailwind utilities can embed an asset URL in their class name.
    const elements = Array.from(document.querySelectorAll('[class]'))
    const usedClasses = new Set(elements.flatMap(element => Array.from(element.classList)))
    const aliases = new Map<string, string>()
    let sequence = 0
    for (const name of usedClasses) {
      if (!name.includes(prefix)) continue
      let alias: string
      do { alias = `studio-export-class-${++sequence}` } while (usedClasses.has(alias))
      aliases.set(name, alias)
    }
    for (const element of elements) {
      for (const name of Array.from(element.classList)) {
        const alias = aliases.get(name)
        if (alias) element.classList.replace(name, alias)
      }
    }
    for (const style of Array.from(document.querySelectorAll('style'))) {
      let css = style.textContent ?? ''
      for (const [name, alias] of aliases) css = css.replaceAll(`.${CSS.escape(name)}`, `.${alias}`)
      style.textContent = css
    }
    document.querySelectorAll('script').forEach(script => script.remove())
    document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.setAttribute('content',
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'")
    return '<!doctype html>\n' + document.documentElement.outerHTML
  }, assetPrefix))

  if (html === undefined || res.destroyed) return
  const references = new RegExp(`(?:(?:https?:)?//[^\\s"'()<>/]+)?${assetPrefix}([^\\s"'()<>?#,]+)(?:[?][^\\s"'()<>,#]*)?`, 'g')
  const assetsByName = new Map(assets.map(asset => [asset.filename, asset]))
  const dataUris = new Map<string, string>()
  for (const match of html.matchAll(references)) {
    const reference = match[1]
    if (dataUris.has(reference)) continue
    let name: string
    try { name = decodeURIComponent(reference) } catch { continue }
    const asset = assetsByName.get(name)
    if (!asset) continue
    const data = await readFile(join(assetsPath(id), asset.filename))
    const mime = mimeTypes[asset.filename.split('.').at(-1)!] ?? 'application/octet-stream'
    dataUris.set(reference, `data:${mime};base64,${data.toString('base64')}`)
  }
  const offline = html.replace(references, (_url, name: string) =>
    dataUris.get(name) ?? 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=')
  if (res.destroyed) return
  attachment(res, title, 'html', 'text/html; charset=utf-8')
  res.send(offline)
}
