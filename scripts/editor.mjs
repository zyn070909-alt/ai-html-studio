import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer-core'
import { chromePath } from '../server/src/export.ts'

const storage = await mkdtemp(join(tmpdir(), 'ai-html-studio-editor-'))
const server = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
  cwd: new URL('../', import.meta.url),
  env: { ...process.env, PORT: '0', HOST: '127.0.0.1', STUDIO_STORAGE_ROOT: storage, STUDIO_PUBLIC: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let serverOutput = ''
for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => { serverOutput += chunk })
let browser

try {
  let origin
  for (let attempt = 0; !origin; attempt++) {
    origin = serverOutput.match(/listening on (http:\/\/127\.0\.0\.1:\d+)/)?.[1]
    if (origin) break
    if (server.exitCode !== null || attempt >= 100) throw new Error('Express failed to start')
    await delay(50)
  }
  browser = await puppeteer.launch({
    executablePath: await chromePath(), headless: true,
    ...(process.platform === 'linux' && process.getuid?.() === 0 ? { args: ['--no-sandbox'] } : {}),
  })
  const page = await browser.newPage()
  await page.setViewport({ width: 1440, height: 950 })
  assert.equal((await page.goto(origin)).status(), 200, 'Run npm run build before test:editor')
  const click = selector => page.locator(selector).click()
  const button = text => click(`button::-p-text(${text})`)
  const waitEnabled = selector => page.waitForSelector(`${selector}:enabled`)
  async function currentFrame() {
    return (await page.waitForSelector('iframe[aria-label="项目实时画布"]')).contentFrame()
  }

  await waitEnabled('[aria-label="切换项目"]')
  const workspace = await page.evaluate(() => localStorage.getItem('studio-workspace-id'))
  assert.match(workspace, /^ws_[\w-]+$/)
  const headers = { 'X-Studio-Workspace': workspace }
  assert.equal((await fetch(`${origin}/api/projects`)).status, 400)
  const projectState = async id => (await fetch(`${origin}/api/projects/${id}`, { headers })).json()
  const demoFrame = await currentFrame()
  await demoFrame.waitForFunction(() => document.querySelector('img')?.naturalWidth > 0)
  const demoExport = await fetch(`${origin}/api/projects/demo-gaobai-final/export/html`, { method: 'POST', headers })
  assert.equal(demoExport.status, 200)
  assert.match(await demoExport.text(), /<img\b[^>]*\bsrc="data:image\/jpeg;base64,/)
  await button('分享')
  const shareLink = await page.waitForSelector('.share-popover a')
  const sharedUrl = await shareLink.evaluate(link => link.href)
  assert.equal(new URL(sharedUrl).origin, origin)
  assert.match(new URL(sharedUrl).pathname, /^\/s\/[a-z0-9]+$/)
  const sharedPage = await browser.newPage()
  try {
    assert.equal((await sharedPage.goto(sharedUrl)).status(), 200)
    await sharedPage.waitForFunction(() => document.querySelector('img')?.naturalWidth > 0)
    await sharedPage.waitForFunction(() => getComputedStyle(document.querySelector('h1')).fontSize === '44px')
    assert.match(await sharedPage.$eval('h1', heading => heading.textContent), /从西土城路到黄浦江岸/)
    assert.equal(await sharedPage.$eval('footer a', link => link.getAttribute('href')), '/')
  } finally {
    await sharedPage.close()
  }
  await page.bringToFront()
  await button('复制链接')
  await page.waitForFunction(() => document.querySelector('.share-popover [role="status"]')?.textContent === '已复制')
  await page.keyboard.press('Escape')

  const demoPath = `${origin}/api/projects/demo-gaobai-final`
  const sliceControls = '.slice-controls'
  const sliceButton = label => `${sliceControls} button::-p-text(${label})`
  const saveSlices = async action => {
    const saved = page.waitForResponse(response => response.url() === demoPath && response.request().method() === 'PATCH' && response.ok())
    await action()
    return (await (await saved).json()).project.sliceLines
  }
  const waitForSlices = count => page.waitForFunction(count =>
    document.querySelectorAll('.slice-badges').length === count, {}, count)

  await click('.mode-switch button::-p-text(导出)')
  await waitEnabled(sliceButton('按区块切'))
  const sectionBottoms = await demoFrame.$$eval('#studio-content > section', sections =>
    sections.map(section => Math.round(section.getBoundingClientRect().bottom)))
  assert.equal(sectionBottoms.length, 13)
  const height = await page.$eval('.slice-overlay', overlay =>
    Math.round(overlay.getBoundingClientRect().height / (overlay.getBoundingClientRect().width / 750)))
  const aligned = await saveSlices(() => click(sliceButton('按区块切')))
  assert.deepEqual(aligned, [...new Set(sectionBottoms.filter(bottom => bottom > 24 && bottom < height - 24))])
  await waitForSlices(aligned.length + 1)
  const sliceHeights = lines => [...lines, height].map((end, index) => end - (lines[index - 1] ?? 0))
  assert.ok(sliceHeights(aligned).every(size => size >= 24))

  const portrait = await saveSlices(() => click(sliceButton('按 3:4 切')))
  const portraitHeights = sliceHeights(portrait)
  assert.ok(portrait.length > 1)
  assert.ok(portraitHeights.slice(0, -1).every(size => Math.abs(size - 1000) <= 180))
  assert.ok(portraitHeights.at(-1) >= 150 && portraitHeights.at(-1) <= 1150)

  assert.deepEqual(await saveSlices(() => click(sliceButton('清空'))), [])
  await waitForSlices(1)
  await page.waitForSelector(`${sliceControls} button:disabled::-p-text(清空)`)
  assert.match(await page.$eval('.slice-badges', badge => badge.textContent), new RegExp(`750 × ${height}px`))
  const restoredSlices = page.waitForResponse(response => response.url() === `${demoPath}/undo` && response.ok())
  await button('撤销')
  assert.deepEqual((await (await restoredSlices).json()).project.sliceLines, portrait)
  await waitForSlices(portrait.length + 1)

  const manualToggle = `${sliceControls} button[aria-pressed]`
  await click(sliceButton('手动切一刀'))
  await page.waitForSelector(`${manualToggle}[aria-pressed="true"]`)
  const point = await page.$eval('.slice-overlay', overlay => {
    const { left, top, width } = overlay.getBoundingClientRect()
    const scale = width / 750
    const y = Math.round(top + 160 * scale)
    return { x: Math.round(left + width / 2), y, position: Math.round((y - top) / scale) }
  })
  await page.mouse.move(point.x, point.y)
  await page.waitForSelector('.slice-preview')
  assert.deepEqual(await page.$eval('.slice-preview', preview => [getComputedStyle(preview).borderTopStyle, preview.textContent]),
    ['dashed', `在此裁切 · Y ${point.position}px`])
  assert.deepEqual(await saveSlices(() => page.mouse.click(point.x, point.y)), [point.position, ...portrait])
  await waitForSlices(portrait.length + 2)
  await page.keyboard.press('Escape')
  await page.waitForSelector(`${manualToggle}[aria-pressed="false"]`)
  await page.waitForSelector('.slice-preview', { hidden: true })
  await click('.mode-switch button::-p-text(编辑)')
  console.log('PASS  section slices without a trailing sliver, portrait slices, clear and Undo, manual preview and placement')

  const readDemoBackgrounds = () => demoFrame.$$eval('#studio-content > section',
    sections => sections.map(section => {
      const { backgroundColor, backgroundImage } = getComputedStyle(section)
      return [backgroundColor, backgroundImage]
    }))
  const originalDemoBackgrounds = await readDemoBackgrounds()
  await button('外观')
  await click('.theme-palette::-p-text(深海墨蓝)')
  await demoFrame.waitForFunction(() =>
    getComputedStyle(document.querySelector('[data-block-id="cover"]')).backgroundColor === 'rgb(24, 38, 55)')
  const paletteBackgrounds = await readDemoBackgrounds()
  paletteBackgrounds.forEach((background, index) => assert.notDeepEqual(background, originalDemoBackgrounds[index]))
  await page.waitForSelector('.theme-fonts select:enabled')
  const fontValue = family => [...family.options].find(option => option.textContent === '楷体').value
  const [headingFont, bodyFont] = await page.$$('.theme-fonts select')
  await headingFont.select(await headingFont.evaluate(fontValue))
  await demoFrame.waitForFunction(() => getComputedStyle(document.querySelector('h1')).fontFamily.includes('Kaiti SC'))
  await page.waitForSelector('.theme-fonts select:enabled')
  await bodyFont.select(await bodyFont.evaluate(fontValue))
  await demoFrame.waitForFunction(() => getComputedStyle(document.querySelector('[data-block-id="race-day"] p'))
    .fontFamily.includes('Kaiti SC'))
  await page.keyboard.press('Escape')
  await button('设置')
  await page.waitForSelector('.provider-presets')
  await button('OpenRouter')
  assert.equal(await page.$eval('input[type="url"]', input => input.value), 'https://openrouter.ai/api/v1')
  assert.equal(await page.$eval('.provider-presets a', link => link.href), 'https://openrouter.ai/keys')
  await page.type('input[type="password"]', 'browser-editor-test-key')
  await button('保存设置')
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('studio-ai-config'))), {
    baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'browser-editor-test-key', model: 'anthropic/claude-sonnet-4',
  })
  console.log('PASS  demo images, share page, live demo palette and fonts, browser-local provider preset')

  await click('[aria-label="切换项目"]')
  assert.doesNotMatch(await page.$eval('.project-menu', menu => menu.textContent), /750px/)
  await button('新建项目')
  assert.equal(await page.$eval('dialog', dialog => dialog.querySelectorAll('input').length), 1)
  assert.doesNotMatch(await page.$eval('dialog', dialog => dialog.textContent), /1080|1200|小红书|宽屏|画布预设/)
  await page.type('dialog input', '编辑测试')
  await button('创建项目')
  await page.waitForSelector('dialog', { hidden: true })
  const id = await page.evaluate(() => localStorage.getItem('studio-project'))
  let { project, blocks } = await projectState(id)
  assert.equal(project.title, '编辑测试')
  assert.equal(project.canvasWidth, 750)
  assert.equal(await page.$eval('[aria-label="切换项目"]', element => element.textContent.trim()), project.title)
  const blockId = project.blockOrder[0]
  console.log('PASS  project dialog requires only a name and creates a 750px canvas')

  const path = `${origin}/api/projects/${id}`
  const response = await fetch(`${path}/blocks/${blockId}`, {
    method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ html: '<section class="px-16 py-24"><h1 class="font-serif text-5xl font-bold text-slate-900">中文标题</h1><h2>默认标题</h2><p class="font-sans text-lg">中文正文</p><code class="font-mono">Latin 0123</code></section>' }),
  })
  assert.equal(response.status, 200)
  blocks = (await response.json()).blocks
  await page.reload()
  let frame = await currentFrame()
  await frame.waitForSelector('h1')
  await page.locator('.appearance-control > button').click()
  await page.waitForSelector('.appearance-popover')
  const palettes = await page.$eval('.appearance-popover', panel => ({
    groups: [...panel.querySelectorAll('h4')].slice(0, 3).map(heading => heading.textContent),
    counts: [...panel.querySelectorAll('.theme-palettes')].map(group => group.children.length),
    colors: [...panel.querySelectorAll('.theme-swatches > span:first-child')].map(swatch => getComputedStyle(swatch).backgroundColor),
    width: panel.getBoundingClientRect().width,
    minText: Math.min(...[...panel.querySelectorAll('h3,h4,legend,label,select,option,button:not(.icon-button),output')].map(el => parseFloat(getComputedStyle(el).fontSize))),
    colorInputs: panel.querySelectorAll('input[type=color]').length,
  }))
  assert.deepEqual(palettes.groups, ['浅色纸感', '艺术莫兰迪', '深色氛围'])
  assert.deepEqual(palettes.counts, [6, 6, 6])
  assert.equal(new Set(palettes.colors).size, 18)
  assert.equal(palettes.width, 540)
  assert.ok(palettes.minText >= 14)
  assert.equal(palettes.colorInputs, 5)
  await page.locator('.theme-palette::-p-text(黑金杂志)').click()
  await frame.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(21, 19, 15)')
  const kaiti = await page.$$eval('.theme-fonts option', options => options.find(option => option.textContent === '楷体').value)
  await page.select('.theme-fonts select', kaiti)
  await frame.waitForFunction(() => ['h1', 'h2'].every(selector =>
    /^"?Kaiti SC"?,\s*"?STKaiti"?/.test(getComputedStyle(document.querySelector(selector)).fontFamily)))
  const heiti = await page.$$eval('.theme-fonts option', options => options.find(option => option.textContent === '黑体').value)
  await page.select('.theme-fonts label:nth-child(2) select', heiti)
  await frame.waitForFunction(() => ['body', 'p'].every(selector => getComputedStyle(document.querySelector(selector)).fontFamily.includes('Heiti SC')))
  assert.match(await frame.$eval('code', el => getComputedStyle(el).fontFamily), /SF Mono/)
  await click('[aria-label="关闭外观"]')
  console.log('PASS  18 readable palettes, color preview and distinct heading, body and mono font families')

  if (process.platform === 'darwin') {
    // Chrome reports the actual typeface used for these glyphs, including fallback.
    const standalone = await browser.newPage()
    await standalone.setExtraHTTPHeaders(headers)
    assert.equal((await standalone.goto(`${path}/render`)).status(), 200)
    await standalone.evaluate(() => document.fonts.ready.then(() => undefined))
    const cdp = await standalone.createCDPSession()
    await cdp.send('DOM.enable')
    await cdp.send('CSS.enable')
    const { root } = await cdp.send('DOM.getDocument')
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'h1' })
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId })
    assert.ok(fonts.some(font => /kaiti/i.test(font.familyName + font.postScriptName) && font.glyphCount === 4), JSON.stringify(fonts))
    console.log(`PASS  macOS Chrome used ${fonts.map(font => font.familyName).join(', ')} to draw Chinese glyphs`)
    await standalone.close()
  }

  await frame.click('h1')
  await page.waitForSelector('.text-style-bar')
  await frame.click('h1', { count: 2 })
  await frame.waitForSelector('h1[contenteditable]')
  const waitForStyle = (family, size, color) => frame.waitForFunction((family, size, color) => {
    const computed = getComputedStyle(document.querySelector('h1'))
    return (!family || computed.fontFamily.includes(family)) &&
      (!size || computed.fontSize === size) && (!color || computed.color === color)
  }, {}, family, size, color)

  await page.select('[aria-label="文字字体"]', 'songti')
  await waitForStyle('Songti SC')
  await waitEnabled('[aria-label="文字字号"]')
  await page.select('[aria-label="文字字号"]', '32')
  await waitForStyle(null, '32px')
  await waitEnabled('[aria-label="赭红"]')
  await click('[aria-label="赭红"]')
  await waitForStyle('Songti SC', '32px', 'rgb(154, 71, 53)')
  const classes = await frame.$eval('h1', el => [...el.classList])
  assert.deepEqual(classes, ['font-bold', 'font-[family-name:var(--studio-font-songti)]', 'text-[32px]', 'text-[#9a4735]'])
  await waitEnabled('[aria-label="文字字号"]')
  assert.match((await projectState(id)).blocks[blockId], /text-\[#9a4735\]/)
  assert.doesNotMatch((await projectState(id)).blocks[blockId], /style=|contenteditable|data-studio-text/)
  await page.$eval('[aria-label="自定义文字颜色"]', input => {
    input.value = '#315e65'
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await waitForStyle('Songti SC', '32px', 'rgb(49, 94, 101)')
  await waitEnabled('[aria-label="文字字号"]')

  const exported = await fetch(`${path}/export/html`, { method: 'POST', headers })
  assert.equal(exported.status, 200)
  const offline = await browser.newPage()
  await offline.setContent(await exported.text())
  assert.deepEqual(await offline.$eval('h1', el => {
    const style = getComputedStyle(el)
    return [style.fontFamily.includes('Songti SC'), style.fontSize, style.color]
  }), [true, '32px', 'rgb(49, 94, 101)'])
  await offline.close()
  await page.reload()
  frame = await currentFrame()
  await frame.waitForSelector('h1')
  await waitForStyle('Songti SC', '32px', 'rgb(49, 94, 101)')
  for (let i = 0; i < 4; i++) {
    await page.waitForSelector('.header-button[title^="撤销"]:enabled')
    const undone = page.waitForResponse(response => response.url() === `${path}/undo` && response.ok())
    await button('撤销')
    await undone
  }
  assert.equal((await projectState(id)).blocks[blockId], blocks[blockId])
  await frame.waitForFunction(() => document.querySelector('h1')?.classList.contains('font-serif'))
  console.log('PASS  canvas click and double-click, text styles, clean persistence, offline export, reload and 4-step Undo')

  const updateBlockUrl = `${path}/blocks/${blockId}`
  async function editorCommit(action) {
    const saved = page.waitForResponse(response => response.url() === updateBlockUrl && response.request().method() === 'PUT' && response.ok())
    await action()
    const { blocks: savedBlocks } = await (await saved).json()
    assert.doesNotMatch(savedBlocks[blockId], /style=|contenteditable|data-studio-/)
    return savedBlocks[blockId]
  }
  async function undoEdit() {
    await page.waitForSelector('.header-button[title^="撤销"]:enabled')
    const undone = page.waitForResponse(response => response.url() === `${path}/undo` && response.ok())
    await button('撤销')
    const { blocks: restored } = await (await undone).json()
    return restored[blockId]
  }
  async function openInsert(label) {
    await click('.quick-actions > div > button::-p-text(插入)')
    await page.waitForSelector('[aria-label="插入组件"]')
    await click(`[aria-label="插入组件"] button::-p-text(${label})`)
  }

  await frame.click('h1')
  const paragraph = '#studio-content > section > p.mt-4'
  const divider = '#studio-content > section > hr'
  const callout = '#studio-content > section > div.rounded-xl'
  const paragraphHtml = await editorCommit(() => openInsert('文字段落'))
  assert.match(paragraphHtml, /<p class="mt-4 text-base leading-relaxed text-\[var\(--text-primary\)\]">双击编辑文字内容<\/p>/)
  await frame.waitForSelector(`${paragraph}[data-studio-text]`)
  const dividerHtml = await editorCommit(() => openInsert('细分隔线'))
  assert.match(dividerHtml, /<hr class="my-6 border-0 border-t border-\[var\(--border\)\]">/)
  const insertedHtml = await editorCommit(() => openInsert('标注卡片'))
  assert.match(insertedHtml, /uppercase text-\[var\(--accent\)\]">NOTE<\/p>.*双击编辑重点标注内容/)
  await page.reload()
  frame = await currentFrame()
  await frame.waitForSelector(`${paragraph} + hr + div.rounded-xl`)
  assert.equal(await frame.$eval(paragraph, el => el.textContent), '双击编辑文字内容')
  assert.deepEqual(await frame.$$eval(`${callout} > p`, items => items.map(el => el.textContent)), ['NOTE', '双击编辑重点标注内容'])
  await frame.waitForFunction(selector => getComputedStyle(document.querySelector(selector)).borderTopWidth === '1px', {}, divider)
  assert.equal((await projectState(id)).blocks[blockId], insertedHtml)
  console.log('PASS  block insert menu, selected paragraph, rendered divider and callout persistence across reload')

  await frame.click(paragraph)
  const textBar = '[aria-label="文字样式"]'
  const bold = `${textBar} [aria-label="加粗"]`
  await page.waitForSelector(`${bold}[aria-pressed="false"]`)
  await editorCommit(() => click(bold))
  await page.waitForSelector(`${bold}[aria-pressed="true"]`)
  await editorCommit(() => click(bold))
  await page.waitForSelector(`${bold}[aria-pressed="false"]`)
  await editorCommit(() => click(bold))
  for (const [label, alignment] of [['中对齐', 'center'], ['右对齐', 'right']]) {
    const control = `${textBar} [aria-label="${label}"]`
    await editorCommit(() => click(control))
    await page.waitForSelector(`${control}[aria-pressed="true"]`)
    assert.equal(await frame.$eval(paragraph, el => getComputedStyle(el).textAlign), alignment)
  }
  assert.deepEqual(await frame.$eval(paragraph, el => [...el.classList].filter(token => /^(font-|text-(left|center|right|justify))/.test(token))), ['font-bold', 'text-right'])
  await editorCommit(() => click(`${textBar} [aria-label="上移"]`))
  await frame.waitForSelector(`${paragraph} + code`)
  const movedBack = await editorCommit(() => click(`${textBar} [aria-label="下移"]`))
  await frame.waitForSelector(`${paragraph} + hr`)
  await editorCommit(() => click(`${textBar} [aria-label="删除"]`))
  await frame.waitForSelector(paragraph, { hidden: true })
  assert.equal(await undoEdit(), movedBack)
  await frame.waitForSelector(`${paragraph}.text-right`)
  await frame.click('h1')
  await page.waitForSelector(`${textBar} [aria-label="上移"]:disabled`)
  console.log('PASS  bold state, center and right alignment, sibling ordering, text deletion and Undo')

  await frame.click(divider)
  const dividerBar = '[aria-label="分隔线操作"]'
  await editorCommit(() => click(`${dividerBar} [aria-label="上移"]`))
  await frame.waitForSelector(`${divider} + p.mt-4`)
  const restoredOrder = await editorCommit(() => click(`${dividerBar} [aria-label="下移"]`))
  await frame.waitForSelector(`${paragraph} + hr`)
  await editorCommit(() => click(`${dividerBar} [aria-label="删除"]`))
  await frame.waitForSelector(divider, { hidden: true })
  assert.equal(await undoEdit(), restoredOrder)
  await frame.waitForSelector(divider)
  console.log('PASS  clickable divider, sibling ordering, deletion and Undo')

  const photo = join(storage, 'editor-photo.png')
  await writeFile(photo, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+bJ64AAAAASUVORK5CYII=', 'base64'))
  await frame.click('h1')
  await openInsert('图片')
  await page.waitForSelector('[aria-label="插入图片"]')
  await editorCommit(async () => {
    const [imageChooser] = await Promise.all([page.waitForFileChooser(), button('上传新图')])
    await imageChooser.accept([photo])
  })
  const figure = '#studio-content > section > figure'
  const image = `${figure} > img`
  await frame.waitForFunction(selector => document.querySelector(selector)?.naturalWidth > 0, {}, image)
  assert.equal(await frame.$eval(image, el => el.className), 'w-full rounded-xl object-cover')
  await frame.click(image)
  const imagePanel = '[aria-label="图片样式"]'
  await page.waitForSelector(`${imagePanel} [aria-label="下移"]:disabled`)
  for (const [label, ratio, expected] of [['3:4', '3 / 4', 3 / 4], ['16:9', '16 / 9', 16 / 9]]) {
    await editorCommit(() => click(`${imagePanel} button::-p-text(${label})`))
    await page.waitForSelector(`${imagePanel} button[aria-pressed="true"]::-p-text(${label})`)
    await frame.waitForFunction((selector, ratio, expected) => {
      const el = document.querySelector(selector)
      const { aspectRatio, objectFit } = getComputedStyle(el)
      return aspectRatio === ratio && objectFit === 'cover' && Math.abs(el.clientWidth / el.clientHeight - expected) < 0.01
    }, {}, image, ratio, expected)
  }
  for (const [label, radius] of [['直角', '0px'], ['大圆角', '16px']]) {
    await editorCommit(() => click(`${imagePanel} button::-p-text(${label})`))
    await page.waitForSelector(`${imagePanel} button[aria-pressed="true"]::-p-text(${label})`)
    await frame.waitForFunction((selector, radius) => getComputedStyle(document.querySelector(selector)).borderRadius === radius, {}, image, radius)
  }
  await editorCommit(() => click(`${imagePanel} [aria-label="上移"]`))
  await frame.waitForSelector(`${figure} + div.rounded-xl`)
  const styledImageHtml = await editorCommit(() => click(`${imagePanel} [aria-label="下移"]`))
  assert.deepEqual(await frame.$eval(image, el => [...el.classList].filter(token => /^(aspect|rounded)-/.test(token))), ['aspect-video', 'rounded-2xl'])
  await editorCommit(() => click(`${imagePanel} [aria-label="删除"]`))
  await frame.waitForSelector(figure, { hidden: true })
  assert.equal(await undoEdit(), styledImageHtml)
  await frame.waitForSelector(`${image}.aspect-video.rounded-2xl`)
  console.log('PASS  image upload via insert menu, rendered aspect and radius, figure ordering, deletion and Undo')

  const editedExport = await fetch(`${path}/export/html`, { method: 'POST', headers })
  assert.equal(editedExport.status, 200)
  const editedOffline = await browser.newPage()
  try {
    await editedOffline.setContent(await editedExport.text())
    assert.equal(await editedOffline.$eval(divider, el => getComputedStyle(el).borderTopWidth), '1px')
    assert.equal(await editedOffline.$eval(callout, el => getComputedStyle(el).borderRadius), '12px')
    assert.deepEqual(await editedOffline.$eval(paragraph, el => {
      const style = getComputedStyle(el)
      return [style.fontWeight, style.textAlign]
    }), ['700', 'right'])
    assert.deepEqual(await editedOffline.$eval(image, el => {
      const style = getComputedStyle(el)
      return [style.aspectRatio, style.borderRadius, el.naturalWidth > 0]
    }), ['16 / 9', '16px', true])
  } finally {
    await editedOffline.close()
  }
  await page.bringToFront()
  console.log('PASS  edited text, divider, callout and image styles in offline HTML export')

  const filename = join(storage, '文字.txt')
  await writeFile(filename, '测试文本')
  const [chooser] = await Promise.all([page.waitForFileChooser(), button('上传文件')])
  await chooser.accept([filename])
  await page.waitForFunction(() => document.querySelector('[aria-label="已附加文档"]')?.textContent.includes('文字.txt · 4 字'))
  await page.$eval('.composer', composer => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['# 复盘'], '复盘.md', { type: 'text/markdown' }))
    composer.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
  })
  await page.waitForFunction(() => document.querySelector('[aria-label="已附加文档"]')?.textContent.includes('复盘.md · 4 字'))
  await click('[aria-label="移除 文字.txt"]')
  await page.waitForSelector('[aria-label="移除 文字.txt"]', { hidden: true })
  console.log('PASS  document picker, drag-and-drop, character counts and chip removal')
} catch (error) {
  console.error(serverOutput.trim())
  throw error
} finally {
  await browser?.close()
  if (server.exitCode === null && server.signalCode === null) {
    const stopped = once(server, 'close')
    server.kill()
    await stopped
  }
  await rm(storage, { recursive: true, force: true })
}
