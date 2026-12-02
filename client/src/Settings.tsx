import { ExternalLink, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { api, readAIConfig, saveAIConfig, type AIConfig, type ServerConfig } from './api'

const providers = [
  { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', keys: 'https://platform.deepseek.com/api_keys' },
  { name: '硅基流动', baseUrl: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V3', keys: 'https://cloud.siliconflow.cn/account/ak' },
  { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o', keys: 'https://platform.openai.com/api-keys' },
  { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'anthropic/claude-sonnet-4', keys: 'https://openrouter.ai/keys' },
]

export function Settings({ onClose, onSaved }: { onClose: () => void; onSaved: (config: AIConfig) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [config, setConfig] = useState(() => readAIConfig() ?? null)
  const [error, setError] = useState('')
  const provider = providers.find(item => item.baseUrl === config?.baseUrl)

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    let active = true
    api<ServerConfig>('/config')
      .then(({ baseUrl, model }) => { if (active) setConfig(previous => previous ?? { baseUrl, model, apiKey: '' }) })
      .catch(() => {
        const { baseUrl, model } = providers[0]
        if (active) setConfig(previous => previous ?? { baseUrl, model, apiKey: '' })
      })
    return () => { active = false; element.close() }
  }, [])

  function update(key: keyof AIConfig, value: string) {
    setConfig(previous => previous && { ...previous, [key]: value })
  }

  return (
    <dialog ref={dialog} className="studio-dialog" aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onClose() }}>
      <header><h2 id={titleId}>设置</h2><button type="button" className="icon-button" aria-label="关闭设置" onClick={onClose}><X size={18} /></button></header>
      {config ? <form className="settings-form" onSubmit={event => {
        event.preventDefault()
        try {
          onSaved(saveAIConfig(config))
          onClose()
        } catch (error) {
          setError(error instanceof Error ? error.message : '无法保存设置')
        }
      }}>
        <p className="settings-privacy">你的 API Key 仅保存在当前浏览器本地，服务器绝不存储或记录。</p>
        <fieldset className="provider-presets">
          <legend>服务商预设</legend>
          <div>{providers.map(({ name, baseUrl, model }) =>
            <button type="button" className="button" key={name} aria-pressed={provider?.name === name} onClick={() => {
              setConfig({ baseUrl, model, apiKey: config.baseUrl === baseUrl ? config.apiKey : '' })
            }}>{name}</button>)}</div>
          {provider && <a href={provider.keys} target="_blank" rel="noreferrer">获取 {provider.name} API Key <ExternalLink size={13} /></a>}
        </fieldset>
        <label>API Base URL<input type="url" required value={config.baseUrl} onChange={event => update('baseUrl', event.target.value)} /></label>
        <label>API Key<input type="password" autoComplete="off" placeholder="输入 API Key" value={config.apiKey} onChange={event => update('apiKey', event.target.value)} /></label>
        <label>模型名称<input required value={config.model} onChange={event => update('model', event.target.value)} /></label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <footer><button type="button" className="button" onClick={onClose}>取消</button><button className="primary-button">保存设置</button></footer>
      </form> : <p className="muted" role="status">正在读取设置…</p>}
    </dialog>
  )
}
