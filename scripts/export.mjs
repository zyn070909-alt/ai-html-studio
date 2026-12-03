import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { unzipSync } from 'fflate'
import { PDFDocument } from 'pdf-lib'
import puppeteer from 'puppeteer-core'
import { chromePath } from '../server/src/export.ts'

const storage = await mkdtemp(join(tmpdir(), 'ai-html-studio-export-'))
const server = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
  cwd: new URL('../', import.meta.url),
  env: {
    ...process.env, PORT: '0', HOST: '127.0.0.1', STUDIO_PUBLIC: '0', STUDIO_STORAGE_ROOT: storage,
    EXPORT_CONCURRENCY: '2', EXPORT_MAX_QUEUE: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let serverOutput = ''
for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => { serverOutput += chunk })
let origin
let browser

async function request(path, { method = 'GET', body, status = 200 } = {}) {
  const isForm = body instanceof FormData
  const response = await fetch(origin + path, {
    method,
    headers: body && !isForm ? { 'Content-Type': 'application/json' } : undefined,
    body: body === undefined || isForm ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  })
  assert.equal(response.status, status, `${method} ${path}: ${response.status === status ? '' : await response.text()}`)
  return response
}

async function exportResponse(path, format, body, mime) {
  const response = await request(`${path}/export/${format}`, { method: 'POST', body })
  assert.ok(response.headers.get('content-type').startsWith(mime))
  assert.match(response.headers.get('content-disposition'), /filename\*=UTF-8''/)
  return response
}

function pngSize(bytes) {
  const png = Buffer.from(bytes)
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  assert.equal(png.toString('ascii', 12, 16), 'IHDR')
  return [png.readUInt32BE(16), png.readUInt32BE(20)]
}

