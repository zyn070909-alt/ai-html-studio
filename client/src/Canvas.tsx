import { ArrowDown, ArrowUp, Copy, ImagePlus, LoaderCircle, Plus, ScanLine, Sparkles, Trash2, X } from 'lucide-react'
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Asset, ProjectState } from '../../shared/types'
import { mapProjectAssets, mapProjectThemeAssets, normalizeSliceLines, projectAssetPath, sliceIntervals, studioDocument, studioFonts, themeDeclarations } from '../../shared/render'
import { assetUrl, displayAssetUrl } from './api'
import { useDismissPopover } from './Popover'
import { SliceOverlay } from './SliceOverlay'
import bridge from './canvas-bridge.js?raw'

export type Zoom = 'fit' | '75' | '100'
interface Rect { x: number; y: number; width: number; height: number }
interface TextSelection {
  blockId: string
  font: string
  fontFamily: string
  fontSize: number
  color: string
  rect: Rect
}
const textSizes = [12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 60]
const textColors = [
  ['墨黑', '#1c1917'], ['纸白', '#faf5e9'], ['赭红', '#9a4735'],
  ['松绿', '#3b634d'], ['墨蓝', '#375e84'], ['金棕', '#a17237'],
] as const

function TextStyleBar({ selection, disabled, onChange }: {
  selection: TextSelection
  disabled: boolean
  onChange: (kind: 'font' | 'size' | 'color', value: string) => void
}) {
  const colorInput = useRef<HTMLInputElement>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  useEffect(() => {
    const input = colorInput.current!
    // Commit one undo step when the native picker confirms its choice.
    const commit = () => onChangeRef.current('color', input.value)
    input.addEventListener('change', commit)
    return () => input.removeEventListener('change', commit)
  }, [])

  const { font, fontFamily, fontSize, color } = selection
  const size = Math.round(fontSize * 10) / 10
  const sizes = [...new Set([...textSizes, size])].sort((a, b) => a - b)
  useEffect(() => { if (colorInput.current) colorInput.current.value = color }, [color])
  return <fieldset className="text-style-bar" disabled={disabled} aria-label="文字样式">
    <select aria-label="文字字体" value={font} style={{ fontFamily }}
      onChange={event => onChange('font', event.currentTarget.value)}>
      <option value="">跟随主题</option>
      {font === 'custom' && <option value="custom" disabled>当前字体</option>}
      {Object.entries(studioFonts).map(([key, { label, family }]) =>
        <option key={key} value={key} style={{ fontFamily: family }}>{label}</option>)}
    </select>
    <div className="text-style-controls" role="group" aria-label="字号调整">
      <button type="button" aria-label="缩小字号" disabled={size <= 8} onClick={() => onChange('size', String(Math.max(8, Math.round(size) - 2)))}>A−</button>
      <select aria-label="文字字号" value={size} onChange={event => onChange('size', event.currentTarget.value)}>
        {sizes.map(px => <option key={px} value={px}>{px}px</option>)}
      </select>
      <button type="button" aria-label="增大字号" disabled={size >= 160} onClick={() => onChange('size', String(Math.max(8, Math.min(160, Math.round(size) + 2))))}>A+</button>
    </div>
    <div className="text-style-controls" role="group" aria-label="文字颜色">
      {textColors.map(([name, hex]) => <button key={hex} type="button" className="text-swatch" style={{ background: hex }}
        aria-label={name} title={name} aria-pressed={color === hex} onClick={() => onChange('color', hex)} />)}
      <input ref={colorInput} type="color" defaultValue={color} aria-label="自定义文字颜色" />
    </div>
  </fieldset>
}

