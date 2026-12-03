import { Download, LoaderCircle } from 'lucide-react'
import { useRef, useState } from 'react'
import type { StudioConfig } from '../../shared/types'
import { apiFetch, projectPath } from './api'

const formats = [
  { id: 'png', label: '导出图片 (PNG/ZIP)' },
  { id: 'seamless', label: '导出无缝 PDF' },
  { id: 'paged', label: '导出分页 PDF' },
  { id: 'sliced-pptx', label: '分页 PPTX' },
  { id: 'seamless-pptx', label: '长页 PPTX' },
  { id: 'html', label: '导出 HTML' },
] as const
type Format = typeof formats[number]['id']

export function useExport() {
  const [scale, setScale] = useState<2 | 3>(2)
  const [preferred, setPreferred] = useState<StudioConfig['exportFormat']>('png')
  const [busy, setBusy] = useState<Format | null>(null)
  const [error, setError] = useState('')
  const running = useRef(false)

  async function download(projectId: string, format: Format) {
    if (running.current) return
    running.current = true
    setBusy(format)
    setError('')
    try {
      const endpoint = format === 'seamless' || format === 'paged' ? 'pdf'
        : format === 'sliced-pptx' || format === 'seamless-pptx' ? 'pptx' : format
      const options = endpoint === 'png' ? { scale } : endpoint === 'pdf' ? { mode: format }
        : endpoint === 'pptx' ? { mode: format === 'sliced-pptx' ? 'sliced' : 'seamless' } : {}
      const response = await apiFetch(`${projectPath(projectId)}/export/${endpoint}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(options),
      })
      if (!response.ok) {
        const result = await response.json().catch(() => null)
        throw new Error(result?.error ?? `导出失败（HTTP ${response.status}）`)
      }

      const disposition = response.headers.get('Content-Disposition') ?? ''
      const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1]
      const fallback = /filename="?([^";]+)/i.exec(disposition)?.[1] ?? `export.${endpoint}`
      let filename = fallback
      if (encoded) {
        try { filename = decodeURIComponent(encoded) } catch { /* Keep the fallback filename. */ }
      }
      const url = URL.createObjectURL(await response.blob())
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
    } catch (error) {
      setError(error instanceof Error ? error.message : '导出失败，请重试。')
    } finally {
      running.current = false
      setBusy(null)
    }
  }

  function applyConfig(config: Pick<StudioConfig, 'exportScale' | 'exportFormat'>) {
    setScale(config.exportScale)
    setPreferred(config.exportFormat)
  }

  return { scale, setScale, preferred, applyConfig, busy, error, download, clearError: () => setError('') }
}

export function ExportTools({ exporter, projectId, disabled }: {
  exporter: ReturnType<typeof useExport>
  projectId: string | undefined
  disabled: boolean
}) {
  const { scale, setScale, preferred, busy, error, download } = exporter
  return (
    <div className="export-toolbar" aria-label="导出工具条">
      <div className="export-scale" role="group" aria-label="PNG 导出倍率">
        {([2, 3] as const).map(value => (
          <button type="button" key={value} aria-pressed={scale === value} disabled={!!busy}
            onClick={() => setScale(value)}>{value}×</button>
        ))}
      </div>
      <div className="export-buttons">
        {formats.map(({ id, label }) => (
          <button type="button" key={id} className={id === (preferred === 'pdf' ? 'seamless' : preferred) ? 'primary-button' : 'button'}
            disabled={disabled || !!busy || !projectId}
            aria-busy={busy === id} onClick={() => { if (projectId) void download(projectId, id) }}>
            {busy === id ? <LoaderCircle className="spinner" size={14} /> : <Download size={14} />}
            {label}
          </button>
        ))}
      </div>
      {busy && <span className="sr-only" role="status">正在导出文件</span>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  )
}
