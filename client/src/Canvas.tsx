import { ArrowDown, ArrowUp, Copy, ImagePlus, LoaderCircle, Minus, Plus, RectangleVertical, ScanLine, Scissors, Sparkles, StickyNote, Trash2, Type, X } from 'lucide-react'
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Asset, ProjectState } from '../../shared/types'
import { mapProjectAssets, mapProjectThemeAssets, normalizeSliceLines, projectAssetPath, sliceEdgeGuard, studioDocument, studioFonts, themeDeclarations } from '../../shared/render'
import { assetUrl, displayAssetUrl } from './api'
import { useDismissPopover } from './Popover'
import { SliceOverlay } from './SliceOverlay'
import bridge from './canvas-bridge.js?raw'

export type Zoom = 'fit' | '75' | '100'
interface Rect { x: number; y: number; width: number; height: number }
interface ElementPosition {
  blockId: string
  canMoveUp: boolean
  canMoveDown: boolean
  canDelete: boolean
}
interface TextSelection extends ElementPosition {
  kind: 'text'
  font: string
  fontFamily: string
  fontSize: number
  color: string
  bold: boolean
  textAlign: string
}
interface DividerSelection extends ElementPosition { kind: 'divider' }
interface ImageSelection extends ElementPosition {
  aspect?: string
  radius: string
}
type ElementKind = 'text' | 'divider' | 'image'
type ElementAction = 'up' | 'down' | 'delete'
type TextStyle = 'font' | 'size' | 'color' | 'weight' | 'align'

const textSizes = [12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 60]
const textColors = [
  ['墨黑', '#1c1917'], ['纸白', '#faf5e9'], ['赭红', '#9a4735'],
  ['松绿', '#3b634d'], ['墨蓝', '#375e84'], ['金棕', '#a17237'],
] as const
const textAlignments = [['left', '左'], ['center', '中'], ['right', '右']] as const
const imageAspects = [['aspect-auto', '原图'], ['aspect-video', '16:9'], ['aspect-[4/3]', '4:3'], ['aspect-[3/4]', '3:4'], ['aspect-square', '1:1']] as const
const imageRadii = [['rounded-none', '直角'], ['rounded-lg', '小圆角'], ['rounded-2xl', '大圆角']] as const
const insertItems = [['paragraph', '文字段落', Type], ['image', '图片', ImagePlus], ['divider', '细分隔线', Minus], ['callout', '标注卡片', StickyNote]] as const
const styleButton = 'min-h-[28px] rounded-md border border-[var(--border)] px-1.5 text-[14px] hover:enabled:bg-[var(--soft)] aria-pressed:border-[var(--focus)] aria-pressed:bg-[var(--accent-light)] aria-pressed:text-[var(--accent)]'

function ElementActions({ selection, onAction }: { selection: ElementPosition; onAction: (action: ElementAction) => void }) {
  return <div className="text-style-controls" role="group" aria-label="元素操作">
    {([
      ['up', '上移', ArrowUp, selection.canMoveUp],
      ['down', '下移', ArrowDown, selection.canMoveDown],
      ['delete', '删除', Trash2, selection.canDelete],
    ] as const).map(([action, label, Icon, available]) =>
      <button key={action} type="button" className={`${styleButton} grid min-w-[28px] place-items-center`} aria-label={label}
        title={label} disabled={!available} onClick={() => onAction(action)}><Icon size={16} /></button>)}
  </div>
}

