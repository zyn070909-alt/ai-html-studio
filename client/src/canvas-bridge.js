(() => {
  const { studioChannel: channel, studioOrigin: parentOrigin } = document.currentScript.dataset
  const frameRoot = document.getElementById('studio-content')
  const theme = document.getElementById('studio-theme')
  const blockSelector = 'section[data-block-id]'
  const hoverAttribute = 'data-studio-hover'
  const selectedAttribute = 'data-studio-selected'
  const imageAttribute = 'data-studio-image'
  const imageHoverAttribute = 'data-studio-image-hover'
  const textAttribute = 'data-studio-text'
  const editAttribute = 'data-studio-edit'
  const lazyImages = new WeakMap()
  for (const img of document.images) {
    if (img.loading !== 'lazy') continue
    lazyImages.set(img, img.getAttribute('loading'))
    img.loading = 'eager'
  }
  let hovered = null
  let hoveredImage = null
  let selected = null
  let selectedImage = null
  let selectedText = null
  let lastTextStyle = ''
  const colorContext = document.createElement('canvas').getContext('2d')
  let activeEdit = null
  let scheduled = false
  let lastLayout = ''
  let sliceMode = false
  let settled = false
  let waitingForLayout = false
  const layoutDeadline = window.setTimeout(() => settleLayout(true), 5000)

  const post = (type, payload = {}) => {
    parent.postMessage({ channel, type, ...payload }, parentOrigin)
  }

  const owningBlock = element => {
    const block = element?.closest('#studio-content > section[data-block-id]')
    return block?.parentElement === frameRoot ? block : null
  }

  function imageTarget(element, block) {
    for (let target = element; target && target !== block; target = target.parentElement) {
      if (target instanceof HTMLImageElement || target.hasAttribute('data-image-slot')) return target
      if (!(target instanceof HTMLElement) || target.querySelector('img') ||
          !/^(?:[+＋]\s*)?(?:待补(?:图片)?|图片(?:待补|占位)?|上传(?:图片)?|photo|image)?$/i.test(target.textContent.trim())) continue
      const { width, height } = target.getBoundingClientRect()
      if (width >= 60 && height >= 60 &&
          (target.classList.contains('border-dashed') || getComputedStyle(target).borderStyle === 'dashed')) return target
    }
    return null
  }

  function mark(previous, next, attribute) {
    previous?.removeAttribute(attribute)
    next?.setAttribute(attribute, '')
    return next
  }

  function select(block, image = null, notify = true) {
    if (activeEdit && activeEdit.block !== block) finishEdit()
    selected = mark(selected, block, selectedAttribute)
    selectedImage = mark(selectedImage, image, imageAttribute)
    if (notify) post('selection', { blockId: block?.dataset.blockId ?? null, imageSelected: !!image })
    if (!block || image || owningBlock(selectedText) !== block) selectText(null)
  }

  function textTarget(element, block) {
    if (!block) return null
    const target = element.closest('p,h1,h2,h3,h4,h5,h6,span,li,blockquote,figcaption,td,th,a,strong,em,small,label,button,time,div,section')
    if (!(target instanceof HTMLElement) || !block.contains(target) || !target.textContent.trim() ||
        target.querySelector('section,p,h1,h2,h3,h4,h5,h6,ul,ol,table,div,figure,img,video,iframe,input')) return null
    return target
  }

  function selectText(target) {
    if (selectedText !== target) selectedText = mark(selectedText, target, textAttribute)
    reportTextStyle()
  }

  function reportTextStyle() {
    const target = selectedText
    if (!target) {
      if (lastTextStyle) post('text-selection', { selection: null })
      lastTextStyle = ''
      return
    }
    const { fontSize, color, fontFamily } = getComputedStyle(target)
    const { x, y, width, height } = target.getBoundingClientRect()
    colorContext.clearRect(0, 0, 1, 1)
    colorContext.fillStyle = color
    colorContext.fillRect(0, 0, 1, 1)
    const hex = '#' + Array.from(colorContext.getImageData(0, 0, 1, 1).data.slice(0, 3),
      value => value.toString(16).padStart(2, '0')).join('')
    let font = /font-\[family-name:var\(--studio-font-([a-z]+)\)\]/.exec(target.className)?.[1] ?? ''
    if (!font && [...target.classList].some(token => styleKind(token) === 'font' && !/font-(?:sans|serif|mono)!?$/.test(token))) {
      font = 'custom'
    }
    const selection = {
      blockId: owningBlock(target).dataset.blockId,
      font, fontFamily, fontSize: parseFloat(fontSize), color: hex, rect: { x, y, width, height },
    }
    const next = JSON.stringify(selection)
    if (next === lastTextStyle) return
    lastTextStyle = next
    post('text-selection', { selection })
  }

  function styleKind(className) {
    // Ignore variant prefixes, while keeping colons within arbitrary values.
    const utility = className.replace(/^(?:(?:[^:[\]]+|\[[^\]]*\]):)+/, '')
      .replace(/^!|!$/g, '')
    if (/^font-(?:sans|serif|mono|\[family-name:.+\]|\(--.+\))$/.test(utility)) return 'font'
    if (/^font-\[(?!weight:|number:|\d+\]$).+\]$/.test(utility)) return 'font'
    if (/^text-(?:xs|sm|base|lg|xl|[2-9]xl)(?:\/.*)?$/.test(utility) ||
        /^text-(?:\[|\()(?:length|size):/.test(utility)) return 'size'
    const arbitrary = /^text-\[(.+)\](?:\/.*)?$/.exec(utility)?.[1]
    if (arbitrary && !arbitrary.startsWith('var(') && !arbitrary.includes(':') &&
        CSS.supports('font-size', arbitrary.replaceAll('_', ' '))) return 'size'
    if (!utility.startsWith('text-shadow-') &&
        /^text-(?:\[.+\]|\(.+\)|(?:[a-z][a-z0-9-]*-\d+)|black|white|transparent|current|inherit)(?:\/.*)?$/.test(utility)) return 'color'
    return null
  }

  function applyTextStyle(block, kind, value) {
    const target = selectedText
    if (!target || owningBlock(target) !== block) return
    let utility
    if (kind === 'font' && /^(?:|songti|kaiti|pingfang|heiti|editorial|mono)$/.test(value)) {
      utility = value && `font-[family-name:var(--studio-font-${value})]`
    } else if (kind === 'size' && /^\d+(?:\.\d+)?$/.test(value) && Number(value) >= 8 && Number(value) <= 160) {
      utility = `text-[${value}px]`
    } else if (kind === 'color' && /^#[\da-f]{6}$/i.test(value)) {
      utility = `text-[${value}]`
    } else return

    const previous = target.className
    for (const token of [...target.classList]) {
      if (styleKind(token) === kind) target.classList.remove(token)
    }
    if (utility) target.classList.add(utility)
    if (target.className === previous) return
    saveBlock(block)
    if (activeEdit?.target === target) activeEdit.before = target.innerHTML
  }

  function cleanHTML(block) {
    const copy = block.cloneNode(true)
    const originals = [block, ...block.querySelectorAll('*')]
    for (const [index, element] of [copy, ...copy.querySelectorAll('*')].entries()) {
      const loading = lazyImages.get(originals[index])
      if (loading !== undefined) element.setAttribute('loading', loading)
      for (const attribute of [hoverAttribute, selectedAttribute, imageAttribute, imageHoverAttribute, textAttribute, editAttribute]) {
        element.removeAttribute(attribute)
      }
      if (element.hasAttribute('contenteditable')) element.removeAttribute('contenteditable')
    }
    return copy.outerHTML
  }

  function saveBlock(block) {
    post('commit', { blockId: block.dataset.blockId, html: cleanHTML(block) })
    scheduleLayout()
  }

  function finishEdit() {
    if (!activeEdit) return
    const { target, block, before } = activeEdit
    activeEdit = null
    target.removeAttribute('contenteditable')
    target.removeAttribute(editAttribute)
    if (before !== target.innerHTML) saveBlock(block)
  }

  function editText(target, block, event) {
    finishEdit()
    select(block)
    selectText(target)
    activeEdit = { target, block, before: target.innerHTML }
    target.setAttribute('contenteditable', 'plaintext-only')
    target.setAttribute(editAttribute, '')
    target.focus({ preventScroll: true })
    const position = document.caretRangeFromPoint?.(event.clientX, event.clientY)
    if (position && target.contains(position.startContainer)) {
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(position)
    } else if (!position && document.caretPositionFromPoint) {
      const caret = document.caretPositionFromPoint(event.clientX, event.clientY)
      if (caret && target.contains(caret.offsetNode)) window.getSelection()?.collapse(caret.offsetNode, caret.offset)
    }
  }

  document.addEventListener('pointerover', event => {
    if (sliceMode) return
    const block = owningBlock(event.target)
    if (block !== hovered) hovered = mark(hovered, block, hoverAttribute)
    const image = block && imageTarget(event.target, block)
    if (image !== hoveredImage) hoveredImage = mark(hoveredImage, image, imageHoverAttribute)
  })
  document.addEventListener('pointerleave', () => {
    hovered = mark(hovered, null, hoverAttribute)
    hoveredImage = mark(hoveredImage, null, imageHoverAttribute)
  })

  document.addEventListener('click', event => {
    if (event.target.closest('a, button, input, select, textarea, summary, label')) event.preventDefault()
    if (sliceMode) return
    const block = owningBlock(event.target)
    if (activeEdit?.target.contains(event.target)) return
    const image = block && imageTarget(event.target, block)
    if (image) finishEdit()
    select(block, image)
    selectText(image ? null : textTarget(event.target, block))
  }, true)

  document.addEventListener('auxclick', event => event.preventDefault(), true)
  document.addEventListener('submit', event => event.preventDefault(), true)

  document.addEventListener('dblclick', event => {
    if (sliceMode) return
    const block = owningBlock(event.target)
    if (!block || imageTarget(event.target, block) || activeEdit?.target.contains(event.target)) return
    const target = textTarget(event.target, block)
    if (!target) return
    event.preventDefault()
    editText(target, block, event)
  })

  document.addEventListener('focusout', event => {
    if (activeEdit?.target === event.target) finishEdit()
  })
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && activeEdit) {
      event.preventDefault()
      const target = activeEdit.target
      finishEdit()
      target.blur()
    } else if (event.key === 'Escape' && selectedImage) {
      select(selected)
    } else if (event.key === 'Escape' && selectedText) {
      selectText(null)
    } else if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'z' && !activeEdit) {
      event.preventDefault()
      post('undo')
    }
  })
  document.addEventListener('paste', event => {
    if (!activeEdit?.target.contains(event.target)) return
    event.preventDefault()
    const text = event.clipboardData?.getData('text/plain')
    if (!text) return
    if (document.execCommand('insertText', false, text)) return
    const selection = window.getSelection()
    if (!selection?.rangeCount) return
    const range = selection.getRangeAt(0)
    if (!activeEdit.target.contains(range.commonAncestorContainer)) return
    range.deleteContents()
    const node = document.createTextNode(text)
    range.insertNode(node)
    selection.collapse(node, node.length)
  })
  document.addEventListener('dragover', event => {
    if (sliceMode || !event.dataTransfer?.types.includes('Files')) return
    const block = owningBlock(event.target)
    const image = block && imageTarget(event.target, block)
    if (image !== hoveredImage) hoveredImage = mark(hoveredImage, image, imageHoverAttribute)
    if (image) {
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
    }
  })
  document.addEventListener('dragleave', event => {
    if (hoveredImage && !hoveredImage.contains(event.relatedTarget)) {
      hoveredImage = mark(hoveredImage, null, imageHoverAttribute)
    }
  })
  document.addEventListener('drop', event => {
    event.preventDefault()
    hoveredImage = mark(hoveredImage, null, imageHoverAttribute)
    if (sliceMode) return
    const file = [...(event.dataTransfer?.files ?? [])].find(file => file.type.startsWith('image/'))
    if (!file) return
    const block = owningBlock(event.target)
    const image = block && imageTarget(event.target, block)
    if (!image) return
    finishEdit()
    select(block, image, false)
    post('image-drop', { blockId: block.dataset.blockId, file })
  })

  function makeImage(src, alt, className) {
    const image = document.createElement('img')
    image.className = className
    image.src = src
    image.alt = alt
    return image
  }

  function fillSlot(slot, src, alt) {
    const { width, height } = slot.getBoundingClientRect()
    const { position, borderStyle } = getComputedStyle(slot)
    slot.removeAttribute('data-image-slot')
    slot.classList.remove('border-dashed')
    if (borderStyle.includes('dashed')) {
      if (slot.style.borderStyle.includes('dashed')) slot.style.borderStyle = 'solid'
      slot.classList.add('border-solid')
    }
    slot.classList.add('overflow-hidden')
    if (position === 'static') slot.classList.add('relative')
    slot.replaceChildren()
    // Content-sized legacy slots can shrink when their hint is removed.
    const empty = slot.getBoundingClientRect()
    if (empty.width < width) slot.classList.add(`w-[${width}px]`, 'max-w-full')
    if (empty.height < height) slot.classList.add(`min-h-[${height}px]`)
    slot.append(makeImage(src, alt, 'h-full w-full object-cover block absolute inset-0'))
  }

  function scheduleLayout() {
    if (scheduled) return
    scheduled = true
    requestAnimationFrame(() => {
      scheduled = false
      const rootRect = frameRoot.getBoundingClientRect()
      const naturalHeight = Math.ceil(Math.max(rootRect.bottom, frameRoot.scrollHeight))
      const documentHeight = document.documentElement.scrollHeight
      // A viewport taller than its contents puts a floor on the root scrollHeight.
      const height = Math.max(1, naturalHeight, documentHeight > innerHeight ? documentHeight : 0)
      const rects = Object.fromEntries([...frameRoot.children]
        .filter(element => element.matches(blockSelector))
        .map(block => {
          const { x, y, width, height } = block.getBoundingClientRect()
          return [block.dataset.blockId, { x, y, width, height }]
        }))
      const layout = JSON.stringify({ height, rects, settled })
      reportTextStyle()
      if (layout === lastLayout) return
      lastLayout = layout
      post('layout', { height, rects, settled })
    })
  }

  window.addEventListener('message', event => {
    if (event.source !== parent || event.origin !== parentOrigin || event.data?.channel !== channel) return
    const { type, blockId, src, alt, active, css } = event.data
    if (type === 'theme') {
      const next = `:root { ${css} }`
      if (theme.textContent !== next) theme.textContent = next
      return
    }
    if (type === 'slice-mode') {
      sliceMode = active === 'true'
      if (sliceMode) {
        finishEdit()
        hovered = mark(hovered, null, hoverAttribute)
        hoveredImage = mark(hoveredImage, null, imageHoverAttribute)
        select(null, null, false)
      }
      return
    }
    if (sliceMode) return
    const block = [...frameRoot.children].find(element => element.dataset.blockId === blockId)
    if (type === 'select') {
      selectText(null)
      select(block ?? null, null, false)
    } else if (type === 'text-style' && block) {
      applyTextStyle(block, event.data.kind, event.data.value)
    } else if (type === 'clear-image') {
      selectedImage = mark(selectedImage, null, imageAttribute)
    } else if (type === 'insert-image' && block) {
      finishEdit()
      const figure = document.createElement('figure')
      figure.className = 'mt-6 w-full max-w-full'
      figure.append(makeImage(src, alt, 'block h-auto w-full'))
      block.append(figure)
      saveBlock(block)
    } else if (type === 'replace-image' && selectedImage && selected === block) {
      finishEdit()
      if (selectedImage instanceof HTMLImageElement) {
        const picture = selectedImage.parentElement
        if (picture?.tagName === 'PICTURE') {
          for (const source of picture.querySelectorAll(':scope > source')) source.remove()
        }
        selectedImage.removeAttribute('srcset')
        selectedImage.src = src
        selectedImage.alt = alt
      } else {
        fillSlot(selectedImage, src, alt)
      }
      select(block, null, false)
      saveBlock(block)
    }
  })

  const observer = new ResizeObserver(scheduleLayout)
  observer.observe(frameRoot)
  for (const block of frameRoot.children) observer.observe(block)
  new MutationObserver(scheduleLayout).observe(frameRoot, { childList: true, characterData: true, subtree: true })
  window.addEventListener('resize', scheduleLayout)
  function settleLayout(force = false) {
    if (settled || (!force && waitingForLayout)) return
    if (!force && (!document.head.querySelector('style:not([id])')?.textContent.trim() ||
        [...document.images].some(img => !img.complete))) return
    waitingForLayout = true
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(layoutDeadline)
      scheduleLayout()
    }
    if (force) finish()
    else document.fonts.ready.then(() => requestAnimationFrame(() => requestAnimationFrame(finish)))
  }
  function resourceChanged() {
    scheduleLayout()
    settleLayout()
  }
  new MutationObserver(resourceChanged).observe(document.head, { childList: true, subtree: true })
  document.addEventListener('load', resourceChanged, true)
  document.addEventListener('error', resourceChanged, true)
  document.fonts?.ready.then(resourceChanged)
  settleLayout()
  scheduleLayout()
  post('ready')
})()
