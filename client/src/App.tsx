import { ChevronDown, CodeXml, PenLine, Plus, ScanLine, Settings2, Trash2, Undo2, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { generationMode, type AIDone, type AIEvent, type AIRequest } from '../../shared/ai'
import { stylePresets } from '../../shared/presets'
import type { Project, ProjectState } from '../../shared/types'
import { streamAI } from './ai'
import { api, prepareImage, readAIConfig, type ServerConfig } from './api'
import { Appearance } from './Appearance'
import { Canvas, type CanvasHandle, type Zoom } from './Canvas'
import { Conversation } from './Conversation'
import { ExportTools, useExport } from './ExportTools'
import { Settings } from './Settings'
import { Share } from './Share'
import { useDismissPopover } from './Popover'
import { useProject } from './useProject'

const defaultChatWidth = 500
const chatWidthKey = 'studio-chat-width'

function clampChatWidth(width: number) {
  return Math.max(360, Math.min(width, 720, Math.floor(window.innerWidth * 0.55)))
}

export function App() {
  const [chatWidth, setChatWidth] = useState(() => {
    const saved = Number(localStorage.getItem(chatWidthKey))
    return saved > 0 && Number.isFinite(saved) ? saved : defaultChatWidth
  })
  const [resizingChat, setResizingChat] = useState(false)
  const chatDrag = useRef<{ pointerId: number; startX: number; startWidth: number; width: number } | null>(null)

  function finishChatResize(pointerId: number) {
    if (chatDrag.current?.pointerId !== pointerId) return
    const { width, startWidth } = chatDrag.current
    chatDrag.current = null
    setResizingChat(false)
    if (width !== startWidth) localStorage.setItem(chatWidthKey, String(width))
  }

  const studio = useProject()
  const exporter = useExport()
  const { state } = studio
  const project = state?.project
  const [zoom, setZoom] = useState<Zoom>('fit')
  const [sliceMode, setSliceMode] = useState(false)
  const [selection, setSelection] = useState<{ id: string | null; image: boolean }>({ id: null, image: false })
  const [contextId, setContextId] = useState<string | null>(null)
  const [preview, setPreview] = useState<ProjectState | null>(null)
  const [themePreview, setThemePreview] = useState<Project['themeVars'] | null>(null)
  const [aiRunning, setAIRunning] = useState(false)
  const [serverConfig, setServerConfig] = useState<ServerConfig | null>(null)
  const [localAI, setLocalAI] = useState(readAIConfig)
  const hasApiKey = localAI?.apiKey ? true : serverConfig &&
    serverConfig.hasServerApiKey && (!localAI || localAI.baseUrl === serverConfig.baseUrl)
  const [createOpen, setCreateOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [projectsOpen, setProjectsOpen] = useState(false)
  const projectPicker = useRef<HTMLDivElement>(null)
  useDismissPopover(projectsOpen, projectPicker, () => setProjectsOpen(false))
  const canvas = useRef<CanvasHandle>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const disabled = !project || studio.loading || sliceMode || aiRunning
  const selectedId = selection.id && project?.blockOrder.includes(selection.id) ? selection.id : null
  const contextIndex = contextId && project ? project.blockOrder.indexOf(contextId) : -1
  const context = contextIndex >= 0 && contextId && project
    ? { id: contextId, label: `@区块${contextIndex + 1}: ${project.blockTitles[contextId] ?? '区块'}` } : null

  useEffect(() => {
    let active = true
    api<ServerConfig>('/config').then(config => {
      if (active) {
        setServerConfig(config)
        exporter.applyConfig(config)
      }
    }).catch(() => {})
    return () => { active = false }
  }, [])

  function changeSelection(id: string | null, image: boolean) {
    setSelection({ id, image })
    setContextId(id)
  }

  function selectBlock(id: string) {
    changeSelection(id, false)
    canvas.current?.select(id)
  }

  function undo() {
    if (aiRunning || studio.loading || (!studio.canUndo && !studio.mutating)) return
    setSelection(previous => ({ id: previous.id, image: false }))
    void studio.mutate((_current, path) => api<ProjectState>(`${path}/undo`, 'POST'))
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.key.toLowerCase() !== 'z' || createOpen || settingsOpen) return
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return
      event.preventDefault()
      undo()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  function resetWorkspace() {
    exporter.clearError()
    changeSelection(null, false)
    setSliceMode(false)
    setThemePreview(null)
  }

  function reorder(operation: (order: string[]) => void) {
    if (disabled) return
    setSelection(previous => ({ id: previous.id, image: false }))
    void studio.mutate((current, path) => {
      const blockOrder = [...current.project.blockOrder]
      operation(blockOrder)
      return api<ProjectState>(`${path}/blocks-order`, 'PUT', { blockOrder })
    })
  }

  function move(id: string, offset: number) {
    reorder(order => {
      const index = order.indexOf(id)
      const destination = index + offset
      if (index < 0 || destination < 0 || destination >= order.length) return
      order.splice(index, 1)
      order.splice(destination, 0, id)
    })
  }

  async function addBlock(duplicateFrom?: string) {
    if (disabled) return
    let blockId: string | undefined
    const result = await studio.mutate(async (_current, path) => {
      const response = await api<ProjectState & { blockId: string }>(`${path}/blocks`, 'POST', { duplicateFrom })
      blockId = response.blockId
      return response
    })
    if (result && blockId) selectBlock(blockId)
  }

  function deleteBlock(id: string) {
    if (disabled) return
    if (id === selectedId) changeSelection(null, false)
    void studio.mutate((_current, path) => api<ProjectState>(`${path}/blocks/${id}`, 'DELETE'))
  }

  async function upload(files: File[]) {
    const uploaded = await Promise.all(files.map(async file => {
      let assetId: string | undefined
      const result = await studio.mutate(async (_current, path) => {
        if (file.size > 20 * 1024 * 1024) throw new Error(`${file.name} 超过 20 MB`)
        const response = await api<ProjectState & { assetId: string }>(`${path}/assets`, 'POST', await prepareImage(file))
        assetId = response.assetId
        return response
      })
      return result?.project.assets.find(asset => asset.id === assetId)
    }))
    return uploaded.filter(asset => asset !== undefined)
  }

  async function runAI(request: AIRequest, signal: AbortSignal, onEvent: (event: AIEvent) => void) {
    let result: AIDone | undefined
    let failure: unknown
    setAIRunning(true)
    try {
      await studio.mutate(async (current, path) => {
        const draft = structuredClone(current)
        if (request.kind === 'generate') {
          const preset = stylePresets.find(item => item.id === request.presetId)
          draft.project.themeVars = { ...draft.project.themeVars, ...preset?.themeVars }
          if (generationMode(request.prompt, request.mode, current.project.blockOrder.length) === 'replace') {
            draft.project.blockOrder = []
            draft.project.blockTitles = {}
            draft.blocks = {}
          }
        }
        try {
          result = await streamAI(path, request, signal, event => {
            if (event.event === 'theme') {
              draft.project.themeVars = event.data.themeVars
              if (draft.project.blockOrder.length) setPreview(structuredClone(draft))
            }
            if (event.event === 'block') {
              const { id, title, html } = event.data
              draft.project.blockOrder.push(id)
              draft.project.blockTitles[id] = title
              draft.blocks[id] = html
              setPreview(structuredClone(draft))
            }
            onEvent(event)
          })
          return result.state
        } catch (error) {
          if (!signal.aborted) throw error
          setPreview(null)
          return api<ProjectState>(path)
        }
      }, undefined, error => { failure = error })
      if (failure) throw failure
      return result
    } finally {
      setPreview(null)
      setAIRunning(false)
    }
  }

  const exportTools = <ExportTools exporter={exporter} projectId={project?.id}
    disabled={studio.loading || aiRunning || !!studio.mutating} />
  const canvasState = preview ?? (state && themePreview
    ? { ...state, project: { ...state.project, themeVars: { ...state.project.themeVars, ...themePreview } } }
    : state)

  return (
    <div className="studio">
      <header className="topbar">
        <div className="project-area">
          <div className="brand"><span className="brand-mark"><CodeXml size={22} strokeWidth={2.3} /></span><h1>AI HTML <span>Studio</span></h1></div>
          <div className="project-controls" ref={projectPicker}>
            <button type="button" className="project-picker" aria-label="切换项目" aria-expanded={projectsOpen} disabled={aiRunning || studio.loading}
              onClick={() => setProjectsOpen(open => !open)}>
              <span className="project-name">{project?.title ?? (studio.loading ? '正在加载…' : '选择项目')}</span>
              <ChevronDown size={15} />
            </button>
            {projectsOpen && <div className="studio-popover project-menu">
              <div className="project-list">{studio.projects.map(item => (
                <div key={item.id} className="project-row">
                  <button type="button" aria-current={item.id === project?.id ? 'true' : undefined} onClick={() => {
                    setProjectsOpen(false)
                    if (item.id !== project?.id) { resetWorkspace(); void studio.load(item.id) }
                  }}>
                    <span className="project-name">{item.title}</span>
                  </button>
                  <button type="button" className="icon-button project-delete" aria-label={`删除项目 ${item.title}`} title="删除项目"
                    onClick={async () => {
                      if (!window.confirm(`确定要删除「${item.title}」吗？删除后无法恢复。`)) return
                      const removed = await studio.remove(item.id)
                      if (removed && item.id === project?.id) {
                        resetWorkspace()
                        setProjectsOpen(false)
                      }
                    }}>
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}</div>
              <button type="button" className="new-project" onClick={() => { setProjectsOpen(false); setCreateOpen(true) }}><Plus size={16} />新建项目</button>
            </div>}
          </div>
        </div>
        <div className="mode-switch" role="group" aria-label="工作模式">
          <button aria-pressed={!sliceMode} onClick={() => setSliceMode(false)}><PenLine size={15} />编辑</button>
          <button aria-pressed={sliceMode} disabled={aiRunning || studio.loading || !project} onClick={() => {
            setSliceMode(true)
            changeSelection(null, false)
          }}><ScanLine size={15} />导出</button>
        </div>
        <div className="view-controls">
          <button className="button header-button" disabled={aiRunning || studio.loading || (!studio.canUndo && !studio.mutating)}
            title="撤销（Cmd/Ctrl+Z）" onClick={undo}><Undo2 size={17} />撤销</button>
          {project && <Appearance key={project.id} values={canvasState?.project.themeVars ?? project.themeVars}
            disabled={disabled} onPreview={setThemePreview} onChange={values => { void studio.changeTheme(values) }} />}
          {project && <Share key={`share-${project.id}`} projectId={project.id} disabled={disabled || !!studio.mutating} />}
          <button className="button header-button" onClick={() => setSettingsOpen(true)}><Settings2 size={17} />设置</button>
        </div>
      </header>
      <main className="workspace" data-resizing-chat={resizingChat}
        style={{ '--chat-width': `${chatWidth}px` } as CSSProperties}>
        <Conversation key={`conversation-${project?.id ?? 'empty'}`} context={context} composer={composer} project={project}
          disabled={disabled} pendingChanges={!!studio.mutating} hasApiKey={hasApiKey}
          onGlobal={() => setContextId(null)} onSettings={() => setSettingsOpen(true)} onRun={runAI}
          onUpload={upload} onCaption={(asset, caption) => {
            void studio.mutate((_current, path) => api<ProjectState>(`${path}/assets/${asset.id}`, 'PATCH', { caption }))
          }}
          onRestore={async snapshotId => {
            const restored = await studio.mutate((_current, path) =>
              api<ProjectState>(`${path}/snapshots/${encodeURIComponent(snapshotId)}/restore`, 'POST'))
            if (restored) changeSelection(null, false)
            return !!restored
          }} />
        <div className="chat-splitter" role="separator" aria-orientation="vertical" aria-label="调整对话区宽度"
          onPointerDown={event => {
            if (event.button !== 0 || chatDrag.current) return
            const startWidth = event.currentTarget.previousElementSibling!.getBoundingClientRect().width
            event.currentTarget.setPointerCapture(event.pointerId)
            chatDrag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth, width: startWidth }
            setResizingChat(true)
          }}
          onPointerMove={event => {
            const drag = chatDrag.current
            if (drag?.pointerId !== event.pointerId) return
            drag.width = clampChatWidth(Math.round(drag.startWidth + event.clientX - drag.startX))
            setChatWidth(drag.width)
          }}
          onPointerUp={event => finishChatResize(event.pointerId)}
          onLostPointerCapture={event => finishChatResize(event.pointerId)}
          onDoubleClick={() => {
            localStorage.removeItem(chatWidthKey)
            setChatWidth(defaultChatWidth)
          }} />
        {canvasState ? <Canvas key={`canvas-${canvasState.project.id}`} ref={canvas} state={canvasState} selectedId={selectedId}
          imageSelected={!!selectedId && selection.image}
          disabled={disabled || !!studio.mutating} readOnly={aiRunning || studio.loading} sliceDisabled={studio.loading || aiRunning || !!studio.mutating || !!exporter.busy}
          exportTools={exportTools} onSliceLines={sliceLines => {
            void studio.mutate((_current, path) => api<ProjectState>(path, 'PATCH', { sliceLines }))
          }}
          zoom={zoom} onZoom={setZoom} sliceMode={sliceMode} onSelect={changeSelection} onCommit={(id, html) => { void studio.commit(id, html) }}
          onClearSelection={() => changeSelection(null, false)} onUndo={undo} onMove={move} onDuplicate={id => void addBlock(id)} onDelete={deleteBlock} onAI={id => {
            setContextId(id)
            composer.current?.focus()
          }} onUpload={upload} onCloseImage={() => setSelection(previous => ({ ...previous, image: false }))} onAdd={() => void addBlock()} /> : (
          <section className="canvas-panel canvas-loading"><p>{studio.loading ? '正在加载画布…' : '创建项目后即可编辑画布。'}</p></section>
        )}
      </main>
      {settingsOpen && <Settings onClose={() => setSettingsOpen(false)} onSaved={setLocalAI} />}
      {studio.error && <div className="notice" role="alert">
        <span>{studio.error}</span><button aria-label="关闭提示" onClick={() => studio.setError('')}><X size={16} /></button>
      </div>}
      {createOpen && <NewProject onClose={() => setCreateOpen(false)} onCreate={async title => {
        const created = await studio.create(title, 750)
        if (created) { resetWorkspace(); setCreateOpen(false) }
        return created
      }} />}
    </div>
  )
}

function NewProject({ onClose, onCreate }: { onClose: () => void; onCreate: (title: string) => Promise<boolean> }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => { element.close() }
  }, [])

  return (
    <dialog ref={dialog} className="studio-dialog" aria-labelledby={headingId} onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
      <form onSubmit={async event => {
        event.preventDefault()
        setBusy(true)
        setFailed(false)
        if (!await onCreate(title.trim())) { setFailed(true); setBusy(false) }
      }}>
        <header><h2 id={headingId}>新建项目</h2><button type="button" className="icon-button" aria-label="关闭" disabled={busy} onClick={onClose}><X size={18} /></button></header>
        <label className="title-field">项目名称<input autoFocus value={title} required maxLength={120} placeholder="为项目命名" onChange={event => setTitle(event.target.value)} /></label>
        {failed && <p className="form-error" role="alert">无法创建项目，请重试。</p>}
        <footer><button type="button" className="button" disabled={busy} onClick={onClose}>取消</button><button className="primary-button" disabled={busy || !title.trim()}>{busy ? '创建中…' : '创建项目'}</button></footer>
      </form>
    </dialog>
  )
}
