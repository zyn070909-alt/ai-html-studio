import { Copy, ExternalLink, LoaderCircle, Share2 } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { api, projectPath } from './api'
import { useDismissPopover } from './Popover'

export function Share({ projectId, disabled }: { projectId: string; disabled: boolean }) {
  const container = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const id = useId()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  const [copyStatus, setCopyStatus] = useState('')
  useDismissPopover(open, container, () => setOpen(false))

  async function share() {
    if (open) { setOpen(false); return }
    setOpen(true)
    setLoading(true)
    setUrl('')
    setError('')
    setCopyStatus('')
    try {
      const result = await api<{ url: string }>(`${projectPath(projectId)}/share`, 'POST')
      setUrl(window.location.origin + result.url)
    } catch (error) {
      setError(error instanceof Error ? error.message : '分享失败，请重试')
    } finally {
      setLoading(false)
    }
  }

  async function copy() {
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(url)
      else {
        input.current?.select()
        if (!document.execCommand('copy')) throw new Error()
      }
      setCopyStatus('已复制')
    } catch {
      input.current?.select()
      setCopyStatus('请手动复制链接')
    }
  }

  return <div className="share-control" ref={container}>
    <button type="button" className="button header-button" disabled={disabled || loading} aria-expanded={open}
      aria-controls={open ? id : undefined} onClick={() => void share()}>
      {loading ? <LoaderCircle size={17} className="spinner" /> : <Share2 size={17} />}分享
    </button>
    {open && <section id={id} className="share-popover" aria-label="项目分享">
      {loading && <p role="status">正在创建分享链接…</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {url && <>
        <label>公开分享链接<input ref={input} readOnly value={url} onFocus={event => event.currentTarget.select()} /></label>
        <div className="share-actions">
          <button type="button" className="primary-button" onClick={() => void copy()}><Copy size={15} />复制链接</button>
          <a className="button" href={url} target="_blank" rel="noreferrer"><ExternalLink size={15} />新窗口预览</a>
        </div>
        {copyStatus && <p role="status">{copyStatus}</p>}
      </>}
    </section>}
  </div>
}
