import { GripHorizontal, X } from 'lucide-react'
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { normalizeSliceLines, sliceEdgeGuard, sliceIntervals } from '../../shared/render'

interface Props {
  width: number
  height: number
  scale: number
  lines: number[]
  sectionBoundaries: number[]
  manualCut: boolean
  disabled: boolean
  onChange: (lines: number[]) => void
}

interface Drag {
  index: number
  grabOffset: number
  position: number
}

function aspectRatio(width: number, height: number) {
  const factor = new Intl.NumberFormat('en', { maximumFractionDigits: 2 })
  return width < height ? `1:${factor.format(height / width)}` : `${factor.format(width / height)}:1`
}

export function SliceOverlay({ width, height, scale, lines, sectionBoundaries, manualCut, disabled, onChange }: Props) {
  const overlay = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const [draft, setDraft] = useState<Drag | null>(null)
  const [hoverY, setHoverY] = useState<number | null>(null)
  const [shiftHeld, setShiftHeld] = useState(false)

  useEffect(() => {
    if (!manualCut) {
      setHoverY(null)
      setShiftHeld(false)
      return
    }
    function updateShift(event: KeyboardEvent) { setShiftHeld(event.shiftKey) }
    function clearHover() { setHoverY(null) }
    window.addEventListener('keydown', updateShift)
    window.addEventListener('keyup', updateShift)
    window.addEventListener('blur', clearHover)
    return () => {
      window.removeEventListener('keydown', updateShift)
      window.removeEventListener('keyup', updateShift)
      window.removeEventListener('blur', clearHover)
    }
  }, [manualCut])

  function constrain(index: number, position: number) {
    return Math.max((lines[index - 1] ?? 0) + 1, Math.min((lines[index + 1] ?? height) - 1, position))
  }

  function canvasY(clientY: number) {
    return (clientY - overlay.current!.getBoundingClientRect().top) / scale
  }

  function snap(raw: number, shift: boolean, accepts: (position: number) => boolean) {
    let position = Math.round(raw)
    if (!shift) {
      let distance = 12
      for (const boundary of sectionBoundaries) {
        const offset = Math.abs(raw - boundary)
        if (offset <= distance && accepts(boundary)) {
          distance = offset
          position = boundary
        }
      }
    }
    return position
  }

  function positionFor(event: PointerEvent<HTMLButtonElement>, current: Drag) {
    const raw = canvasY(event.clientY) - current.grabOffset
    return constrain(current.index, snap(raw, event.shiftKey, position => constrain(current.index, position) === position))
  }

  function canInsert(position: number) {
    return position > sliceEdgeGuard && position < height - sliceEdgeGuard &&
      lines.every(line => Math.abs(line - position) > 8)
  }

  function insertionPosition(raw: number, shift: boolean) {
    if (!canInsert(Math.round(raw))) return null
    return snap(raw, shift, canInsert)
  }

  function isCanvasTarget(event: MouseEvent<HTMLDivElement>) {
    return !(event.target as Element).closest('.slice-grip, .slice-delete')
  }

  function change(index: number, position: number) {
    if (position !== lines[index]) onChange(lines.map((line, i) => i === index ? position : line))
  }

  function stopDrag() {
    drag.current = null
    setDraft(null)
  }

  const positions = lines.map((line, index) => index === draft?.index ? draft.position : line)
  const interactive = manualCut && !disabled
  const preview = interactive && !draft && hoverY !== null ? insertionPosition(hoverY, shiftHeld) : null
  return (
    <div className="slice-overlay" data-manual-cut={interactive} ref={overlay}
      onPointerMove={event => {
        if (!interactive || drag.current) return
        setHoverY(isCanvasTarget(event) ? canvasY(event.clientY) : null)
        setShiftHeld(event.shiftKey)
      }}
      onPointerLeave={() => setHoverY(null)}
      onPointerCancel={() => setHoverY(null)}
      onClick={event => {
        if (!interactive || !isCanvasTarget(event)) return
        const position = insertionPosition(canvasY(event.clientY), event.shiftKey)
        if (position !== null) onChange(normalizeSliceLines([...lines, position], height))
      }}>
      {preview !== null && <div className="slice-preview" aria-hidden="true" style={{ top: preview * scale }}>
        <span>在此裁切 · Y {preview}px</span>
      </div>}
      {sliceIntervals(positions, height).map(({ start, end }, index) => (
        <div className="slice-badges" key={index} style={{ top: start * scale + 7 }}>
          <span>图 {index + 1} · {width} × {end - start}px ({aspectRatio(width, end - start)})</span>
          {end - start > 4000 && <span className="slice-warning" title="可添加裁切线，将分图控制在 4000 px 以下">高于 4000 px</span>}
        </div>
      ))}
      {positions.map((position, index) => (
        <div className="slice-line" key={index} style={{ top: position * scale }}>
          <button type="button" className="slice-grip" disabled={disabled} aria-label={`移动裁切线 ${index + 1}`}
            title="拖动调整，按住 Shift 暂停吸附"
            onPointerDown={event => {
              if (event.button !== 0 || drag.current) return
              const current = { index, position, grabOffset: canvasY(event.clientY) - position }
              event.currentTarget.setPointerCapture(event.pointerId)
              drag.current = current
              setDraft(current)
            }}
            onPointerMove={event => {
              if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return
              const updated = { ...drag.current, position: positionFor(event, drag.current) }
              drag.current = updated
              setDraft(updated)
            }}
            onPointerUp={event => {
              if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return
              const next = drag.current.position === lines[index] ? lines[index] : positionFor(event, drag.current)
              stopDrag()
              change(index, next)
            }}
            onLostPointerCapture={stopDrag}
            onKeyDown={event => {
              if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
              event.preventDefault()
              const step = event.shiftKey ? 10 : 1
              change(index, constrain(index, position + (event.key === 'ArrowUp' ? -step : step)))
            }}>
            <span><GripHorizontal size={15} /></span>
          </button>
          <button type="button" className="slice-delete" disabled={disabled} aria-label={`删除裁切线 ${index + 1}`}
            onClick={() => onChange(lines.filter((_line, i) => i !== index))}><X size={13} /></button>
        </div>
      ))}
    </div>
  )
}
