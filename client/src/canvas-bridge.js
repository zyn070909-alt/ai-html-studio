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
  const dividerAttribute = 'data-studio-divider'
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
  let selectedElement = null
  let lastElementSelection = ''
  let lastImageStyle = ''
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
    if (!block || image || owningBlock(selectedElement) !== block) selectElement(null)
    reportImageStyle()
  }

  function textTarget(element, block) {
    if (!block) return null
    const target = element.closest('p,h1,h2,h3,h4,h5,h6,span,li,blockquote,figcaption,td,th,a,strong,em,small,label,button,time,div,section')
    if (!(target instanceof HTMLElement) || !block.contains(target) || !target.textContent.trim() ||
        target.querySelector('section,p,h1,h2,h3,h4,h5,h6,ul,ol,table,div,figure,img,video,iframe,input')) return null
    return target
  }

  function selectElement(target) {
    if (selectedElement !== target) {
      selectedElement?.removeAttribute(selectedElement.tagName === 'HR' ? dividerAttribute : textAttribute)
      target?.setAttribute(target.tagName === 'HR' ? dividerAttribute : textAttribute, '')
      selectedElement = target
    }
    reportElementSelection()
  }

  function elementPosition(target) {
    return {
      canMoveUp: !!target.previousElementSibling,
      canMoveDown: !!target.nextElementSibling,
      canDelete: target.tagName !== 'SECTION',
    }
  }

  function postElementSelection(selection) {
    const next = selection ? JSON.stringify(selection) : ''
    if (next === lastElementSelection) return
    lastElementSelection = next
    post('element-selection', { selection })
  }

  function reportElementSelection() {
    const target = selectedElement
    const block = owningBlock(target)
    if (!block) return postElementSelection(null)
    const position = { blockId: block.dataset.blockId, ...elementPosition(target) }
    if (target.tagName === 'HR') return postElementSelection({ kind: 'divider', ...position })
    const { fontSize, fontWeight, textAlign, direction, color, fontFamily } = getComputedStyle(target)
    const alignment = textAlign === 'start' ? (direction === 'rtl' ? 'right' : 'left')
      : textAlign === 'end' ? (direction === 'rtl' ? 'left' : 'right') : textAlign
    colorContext.clearRect(0, 0, 1, 1)
    colorContext.fillStyle = color
    colorContext.fillRect(0, 0, 1, 1)
    const hex = '#' + Array.from(colorContext.getImageData(0, 0, 1, 1).data.slice(0, 3),
      value => value.toString(16).padStart(2, '0')).join('')
    let font = /font-\[family-name:var\(--studio-font-([a-z]+)\)\]/.exec(target.className)?.[1] ?? ''
    if (!font && [...target.classList].some(token => styleKind(token) === 'font' && !/font-(?:sans|serif|mono)!?$/.test(token))) {
      font = 'custom'
    }
    postElementSelection({
      kind: 'text', ...position,
      font, fontFamily, fontSize: parseFloat(fontSize), bold: Number(fontWeight) >= 600, textAlign: alignment, color: hex,
    })
  }

  function baseUtility(className) {
    // Ignore variant prefixes, while keeping colons within arbitrary values.
    return className.replace(/^(?:(?:[^:[\]]+|\[[^\]]*\]):)+/, '')
      .replace(/^!|!$/g, '')
  }

  function styleKind(className) {
    const utility = baseUtility(className)
    if (/^font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black|\[(?:(?:weight|number):.+|\d+)\]|\(number:--.+\))$/.test(utility)) return 'weight'
    if (/^text-(?:left|center|right|justify|start|end)$/.test(utility)) return 'align'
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
    const target = selectedElement
    if (!target || target.tagName === 'HR' || owningBlock(target) !== block) return
    let utility
    if (kind === 'font' && /^(?:|songti|kaiti|pingfang|heiti|editorial|mono)$/.test(value)) {
      utility = value && `font-[family-name:var(--studio-font-${value})]`
    } else if (kind === 'size' && /^\d+(?:\.\d+)?$/.test(value) && Number(value) >= 8 && Number(value) <= 160) {
      utility = `text-[${value}px]`
    } else if (kind === 'color' && /^#[\da-f]{6}$/i.test(value)) {
      utility = `text-[${value}]`
    } else if (kind === 'weight') {
      utility = Number(getComputedStyle(target).fontWeight) >= 600 ? 'font-normal' : 'font-bold'
    } else if (kind === 'align' && /^(?:left|center|right)$/.test(value)) {
      utility = `text-${value}`
    } else return

    const previous = target.className
    for (const token of [...target.classList]) {
      if (token !== utility && styleKind(token) === kind) target.classList.remove(token)
    }
    if (utility) target.classList.add(utility)
    if (target.className === previous) return
    saveBlock(block)
    if (activeEdit?.target === target) activeEdit.before = target.innerHTML
  }

  const imageAspects = ['aspect-auto', 'aspect-video', 'aspect-[4/3]', 'aspect-[3/4]', 'aspect-square']
  const imageRadii = ['rounded-none', 'rounded-lg', 'rounded-2xl']
  const imageRatios = { auto: 'aspect-auto', '16 / 9': 'aspect-video', '4 / 3': 'aspect-[4/3]', '3 / 4': 'aspect-[3/4]', '1 / 1': 'aspect-square' }

  function imageElement(image, block) {
    const figure = image.closest('figure')
    return figure && block.contains(figure) && figure.querySelectorAll('img').length === 1 ? figure : image
  }

  function reportImageStyle() {
    const image = selectedImage
    const block = owningBlock(image)
    let selection = null
    if (block && image instanceof HTMLImageElement) {
      const { aspectRatio, borderRadius } = getComputedStyle(image)
      const radius = imageRadii.find(utility => image.classList.contains(utility)) || (borderRadius === '0px' ? 'rounded-none' : '')
      selection = { blockId: block.dataset.blockId, ...elementPosition(imageElement(image, block)), aspect: imageRatios[aspectRatio], radius }
    }
    const next = selection ? JSON.stringify(selection) : ''
    if (next === lastImageStyle) return
    lastImageStyle = next
    post('image-selection', { selection })
  }

  function applyImageStyle(block, kind, value) {
    const image = selectedImage
    if (!(image instanceof HTMLImageElement) || owningBlock(image) !== block) return
    const aspect = kind === 'aspect' && imageAspects.includes(value)
    if (!aspect && !(kind === 'radius' && imageRadii.includes(value))) return
    const next = aspect ? [value, 'w-full', 'h-auto', 'object-cover'] : [value]
    const conflicts = aspect ? /^(?:aspect-|w-|h-|size-|object-(?:contain|cover|fill|none|scale-down)$)/ : /^rounded(?:-|$)/
    const previous = image.className
    for (const token of [...image.classList]) {
      if (!next.includes(token) && conflicts.test(baseUtility(token))) image.classList.remove(token)
    }
    image.classList.add(...next)
    if (image.className !== previous) saveBlock(block)
  }

  function operateOnElement(block, kind, action) {
    const image = kind === 'image' && selectedImage instanceof HTMLImageElement ? selectedImage : null
    const elementKind = selectedElement?.tagName === 'HR' ? 'divider' : 'text'
    const target = image ? imageElement(image, block) : kind === elementKind ? selectedElement : null
    if (!target || owningBlock(target) !== block || target === block || target.tagName === 'SECTION') return
    if (action === 'up' && target.previousElementSibling) {
      finishEdit()
      target.previousElementSibling.before(target)
    } else if (action === 'down' && target.nextElementSibling) {
      finishEdit()
      target.nextElementSibling.after(target)
    } else if (action === 'delete') {
      finishEdit()
      if (image) select(block)
      else selectElement(null)
      target.remove()
    } else return
    saveBlock(block)
  }

  const editorialComponents = {
    paragraph: '<p class="mt-4 text-base leading-relaxed text-[var(--text-primary)]">双击编辑文字内容</p>',
    divider: '<hr class="my-6 border-0 border-t border-[var(--border)]" />',
    callout: '<div class="mt-6 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-6 py-5"><p class="text-xs font-semibold tracking-[0.2em] uppercase text-[var(--accent)]">NOTE</p><p class="mt-2 text-base leading-relaxed text-[var(--text-primary)]">双击编辑重点标注内容</p></div>',
  }

  function insertComponent(block, kind) {
    if (!Object.hasOwn(editorialComponents, kind)) return
    finishEdit()
    select(block, null, false)
    selectElement(null)
    block.insertAdjacentHTML('beforeend', editorialComponents[kind])
    if (kind === 'paragraph') selectElement(block.lastElementChild)
    saveBlock(block)
  }

  function cleanHTML(block) {
    const copy = block.cloneNode(true)
    const originals = [block, ...block.querySelectorAll('*')]
    for (const [index, element] of [copy, ...copy.querySelectorAll('*')].entries()) {
      const loading = lazyImages.get(originals[index])
      if (loading !== undefined) element.setAttribute('loading', loading)
      for (const attribute of [hoverAttribute, selectedAttribute, imageAttribute, imageHoverAttribute, textAttribute, dividerAttribute, editAttribute]) {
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
    selectElement(target)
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
    const divider = block && event.target.tagName === 'HR' ? event.target : null
    finishEdit()
    select(block, image)
    selectElement(image ? null : divider || textTarget(event.target, block))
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
    if (event.key === 'Escape') post('dismiss-insert')
    if (event.key === 'Escape' && activeEdit) {
      event.preventDefault()
      const target = activeEdit.target
      finishEdit()
      target.blur()
    } else if (event.key === 'Escape' && selectedImage) {
      select(selected)
    } else if (event.key === 'Escape' && selectedElement) {
      selectElement(null)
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
      reportElementSelection()
      reportImageStyle()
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
      selectElement(null)
      select(block ?? null, null, false)
    } else if (type === 'text-style' && block) {
      applyTextStyle(block, event.data.kind, event.data.value)
    } else if (type === 'clear-image') {
      selectedImage = mark(selectedImage, null, imageAttribute)
      reportImageStyle()
    } else if (type === 'insert-component' && block && block === selected) {
      insertComponent(block, event.data.kind)
    } else if (type === 'image-style' && block) {
      applyImageStyle(block, event.data.kind, event.data.value)
    } else if (type === 'element-action' && block) {
      operateOnElement(block, event.data.kind, event.data.action)
    } else if (type === 'insert-image' && block) {
      finishEdit()
      const figure = document.createElement('figure')
      figure.className = 'mt-6 w-full max-w-full'
      figure.append(makeImage(src, alt, 'w-full rounded-xl object-cover'))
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
