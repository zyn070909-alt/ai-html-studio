import { GripHorizontal, X } from 'lucide-react'
import { useRef, useState, type PointerEvent } from 'react'
import { sliceIntervals } from '../../shared/render'

interface Props {
  width: number
  height: number
  scale: number
  lines: number[]
  sectionBoundaries: number[]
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

export function SliceOverlay({ width, height, scale, lines, sectionBoundaries, disabled, onChange }: Props) {
  const overlay = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const [draft, setDraft] = useState<Drag | null>(null)

  function constrain(index: number, position: number) {
    return Math.max((lines[index - 1] ?? 0) + 1, Math.min((lines[index + 1] ?? height) - 1, position))
  }

  function positionFor(event: PointerEvent<HTMLButtonElement>, current: Drag) {
    const top = overlay.current!.getBoundingClientRect().top
    const raw = (event.clientY - top) / scale - current.grabOffset
    let position = Math.round(raw)
    if (!event.shiftKey) {
      let distance = 12
      for (const boundary of sectionBoundaries) {
        if (Math.abs(raw - boundary) <= distance && constrain(current.index, boundary) === boundary) {
          distance = Math.abs(raw - boundary)
          position = boundary
        }
      }
    }
    return constrain(current.index, position)
  }

  function change(index: number, position: number) {
    if (position !== lines[index]) onChange(lines.map((line, i) => i === index ? position : line))
  }

  function stopDrag() {
    drag.current = null
    setDraft(null)
  }

  const positions = lines.map((line, index) => index === draft?.index ? draft.position : line)
  return (
    <div className="slice-overlay" ref={overlay}>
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
              const top = overlay.current!.getBoundingClientRect().top
              const current = { index, position, grabOffset: (event.clientY - top) / scale - position }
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
