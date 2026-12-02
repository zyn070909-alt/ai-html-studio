import type { AIDone, AIEvent, AIRequest } from '../../shared/ai'
import { aiHeaders, apiFetch } from './api'

export async function streamAI(
  path: string, request: AIRequest, signal: AbortSignal, onEvent: (event: AIEvent) => void,
): Promise<AIDone> {
  const { kind, ...body } = request
  const response = await apiFetch(`${path}/ai/${kind}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...aiHeaders() },
    body: JSON.stringify(body), signal,
  })
  if (!response.ok) {
    const result = await response.json().catch(() => ({}))
    throw new Error(result.error ?? `AI 请求失败（${response.status}）`)
  }
  if (!response.body || !response.headers.get('Content-Type')?.startsWith('text/event-stream')) {
    throw new Error('未收到 AI 响应流')
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) throw new Error('AI 响应提前结束，请重试')
      buffer += value
      for (;;) {
        const separator = /\r?\n\r?\n/.exec(buffer)
        if (!separator) break
        const lines = buffer.slice(0, separator.index).split(/\r?\n/)
        buffer = buffer.slice(separator.index + separator[0].length)
        const event = lines.find(line => line.startsWith('event:'))?.slice(6).trim()
        const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
        if (!event || !data) continue
        const message = { event, data: JSON.parse(data) } as AIEvent
        if (message.event === 'error') throw new Error(message.data.message)
        if (message.event === 'done') return message.data
        onEvent(message)
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
