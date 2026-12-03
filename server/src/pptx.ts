import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import pptxgen from 'pptxgenjs'
import type { CDPSession, Page } from 'puppeteer-core'
import { sliceIntervals } from '../../shared/render.js'

// PptxGenJS 4 ships ESM JavaScript with CommonJS declarations.
const PptxGenJS = pptxgen as unknown as typeof pptxgen.default
type Deck = InstanceType<typeof PptxGenJS>
type Slide = ReturnType<Deck['addSlide']>
type ShapeOptions = NonNullable<Parameters<Slide['addShape']>[1]>
type TextOptions = NonNullable<Parameters<Slide['addText']>[1]>
type TextRun = Exclude<Parameters<Slide['addText']>[0], string>[number]

type Mode = 'sliced' | 'seamless'
type Interval = { start: number; end: number }
type Box = { x: number; y: number; w: number; h: number }
type Shape = Box & {
  kind: 'rect' | 'line'
  fill?: ShapeOptions['fill']
  line?: ShapeOptions['line']
  radius?: number
}
type Picture = Box & { index: number }
type TextBox = Box & { runs: TextRun[]; options: TextOptions }
type TextSource = { node: Text; style: CSSStyleDeclaration } | { node: HTMLBRElement }

const maxSlideHeight = 5000
const inches = (px: number) => px / 96

function slideIntervals(mode: Mode, height: number, lines: number[], sections: number[]) {
  const intervals: Interval[] = []
  for (const { start, end } of sliceIntervals(mode === 'sliced' ? lines : [], height)) {
    let position = start
    while (end - position > maxSlideHeight) {
      const limit = position + maxSlideHeight
      const boundary = mode === 'seamless' ? sections.find(y => y > position && y <= limit) : undefined
      const next = boundary ?? limit
      intervals.push({ start: position, end: next })
      position = next
    }
    intervals.push({ start: position, end })
  }
  return intervals
}

