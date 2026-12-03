import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createServer as createListener } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { zipSync, strToU8 } from 'fflate'
import { PDFDocument } from 'pdf-lib'

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

async function testPublicMode() {
  const storage = await mkdtemp(join(tmpdir(), 'ai-html-studio-public-'))
  const server = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, PORT: '0', HOST: '', STUDIO_PUBLIC: '1', TRUST_PROXY: '1', STUDIO_STORAGE_ROOT: storage },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  const closed = once(server, 'close')
  for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => { output += chunk })
  try {
    let port
    for (let attempt = 0; !port; attempt++) {
      port = output.match(/listening on http:\/\/0\.0\.0\.0:(\d+)/)?.[1]
      if (port) break
      assert.ok(server.exitCode === null && attempt < 100, output)
      await delay(50)
    }
    const get = (path, options) => fetch(`http://127.0.0.1:${port}/api${path}`, {
      signal: AbortSignal.timeout(8000), ...options,
    })
    assert.deepEqual(await (await get('/health')).json(), { ok: true, public: true })
    const workspace = { 'X-Studio-Workspace': 'ws_hardening' }
    assert.equal((await get('/projects', { headers: workspace })).status, 200)
    const path = '/projects/demo-gaobai-final'
    const post = (suffix, headers, body = {}) => get(path + suffix, {
      method: 'POST',
      headers: { ...workspace, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
    const count = requests.length
    for (const baseUrl of [
      `http://127.0.0.1:${modelPort}/v1`, 'https://localhost./v1', 'https://127.1/v1',
      'https://10.0.0.1/v1', 'https://172.31.0.1/v1', 'https://192.168.1.1/v1',
      'https://169.254.169.254/v1', 'https://[::1]/v1', 'https://[::ffff:127.0.0.1]/v1',
      'https://[fe80::1]/v1', 'https://[fd00::1]/v1',
    ]) {
      const response = await post('/ai/generate', { 'X-AI-Base-Url': baseUrl, 'X-AI-Api-Key': 'test' }, { prompt: '生成' })
      assert.equal(response.status, 400, baseUrl)
      assert.match((await response.json()).error, /公网.*HTTPS/)
    }
    assert.equal(requests.length, count)
    const forwarded = { 'X-Forwarded-For': '203.0.113.10' }
    for (let index = 0; index < 30; index++) {
      const response = await post('/ai/generate', forwarded)
      assert.equal(response.status, 400)
      await response.json()
    }
    for (const route of ['/ai/generate', '/export/png', '/share', '/documents/extract']) {
      const response = await post(route, forwarded)
      assert.equal(response.status, 429)
      assert.ok(Number(response.headers.get('retry-after')) > 0)
      assert.match((await response.json()).error, /请求过于频繁/)
    }
    const other = await post('/ai/generate', { 'X-Forwarded-For': '203.0.113.11' })
    assert.equal(other.status, 400)
    await other.json()
    console.log('PASS  public health, private AI address rejection and per-client rate limiting across routes')
  } finally {
    server.kill()
    await closed
    await rm(storage, { recursive: true, force: true })
  }
}

const requests = []
let reply
const model = createServer(async (req, res) => {
  try {
    let raw = ''
    for await (const chunk of req) raw += chunk
    requests.push({ path: req.url, authorization: req.headers.authorization, body: JSON.parse(raw) })
    await reply(res)
  } catch {
    res.destroy()
  }
})
const modelPort = await listen(model)
const reservation = createListener()
const port = await listen(reservation)
await new Promise(resolve => reservation.close(resolve))
const storage = await mkdtemp(join(tmpdir(), 'ai-html-studio-ai-'))
const server = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
  cwd: new URL('../', import.meta.url),
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', STUDIO_PUBLIC: '0', STUDIO_STORAGE_ROOT: storage },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let serverOutput = ''
for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => { serverOutput += chunk })

async function request(path, { method = 'GET', body, status = 200, signal, headers } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}/api${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000),
  })
  assert.equal(response.status, status, `${method} ${path}`)
  return response
}