interface Layout { height: number; rects: Record<string, Rect>; channel?: string; settled?: boolean }
export interface CanvasHandle {
  select: (blockId: string) => void
}
interface Props {
  state: ProjectState
  zoom: Zoom
  onZoom: (zoom: Zoom) => void
  imageSelected: boolean
  sliceMode: boolean
  selectedId: string | null
  disabled: boolean
  readOnly: boolean
  sliceDisabled: boolean
  exportTools: ReactNode
  onSliceLines: (lines: number[]) => void
  onSelect: (id: string | null, imageSelected: boolean) => void
  onClearSelection: () => void
  onCommit: (id: string, html: string) => void
  onUndo: () => void
  onMove: (id: string, offset: number) => void
  onDuplicate: (id: string) => void
  onDelete: (id: string) => void
  onAI: (id: string) => void
  onAdd: () => void
  onCloseImage: () => void
  onUpload: (files: File[]) => Promise<Asset[]>
}

function displayTheme(project: ProjectState['project']) {
  return mapProjectThemeAssets(project, filename => displayAssetUrl(project.id, filename))
}

function documentHtml(state: ProjectState, channel: string) {
  const { project } = state
  const blocks = Object.fromEntries(Object.entries(state.blocks).map(([id, html]) => [
    id, mapProjectAssets(html, project, filename => displayAssetUrl(project.id, filename)),
  ]))
  return studioDocument({ project: { ...project, themeVars: displayTheme(project) }, blocks }, window.location.origin, channel, {
    script: bridge,
    css: `
  #studio-content > [data-studio-hover] { outline: 2px solid #6c93ff; outline-offset: -2px; }
  #studio-content > [data-studio-selected] { outline: 3px solid #4a6af3; outline-offset: -3px; }
  [data-studio-image-hover] { cursor: pointer; outline: 2px solid #38bdf8; outline-offset: -2px; }
  [data-studio-image] { cursor: pointer; outline: 3px solid #38bdf8; outline-offset: -3px; }
  [data-studio-text] { outline: 1px solid #7595fc; outline-offset: 2px; }
  [data-studio-edit] { outline: 2px dashed #7595fc; white-space: pre-wrap; cursor: text; }`,
  })
}