async function extractPrimitives(page: Page, cuts: number[], pictureAttribute: string) {
  return page.evaluate(({ cuts, pictureAttribute }) => {
    const root = document.getElementById('studio-content')!
    const shapes: Shape[] = []
    const pictures: Picture[] = []
    const text: TextBox[] = []
    const claimed = new WeakSet<Element>()
    const colorContext = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const colors = new Map<string, { color: string; alpha: number }>()
    const sides = ['Top', 'Right', 'Bottom', 'Left'] as const
    const textTags = /^(H[1-6]|P|LI|BLOCKQUOTE|FIGCAPTION|TD|TH|DT|DD|LABEL|SPAN|DIV|A|STRONG|EM|TIME|SMALL|BUTTON)$/
    const genericFonts = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-(serif|sans-serif|monospace|rounded)|math|fangsong|emoji|-apple-system|BlinkMacSystemFont)$/i
    const css = {
      px(value: string) {
        return Number.parseFloat(value) || 0
      },
      box(rect: DOMRect): Box {
        return { x: rect.left + scrollX, y: rect.top + scrollY, w: rect.width, h: rect.height }
      },
      color(value: string, opacity = 1) {
        let parsed = colors.get(value)
        if (!parsed) {
          // Tailwind can produce oklch() and color-mix(); let Chromium convert to sRGB.
          colorContext.clearRect(0, 0, 1, 1)
          colorContext.fillStyle = value
          colorContext.fillRect(0, 0, 1, 1)
          const [red, green, blue, alpha] = colorContext.getImageData(0, 0, 1, 1).data
          parsed = {
            color: [red, green, blue].map(channel => channel.toString(16).padStart(2, '0')).join('').toUpperCase(),
            alpha: alpha / 255,
          }
          colors.set(value, parsed)
        }
        return { color: parsed.color, transparency: (1 - parsed.alpha * opacity) * 100 }
      },
      visible(style: CSSStyleDeclaration) {
        return style.visibility !== 'hidden' && style.visibility !== 'collapse'
      },
      textStyle(style: CSSStyleDeclaration): TextOptions {
        const fontFace = style.fontFamily.split(',').map(name => name.trim().replace(/^["']|["']$/g, ''))
          .find(name => name && !genericFonts.test(name)) ?? 'Arial'
        return {
          // PptxGenJS inserts typefaces directly into XML attributes.
          fontFace: fontFace.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;'),
          fontSize: Math.max(6, Math.min(200, css.px(style.fontSize) * 0.75)),
          bold: Number(style.fontWeight) >= 600,
          italic: style.fontStyle === 'italic',
          ...css.color(style.color),
          charSpacing: Math.max(-40, Math.min(40, css.px(style.letterSpacing) * 0.75)),
        }
      },
    }
    const collect = {
      shape(style: CSSStyleDeclaration, box: Box, opacity: number) {
        const { x, y, w, h } = box
        const background = css.color(style.backgroundColor, opacity)
        const fill = background.transparency < 100 ? background : undefined
        const borders = sides.flatMap(side => {
          const width = css.px(style[`border${side}Width`])
          const type = style[`border${side}Style`]
          if (!width || type === 'none' || type === 'hidden') return []
          const color = css.color(style[`border${side}Color`], opacity)
          if (color.transparency === 100) return []
          const dashType: NonNullable<ShapeOptions['line']>['dashType'] =
            type === 'dashed' ? 'dash' : type === 'dotted' ? 'sysDot' : 'solid'
          return [{ side, width, line: { ...color, width: width * 0.75, dashType } satisfies ShapeOptions['line'] }]
        })
        const first = borders[0]
        const uniform = borders.length === 4 && borders.every(({ line }) =>
          line.width === first.line.width && line.color === first.line.color &&
          line.transparency === first.line.transparency && line.dashType === first.line.dashType)
        if (fill || uniform) {
          const radii = [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius]
          const radius = Math.min(w / 2, h / 2, ...radii.map(value =>
            value.endsWith('%') ? css.px(value) * Math.min(w, h) / 100 : css.px(value)))
          shapes.push({ kind: 'rect', ...box, fill, line: uniform ? first.line : undefined, radius })
        }
        if (uniform) return
        for (const { side, width, line } of borders) {
          const inset = width / 2
          const horizontal = side === 'Top' || side === 'Bottom'
          shapes.push({
            kind: 'line', line,
            x: side === 'Left' ? x + inset : side === 'Right' ? x + w - inset : x,
            y: side === 'Top' ? y + inset : side === 'Bottom' ? y + h - inset : y,
            w: horizontal ? w : 0, h: horizontal ? 0 : h,
          })
        }
      },
      rangeBox(range: Range): Box | undefined {
        const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0)
        return rects.length ? css.box(range.getBoundingClientRect()) : undefined
      },
      runs(parts: { value: string; style?: CSSStyleDeclaration }[]) {
        const runs: TextRun[] = []
        let previousStyle: CSSStyleDeclaration | undefined
        for (const { value, style } of parts) {
          const lines = value.split('\n')
          for (const [index, line] of lines.entries()) {
            const previous = runs.at(-1)
            if (line) {
              if (previous && !previous.options?.breakLine && style === previousStyle) previous.text += line
              else runs.push({ text: line, options: style ? css.textStyle(style) : {} })
              previousStyle = style
            }
            if (index === lines.length - 1) continue
            const last = runs.at(-1)
            if (last?.options && !last.options.breakLine) last.options.breakLine = true
            else runs.push({ text: '', options: { breakLine: true } })
          }
        }
        return runs
      },
      textBox(element: Element, style: CSSStyleDeclaration, box: Box) {
        const groups: TextSource[][] = [[]]
        const layout = /flex|grid/.test(style.display)
        let interrupted = false
        const inline = {
          visit(node: Node) {
            const group = groups[groups.length - 1]
            if (node instanceof Text) {
              const style = getComputedStyle(node.parentElement!)
              if (node.length && css.visible(style)) group.push({ node, style })
              return
            }
            if (!(node instanceof Element)) return
            const child = getComputedStyle(node)
            if (child.display === 'none' || Number(child.opacity) === 0) return
            if (!layout && node instanceof HTMLBRElement && css.visible(child)) group.push({ node })
            else if (!layout && (child.display === 'inline' || child.display === 'contents') &&
                !node.matches('img, svg, canvas, video, input') && !['absolute', 'fixed'].includes(child.position)) {
              claimed.add(node)
              node.childNodes.forEach(inline.visit)
            } else {
              interrupted = true
              if (group.length) groups.push([])
            }
          },
        }
        element.childNodes.forEach(inline.visit)

        const range = document.createRange()
        const align = style.textAlign === 'center' ? 'center'
          : style.textAlign === 'right' || (style.textAlign === 'end' && style.direction !== 'rtl') ||
            (style.textAlign === 'start' && style.direction === 'rtl') ? 'right' : 'left'
        const lineHeight = css.px(style.lineHeight)
        const { fontSize } = css.textStyle(style)
        const options: TextOptions = {
          fontSize, align, lineSpacing: lineHeight ? Math.min(1584, Math.max(1, lineHeight * 0.75)) : undefined,
        }
        for (const group of groups) {
          const parts: { value: string; style?: CSSStyleDeclaration }[] = []
          const sources: Extract<TextSource, { node: Text }>[] = []
          let needSpace = false
          let atStart = true
          for (const part of group) {
            if (part.node instanceof HTMLBRElement || !('style' in part)) {
              parts.push({ value: '\n' })
              needSpace = false
              atStart = true
              continue
            }
            sources.push(part)
            const raw = part.node.data
            const collapse = part.style.whiteSpaceCollapse
            const preserve = collapse === 'preserve' || collapse === 'break-spaces'
            let value = preserve ? raw : collapse === 'preserve-breaks'
              ? raw.replace(/[\t\f\r ]+/g, ' ').replace(/ *\n */g, '\n')
              : raw.replace(/[\t\n\f\r ]+/g, ' ')
            if (!preserve) {
              const leading = value.startsWith(' ')
              const trailing = value.endsWith(' ')
              value = value.replace(/^ +| +$/g, '')
              if (!value) {
                needSpace ||= leading
                continue
              }
              if (!atStart && (needSpace || leading)) value = ' ' + value
              needSpace = trailing
            }
            parts.push({ value, style: part.style })
            atStart = value.endsWith('\n')
          }
          if (!parts.some(part => part.value.trim()) || !sources.length) continue
          range.setStart(sources[0].node, 0)
          const last = sources[sources.length - 1].node
          range.setEnd(last, last.length)
          const bounds = collect.rangeBox(range)
          if (!bounds) continue
          const fullBlock = !interrupted && !layout && !/^(inline|contents)/.test(style.display)
          const left = css.px(style.borderLeftWidth) + css.px(style.paddingLeft)
          const right = css.px(style.borderRightWidth) + css.px(style.paddingRight)
          const top = css.px(style.borderTopWidth) + css.px(style.paddingTop)
          const leading = Math.max(0, (lineHeight - bounds.h) / 2)
          const y = fullBlock ? box.y + top : bounds.y - leading
          const h = Math.max(lineHeight, bounds.y + bounds.h + leading - y)
          if (cuts.some(cut => y < cut && cut < y + h)) {
            // Preserve the browser's visual lines when a paragraph straddles a slide cut.
            const lines: Array<Box & { parts: typeof parts }> = []
            for (const { node, style } of sources) {
              let offset = 0
              for (const value of node.data) {
                range.setStart(node, offset)
                offset += value.length
                range.setEnd(node, offset)
                const glyph = collect.rangeBox(range)
                if (!glyph) continue
                const line = lines[lines.length - 1]
                if (!line || Math.min(line.y + line.h, glyph.y + glyph.h) <= Math.max(line.y, glyph.y)) {
                  lines.push({ ...glyph, parts: [{ value, style }] })
                } else {
                  line.w = Math.max(line.x + line.w, glyph.x + glyph.w) - Math.min(line.x, glyph.x)
                  line.h = Math.max(line.y + line.h, glyph.y + glyph.h) - Math.min(line.y, glyph.y)
                  line.x = Math.min(line.x, glyph.x)
                  line.y = Math.min(line.y, glyph.y)
                  line.parts.push({ value: /[\t\n\f\r ]/.test(value) ? ' ' : value, style })
                }
              }
            }
            for (const line of lines) {
              if (!line.parts.some(part => part.value.trim())) continue
              text.push({
                x: line.x, y: line.y, w: line.w, h: Math.max(lineHeight, line.h),
                runs: collect.runs(line.parts), options: { ...options, align: 'left' },
              })
            }
          } else {
            text.push({
              x: fullBlock ? box.x + left : bounds.x, y,
              w: fullBlock ? Math.max(bounds.w, box.w - left - right) : bounds.w,
              h, runs: collect.runs(parts), options: fullBlock ? options : { ...options, align: 'left' },
            })
          }
        }
      },
      walk(element: Element, parentOpacity: number) {
        const style = getComputedStyle(element)
        const opacity = parentOpacity * Number(style.opacity)
        if (!opacity || style.display === 'none' || style.contentVisibility === 'hidden') return
        const box = css.box(element.getBoundingClientRect())
        const visible = css.visible(style)
        if (element instanceof HTMLImageElement || element instanceof SVGSVGElement) {
          if (visible && box.w >= 4 && box.h >= 4 &&
              (!(element instanceof HTMLImageElement) || element.naturalWidth > 0)) {
            const index = pictures.length
            element.setAttribute(pictureAttribute, String(index))
            pictures.push({ ...box, index })
          }
          return
        }
        if (visible && box.w > 0 && box.h > 0) {
          collect.shape(style, box, opacity)
          if (textTags.test(element.tagName) && !claimed.has(element)) collect.textBox(element, style, box)
        }
        for (const child of element.children) collect.walk(child, opacity)
      },
    }
    collect.walk(root, 1)
    const body = css.color(getComputedStyle(document.body).backgroundColor)
    const background = body.transparency === 100 ? 'FFFFFF'
      : body.transparency === 0 ? body.color
        : body.color.match(/../g)!.map(channel =>
          Math.round(Number.parseInt(channel, 16) * (1 - body.transparency / 100) + 255 * body.transparency / 100)
            .toString(16).padStart(2, '0')).join('').toUpperCase()
    return { background, shapes, pictures, text }
  }, { cuts, pictureAttribute })
}

function addShape(deck: Deck, slide: Slide, shape: Shape, { start, end }: Interval) {
  const { x, y, w, h, fill, line, radius } = shape
  if (shape.kind === 'line' && h === 0) {
    if (start <= y && y < end) slide.addShape(deck.ShapeType.line, { x: inches(x), y: inches(y - start), w: inches(w), h: 0, line })
    return
  }
  const top = Math.max(y, start)
  const bottom = Math.min(y + h, end)
  if (bottom <= top) return
  const box = { x: inches(x), y: inches(top - start), w: inches(w), h: inches(bottom - top) }
  if (shape.kind === 'line') {
    slide.addShape(deck.ShapeType.line, { ...box, line })
  } else if (top === y && bottom === y + h) {
    slide.addShape(radius ? deck.ShapeType.roundRect : deck.ShapeType.rect, {
      ...box, fill, line: line ?? { color: 'FFFFFF', type: 'none' }, rectRadius: radius ? inches(radius) : undefined,
    })
  } else {
    slide.addShape(deck.ShapeType.rect, { ...box, fill, line: { color: 'FFFFFF', type: 'none' } })
    // Preserve real edges without drawing a border across the cut.
    if (line) {
      slide.addShape(deck.ShapeType.line, { x: box.x, y: box.y, w: 0, h: box.h, line })
      slide.addShape(deck.ShapeType.line, { x: box.x + box.w, y: box.y, w: 0, h: box.h, line })
      if (top === y) slide.addShape(deck.ShapeType.line, { x: box.x, y: box.y, w: box.w, h: 0, line })
      if (bottom === y + h) slide.addShape(deck.ShapeType.line, { x: box.x, y: box.y + box.h, w: box.w, h: 0, line })
    }
  }
}

export async function createPptx(
  page: Page, cdp: CDPSession, width: number, height: number, title: string, mode: Mode, lines: number[],
) {
  const sections = mode === 'seamless' && height > maxSlideHeight ? await page.evaluate(() =>
    Array.from(document.querySelectorAll('#studio-content section')).flatMap(section => {
      const rect = section.getBoundingClientRect()
      return rect.width && rect.height ? [Math.floor(rect.top + scrollY), Math.ceil(rect.bottom + scrollY)] : []
    }).sort((a, b) => b - a)) : []
  const intervals = slideIntervals(mode, height, lines, sections)
  const pictureAttribute = 'data-studio-pptx-picture'
  const { background, shapes, pictures, text } = await extractPrimitives(page, intervals.slice(1).map(i => i.start), pictureAttribute)
  const deck = new PptxGenJS()
  deck.title = title
  // OOXML stores one canvas size per presentation. Shorter slices use the same background below their content.
  deck.defineLayout({
    name: 'STUDIO_VERTICAL', width: inches(width), height: inches(Math.max(...intervals.map(i => i.end - i.start))),
  })
  deck.layout = 'STUDIO_VERTICAL'
  const slides = intervals.map(interval => {
    const slide = deck.addSlide()
    slide.background = { color: background }
    for (const shape of shapes) addShape(deck, slide, shape, interval)
    return slide
  })

  if (pictures.length) {
    await cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } })
    for (const { x, y, w, h, index } of pictures) {
      // Hide other paint without changing layout, keeping the browser's object-fit, SVG styles and clipping.
      await page.evaluate(({ attribute, index }) => {
        const selector = `[${attribute}="${index}"]`
        const sheet = document.adoptedStyleSheets.at(-1)
        const isolation = index === 0 ? new CSSStyleSheet() : sheet!
        isolation.replaceSync(`
          html, body { background: transparent !important; }
          *:not(${selector}, ${selector} *) { visibility: hidden !important; }
          ${selector} { visibility: visible !important; }
        `)
        if (index === 0) document.adoptedStyleSheets = [...document.adoptedStyleSheets, isolation]
      }, { attribute: pictureAttribute, index })
      for (const [slideIndex, { start, end }] of intervals.entries()) {
        const left = Math.max(0, x)
        const right = Math.min(width, x + w)
        const top = Math.max(start, y)
        const bottom = Math.min(end, y + h)
        if (right - left < 0.5 || bottom - top < 0.5) continue
        const { data } = await cdp.send('Page.captureScreenshot', {
          format: 'png', fromSurface: true, captureBeyondViewport: true,
          clip: { x: left, y: top, width: right - left, height: bottom - top, scale: 1 },
        })
        slides[slideIndex].addImage({
          data: `image/png;base64,${data}`, x: inches(left), y: inches(top - start),
          w: inches(right - left), h: inches(bottom - top),
        })
      }
    }
  }

  for (const { x, y, w, h, runs, options } of text) {
    // A cut through a glyph cannot clip a native textbox. Keep that line whole on the slide with the most overlap.
    const index = intervals.reduce((best, { start, end }, candidate) => {
      const overlap = Math.min(y + h, end) - Math.max(y, start)
      return overlap > best.overlap ? { index: candidate, overlap } : best
    }, { index: -1, overlap: 0 }).index
    if (index < 0) continue
    const { start, end } = intervals[index]
    slides[index].addText(runs, {
      ...options, x: inches(x), y: inches(Math.max(0, Math.min(y - start, end - start - h))),
      w: inches(w + 6), h: inches(Math.min(h, end - start)), margin: 0, valign: 'top', wrap: true, isTextBox: true,
    })
  }
  const files = unzipSync(await deck.write({ outputType: 'nodebuffer' }) as Buffer)
  for (const name of Object.keys(files)) {
    if (!/^ppt\/slides\/slide\d+\.xml$/.test(name)) continue
    // PptxGenJS 4 repeats paragraph properties for styled runs. OOXML permits only one, before any runs.
    files[name] = strToU8(strFromU8(files[name]).replace(/<a:p>[\s\S]*?<\/a:p>/g, paragraph =>
      paragraph.replace(/<a:pPr\b[\s\S]*?<\/a:pPr>/g, (properties, offset) => offset === '<a:p>'.length ? properties : '')))
  }
  return Buffer.from(zipSync(files))
}