const json = async (path, options) => (await request(path, options)).json()

async function* events(response) {
  assert.match(response.headers.get('content-type'), /^text\/event-stream/)
  let buffer = ''
  for await (const text of response.body.pipeThrough(new TextDecoderStream())) {
    buffer += text
    let end
    while ((end = buffer.indexOf('\n\n')) >= 0) {
      const [event, data] = buffer.slice(0, end).split('\n')
      buffer = buffer.slice(end + 2)
      yield { event: event.slice(7), data: JSON.parse(data.slice(6)) }
    }
  }
  assert.equal(buffer, '')
}

async function collect(path, body, headers) {
  const result = []
  for await (const message of events(await request(path, { method: 'POST', body, headers }))) result.push(message)
  return result
}

function chunk(res, text, finishReason = null) {
  const payload = {
    id: 'mock', object: 'chat.completion.chunk', model: 'test-model', created: 0,
    choices: [{ index: 0, delta: { content: text }, finish_reason: finishReason }],
  }
  res.write(`data: ${JSON.stringify(payload)}\n\n`)
}
function finish(res) {
  if (res.destroyed) return
  chunk(res, '', 'stop')
  res.end('data: [DONE]\n\n')
}
const stream = res => res.writeHead(200, { 'Content-Type': 'text/event-stream' })
const block = (title, html) => `<!-- BLOCK_START title="${title}" -->\n${html}\n<!-- BLOCK_END -->\n`
function assertRestored(actual, expected) {
  assert.deepEqual({ ...actual.project, updatedAt: expected.project.updatedAt }, expected.project)
  assert.deepEqual(actual.blocks, expected.blocks)
}