export const Canvas = forwardRef<CanvasHandle, Props>(function Canvas(props, ref) {
  const { state, zoom, sliceMode, selectedId } = props
  const { project, blocks } = state
  const frame = useRef<HTMLIFrameElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const imagePopover = useRef<HTMLElement>(null)
  const imagePicker = useRef<HTMLInputElement>(null)
  const [textSelection, setTextSelection] = useState<TextSelection | null>(null)
  const [uploading, setUploading] = useState(false)
  const uploadPending = useRef(false)
  const [insertId, setInsertId] = useState<string | null>(null)
  const inserting = !!insertId && selectedId === insertId && !props.imageSelected
  const imageOpen = (props.imageSelected || inserting) && !sliceMode && !props.readOnly
  useDismissPopover(imageOpen && !uploading, imagePopover, closeImage)
  const callbacks = useRef(props)
  const frameBlocks = useRef(blocks)
  const ready = useRef(false)
  const initializedSlices = useRef(false)
  const pendingScroll = useRef<string | null>(null)
  const [layout, setLayout] = useState<Layout>({ height: 520, rects: {} })
  const [availableWidth, setAvailableWidth] = useState<number | null>(null)
  const [frameDocument, setFrameDocument] = useState(() => {
    const channel = crypto.randomUUID()
    return { channel, html: documentHtml(state, channel) }
  })
  const liveChannel = useRef(frameDocument.channel)
  const structure = useMemo(() => JSON.stringify([project.id, project.canvasWidth, project.blockOrder]),
    [project.id, project.canvasWidth, project.blockOrder])
  const theme = useMemo(() => themeDeclarations(displayTheme(project)), [project])
  const previousStructure = useRef(structure)
  const scale = zoom === 'fit'
    ? Math.min(1, Math.max(120, (availableWidth ?? project.canvasWidth) - 80) / project.canvasWidth)
    : Number(zoom) / 100
  callbacks.current = props
  liveChannel.current = frameDocument.channel

  useLayoutEffect(() => {
    const same = structure === previousStructure.current &&
      project.blockOrder.every(id => frameBlocks.current[id] === blocks[id])
    if (same) return
    previousStructure.current = structure
    frameBlocks.current = blocks
    ready.current = false
    setTextSelection(null)
    if (callbacks.current.imageSelected) closeImage()
    const channel = crypto.randomUUID()
    setFrameDocument({ channel, html: documentHtml(state, channel) })
  }, [state, structure, blocks, project.blockOrder])

  useEffect(() => {
    const element = viewport.current!
    const observer = new ResizeObserver(([entry]) => setAvailableWidth(entry.contentRect.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const send = (type: string, payload: Record<string, string>) => {
    frame.current?.contentWindow?.postMessage({ channel: frameDocument.channel, type, ...payload }, '*')
  }

  useImperativeHandle(ref, () => ({
    select(blockId) {
      setTextSelection(null)
      if (ready.current) send('select', { blockId })
      pendingScroll.current = blockId
      if (layout.rects[blockId] && ready.current) reveal(blockId)
    },
  }))

  useLayoutEffect(() => {
    if (ready.current && !props.imageSelected) send('clear-image', {})
  }, [props.imageSelected, frameDocument.channel])

  function clearSelection() {
    if (sliceMode || props.readOnly || uploading) return
    setTextSelection(null)
    send('select', { blockId: '' })
    props.onClearSelection()
  }

  function reveal(blockId: string) {
    const rect = layout.rects[blockId]
    if (!rect || !sheet.current || !viewport.current) return
    pendingScroll.current = null
    viewport.current.scrollTo({ top: Math.max(0, sheet.current.offsetTop + rect.y * scale - 46), behavior: 'smooth' })
  }

  useLayoutEffect(() => {
    if (pendingScroll.current) reveal(pendingScroll.current)
  }, [layout, scale])

  useLayoutEffect(() => {
    function receive(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || event.origin !== 'null' ||
          event.data?.channel !== frameDocument.channel) return
      const { type, blockId, html, height, rects, imageSelected, settled } = event.data
      if (type === 'layout' && Number.isFinite(height) && rects) {
        setLayout({ height, rects, settled, channel: frameDocument.channel })
      }
      if (type === 'ready') {
        ready.current = true
        send('theme', { css: themeDeclarations(displayTheme(callbacks.current.state.project)) })
        send('slice-mode', { active: String(callbacks.current.sliceMode) })
        if (!callbacks.current.sliceMode && callbacks.current.selectedId) send('select', { blockId: callbacks.current.selectedId })
      }
      if (type === 'selection' && !callbacks.current.sliceMode) {
        setInsertId(null)
        callbacks.current.onSelect(blockId, Boolean(imageSelected))
      }
      if (type === 'text-selection' && !callbacks.current.sliceMode && !callbacks.current.readOnly) {
        const selection = event.data.selection as TextSelection | null
        if (!selection || Object.hasOwn(frameBlocks.current, selection.blockId)) setTextSelection(selection)
      }
      if (type === 'image-drop' && !callbacks.current.disabled && !callbacks.current.sliceMode &&
          Object.hasOwn(frameBlocks.current, blockId) && event.data.file instanceof File &&
          event.data.file.type.startsWith('image/') && !uploadPending.current) {
        setInsertId(null)
        callbacks.current.onSelect(blockId, true)
        void uploadImage(event.data.file, blockId, false)
      }
      if (type === 'commit' && typeof html === 'string' && Object.hasOwn(frameBlocks.current, blockId)) {
        const { project } = callbacks.current.state
        const clean = mapProjectAssets(html, project, filename => projectAssetPath(project.id, filename))
        frameBlocks.current = { ...frameBlocks.current, [blockId]: clean }
        callbacks.current.onCommit(blockId, clean)
      }
      if (type === 'undo') callbacks.current.onUndo()
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [frameDocument.channel])

  useLayoutEffect(() => {
    if (ready.current) send('theme', { css: theme })
  }, [theme, frameDocument.channel])

  useLayoutEffect(() => {
    if (sliceMode) setTextSelection(null)
    if (!ready.current) return
    send('slice-mode', { active: String(sliceMode) })
    if (!sliceMode && callbacks.current.selectedId) send('select', { blockId: callbacks.current.selectedId })
  }, [sliceMode, frameDocument.channel])

  const selectedRect = selectedId ? layout.rects[selectedId] : undefined
  const index = selectedId ? project.blockOrder.indexOf(selectedId) : -1
  const layoutHeight = project.blockOrder.length ? layout.height : 1
  const layoutReady = layout.channel === frameDocument.channel && layout.settled
  const lines = normalizeSliceLines(project.sliceLines ?? [], layoutHeight)
  const aligned = normalizeSliceLines(Object.values(layout.rects).map(rect => rect.y + rect.height), layoutHeight)
  const sectionBoundaries = normalizeSliceLines([
    ...aligned, ...Object.values(layout.rects).map(rect => rect.y),
  ], layoutHeight)
  const tallest = sliceIntervals(lines, layoutHeight).reduce((longest, slice) =>
    slice.end - slice.start > longest.end - longest.start ? slice : longest)
  const sliceDisabled = props.sliceDisabled || !layoutReady

  useEffect(() => {
    if (!sliceMode) {
      initializedSlices.current = false
      return
    }
    if (sliceDisabled || initializedSlices.current) return
    initializedSlices.current = true
    if (!lines.length && aligned.length) callbacks.current.onSliceLines(aligned)
  }, [sliceMode, sliceDisabled, lines.length, aligned])

  function closeImage() {
    setInsertId(null)
    callbacks.current.onCloseImage()
  }

  function placeImage(asset: Asset, blockId: string, insert: boolean) {
    if (!ready.current || liveChannel.current !== frameDocument.channel) return
    send(insert ? 'insert-image' : 'replace-image', {
      blockId, src: assetUrl(project.id, asset), alt: asset.caption || asset.originalName,
    })
    closeImage()
  }

  async function uploadImage(file: File, blockId: string, insert: boolean) {
    if (uploadPending.current) return
    uploadPending.current = true
    setUploading(true)
    try {
      const [asset] = await callbacks.current.onUpload([file])
      const current = callbacks.current
      if (asset && current.selectedId === blockId && !current.sliceMode && !current.readOnly &&
          (insert || current.imageSelected)) {
        placeImage(asset, blockId, insert)
      }
    } finally {
      uploadPending.current = false
      setUploading(false)
    }
  }

  function addSlice() {
    const midpoint = Math.floor((tallest.start + tallest.end) / 2)
    props.onSliceLines(normalizeSliceLines([...lines, midpoint], layoutHeight))
  }

  return (
    <section className="canvas-panel" aria-label="实时画布">
      {sliceMode && <div className="slice-toolbar">
        <div className="slice-controls" aria-label="裁切线操作">
          <button className="button" disabled={sliceDisabled} onClick={() => props.onSliceLines(aligned)}><ScanLine size={15} />自动对齐区块</button>
          <button className="button" disabled={sliceDisabled || tallest.end - tallest.start < 2} onClick={addSlice}><Plus size={15} />加裁切线</button>
          {!layoutReady && <span className="muted" role="status">正在测量画布…</span>}
        </div>
        {props.exportTools}
      </div>}
      <div className="canvas-stage" data-edit-mode={!sliceMode}>
        {!sliceMode && !imageOpen && !props.readOnly && textSelection?.blockId === selectedId &&
          <TextStyleBar selection={textSelection} disabled={props.disabled} onChange={(kind, value) => {
            send('text-style', { blockId: textSelection.blockId, kind, value })
          }} />}
        <div className="canvas-viewport" ref={viewport}>
          <div className="canvas-content" onClick={event => { if (event.target === event.currentTarget) clearSelection() }} style={{ minWidth: project.canvasWidth * scale + 48 }}>
            <div className="paper" ref={sheet} style={{ width: project.canvasWidth * scale, height: layoutHeight * scale }}>
              <div className="frame-clip" inert={props.readOnly || sliceMode || uploading}><iframe aria-label="项目实时画布" ref={frame} sandbox="allow-scripts" srcDoc={frameDocument.html}
                scrolling="no" tabIndex={sliceMode ? -1 : undefined} aria-hidden={sliceMode || undefined}
                style={{ width: project.canvasWidth, height: layoutHeight, transform: `scale(${scale})`, pointerEvents: sliceMode ? 'none' : undefined }} /></div>
              {sliceMode && layoutReady && (
                <SliceOverlay width={project.canvasWidth} height={layoutHeight} scale={scale} lines={lines}
                  sectionBoundaries={sectionBoundaries} disabled={sliceDisabled} onChange={props.onSliceLines} />
              )}
              {!sliceMode && !imageOpen && selectedId && selectedRect && index >= 0 && (
                <div className="quick-actions" aria-label="画布区块操作" style={{
                  top: Math.max(-41, selectedRect.y * scale - 41),
                  left: Math.max(0, selectedRect.x * scale),
                }}>
                  <button className="quick-ai" disabled={props.disabled} onClick={() => props.onAI(selectedId)}><Sparkles />AI 修改</button>
                  <button disabled={props.disabled} onClick={() => setInsertId(selectedId)}><ImagePlus />插图</button>
                  <button disabled={props.disabled || index === 0} onClick={() => props.onMove(selectedId, -1)}><ArrowUp />上移</button>
                  <button disabled={props.disabled || index === project.blockOrder.length - 1} onClick={() => props.onMove(selectedId, 1)}><ArrowDown />下移</button>
                  <button disabled={props.disabled} onClick={() => props.onDuplicate(selectedId)}><Copy />复制</button>
                  <button disabled={props.disabled} onClick={() => props.onDelete(selectedId)}><Trash2 />删除</button>
                </div>
              )}
            </div>
            {!project.blockOrder.length && <div className="empty-canvas">
              <p>用 AI 对话生成页面，或从空白区块开始。</p>
              {!sliceMode && <button type="button" className="button" disabled={props.disabled} onClick={props.onAdd}><Plus size={16} />添加区块</button>}
            </div>}
          </div>
        </div>
        {imageOpen && selectedId && <section className="studio-popover replace-popover" aria-label={inserting ? '插图' : '替换图片'} ref={imagePopover}>
          <header><h3>{inserting ? '插图' : '替换图片'}</h3><button type="button" className="icon-button" aria-label="关闭图片选择" disabled={uploading} onClick={closeImage}><X size={17} /></button></header>
          <input ref={imagePicker} type="file" accept="image/*" hidden onChange={event => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) void uploadImage(file, selectedId, inserting)
          }} />
          <button type="button" className="button" disabled={props.disabled || uploading} onClick={() => imagePicker.current?.click()}>
            {uploading ? <LoaderCircle size={16} className="spinner" /> : <ImagePlus size={16} />}
            {uploading ? '上传中…' : '上传新图'}
          </button>
          {!!project.assets.length && <div className="replace-grid">{project.assets.map(asset => (
            <button key={asset.id} type="button" className="thumbnail" aria-label={`${inserting ? '插入' : '替换为'} ${asset.originalName}`} title={asset.caption || asset.originalName}
              disabled={props.disabled || uploading} onClick={() => placeImage(asset, selectedId, inserting)}>
              <img src={assetUrl(project.id, asset)} alt={asset.caption || asset.originalName} loading="lazy" />
            </button>
          ))}</div>}
        </section>}
        <div className="zoom-control" role="group" aria-label="画布缩放">
          {([['fit', '自适应'], ['75', '75%'], ['100', '100%']] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={zoom === value} onClick={() => props.onZoom(value)}>{label}</button>
          ))}
        </div>
      </div>
    </section>
  )
})
