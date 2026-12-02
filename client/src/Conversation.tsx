import { ArrowUp, FileText, ImagePlus, Images, LoaderCircle, Sparkles, Square, Undo2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { documentExtensions, maxDocuments, missingApiKey, type ExtractedDocument, type AIDone, type AIEvent, type AIRequest } from '../../shared/ai'
import type { Asset, Project } from '../../shared/types'
import { api, assetUrl, projectPath } from './api'
import { useDismissPopover } from './Popover'

interface Turn {
  text: string
  context?: string
  status: string
  titles: string[]
  snapshotId?: string
  restored?: boolean
}

interface Props {
  context: { id: string; label: string } | null
  composer: React.RefObject<HTMLTextAreaElement | null>
  project: Project | undefined
  disabled: boolean
  pendingChanges: boolean
  hasApiKey: boolean | null
  onGlobal: () => void
  onSettings: () => void
  onRun: (request: AIRequest, signal: AbortSignal, onEvent: (event: AIEvent) => void) => Promise<AIDone | undefined>
  onRestore: (snapshotId: string) => Promise<boolean>
  onUpload: (files: File[]) => Promise<Asset[]>
  onCaption: (asset: Asset, caption: string) => void
}

export function Conversation({ context, composer, project, disabled, pendingChanges, hasApiKey, onGlobal, onSettings, onRun, onRestore, onUpload, onCaption }: Props) {
  const [draft, setDraft] = useState('')
  const [append, setAppend] = useState(false)
  const [turns, setTurns] = useState<Turn[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(false)
  const [galleryOpen, setGalleryOpen] = useState(false)
  const [attachedIds, setAttachedIds] = useState<string[]>([])
  const [documents, setDocuments] = useState<ExtractedDocument[]>([])
  const [uploadError, setUploadError] = useState('')
  const [uploading, setUploading] = useState(false)
  const [dragging, setDragging] = useState(false)
  const active = useRef<AbortController | null>(null)
  const uploadActive = useRef(false)
  const feed = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const documentPicker = useRef<HTMLInputElement>(null)
  const gallery = useRef<HTMLDivElement>(null)
  const assets = project?.assets ?? []
  const attachments = attachedIds.flatMap(id => assets.filter(asset => asset.id === id))
  const locked = disabled || busy
  useDismissPopover(galleryOpen, gallery, () => setGalleryOpen(false))

  useEffect(() => {
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight
  }, [turns])
  useEffect(() => () => active.current?.abort(), [])
  useEffect(() => { if (hasApiKey) setNotice(false) }, [hasApiKey])

  function update(index: number, change: (turn: Turn) => Turn) {
    setTurns(previous => previous.map((turn, current) => current === index ? change(turn) : turn))
  }

  async function upload(files: File[]) {
    if (!files.length || !project || locked || uploadActive.current) return
    uploadActive.current = true
    setUploading(true)
    setUploadError('')
    try {
      const images = files.filter(file => file.type.startsWith('image/'))
      const candidates = files.filter(file => documentExtensions.some(extension => file.name.toLowerCase().endsWith(extension)))
      const accepted = candidates.slice(0, maxDocuments - documents.length)
      const errors: string[] = []
      if (candidates.length > accepted.length) errors.push(`每次最多附加 ${maxDocuments} 个文档`)
      if (!images.length && !candidates.length) errors.push('请选择图片、Word、PDF、Markdown 或 TXT 文件')
      const uploaded = await onUpload(images)
      setAttachedIds(previous => [...previous, ...uploaded.map(asset => asset.id)])
      for (const file of accepted) {
        const form = new FormData()
        form.append('file', file)
        try {
          const document = await api<ExtractedDocument>(`${projectPath(project.id)}/documents/extract`, 'POST', form)
          setDocuments(previous => [...previous, document])
        } catch (error) {
          errors.push(`${file.name} · ${error instanceof Error ? error.message : '上传失败'}`)
        }
      }
      setUploadError(errors.join('；'))
    } finally {
      uploadActive.current = false
      setUploading(false)
    }
  }

  function toggleAttachment(id: string) {
    setAttachedIds(previous => previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id])
  }

  async function submit() {
    const text = draft.trim() || (documents.length
      ? context ? '根据附加文档精修当前区块。' : '根据附加文档生成排版。'
      : '')
    if (!text || locked || pendingChanges || uploadActive.current || active.current) return
    if (hasApiKey === false) {
      setNotice(true)
      return
    }
    const controller = new AbortController()
    active.current = controller
    const index = turns.length
    const attachedAssetIds = attachments.map(asset => asset.id)
    const attachedDocuments = documents.map(document => ({ name: document.originalName, text: document.text }))
    const request: AIRequest = context
      ? { kind: 'refine', blockId: context.id, prompt: text, attachedAssetIds, attachedDocuments }
      : { kind: 'generate', prompt: text, mode: append ? 'append' : 'replace', attachedAssetIds, attachedDocuments }
    setTurns(previous => [...previous, { text, context: context?.label, status: '正在连接模型…', titles: [] }])
    setDraft('')
    setAttachedIds([])
    setDocuments([])
    setUploadError('')
    setGalleryOpen(false)
    setBusy(true)
    setNotice(false)

    try {
      const result = await onRun(request, controller.signal, ({ event, data }) => {
        if (event === 'status') update(index, turn => ({ ...turn, status: data.message }))
        if (event === 'token') {
          const status = request.kind === 'refine' ? '正在精修区块…' : '正在生成区块…'
          update(index, turn => turn.status === status ? turn : { ...turn, status })
        }
        if (event === 'block') update(index, turn => ({ ...turn, titles: [...turn.titles, data.title] }))
      })
      if (result) {
        update(index, turn => ({
          ...turn,
          status: request.kind === 'refine' ? '已精修区块' : `已生成 ${result.blocks.length} 个区块`,
          titles: result.blocks.map(block => block.title),
          snapshotId: result.snapshotId,
        }))
      } else {
        update(index, turn => ({ ...turn, status: '已取消生成', titles: [] }))
        setDraft(draft)
        setAttachedIds(attachedAssetIds)
        setDocuments(documents)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'AI 请求失败'
      if (message === missingApiKey) setNotice(true)
      update(index, turn => ({ ...turn, status: message, titles: [] }))
      setDraft(draft)
      setAttachedIds(attachedAssetIds)
      setDocuments(documents)
    } finally {
      active.current = null
      setBusy(false)
    }
  }

  return (
    <aside className="conversation" aria-label="AI 对话">
      <header className="panel-header"><Sparkles size={18} /><h2>AI 对话</h2></header>
      <div className="chat-feed" ref={feed}>
        {turns.length ? turns.map((turn, index) => (
          <div className="chat-turn" key={index}>
            <div className="user-message">{turn.context && <span>{turn.context}</span>}{turn.text}</div>
            <div className="assistant-message">
              <p role="status">{busy && index === turns.length - 1 && <LoaderCircle size={16} className="spinner" />}{turn.status}</p>
              {!!turn.titles.length && <p className="chat-blocks">{turn.titles.join(' · ')}</p>}
              {turn.snapshotId && <button type="button" className="chat-restore" disabled={locked || pendingChanges || turn.restored}
                title="恢复到此次修改前的项目快照"
                onClick={async () => {
                  if (turn.snapshotId && await onRestore(turn.snapshotId)) update(index, previous => ({ ...previous, restored: true }))
                }}><Undo2 size={15} />{turn.restored ? '已撤回' : '撤回此次修改'}</button>}
            </div>
          </div>
        )) : (
          <div className="chat-empty">
            <span className="chat-glyph"><Sparkles size={24} strokeWidth={1.7} /></span>
            <h3>想设计什么样的页面？</h3>
            <p>从风格、内容或一张图片开始。选中画布中的区块，可以继续精修。</p>
          </div>
        )}
      </div>
      <form className="composer-area" onSubmit={event => { event.preventDefault(); void submit() }}>
        {(notice || hasApiKey === false) && <div className="chat-notice">
          <p role="status">{missingApiKey}</p><button type="button" onClick={onSettings}>打开设置</button>
        </div>}
        <div className="composer" data-dragging={dragging} onDragOver={event => {
          if (!event.dataTransfer.types.includes('Files')) return
          event.preventDefault()
          if (!locked) setDragging(true)
        }} onDragLeave={event => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false)
        }} onDrop={event => {
          if (!event.dataTransfer.types.includes('Files')) return
          event.preventDefault()
          setDragging(false)
          void upload(Array.from(event.dataTransfer.files))
        }}>
          {context && <span className="context-chip"><span>{context.label}</span><button type="button" aria-label="移除区块上下文"
            disabled={locked} onClick={onGlobal}><X size={15} /></button></span>}
          {!!attachments.length && project && <div className="composer-attachments" aria-label="已附加图片">
            {attachments.map(asset => (
              <div className="attachment" key={asset.id}>
                <img src={assetUrl(project.id, asset)} alt={asset.caption || asset.originalName} />
                <Caption asset={asset} disabled={locked} onCaption={onCaption} />
                <button type="button" className="icon-button" aria-label={`移除 ${asset.originalName}`} disabled={locked} onClick={() => toggleAttachment(asset.id)}><X size={16} /></button>
              </div>
            ))}
          </div>}
          {!!documents.length && <div className="composer-attachments" aria-label="已附加文档">
            {documents.map(document => <span className="context-chip" key={document.id}>
              <FileText size={15} aria-hidden="true" />
              <span title={document.originalName}>{document.originalName} · {document.charCount.toLocaleString('zh-CN')} 字{document.truncated ? '（已截断）' : ''}</span>
              <button type="button" aria-label={`移除 ${document.originalName}`} disabled={locked}
                onClick={() => setDocuments(previous => previous.filter(item => item.id !== document.id))}><X size={15} /></button>
            </span>)}
          </div>}
          {uploadError && <p className="form-error" role="alert">{uploadError}</p>}
          <textarea ref={composer} rows={3} value={draft} maxLength={20_000} aria-label="编辑指令" readOnly={busy}
            placeholder={context ? '描述这个区块要怎么改…' : '例如，极简杂志风，留白多一点，带点复古胶片感…'}
            onChange={event => setDraft(event.target.value)} onPaste={event => {
              const files = Array.from(event.clipboardData.files).filter(file => file.type.startsWith('image/'))
              if (!files.length) return
              event.preventDefault()
              void upload(files)
            }} onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                void submit()
              }
            }} />
          <input type="file" ref={picker} accept="image/*" multiple hidden onChange={event => {
            void upload(Array.from(event.currentTarget.files ?? []))
            event.currentTarget.value = ''
          }} />
          <input type="file" ref={documentPicker} accept={documentExtensions.join(',')} multiple hidden onChange={event => {
            void upload(Array.from(event.currentTarget.files ?? []))
            event.currentTarget.value = ''
          }} />
          <div className="composer-footer">
            <button type="button" className="tool-button" disabled={locked || uploading} onClick={() => picker.current?.click()}>
              {uploading ? <LoaderCircle size={16} className="spinner" /> : <ImagePlus size={16} />}{uploading ? '上传中…' : '上传图片'}
            </button>
            <button type="button" className="tool-button" disabled={locked || uploading || !project} onClick={() => documentPicker.current?.click()}>
              <FileText size={16} />上传文件
            </button>
            <div className="gallery-anchor" ref={gallery}>
              <button type="button" className="tool-button" disabled={!project} aria-expanded={galleryOpen} onClick={() => setGalleryOpen(open => !open)}>
                <Images size={16} />图库 ({assets.length})
              </button>
              {galleryOpen && project && <section className="studio-popover gallery-popover" aria-label="项目图库">
                <header><h3>项目图库</h3><button className="icon-button" type="button" aria-label="关闭图库" onClick={() => setGalleryOpen(false)}><X size={17} /></button></header>
                {assets.length ? <div className="gallery-assets">{assets.map(asset => (
                  <div className="gallery-row" key={asset.id}>
                    <button type="button" className="thumbnail" aria-label={`附加 ${asset.originalName}`} aria-pressed={attachedIds.includes(asset.id)}
                      disabled={locked} onClick={() => toggleAttachment(asset.id)}>
                      <img src={assetUrl(project.id, asset)} alt={asset.caption || asset.originalName} loading="lazy" />
                    </button>
                    <div className="gallery-details"><strong title={asset.originalName}>{asset.originalName}</strong>
                      <Caption asset={asset} disabled={locked} onCaption={onCaption} />
                    </div>
                  </div>
                ))}</div> : <p className="muted">上传的图片会显示在这里。</p>}
              </section>}
            </div>
            {!context && <label className="append-toggle" title="保留当前区块，在页面末尾追加"><input type="checkbox" checked={append} disabled={locked} onChange={event => setAppend(event.target.checked)} />追加</label>}
            {busy ? <button type="button" className="button send-button" onClick={() => active.current?.abort()}><Square size={14} />取消</button>
              : <button className="primary-button send-button" aria-label="发送指令" disabled={locked || pendingChanges || uploading || (!draft.trim() && !documents.length)}><ArrowUp size={18} /></button>}
          </div>
        </div>
      </form>
    </aside>
  )
}

function Caption({ asset, disabled, onCaption }: { asset: Asset; disabled: boolean; onCaption: Props['onCaption'] }) {
  const [caption, setCaption] = useState(asset.caption ?? '')
  useEffect(() => setCaption(asset.caption ?? ''), [asset.caption])
  return <input className="caption-input" aria-label={`${asset.originalName} 的描述`} placeholder="添加图片描述" maxLength={300}
    value={caption} disabled={disabled} onChange={event => setCaption(event.currentTarget.value)} onKeyDown={event => {
      if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
        event.preventDefault()
        event.currentTarget.blur()
      }
    }} onBlur={() => { if (caption !== (asset.caption ?? '')) onCaption(asset, caption) }} />
}