function pngPixels(page, bytes, positions) {
  return page.evaluate(async (base64, positions) => {
    const image = new Image()
    image.src = `data:image/png;base64,${base64}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const context = canvas.getContext('2d')
    return positions.map(([x, y]) => {
      context.clearRect(0, 0, 1, 1)
      context.drawImage(image, x, y, 1, 1, 0, 0, 1, 1)
      return Array.from(context.getImageData(0, 0, 1, 1).data)
    })
  }, Buffer.from(bytes).toString('base64'), positions)
}

async function inspectHtml(path, project, marker) {
  const clean = await (await request(`${path}/render`)).text()
  assert.match(clean, /tailwind-browser\.js/)
  assert.doesNotMatch(clean, /data-studio-channel|data-studio-hover/)
  let previous = 0
  for (const id of project.blockOrder) {
    const offset = clean.indexOf(`data-block-id="${id}"`)
    assert.ok(offset > previous)
    previous = offset
  }

  const response = await exportResponse(path, 'html', {}, 'text/html; charset=utf-8')
  const html = await response.text()
  assert.match(html, /<style id="studio-tailwind">[\s\S]+?@layer/)
  assert.match(html, /data:image\/[^;,]+;base64,/)
  assert.doesNotMatch(html, /\/api\/|<script\b|tailwind-browser\.js/)
  const filename = join(storage, `${project.id}.html`)
  await writeFile(filename, html)

  const page = await browser.newPage()
  try {
    await page.setViewport({ width: project.canvasWidth, height: 4096 })
    await page.setOfflineMode(true)
    await page.goto(pathToFileURL(filename).href, { waitUntil: 'load' })
    const result = await page.evaluate(() => ({
      height: Math.ceil(document.getElementById('studio-content').getBoundingClientRect().bottom),
      images: Array.from(document.images, img => img.naturalWidth),
      backgrounds: Array.from(document.querySelectorAll('[data-export-background]'),
        element => getComputedStyle(element).backgroundImage),
      sectionTops: Object.fromEntries(Array.from(document.querySelectorAll('#studio-content > section'),
        section => [section.dataset.blockId, section.getBoundingClientRect().top])),
    }))
    assert.ok(result.images.length && result.images.every(width => width > 0))
    assert.ok(result.backgrounds.every(image => image.startsWith('url("data:image/svg+xml;base64,')))
    if (marker !== undefined) assert.equal(Object.values(result.sectionTops)[1], marker)
    return result
  } finally {
    await page.close()
  }
}

async function inspectPdf(path, width, height, lines) {
  for (const mode of ['seamless', 'paged']) {
    const response = await exportResponse(path, 'pdf', { mode, sliceLines: lines }, 'application/pdf')
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.equal(bytes.toString('ascii', 0, 5), '%PDF-')
    const pdf = await PDFDocument.load(bytes)
    const cuts = mode === 'paged' ? [0, ...lines, height] : [0, height]
    assert.equal(pdf.getPageCount(), cuts.length - 1)
    pdf.getPages().forEach((page, index) => {
      assert.ok(Math.abs(page.getWidth() - width * 0.75) <= 1)
      assert.ok(Math.abs(page.getHeight() - (cuts[index + 1] - cuts[index]) * 0.75) <= 1)
    })
  }
}

async function inspectPptx(path, project, body, slideHeights, textBySlide) {
  const response = await exportResponse(path, 'pptx', body,
    'application/vnd.openxmlformats-officedocument.presentationml.presentation')
  const disposition = response.headers.get('content-disposition')
  assert.equal(decodeURIComponent(disposition.split("filename*=UTF-8''")[1]), `${project.title}.pptx`)
  const entries = unzipSync(new Uint8Array(await response.arrayBuffer()))
  const read = name => {
    assert.ok(entries[name], `Missing OOXML entry ${name}`)
    return Buffer.from(entries[name]).toString('utf8')
  }
  read('[Content_Types].xml')
  const size = read('ppt/presentation.xml').match(/<p:sldSz cx="(\d+)" cy="(\d+)"/)
  assert.ok(size)
  const [, width, height] = size.map(Number)
  const emuPerPixel = 914400 / 96
  assert.equal(width, project.canvasWidth * emuPerPixel)
  assert.equal(height, Math.max(...slideHeights) * emuPerPixel)
  assert.ok(width < height && height <= 5000 * emuPerPixel && height <= 56 * 914400)

  const files = Object.keys(entries).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
  assert.equal(files.length, slideHeights.length)
  const slides = slideHeights.map((_height, index) => read(`ppt/slides/slide${index + 1}.xml`))
  textBySlide.forEach((expected, index) => {
    assert.match(slides[index], /<p:cNvSpPr txBox="1"\/>/)
    const runs = [...slides[index].matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(match => match[1].trim())
    for (const phrase of expected) assert.ok(runs.includes(phrase), `Missing editable text on slide ${index + 1}: ${phrase}`)
  })
  assert.match(slides.join(''), /<a:prstGeom prst="rect"/)
  assert.match(slides.join(''), /<p:pic>/)
  for (const xml of slides) {
    for (const [paragraph] of xml.matchAll(/<a:p>[\s\S]*?<\/a:p>/g)) {
      assert.ok([...paragraph.matchAll(/<a:pPr\b/g)].length <= 1, 'OOXML allows one set of paragraph properties')
    }
  }
  const media = Object.keys(entries).filter(name => /^ppt\/media\/image.*\.png$/.test(name))
  assert.ok(media.length > 0, 'Expected standalone PNG media')
  return { slides, pictures: media.map(name => ({ bytes: entries[name], size: pngSize(entries[name]) })) }
}

async function inspectZip(path, width, height, lines, scale = 2) {
  // Omitted request lines use the project's persisted boundaries.
  const noisyLines = [...lines].reverse().concat(lines[0], 0, height, height + 11)
  await request(path, { method: 'PATCH', body: { sliceLines: noisyLines } })
  const response = await exportResponse(path, 'png', {}, 'application/zip')
  const entries = unzipSync(new Uint8Array(await response.arrayBuffer()))
  const cuts = [0, ...lines, height]
  const filenames = cuts.slice(1).map((_end, index) => `${String(index + 1).padStart(2, '0')}.png`)
  assert.deepEqual(Object.keys(entries), filenames)
  filenames.forEach((filename, index) => {
    assert.deepEqual(pngSize(entries[filename]), [width * scale, (cuts[index + 1] - cuts[index]) * scale])
  })
  return entries
}

async function createTallProject() {
  const { project } = await (await request('/api/projects', {
    method: 'POST', body: { title: '超长裁切验证', canvasWidth: 1080 }, status: 201,
  })).json()
  const path = `/api/projects/${project.id}`
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="650" height="190"><rect width="650" height="190" fill="#dce5cb"/></svg>'
  const form = new FormData()
  form.append('file', new Blob([svg], { type: 'image/svg+xml' }), '图像.svg')
  const uploaded = await (await request(`${path}/assets`, { method: 'POST', body: form, status: 201 })).json()
  const asset = `${path}/assets/${uploaded.project.assets[0].filename}`
  const heights = [2400, 2500, 2600, 2700, 2200]
  const colors = ['#ffe6cc', '#ddd6fe', '#bae6fd', '#bbf7d0', '#123456']
  let updated
  for (const [index, height] of heights.entries()) {
    const html = `<section class="h-[${height}px] bg-[${colors[index]}]"><h2 class="text-2xl">Section ${index + 1}</h2>
      <img width="200" loading="lazy" src="${asset}" srcset="${asset} 1x" alt="图像">
      ${index === 4 ? `<div class="w-40 rounded-lg border border-white p-2 text-white">
        <p>Editable <strong>inline text</strong><br>Next line</p>
        <svg width="24" height="12" viewBox="0 0 24 12"><rect width="12" height="12" fill="red"/></svg>
      </div>` : ''}
      <div data-export-background class="h-6 bg-[url(${asset})]"></div></section>`
    const endpoint = index === 0 ? `${path}/blocks/${project.blockOrder[0]}` : `${path}/blocks`
    updated = await (await request(endpoint, {
      method: index === 0 ? 'PUT' : 'POST', body: { html }, status: index === 0 ? 200 : 201,
    })).json()
  }
  return { path, project: updated.project, heights }
}

async function inspectConcurrentExports() {
  let hits = 0
  const external = createServer((_req, res) => {
    hits++
    res.end()
  })
  external.listen(0, '127.0.0.1')
  await once(external, 'listening')
  try {
    const { project } = await (await request('/api/projects', {
      method: 'POST', body: { title: '并发导出验证', canvasWidth: 750 }, status: 201,
    })).json()
    const path = `/api/projects/${project.id}`
    const url = `http://127.0.0.1:${external.address().port}/secret`
    const otherProjectAsset = '/api/projects/demo-gaobai-final/assets/02.jpg'
    await (await request(otherProjectAsset)).text()
    const { blocks } = await (await request(`${path}/blocks/${project.blockOrder[0]}`, {
      method: 'PUT',
      body: { html: `<section class="min-h-[200px] bg-blue-500">
        <img src="${url}" alt=""><img src="${otherProjectAsset}" alt="">
      </section>` },
    })).json()
    assert.ok(blocks[project.blockOrder[0]].includes(url))
    await Promise.all(Array.from({ length: 3 }, async () => {
      const png = await exportResponse(path, 'png', { scale: 2 }, 'image/png')
      // The other project's portrait would grow the section if it loaded.
      assert.deepEqual(pngSize(await png.arrayBuffer()), [1500, 400])
    }))
    assert.equal(hits, 0)
    console.log('PASS  three concurrent PNG exports, other-port SSRF and same-origin cross-project image blocked')
  } finally {
    external.closeAllConnections()
    await new Promise(resolve => external.close(resolve))
  }
}

try {
  for (let attempt = 0; ; attempt++) {
    origin = serverOutput.match(/listening on (http:\/\/127\.0\.0\.1:\d+)/)?.[1]
    if (origin) break
    if (server.exitCode !== null || attempt >= 100) throw new Error('Express failed to start')
    await delay(50)
  }

  await inspectConcurrentExports()
  browser = await puppeteer.launch({
    executablePath: await chromePath(), headless: true,
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? { args: ['--no-sandbox'] } : {}),
  })
  const projects = await (await request('/api/projects')).json()
  const demo = projects.find(project => project.id === 'demo-gaobai-final')
  assert.ok(demo)
  const demoPath = `/api/projects/${demo.id}`
  const { height: demoHeight, sectionTops } = await inspectHtml(demoPath, demo)
  const demoLines = [sectionTops['race-day'], sectionTops['looking-ahead']].map(Math.round)
  await request('/api/config', { method: 'PUT', body: { exportScale: 3 } })
  await inspectZip(demoPath, demo.canvasWidth, demoHeight, demoLines, 3)
  await request('/api/config', { method: 'PUT', body: { exportScale: 2 } })
  await inspectPdf(demoPath, demo.canvasWidth, demoHeight, demoLines)

  const demoCuts = [0, ...demoLines, demoHeight]
  const demoSlideHeights = demoCuts.slice(1).map((cut, index) => cut - demoCuts[index])
  const demoHeadings = {
    cover: '从西土城路到黄浦江岸：',
    'relay-format': '十个人的一百六十公里',
    'race-day': '浦江两岸之间，决赛见真章',
    'course-gallery': '浦江赛道上的奔跑',
    'looking-ahead': '正视差距，再接再厉',
    closing: '致谢',
  }
  const headingsBySlide = cuts => cuts.slice(1).map((cut, index) => Object.entries(demoHeadings)
    .filter(([id]) => Math.ceil(sectionTops[id]) >= cuts[index] && Math.ceil(sectionTops[id]) < cut)
    .map(([, title]) => title))
  const demoSliced = await inspectPptx(demoPath, demo, { sliceLines: demoLines }, demoSlideHeights, headingsBySlide(demoCuts))
  const banner = demo.assets[0]
  assert.ok(demoSliced.pictures.some(({ size: [w, h] }) =>
    w === demo.canvasWidth * 2 && Math.abs(h - 2 * demo.canvasWidth * banner.height / banner.width) <= 2),
  'Expected the standalone 2× cover illustration')

  const seamlessCuts = [0]
  const sectionEdges = Object.values(sectionTops).map(Math.ceil)
  while (demoHeight - seamlessCuts.at(-1) > 5000) {
    const start = seamlessCuts.at(-1)
    const sectionEdge = sectionEdges.findLast(top => top > start && top <= start + 5000)
    assert.ok(sectionEdge > start)
    seamlessCuts.push(sectionEdge)
  }
  seamlessCuts.push(demoHeight)
  await inspectPptx(demoPath, demo, { mode: 'seamless' },
    seamlessCuts.slice(1).map((cut, index) => cut - seamlessCuts[index]), headingsBySlide(seamlessCuts))
  await request(`${demoPath}/export/pptx`, { method: 'POST', body: { mode: 'paged' }, status: 400 })
  await request(`${demoPath}/export/pptx`, { method: 'POST', body: { sliceLines: [String(demoLines[0])] }, status: 400 })
  console.log(`PASS  seeded demo (${demoHeight}px): PNG, PDF, offline HTML and both editable PPTX modes`)

  const { path, project, heights } = await createTallProject()
  const height = heights.reduce((sum, value) => sum + value)
  const lines = heights.slice(0, -1).map((_value, index) =>
    heights.slice(0, index + 1).reduce((sum, section) => sum + section))
  assert.ok(height > 10_000)
  assert.equal((await inspectHtml(path, project, heights[0])).height, height)
  const entries = await inspectZip(path, project.canvasWidth, height, lines)
  await inspectPdf(path, project.canvasWidth, height, lines)
  const tailText = ['Section 5', 'inline text', 'Next line']
  await inspectPptx(path, project, { mode: 'sliced', sliceLines: [2400] }, [2400, 5000, 5000],
    [['Section 1'], ['Section 2', 'Section 3'], ['Section 4', ...tailText]])
  const tallSeamless = await inspectPptx(path, project, { mode: 'seamless' }, [4900, 2600, 4900],
    [['Section 1', 'Section 2'], ['Section 3'], ['Section 4', ...tailText]])
  assert.match(tallSeamless.slides[2], /<a:prstGeom prst="roundRect"/)
  assert.match(tallSeamless.slides[2], /<a:t>Editable<\/a:t><\/a:r><a:r><a:rPr [^>]*b="1"[^>]*>[\s\S]*?<a:t> inline text<\/a:t><\/a:r><a:endParaRPr[^>]*\/><\/a:p><a:p>/)
  const inlineSvg = tallSeamless.pictures.find(({ size: [w, h] }) => w === 48 && h === 24)
  assert.ok(inlineSvg, 'Expected a standalone 2× inline SVG')

  // Verify the screenshot beyond the capped viewport uses pixels from its own section.
  const sample = await browser.newPage()
  try {
    assert.deepEqual(await pngPixels(sample, entries['05.png'], [[400, 400]]), [[0x12, 0x34, 0x56, 0xff]])
    assert.deepEqual(await pngPixels(sample, inlineSvg.bytes, [[12, 12], [36, 12]]), [[255, 0, 0, 255], [0, 0, 0, 0]])
  } finally {
    await sample.close()
  }

  const oversized = await request(`${path}/export/png`, {
    method: 'POST', body: { scale: 2, sliceLines: [] }, status: 400,
  })
  assert.match((await oversized.json()).error, /第 1 张分图.*16000/)
  console.log(`PASS  tall project (${height}px): PNG dimensions and tail pixels, PDF, offline HTML and PPTX auto-splitting`)
} catch (error) {
  console.error(serverOutput.trim())
  throw error
} finally {
  try {
    await browser?.close()
  } finally {
    if (server.exitCode === null && server.signalCode === null) {
      const closed = once(server, 'close')
      server.kill()
      await closed
    }
    await rm(storage, { recursive: true, force: true })
  }
}
