import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, truncate } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

async function freePort() {
  const listener = createServer()
  await new Promise((resolve, reject) => {
    listener.once('error', reject)
    listener.listen(0, '127.0.0.1', resolve)
  })
  const { port } = listener.address()
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()))
  return port
}

const port = await freePort()
const storage = await mkdtemp(join(tmpdir(), 'ai-html-studio-smoke-'))
const origin = `http://127.0.0.1:${port}`
const server = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
  cwd: new URL('../', import.meta.url),
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', STUDIO_PUBLIC: '0', STUDIO_STORAGE_ROOT: storage },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let serverOutput = ''
for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => { serverOutput += chunk })

async function request(path, { method = 'GET', body, status = 200, headers } = {}) {
  const isForm = body instanceof FormData
  const response = await fetch(origin + path, {
    method,
    headers: { ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body === undefined || isForm ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(3000),
  })
  assert.equal(response.status, status, `${method} ${path}`)
  return response
}

try {
  for (let attempt = 0; ; attempt++) {
    if (server.exitCode !== null) throw new Error(`Express exited with code ${server.exitCode}`)
    try {
      await request('/api/projects')
      break
    } catch (error) {
      if (!(error instanceof TypeError) || attempt >= 60) throw error
      await delay(100)
    }
  }

  const projects = await (await request('/api/projects')).json()
  const demo = projects.find(project => project.id === 'demo-gaobai-final')
  assert.ok(demo)
  assert.equal(demo.canvasWidth, 750)
  assert.equal(demo.title, '从燕园北门到黄浦江岸 · 北邮高百总决赛纪实')
  assert.equal(demo.blockOrder.length, 13)
  assert.equal(demo.assets.length, 17)
  const path = `/api/projects/${demo.id}`
  const original = await (await request(path)).json()
  assert.deepEqual(Object.keys(original.blocks), demo.blockOrder)
  for (const [id, html] of Object.entries(original.blocks)) {
    assert.ok(html.startsWith(`<section data-block-id="${id}"`))
    assert.equal([...html.matchAll(/<section\b/g)].length, 1)
    assert.doesNotMatch(html, /<(script|style)\b|\sstyle=|data:image\//)
  }
  for (const asset of demo.assets) await request(`${path}/assets/${asset.filename}`)
  const runtime = await request('/api/vendor/tailwind-browser.js')
  assert.match(runtime.headers.get('content-type'), /javascript/)
  assert.ok((await runtime.text()).length > 10_000)
  console.log('PASS  demo seed, GET /api/projects, local demo assets and Tailwind runtime')

  const a = { 'X-Studio-Workspace': 'ws_smoke_a' }
  const b = { 'X-Studio-Workspace': 'ws_smoke_b' }
  const aList = await request('/api/projects', { headers: a })
  const aAccess = aList.headers.get('X-Studio-Asset-Access')
  assert.match(aAccess, /^[\w-]+$/)
  assert.equal((await aList.json())[0].id, demo.id)
  assert.equal((await (await request('/api/projects', { headers: b })).json())[0].id, demo.id)
  assert.equal((await request('/api/projects', { headers: { 'X-Studio-Workspace': '../x' }, status: 400 })).status, 400)
  await request('/api/config', { method: 'PUT', headers: a, body: { apiKey: 'invalid-write' }, status: 403 })

  const { project: privateProject } = await (await request('/api/projects', {
    method: 'POST', status: 201, headers: a, body: { title: 'A 的项目' },
  })).json()
  const privatePath = `/api/projects/${privateProject.id}`
  assert.equal((await (await request('/api/projects', { headers: b })).json()).length, 1)
  const caseVariant = { 'X-Studio-Workspace': 'ws_smoke_A' }
  assert.equal((await (await request('/api/projects', { headers: caseVariant })).json()).length, 1)
  await request(privatePath, { headers: caseVariant, status: 404 })
  await request(privatePath, { headers: b, status: 404 })
  await request(privatePath, { status: 404 })
  await request(`${privatePath}/share`, { method: 'POST', headers: b, status: 404 })
  assert.equal(JSON.parse(await readFile(join(storage, 'projects', 'ws_smoke_a', privateProject.id, 'project.json'))).title, 'A 的项目')
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><circle r="1"/></svg>'
  const shareForm = new FormData()
  shareForm.append('file', new Blob([svg], { type: 'image/svg+xml' }), 'workspace.svg')
  const shareUpload = await (await request(`${privatePath}/assets`, { method: 'POST', status: 201, headers: a, body: shareForm })).json()
  const filename = shareUpload.project.assets[0].filename
  const sourceAsset = `${privatePath}/assets/${filename}`
  await request(sourceAsset, { headers: b, status: 404 })
  assert.equal(await (await request(`${sourceAsset}?assetAccess=${aAccess}`)).text(), svg)
  await request(`${privatePath}?assetAccess=${aAccess}`, { status: 404 })
  console.log('PASS  workspace seeding and isolation of project state, mutation, assets and shares')

  const sourceBlock = `${privatePath}/blocks/${privateProject.blockOrder[0]}`
  await request(sourceBlock, {
    method: 'PUT', headers: a,
    body: { html: `<section contenteditable="true"><h1>这里是分享快照</h1><img src="${sourceAsset}"><script>alert(1)</script></section>` },
  })
  const { shareId, url } = await (await request(`${privatePath}/share`, { method: 'POST', headers: a, status: 201 })).json()
  assert.equal(url, `/s/${shareId}`)
  assert.match(shareId, /^[\w-]+$/)
  const shared = await request(url)
  assert.match(shared.headers.get('content-type'), /^text\/html/)
  assert.match(shared.headers.get('content-security-policy'), /sandbox/)
  const sharedHtml = await shared.text()
  assert.ok(sharedHtml.includes('这里是分享快照'))
  assert.ok(sharedHtml.includes('由 AI HTML Studio 创作 · 免费制作同款 →'))
  assert.ok(sharedHtml.includes('<meta property="og:title" content="A 的项目">'))
  assert.ok(sharedHtml.includes('property="og:description"'))
  assert.ok(sharedHtml.includes(`${url}/assets/${filename}`))
  assert.doesNotMatch(sharedHtml, /contenteditable|alert\(1\)|\?assetAccess=/)
  const sharedAsset = await request(`${url}/assets/${filename}`)
  assert.equal(sharedAsset.headers.get('x-content-type-options'), 'nosniff')
  assert.match(sharedAsset.headers.get('content-security-policy'), /sandbox/)
  assert.equal(await sharedAsset.text(), svg)
  await request(sourceBlock, { method: 'PUT', headers: a, body: { html: '<section>已改稿</section>' } })
  assert.equal(await (await request(url)).text(), sharedHtml)
  await request(privatePath, { method: 'DELETE', headers: a, status: 204 })
  assert.equal(await (await request(url)).text(), sharedHtml)
  assert.equal(await (await request(`${url}/assets/${filename}`)).text(), svg)
  console.log('PASS  public HTML, Open Graph, CTA, copied asset and immutable share after editing and deleting source')

  for (let count = 1; count < 30; count++) {
    await request('/api/projects', { method: 'POST', status: 201, headers: b, body: { title: `项目 ${count}` } })
  }
  const projectLimit = await request('/api/projects', {
    method: 'POST', status: 400, headers: b, body: { title: '超出项目额度' },
  })
  assert.match((await projectLimit.json()).error, /最多可创建 30 个项目/)
  await truncate(join(storage, 'projects', 'ws_smoke_b', demo.id, 'assets', demo.assets[0].filename), 50 * 1024 * 1024)
  const assetLimit = await request(`${path}/assets`, { method: 'POST', status: 400, headers: b, body: shareForm })
  assert.match((await assetLimit.json()).error, /素材总大小不能超过 50 MB/)
  await request(`${path}/assets`, { method: 'POST', status: 201, headers: a, body: shareForm })
  console.log('PASS  per-workspace project count and cumulative asset quotas')

  const blockId = demo.blockOrder[0]
  const html = `<section data-block-id="${blockId}"><h1>Smoke update</h1></section>`
  const saved = await (await request(`${path}/blocks/${blockId}`, { method: 'PUT', body: { html } })).json()
  assert.equal(saved.blocks[blockId], html)
  assert.equal(await readFile(join(storage, 'projects', demo.id, 'blocks', `${blockId}.html`), 'utf8'), html)
  const snapshots = await (await request(`${path}/snapshots`)).json()
  assert.equal(snapshots.length, 1)
  const snapshot = JSON.parse(await readFile(join(storage, 'projects', demo.id, 'snapshots', `${snapshots[0].id}.json`), 'utf8'))
  assert.deepEqual(snapshot.state, original)
  const restored = await (await request(`${path}/undo`, { method: 'POST' })).json()
  assert.deepEqual(restored.blocks, original.blocks)
  assert.deepEqual(restored.project.blockOrder, original.project.blockOrder)
  assert.deepEqual(await (await request(`${path}/snapshots`)).json(), [])
  await request(`${path}/undo`, { method: 'POST', status: 409 })
  console.log('PASS  block persistence, full snapshot creation and undo')

  const themeVars = { ...original.project.themeVars, '--bg-primary': '#f6f0e4' }
  const themed = await (await request(path, { method: 'PATCH', body: { themeVars } })).json()
  assert.deepEqual(themed.project.themeVars, themeVars)
  assert.equal((await (await request(`${path}/snapshots`)).json()).length, 1)
  const previousTheme = await (await request(`${path}/undo`, { method: 'POST' })).json()
  assert.deepEqual(previousTheme.project.themeVars, original.project.themeVars)
  console.log('PASS  appearance persistence and undo')

  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+bJ64AAAAASUVORK5CYII=', 'base64')
  const form = new FormData()
  form.append('file', new Blob([pixel], { type: 'image/png' }), '测试.png')
  form.append('width', '1')
  form.append('height', '1')
  form.append('caption', 'Smoke image')
  const uploaded = await (await request(`${path}/assets`, { method: 'POST', body: form, status: 201 })).json()
  const asset = uploaded.project.assets.at(-1)
  assert.deepEqual({ ...asset, id: '', filename: '' }, {
    id: '', filename: '', originalName: '测试.png', width: 1, height: 1, caption: 'Smoke image',
  })
  const download = await request(`${path}/assets/${asset.filename}`)
  assert.equal(download.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), pixel)
  const updated = await (await request(`${path}/assets/${asset.id}`, { method: 'PATCH', body: { caption: 'Updated' } })).json()
  assert.equal(updated.project.assets.at(-1).caption, 'Updated')
  console.log('PASS  multipart image upload, local serving and caption update')
} catch (error) {
  console.error(serverOutput.trim())
  throw error
} finally {
  if (server.exitCode === null && server.signalCode === null) {
    await new Promise(resolve => {
      server.once('close', resolve)
      server.kill()
    })
  }
  await rm(storage, { recursive: true, force: true })
}
