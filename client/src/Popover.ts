import { useEffect, type RefObject } from 'react'

export function useDismissPopover(open: boolean, container: RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return

    function pointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) close()
    }

    function keyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      close()
    }

    document.addEventListener('pointerdown', pointerDown)
    document.addEventListener('keydown', keyDown)
    return () => {
      document.removeEventListener('pointerdown', pointerDown)
      document.removeEventListener('keydown', keyDown)
    }
  }, [open, container, close])
}