function TextStyleBar({ selection, disabled, onChange, onAction }: {
  selection: TextSelection
  disabled: boolean
  onChange: (kind: TextStyle, value: string) => void
  onAction: (action: ElementAction) => void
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

  const { font, fontFamily, fontSize, color, bold, textAlign } = selection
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
    <div className="text-style-controls" role="group" aria-label="文字格式">
      <button type="button" className={`${styleButton} min-w-[28px] font-bold`} title="加粗" aria-label="加粗"
        aria-pressed={bold} onClick={() => onChange('weight', '')}>B</button>
      {textAlignments.map(([value, label]) => <button key={value} type="button" className={styleButton}
        aria-label={`${label}对齐`} aria-pressed={textAlign === value} onClick={() => onChange('align', value)}>{label}</button>)}
    </div>
    <ElementActions selection={selection} onAction={onAction} />
  </fieldset>
}

function ImageControls({ selection, disabled, onChange, onAction }: {
  selection: ImageSelection
  disabled: boolean
  onChange: (kind: 'aspect' | 'radius', value: string) => void
  onAction: (action: ElementAction) => void
}) {
  return <fieldset className="mb-3 grid gap-2 border-b border-[var(--border)] pb-3" disabled={disabled} aria-label="图片样式">
    {([
      ['aspect', '比例', imageAspects], ['radius', '圆角', imageRadii],
    ] as const).map(([kind, label, options]) =>
      <div key={kind} className="flex flex-wrap items-center gap-1" role="group" aria-label={label}>
        <span className="mr-1 text-[14px] text-[var(--muted)]">{label}</span>
        {options.map(([value, name]) => <button key={value} type="button" className={styleButton}
          aria-pressed={selection[kind] === value} onClick={() => onChange(kind, value)}>{name}</button>)}
      </div>)}
    <ElementActions selection={selection} onAction={onAction} />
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
  #studio-content hr { cursor: pointer; }
  [data-studio-divider] { outline: 1px solid #7595fc; outline-offset: 2px; }
  [data-studio-edit] { outline: 2px dashed #7595fc; white-space: pre-wrap; cursor: text; }`,
  })
}

export const Canvas = forwardRef<CanvasHandle, Props>(function Canvas(props, ref) {
  const { state, zoom, sliceMode, selectedId } = props
  const { project, blocks } = state
  const frame = useRef<HTMLIFrameElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const insertPopover = useRef<HTMLDivElement>(null)
  const imagePopover = useRef<HTMLElement>(null)
  const imagePicker = useRef<HTMLInputElement>(null)
  const [elementSelection, setElementSelection] = useState<TextSelection | DividerSelection | null>(null)
  const [imageSelection, setImageSelection] = useState<ImageSelection | null>(null)
  const [uploading, setUploading] = useState(false)
  const uploadPending = useRef(false)
  const [insertId, setInsertId] = useState<string | null>(null)
  const [insertMenuId, setInsertMenuId] = useState<string | null>(null)
  const inserting = !!insertId && selectedId === insertId && !props.imageSelected
  const imageOpen = (props.imageSelected || inserting) && !sliceMode && !props.readOnly
  const insertMenuOpen = !!insertMenuId && selectedId === insertMenuId && !imageOpen && !sliceMode && !props.readOnly
  useDismissPopover(insertMenuOpen, insertPopover, () => setInsertMenuId(null))
  useDismissPopover(imageOpen && !uploading, imagePopover, closeImage)
  const callbacks = useRef(props)
  const frameBlocks = useRef(blocks)
  const ready = useRef(false)
  const [manualCut, setManualCut] = useState(false)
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
    setElementSelection(null)
    setImageSelection(null)
    setInsertMenuId(null)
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
      setElementSelection(null)
      setInsertMenuId(null)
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
    setElementSelection(null)
    setInsertMenuId(null)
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
        setInsertMenuId(null)
        callbacks.current.onSelect(blockId, Boolean(imageSelected))
      }
      if (type === 'dismiss-insert') setInsertMenuId(null)
      if (type === 'element-selection' && !callbacks.current.sliceMode && !callbacks.current.readOnly) {
        const selection = event.data.selection as TextSelection | DividerSelection | null
        if (!selection || Object.hasOwn(frameBlocks.current, selection.blockId)) setElementSelection(selection)
      }
      if (type === 'image-selection') {
        const selection = event.data.selection as ImageSelection | null
        if (!selection || Object.hasOwn(frameBlocks.current, selection.blockId)) setImageSelection(selection)
      }
      if (type === 'image-drop' && !callbacks.current.disabled && !callbacks.current.sliceMode &&
          Object.hasOwn(frameBlocks.current, blockId) && event.data.file instanceof File &&
          event.data.file.type.startsWith('image/') && !uploadPending.current) {
        setInsertId(null)
        setInsertMenuId(null)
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
    if (sliceMode) {
      setElementSelection(null)
      setInsertMenuId(null)
    } else {
      setManualCut(false)
    }
    if (!ready.current) return
    send('slice-mode', { active: String(sliceMode) })
    if (!sliceMode && callbacks.current.selectedId) send('select', { blockId: callbacks.current.selectedId })
  }, [sliceMode, frameDocument.channel])

  const selectedRect = selectedId ? layout.rects[selectedId] : undefined
  const index = selectedId ? project.blockOrder.indexOf(selectedId) : -1
  const layoutHeight = project.blockOrder.length ? layout.height : 1
  const layoutReady = layout.channel === frameDocument.channel && layout.settled
  const lines = normalizeSliceLines(project.sliceLines ?? [], layoutHeight)
  const rects = Object.values(layout.rects)
  const aligned = normalizeSliceLines(rects.map(rect => rect.y + rect.height), layoutHeight, sliceEdgeGuard)
  const sectionBoundaries = normalizeSliceLines([
    ...rects.map(rect => rect.y + rect.height), ...rects.map(rect => rect.y),
  ], layoutHeight)
  const sliceDisabled = props.sliceDisabled || !layoutReady

  useEffect(() => {
    if (!sliceMode || !manualCut) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setManualCut(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [sliceMode, manualCut])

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

  function cutPortraitSlices() {
    const target = Math.round(project.canvasWidth * 4 / 3)
    const cuts: number[] = []
    let cursor = 0
    while (layoutHeight - cursor > target * 1.15) {
      const ideal = cursor + target
      let next = ideal
      let distance = 181
      for (const boundary of aligned) {
        const offset = Math.abs(boundary - ideal)
        if (offset < distance && boundary - cursor >= 400 && layoutHeight - boundary >= 200) {
          next = boundary
          distance = offset
        }
      }
      cuts.push(next)
      cursor = next
    }
    props.onSliceLines(cuts)
  }

  function changeElement(blockId: string, kind: ElementKind, action: ElementAction) {
    send('element-action', { blockId, kind, action })
  }

  return (
    <section className="canvas-panel" aria-label="实时画布">
      {sliceMode && <div className="slice-toolbar">
        <div className="slice-controls" role="group" aria-label="裁切线操作">
          <button className="button" disabled={sliceDisabled} onClick={() => props.onSliceLines(aligned)}><ScanLine size={15} />按区块切</button>
          <button className="button" disabled={sliceDisabled} onClick={cutPortraitSlices}><RectangleVertical size={15} />按 3:4 切</button>
          <button className="button" disabled={sliceDisabled} aria-pressed={manualCut}
            onClick={() => setManualCut(active => !active)}><Scissors size={15} />手动切一刀</button>
          <button className="button" disabled={sliceDisabled || !lines.length} onClick={() => props.onSliceLines([])}>清空</button>
          {!layoutReady && <span className="muted" role="status">正在测量画布…</span>}
        </div>
        {props.exportTools}
      </div>}
      <div className="canvas-stage" data-edit-mode={!sliceMode}>
        {!sliceMode && !imageOpen && !props.readOnly && elementSelection?.blockId === selectedId && (
          elementSelection.kind === 'divider'
            ? <fieldset className="text-style-bar" aria-label="分隔线操作" disabled={props.disabled}>
              <ElementActions selection={elementSelection} onAction={action => changeElement(elementSelection.blockId, 'divider', action)} />
            </fieldset>
            : <TextStyleBar selection={elementSelection} disabled={props.disabled} onChange={(kind, value) => {
              send('text-style', { blockId: elementSelection.blockId, kind, value })
            }} onAction={action => changeElement(elementSelection.blockId, 'text', action)} />
        )}
        <div className="canvas-viewport" ref={viewport}>
          <div className="canvas-content" onClick={event => { if (event.target === event.currentTarget) clearSelection() }} style={{ minWidth: project.canvasWidth * scale + 48 }}>
            <div className="paper" ref={sheet} style={{ width: project.canvasWidth * scale, height: layoutHeight * scale }}>
              <div className="frame-clip" inert={props.readOnly || sliceMode || uploading}><iframe aria-label="项目实时画布" ref={frame} sandbox="allow-scripts" srcDoc={frameDocument.html}
                scrolling="no" tabIndex={sliceMode ? -1 : undefined} aria-hidden={sliceMode || undefined}
                style={{ width: project.canvasWidth, height: layoutHeight, transform: `scale(${scale})`, pointerEvents: sliceMode ? 'none' : undefined }} /></div>
              {sliceMode && layoutReady && (
                <SliceOverlay width={project.canvasWidth} height={layoutHeight} scale={scale} lines={lines}
                  sectionBoundaries={sectionBoundaries} manualCut={manualCut} disabled={sliceDisabled} onChange={props.onSliceLines} />
              )}
              {!sliceMode && !imageOpen && selectedId && selectedRect && index >= 0 && (
                <div className="quick-actions" aria-label="画布区块操作" style={{
                  top: Math.max(-41, selectedRect.y * scale - 41),
                  left: Math.max(0, selectedRect.x * scale),
                }}>
                  <button className="quick-ai" disabled={props.disabled} onClick={() => props.onAI(selectedId)}><Sparkles />AI 修改</button>
                  <div ref={insertPopover} className="relative">
                    <button type="button" disabled={props.disabled} aria-expanded={insertMenuOpen}
                      onClick={() => setInsertMenuId(insertMenuOpen ? null : selectedId)}><Plus />插入</button>
                    {insertMenuOpen && <div className="studio-popover top-full left-0 mt-2 grid w-max min-w-[120px]! gap-1 p-1!" role="group" aria-label="插入组件">
                      {insertItems.map(([kind, label, Icon]) => <button key={kind} type="button" className="min-h-[32px] text-left" disabled={props.disabled}
                        onClick={() => {
                          setInsertMenuId(null)
                          if (kind === 'image') setInsertId(selectedId)
                          else send('insert-component', { blockId: selectedId, kind })
                        }}><Icon />{label}</button>)}
                    </div>}
                  </div>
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
        {imageOpen && selectedId && <section className="studio-popover replace-popover max-h-[calc(100%-32px)] overflow-y-auto" aria-label={inserting ? '插入图片' : '替换图片'} ref={imagePopover}>
          <header><h3>{inserting ? '插入图片' : '替换图片'}</h3><button type="button" className="icon-button" aria-label="关闭图片选择" disabled={uploading} onClick={closeImage}><X size={17} /></button></header>
          {!inserting && imageSelection?.blockId === selectedId && <ImageControls selection={imageSelection} disabled={props.disabled || uploading}
            onChange={(kind, value) => send('image-style', { blockId: selectedId, kind, value })}
            onAction={action => changeElement(selectedId, 'image', action)} />}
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
