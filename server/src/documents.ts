import { randomUUID } from 'node:crypto'
import { extname } from 'node:path'
import mammoth from 'mammoth'
import { extractText } from 'unpdf'
import { maxDocumentChars, type ExtractedDocument } from '../../shared/ai.js'
import { HttpError } from './store.js'

export async function extractDocument(file: Express.Multer.File | undefined): Promise<ExtractedDocument> {
  if (!file?.size) throw new HttpError(400, '请选择有内容的 TXT、Markdown、Word 或 PDF 文件')
  const decodedName = Buffer.from(file.originalname, 'latin1').toString('utf8')
  const originalName = decodedName.includes('\ufffd') ? file.originalname : decodedName
  const extension = extname(originalName).toLowerCase()

  let raw: string
  try {
    switch (extension) {
      case '.txt':
      case '.md':
        raw = new TextDecoder('utf-8', { fatal: true }).decode(file.buffer)
        break
      case '.docx':
        raw = (await mammoth.extractRawText({ buffer: file.buffer })).value
        break
      case '.pdf':
        raw = (await extractText(Uint8Array.from(file.buffer))).text.join('\n\n')
        break
      default:
        throw new HttpError(400, '支持 .txt、.md、.docx 和 .pdf 文件')
    }
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(400, '无法读取文件，请检查格式。TXT 和 Markdown 需使用 UTF-8 编码。')
  }

  const clean = raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim()
  if (!clean) throw new HttpError(400, '未提取到文字。请检查文件是否含有可选中的文本。')
  const truncated = clean.length > maxDocumentChars
  const text = truncated ? clean.slice(0, maxDocumentChars).replace(/[\uD800-\uDBFF]$/, '').trimEnd() : clean
  return { id: randomUUID(), originalName, charCount: [...text].length, text, truncated }
}
