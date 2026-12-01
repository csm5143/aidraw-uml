import { AI_ATTACHMENT_TEXT, AI_IMAGE_BYTES, aiImageTypes, type AiAttachment } from '../generation/ai-chat'

const textExtensions = ['txt', 'md', 'csv', 'json', 'xml', 'drawio']
const imageExtensions = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
} as const
const documentExtensions = ['pdf', 'docx']
const maxPages = 40
const maxDocumentBytes = 12 * 1024 * 1024

export const aiAttachmentAccept = [...Object.keys(imageExtensions), ...textExtensions, ...documentExtensions]
  .map((extension) => '.' + extension)
  .join(',')

export async function readAiAttachment(file: File): Promise<AiAttachment> {
  const name = file.name.slice(0, 180)
  const extension = (file.name.split('.').pop() ?? '').toLowerCase()
  const mime =
    imageExtensions[extension as keyof typeof imageExtensions] ??
    aiImageTypes.find((type) => type === file.type)
  if (!file.size) throw Error('附件为空。')
  if (mime) {
    if (file.size > AI_IMAGE_BYTES) throw Error('图片大小需在 4 MB 以内。')
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result).split(',')[1])
      reader.onerror = () => reject(Error('无法读取图片。'))
      reader.readAsDataURL(file)
    })
    return { type: 'image', name, mime, data }
  }
  if (![...textExtensions, ...documentExtensions].includes(extension))
    throw Error('请选择 PNG、JPG、WebP、GIF、PDF、DOCX、TXT、Markdown、CSV、JSON、XML 或 draw.io 文件。')
  if (file.size > maxDocumentBytes) throw Error('文档大小需在 12 MB 以内。')
  let result: { text: string; truncated?: boolean }
  if (extension === 'pdf') result = await readPdf(file)
  else if (extension === 'docx') result = { text: await readDocx(file) }
  else result = { text: await file.text() }
  const text = result.text.trim()
  if (!text) throw Error('未读到正文。如果是扫描件，请把相关页面截成图片后上传。')
  return {
    type: 'text',
    name,
    text: text.slice(0, AI_ATTACHMENT_TEXT),
    truncated: Boolean(result.truncated || text.length > AI_ATTACHMENT_TEXT),
  }
}

async function readPdf(file: File) {
  const [pdf, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ])
  pdf.GlobalWorkerOptions.workerSrc = worker.default
  const task = pdf.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    disableFontFace: true,
    stopAtErrors: true,
  })
  task.onPassword = () => void task.destroy()
  try {
    const document = await task.promise
    const pages: string[] = []
    let length = 0
    let number = 1
    for (; number <= Math.min(document.numPages, maxPages) && length <= AI_ATTACHMENT_TEXT; number++) {
      const page = await document.getPage(number)
      const { items } = await page.getTextContent()
      const text = items.map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '')).join('')
      pages.push(text)
      length += text.length
    }
    return { text: pages.join('\n\n'), truncated: number <= document.numPages }
  } catch {
    throw Error('读不到 PDF 正文，请检查文件是否损坏或受密码保护。')
  } finally {
    await task.destroy()
  }
}

async function readDocx(file: File) {
  try {
    const { unzipSync, strFromU8 } = await import('fflate')
    const path = 'word/document.xml'
    const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
      filter: (entry) => entry.name === path && entry.originalSize <= maxDocumentBytes,
    })
    const document = new DOMParser().parseFromString(strFromU8(entries[path]), 'application/xml')
    if (document.querySelector('parsererror')) throw Error()
    const namespace =
      document.documentElement.lookupNamespaceURI('w') ?? document.documentElement.namespaceURI
    return Array.from(document.getElementsByTagNameNS(namespace, 'p'), (paragraph) =>
      Array.from(paragraph.getElementsByTagNameNS(namespace, 't'), (run) => run.textContent).join(''),
    ).join('\n')
  } catch {
    throw Error('读不到 Word 正文，请检查文件是否为有效的 .docx。')
  }
}
