import type { ProjectState } from './types.js'

export const studioFonts = {
  songti: { label: '宋体', family: '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", Georgia, serif' },
  kaiti: { label: '楷体', family: '"Kaiti SC", "STKaiti", "BiauKai", "LXGW WenKai", "KaiTi", serif' },
  pingfang: { label: '苹方', family: '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", sans-serif' },
  heiti: { label: '黑体', family: '"Heiti SC", "STHeiti", "Helvetica Neue", Inter, "PingFang SC", sans-serif' },
  editorial: { label: '杂志衬线', family: '"Didot", "Bodoni 72", Georgia, "Songti SC", serif' },
  mono: { label: '等宽', family: '"SF Mono", ui-monospace, Menlo, "PingFang SC", monospace' },
}

export const defaultFontVars = {
  '--font-serif': studioFonts.songti.family,
  '--font-sans': studioFonts.pingfang.family,
  '--font-mono': studioFonts.mono.family,
}

export const defaultColorVars = {
  '--bg-primary': '#ffffff',
  '--bg-surface': '#f5f5f4',
  '--text-primary': '#1c1917',
  '--text-muted': '#57534e',
  '--accent': '#9a4735',
  '--border': '#d6d3d1',
}

export const tailwindRuntimePath = '/api/vendor/tailwind-browser.js'

export function projectAssetPath(projectId: string, filename: string) {
  return `/api/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(filename)}`
}

export function mapProjectAssets(
  source: string, project: ProjectState['project'], map: (filename: string) => string,
) {
  const prefix = projectAssetPath(project.id, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const filenames = new Set(project.assets.map(asset => asset.filename))
  const references = new RegExp(String.raw`(?:(?:https?:)?//[^\s"'()<>/]+)?${prefix}([\w.-]+)(?:\?[^\s"'()<>,#\]]*)?`, 'g')
  return source.replace(references, (url, filename: string) => filenames.has(filename) ? map(filename) : url)
}

export function mapProjectThemeAssets(project: ProjectState['project'], map: (filename: string) => string) {
  return Object.fromEntries(Object.entries(project.themeVars).map(([key, value]) => [
    key, mapProjectAssets(value, project, map),
  ]))
}

interface EditorBridge {
  script: string
  css: string
}

// Apply CSS declaration boundaries before interpolating stored custom property values.
function themeValueIsSafe(value: string) {
  if (!value) return false
  const syntax = value.replace(/\/\*[\s\S]*?\*\/|\\[\s\S]|"(?:\\[\s\S]|[^"\\\r\n\f])*"|'(?:\\[\s\S]|[^'\\\r\n\f])*'/g, ' ')
  if (/["'\\]|\/\*/.test(syntax)) return false
  const groups: string[] = []
  const closing: Record<string, string> = { '(': ')', '[': ']', '{': '}' }
  for (const token of syntax.match(/[()[\]{};]/g) ?? []) {
    if (closing[token]) groups.push(closing[token])
    else if (token === ';' ? groups.length === 0 : groups.pop() !== token) return false
  }
  return groups.length === 0
}

export function themeDeclarations(themeVars: ProjectState['project']['themeVars']) {
  return Object.entries({ '--bg-surface': themeVars['--bg-secondary'] ?? '', ...themeVars })
    .filter(([key, value]) => /^--[\w-]+$/.test(key) && themeValueIsSafe(value))
    .map(([key, value]) => `${key}: ${value.replace(/</g, '\\3c ')};`).join(' ')
}

export function studioDocument(state: ProjectState, origin: string, nonce: string, bridge?: EditorBridge, share?: {
  head: string
  footer: string
}) {
  const host = share ? "'self'" : origin
  const policy = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src ${host} data: blob:; font-src ${host} data:; base-uri 'none'; form-action 'none'`
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1">
${share?.head ?? ''}
<style id="studio-shell">
  @layer theme, base, components, utilities;
  /* Unlayered root variables take precedence over Tailwind's theme layer. */
  :root { ${Object.entries(defaultColorVars).map(([key, value]) => `${key}: ${value};`).join(' ')}
    ${Object.entries(studioFonts).map(([key, { family }]) => `--studio-font-${key}: ${family};`).join(' ')}
    --font-serif: var(--studio-font-songti);
    --font-sans: var(--studio-font-pingfang);
    --font-mono: var(--studio-font-mono);
    --bg-secondary: var(--bg-surface);
  }
  html, body { margin: 0; padding: 0; overflow-x: hidden; scrollbar-width: none; }
  body { width: ${state.project.canvasWidth}px; font-family: var(--font-sans); -webkit-font-smoothing: antialiased; background: var(--bg-primary); color: var(--text-primary); }
  @layer base {
    :where(h1, h2, h3) { font-family: var(--font-serif); }
  }
  #studio-content { display: flow-root; }
  ${share ? `html { background: #eeede9; }
  body { width: 100%; max-width: 750px; margin-inline: auto; min-height: 100vh; }
  #studio-content { contain: paint; }
  #studio-share-footer { position: relative; padding: 24px 16px; text-align: center; background: #191925; color: #fff; font: 600 14px/1.6 system-ui, sans-serif; }
  #studio-share-footer a { color: inherit; padding: 8px; }
  #studio-share-footer a:hover { text-decoration: underline; }` : ''}
${bridge?.css ?? ''}
</style>
<style id="studio-theme">:root { ${themeDeclarations(state.project.themeVars)} }</style>
<script nonce="${nonce}" data-studio-runtime src="${origin}${tailwindRuntimePath}"></script>
</head><body><main id="studio-content">${state.project.blockOrder.map(id => state.blocks[id]).join('\n')}</main>
${share?.footer ?? ''}
${bridge ? `<script nonce="${nonce}" data-studio-channel="${nonce}" data-studio-origin="${origin}">${bridge.script}</script>` : ''}</body></html>`
}

export const sliceEdgeGuard = 24

export function normalizeSliceLines(lines: number[], height: number, edgeGuard = 0) {
  const unique = new Set<number>()
  for (const line of lines) {
    const position = Math.round(line)
    if (position > edgeGuard && position < height - edgeGuard) unique.add(position)
  }
  return [...unique].sort((a, b) => a - b)
}

export function sliceIntervals(lines: number[], height: number) {
  const boundaries = [0, ...normalizeSliceLines(lines, height), height]
  return boundaries.slice(1).map((end, index) => ({ start: boundaries[index], end }))
}
