import { defaultTreeAdapter, parseFragment, serializeOuter, type DefaultTreeAdapterTypes } from 'parse5'
import { HttpError } from './store.js'

const removedTags = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'base', 'link', 'meta', 'template', 'animate', 'animateMotion', 'animateTransform', 'set',
])
const urlAttributes = new Set(['href', 'src', 'action', 'formaction', 'poster', 'srcset'])

function sanitize(parent: DefaultTreeAdapterTypes.ParentNode, preserveStyle = false) {
  for (const child of [...parent.childNodes]) {
    if (!defaultTreeAdapter.isElementNode(child)) continue
    if (removedTags.has(child.tagName)) {
      defaultTreeAdapter.detachNode(child)
      continue
    }
    child.attrs = child.attrs.filter(({ name, value }) => {
      if (name === 'data-image-slot') return true
      if (name.startsWith('on') || name.startsWith('data-studio-') || (name === 'style' && !preserveStyle) ||
          name === 'data-block-id' || name === 'srcdoc' || name === 'contenteditable' || name === 'autofocus') return false
      return !urlAttributes.has(name) || !/^(?:javascript|vbscript):/i.test(value.replace(/[\u0000-\u0020]/g, ''))
    })
    sanitize(child, preserveStyle)
  }
}

export function sectionHtml(html: string, id: string, sanitizeFor?: true | 'share') {
  const fragment = parseFragment(html)
  if (sanitizeFor) sanitize(fragment, sanitizeFor === 'share')
  const nodes = fragment.childNodes.filter(node => !defaultTreeAdapter.isCommentNode(node) &&
    !(defaultTreeAdapter.isTextNode(node) && !node.value.trim()))
  if (nodes.length !== 1 || nodes[0].nodeName !== 'section' ||
      !defaultTreeAdapter.isElementNode(nodes[0])) throw new HttpError(400, '区块必须是一个独立的 section')
  const element = nodes[0]
  element.attrs = element.attrs.filter(attr => attr.name !== 'data-block-id')
  element.attrs.unshift({ name: 'data-block-id', value: id })
  return serializeOuter(element)
}

export function htmlExcerpt(html: string, limit = 120) {
  const text: string[] = []
  function collect(node: DefaultTreeAdapterTypes.Node) {
    if (defaultTreeAdapter.isTextNode(node)) text.push(node.value)
    else if ('childNodes' in node && !removedTags.has(node.nodeName)) node.childNodes.forEach(collect)
  }
  collect(parseFragment(html))
  return Array.from(text.join(' ').replace(/\s+/g, ' ').trim()).slice(0, limit).join('')
}