try {
  for (let attempt = 0; ; attempt++) {
    if (server.exitCode !== null) throw new Error(`Express exited with code ${server.exitCode}`)
    try {
      await request('/projects')
      break
    } catch (error) {
      if (!(error instanceof TypeError) || attempt >= 60) throw error
      await delay(100)
    }
  }

  const path = '/projects/demo-gaobai-final'
  const original = await json(path)
  const originalBlock = original.project.blockOrder[0]
  const history = () => json(`${path}/snapshots`)
  const generate = `${path}/ai/generate`
  const refine = `${path}/ai/refine`
  const noKey = '请先在「设置」中填写 API Key'
  for (const [endpoint, body] of [[generate, { prompt: '生成' }], [refine, { prompt: '精修', blockId: originalBlock }]]) {
    assert.deepEqual(await json(endpoint, { method: 'POST', body, status: 400 }), { error: noKey })
  }
  assert.equal(requests.length, 0)
  assert.deepEqual(await history(), [])
  console.log('PASS  missing API key for both AI routes')

  const workspaceHeaders = { 'X-Studio-Workspace': 'ws_append_byok' }
  await json('/projects', { headers: workspaceHeaders })
  const lastIndex = original.project.blockOrder.length + 3
  for (let index = lastIndex - 2; index <= lastIndex; index++) {
    await json(`${path}/blocks`, {
      method: 'POST', status: 201, headers: workspaceHeaders,
      body: { title: `第${index}段`, html: `<section><p>山路 &amp; 补给 ${index}</p></section>` },
    })
  }
  const beforeAppend = await json(path, { headers: workspaceHeaders })
  const mockBase = `http://127.0.0.1:${modelPort}/v1`
  const configFile = join(storage, 'data', 'config.json')
  const configBefore = await readFile(configFile, 'utf8')
  const browserKey = 'browser-only-test-key'
  const byok = { ...workspaceHeaders, 'X-AI-Base-Url': mockBase, 'X-AI-Api-Key': browserKey, 'X-AI-Model': 'browser-model' }
  reply = res => { stream(res); chunk(res, block('后记', '<section><p>一个区块</p></section>')); finish(res) }
  const appended = (await collect(generate, { prompt: '再加一个区块', mode: 'replace' }, byok)).at(-1)
  assert.equal(appended.event, 'done')
  const { state: afterAppend } = appended.data
  assert.equal(afterAppend.project.blockOrder.length, lastIndex + 1)
  assert.deepEqual(afterAppend.project.blockOrder.slice(0, lastIndex), beforeAppend.project.blockOrder)
  for (const [id, html] of Object.entries(beforeAppend.blocks)) assert.equal(afterAppend.blocks[id], html)
  assert.deepEqual((await json(path)).project.blockOrder, original.project.blockOrder)
  const generationCall = requests.at(-1)
  assert.equal(generationCall.authorization, `Bearer ${browserKey}`)
  assert.equal(generationCall.body.model, 'browser-model')
  const appendSystem = generationCall.body.messages[0].content
  assert.match(appendSystem, /在页面末尾追加/)
  const outline = JSON.parse(appendSystem.match(/existingOutline[^：]*：([^\n]+)/)[1])
  assert.equal(outline.length, lastIndex)
  assert.deepEqual(outline.at(-1), { index: lastIndex, title: `第${lastIndex}段`, excerpt: `山路 & 补给 ${lastIndex}` })
  assert.match(appendSystem, /bg-\[var\(--bg-primary\)\]/)

  reply = res => { stream(res); chunk(res, '<section><p>已精修</p></section>'); finish(res) }
  const refinedWithHeader = (await collect(refine, { prompt: '精修', blockId: originalBlock }, byok)).at(-1)
  assert.equal(refinedWithHeader.event, 'done')
  assert.equal(requests.at(-1).authorization, `Bearer ${browserKey}`)
  reply = res => { stream(res); chunk(res, block('新版', '<section><p>新版整页</p></section>')); finish(res) }
  const explicitRewrite = (await collect(generate, { prompt: '重写整页，新增一段结语' }, byok)).at(-1)
  assert.equal(explicitRewrite.event, 'done')
  assert.equal(explicitRewrite.data.state.project.blockOrder.length, 1)
  const appendAtEnd = (await collect(generate, { prompt: '不用重写整页，在整页底部再加一个区块' }, byok)).at(-1)
  assert.equal(appendAtEnd.event, 'done')
  assert.equal(appendAtEnd.data.state.project.blockOrder.length, 2)
  assert.equal(await readFile(configFile, 'utf8'), configBefore)
  assert.equal(JSON.parse(configBefore).apiKey, '')
  assert.doesNotMatch(serverOutput, /browser-only-test-key/)
  await json('/config', { method: 'PUT', body: { baseUrl: mockBase } })
  requests.length = 0
  console.log('PASS  smart append and existingOutline, workspace-scoped AI, and memory-only BYOK on both AI routes')

  await json('/config', { method: 'PUT', body: {
    baseUrl: `http://127.0.0.1:${modelPort}/v1`, apiKey: 'local-test-key', model: 'test-model',
  } })
  await request(refine, { method: 'POST', body: { prompt: '精修', blockId: 'missing' }, status: 404 })

  const extract = async (name, data, status = 200) => {
    const form = new FormData()
    form.append('file', new Blob([data]), name)
    const response = await fetch(`http://127.0.0.1:${port}/api${path}/documents/extract`, {
      method: 'POST', body: form, signal: AbortSignal.timeout(8000),
    })
    assert.equal(response.status, status, `${name}: ${response.status === status ? '' : await response.text()}`)
    return response.json()
  }
  const word = zipSync(Object.fromEntries(Object.entries({
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>复盘正文</w:t></w:r></w:p></w:body></w:document>',
  }).map(([name, source]) => [name, strToU8(source)])))
  const pdf = await PDFDocument.create()
  pdf.addPage().drawText('PDF typesetting source')
  const documents = []
  for (const [name, source, expected] of [
    ['赛后.txt', '\uFEFF  成绩 🏁\r\n  ', '成绩 🏁'],
    ['排版.md', '# Markdown\r\n\r\n内容', '# Markdown\n\n内容'],
    ['比赛复盘.docx', word, '复盘正文'],
    ['记录.pdf', await pdf.save(), 'PDF typesetting source'],
  ]) {
    const { id, originalName, charCount, text, truncated } = await extract(name, source)
    assert.match(id, /^[a-f0-9-]{36}$/)
    assert.deepEqual({ originalName, charCount, text, truncated },
      { originalName: name, charCount: [...expected].length, text: expected, truncated: false })
    documents.push({ name: originalName, text })
  }
  const long = await extract('long.txt', '文'.repeat(30_001))
  assert.equal(long.charCount, 30_000)
  assert.equal(long.truncated, true)
  await extract('large.txt', new Uint8Array(10 * 1024 * 1024 + 1), 413)
  await extract('invalid.docx', 'bad data', 400)
  await extract('empty.pdf', await (await PDFDocument.create()).save(), 400)
  await extract('unsupported.csv', 'a,b', 400)
  console.log('PASS  document extraction, UTF-8 filenames, text truncation and upload validation')

  const allowSecondBlock = Promise.withResolvers()
  reply = async res => {
    stream(res)
    const theme = '<!-- THEME_VARS {"--accent":"#a34e32","--bad":"</style>","bad":"ignored"} -->\n'
    const first = block('首屏', '<script>outside()</script><section data-block-id="fake" onClick="evil()" style="color:red"><h1 class="text-4xl">首屏</h1><!-- regular comment --><script>evil()</script><style>.hack{}</style><iframe src="/"></iframe><a href="java&#x09;script:evil()">详情</a><div data-block-id="nested">内容</div><div data-image-slot data-studio-image>+</div></section>')
    for (const text of (theme + first).match(/.{1,5}|\n/g)) chunk(res, text)
    await allowSecondBlock.promise
    chunk(res, block('无效', '<div>无效</div>') + block('数据', '<section><p>数据</p></section>'))
    finish(res)
  }
  const incoming = []
  try {
    for await (const message of events(await request(generate, { method: 'POST', body: {
      mode: 'append', prompt: '生成赛事战报', presetId: 'race-recap', attachedDocuments: documents,
    } }))) {
      incoming.push(message)
      if (message.event === 'block' && message.data.title === '首屏') {
        assert.deepEqual(await json(path), original)
        assert.deepEqual(await history(), [])
        allowSecondBlock.resolve()
      }
    }
  } finally {
    allowSecondBlock.resolve()
  }
  assert.equal(incoming[0].event, 'status')
  assert.ok(incoming.some(message => message.event === 'token'))
  const themeEvents = incoming.filter(message => message.event === 'theme')
  assert.equal(themeEvents.length, 1)
  assert.equal(themeEvents[0].data.themeVars['--accent'], '#a34e32')
  assert.equal(themeEvents[0].data.themeVars['--bg-primary'], '#151a1e')
  assert.equal(themeEvents[0].data.themeVars['--bad'], undefined)
  const streamedBlocks = incoming.filter(message => message.event === 'block').map(message => message.data)
  assert.deepEqual(streamedBlocks.map(item => item.title), ['首屏', '数据'])
  const [first, second] = streamedBlocks
  assert.match(first.html, new RegExp(`^<section data-block-id="${first.id}">`))
  assert.match(first.html, /<div data-image-slot="">\+<\/div>/)
  assert.doesNotMatch(first.html, /<(?:script|style|iframe)|\sonclick=|\sstyle=|javascript:|data-block-id="nested"|data-studio-image/i)
  const generated = incoming.at(-1)
  assert.equal(generated.event, 'done')
  const generatedState = generated.data.state
  assert.deepEqual(generatedState.project.blockOrder, [...original.project.blockOrder, first.id, second.id])
  assert.deepEqual(generatedState.blocks, { ...original.blocks, [first.id]: first.html, [second.id]: second.html })
  assert.deepEqual(generatedState.project.themeVars, themeEvents[0].data.themeVars)
  assert.deepEqual(await json(path), generatedState)
  assert.deepEqual((await history()).map(({ id, label }) => ({ id, label })), [
    { id: generated.data.snapshotId, label: 'AI 全局生成' },
  ])
  const [generationRequest] = requests
  assert.equal(generationRequest.path, '/v1/chat/completions')
  assert.equal(generationRequest.authorization, 'Bearer local-test-key')
  assert.equal(generationRequest.body.model, 'test-model')
  assert.equal(generationRequest.body.stream, true)
  assert.deepEqual(JSON.parse(generationRequest.body.messages[1].content), { instruction: '生成赛事战报', attachedDocuments: documents })
  const system = generationRequest.body.messages[0].content
  assert.match(system, /750px/)
  assert.match(system, /赛事战报/)
  for (const asset of original.project.assets) {
    assert.ok(system.includes(JSON.stringify({
      url: `/api${path}/assets/${asset.filename}`,
      width: asset.width, height: asset.height, caption: asset.caption,
      originalName: asset.originalName, aspectRatio: asset.width / asset.height,
    })))
  }
  console.log('PASS  OpenAI-compatible prompt, progressive block emission, append, theme and HTML sanitization')

  reply = res => {
    stream(res)
    chunk(res, '```html\n<section DATA-BLOCK-ID="other"><h1 onmouseover="evil()">更新后的首屏</h1>')
    chunk(res, '<script>evil()</script></section>\n```')
    finish(res)
  }
  const [attached, ...remaining] = original.project.assets
  const updates = await collect(refine, { blockId: first.id, prompt: '这个设计需要更有艺术感，重新安排主图', attachedAssetIds: [attached.id], attachedDocuments: documents })
  assert.ok(updates.some(message => message.event === 'token'))
  const refined = updates.at(-1)
  assert.equal(refined.event, 'done')
  const refinedState = refined.data.state
  const refinedHtml = `<section data-block-id="${first.id}"><h1>更新后的首屏</h1></section>`
  assert.equal(refinedState.blocks[first.id], refinedHtml)
  assertRestored(refinedState, { ...generatedState, blocks: { ...generatedState.blocks, [first.id]: refinedHtml } })
  for (const [id, html] of Object.entries(generatedState.blocks)) {
    if (id === first.id) continue
    assert.equal(await readFile(join(storage, 'projects', original.project.id, 'blocks', `${id}.html`), 'utf8'), html)
  }
  const refinement = JSON.parse(requests.at(-1).body.messages[1].content)
  const assetMetadata = asset => ({
    url: `/api${path}/assets/${asset.filename}`, width: asset.width, height: asset.height, caption: asset.caption,
    originalName: asset.originalName, aspectRatio: asset.width / asset.height,
  })
  assert.deepEqual(refinement.themeVars, {
    '--font-serif': '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", Georgia, serif',
    '--font-sans': '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", sans-serif',
    '--font-mono': '"SF Mono", ui-monospace, Menlo, "PingFang SC", monospace',
    ...generatedState.project.themeVars,
  })
  assert.equal(refinement.canvasWidth, '750px')
  assert.equal(refinement.html, first.html)
  assert.equal(refinement.instruction, '这个设计需要更有艺术感，重新安排主图')
  assert.deepEqual(refinement.attachedDocuments, documents)
  assert.deepEqual(refinement.attachedAssets, [assetMetadata(attached)])
  assert.deepEqual(refinement.assets, remaining.map(assetMetadata))
  assert.match(requests.at(-1).body.messages[0].content, /主动重做构图、字级、网格/)
  assert.deepEqual((await history()).map(item => [item.id, item.label]), [
    [refined.data.snapshotId, 'AI 精修：首屏'], [generated.data.snapshotId, 'AI 全局生成'],
  ])
  console.log('PASS  fenced single-block refinement, scoped context and byte-identical neighboring blocks')

  const restore = id => json(`${path}/snapshots/${id}/restore`, { method: 'POST' })
  assertRestored(await restore(generated.data.snapshotId), original)
  assertRestored(await json(`${path}/undo`, { method: 'POST' }), refinedState)
  assertRestored(await json(`${path}/undo`, { method: 'POST' }), generatedState)
  assertRestored(await json(`${path}/undo`, { method: 'POST' }), original)
  assert.deepEqual(await history(), [])
  await request(`${path}/snapshots/${generated.data.snapshotId}/restore`, { method: 'POST', status: 404 })
  console.log('PASS  restore a specific older snapshot and undo through successive edits')

  reply = res => {
    stream(res)
    chunk(res, block('无效', '<section>一</section><section>二</section>'))
    finish(res)
  }
  const beforeErrors = await json(path)
  const invalid = (await collect(generate, { prompt: '生成' })).at(-1)
  assert.equal(invalid.event, 'error')
  assert.match(invalid.data.message, /有效区块/)
  reply = res => res.writeHead(500, { 'Content-Type': 'application/json' }).end('{"error":{"message":"upstream failure"}}')
  assert.equal((await collect(generate, { prompt: '生成' })).at(-1).event, 'error')
  assert.deepEqual(await json(path), beforeErrors)
  assert.deepEqual(await history(), [])

  const closed = Promise.withResolvers()
  reply = res => {
    res.once('close', closed.resolve)
    stream(res)
    chunk(res, block('取消', '<section>不会保存</section>'))
  }
  const abort = new AbortController()
  const canceled = await request(generate, { method: 'POST', body: { prompt: '取消' }, signal: abort.signal })
  try {
    for await (const message of events(canceled)) {
      if (message.event === 'block') {
        abort.abort()
        break
      }
    }
  } catch (error) {
    if (error.name !== 'AbortError' || !abort.signal.aborted) throw error
  }
  assert.ok(abort.signal.aborted)
  await Promise.race([closed.promise, delay(3000, null, { ref: false }).then(() => { throw new Error('Upstream was not aborted') })])
  assert.deepEqual(await json(path), beforeErrors)
  assert.deepEqual(await history(), [])
  console.log('PASS  invalid output, upstream failure and cancellation leave the project untouched')

  reply = res => {
    stream(res)
    chunk(res, block('替换', '<section><p>整页替换</p></section>'))
    finish(res)
  }
  const countBeforeValidation = requests.length
  await request(generate, { method: 'POST', body: { prompt: '生成', attachedAssetIds: ['unknown'] }, status: 400 })
  await request(refine, { method: 'POST', body: { prompt: '修改', blockId: originalBlock, attachedAssetIds: 'bad' }, status: 400 })
  await request(generate, { method: 'POST', body: { prompt: '生成', attachedDocuments: [{ name: 'malformed.txt' }] }, status: 400 })
  assert.equal(requests.length, countBeforeValidation)
  const style = '排成日式画报，留白多一点，带复古胶片感，优先用附图'
  const replaced = (await collect(generate, { prompt: style, attachedAssetIds: [attached.id, attached.id] })).at(-1)
  const [editorialSystem, editorialInstruction] = requests.at(-1).body.messages
  assert.equal(editorialInstruction.content, style)
  for (const key of ['--bg-primary', '--bg-surface', '--text-primary', '--text-muted', '--accent', '--border', '--font-serif', '--font-sans', '--font-mono']) {
    assert.ok(editorialSystem.content.includes(key), key)
  }
  assert.match(editorialSystem.content, /杂志美术指导/)
  assert.doesNotMatch(editorialSystem.content, /旧版风格参考/)
  const materials = JSON.parse(editorialSystem.content.split('素材元数据（JSON）：')[1].split('\n')[0])
  assert.deepEqual(materials.attachedAssets, [assetMetadata(attached)])
  assert.deepEqual(materials.assets, remaining.map(assetMetadata))
  assert.equal(replaced.event, 'done')
  assert.equal(replaced.data.state.project.blockOrder.length, 1)
  assert.equal(Object.keys(replaced.data.state.blocks).length, 1)
  assertRestored(await restore(replaced.data.snapshotId), beforeErrors)
  console.log('PASS  natural-language generation without a preset, attachment validation and priority, default replace and snapshot restoration')
  await testPublicMode()
} catch (error) {
  console.error(serverOutput.trim())
  throw error
} finally {
  if (server.exitCode === null && server.signalCode === null) {
    const stopped = once(server, 'close')
    server.kill()
    await stopped
  }
  model.closeAllConnections()
  await new Promise(resolve => model.close(resolve))
  await rm(storage, { recursive: true, force: true })
}
