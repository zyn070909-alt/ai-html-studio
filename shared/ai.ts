import type { ProjectState } from './types.js'

export const missingApiKey = '请先在「设置」中填写 API Key'

export type GenerateMode = 'replace' | 'append'

export function generationMode(prompt: string, mode: GenerateMode, blockCount: number): GenerateMode {
  const rewritePage = /(?:重写|重做|重排|重建|重新(?:生成|设计)|替换|覆盖)(?:当前|整个|这张)?(?:整页|全页|页面|所有区块|全部区块)|(?:整页|全页|全部|所有区块)(?:都)?(?:重写|重做|重排|重建|重新|替换|覆盖)|^\s*(?:请)?重新生成\s*$|\b(?:rewrite|replace|regenerate)\s+(?:(?:the|this)\s+)?(?:(?:whole|entire)\s+)?page\b/i
  const negated = /^\s*(?:请)?\s*(?:不要|不用|不必|无需|不需要|别|do not\b|don't\b)/i
  const addBlock = /再加|新增|追加|补充一?[个段节块]|(?:增加|加|添)一?[个段节块]|(?:加|增加|生成)第[0-9一二三四五六七八九十]+个?区块|(?:末尾|后面|最后|底部).*(?:加|增加|补)|继续.*(?:加|写|生成).*区块|\badd\s+(?:a |another |one more |the \d+(?:st|nd|rd|th) )?(?:new )?(?:section|block)\b|\bappend\b/i
  if (mode !== 'replace' || blockCount === 0 || !addBlock.test(prompt)) return mode
  const rewrite = prompt.split(/[，,。；;\n]/).some(clause => !negated.test(clause) && rewritePage.test(clause))
  return rewrite ? mode : 'append'
}

export interface AttachedDocument {
  name: string
  text: string
}

export interface ExtractedDocument {
  id: string
  originalName: string
  charCount: number
  text: string
  truncated: boolean
}

export const documentExtensions = ['.txt', '.md', '.docx', '.pdf'] as const
export const maxDocumentChars = 30_000
export const maxDocuments = 8

export type AIRequest = { attachedDocuments?: AttachedDocument[] } & (
  | { kind: 'generate'; prompt: string; mode: GenerateMode; presetId?: string; attachedAssetIds?: string[] }
  | { kind: 'refine'; prompt: string; blockId: string; attachedAssetIds?: string[] }
)

export interface AIBlock {
  id: string
  title: string
  html: string
}

export interface AIDone {
  state: ProjectState
  snapshotId: string
  blocks: Pick<AIBlock, 'id' | 'title'>[]
}

export interface AIEvents {
  status: { message: string }
  token: { text: string }
  theme: { themeVars: Record<string, string> }
  block: AIBlock
  done: AIDone
  error: { message: string }
}

export type AIEvent = { [K in keyof AIEvents]: { event: K; data: AIEvents[K] } }[keyof AIEvents]
