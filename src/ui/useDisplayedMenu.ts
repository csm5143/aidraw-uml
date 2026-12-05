import { useLayoutEffect, useState, type RefObject } from 'react'

// Release input and focus immediately. Keep just the displayed menu until its fade finishes.
export function useDisplayedMenu<T>(open: T | undefined, ref: RefObject<HTMLElement | null>) {
  const [last, setLast] = useState(open)
  useLayoutEffect(() => {
    if (open !== undefined) {
      setLast(open)
      return
    }
    if (last === undefined) return
    const animations = ref.current?.getAnimations?.() ?? []
    if (!animations.length) {
      setLast(undefined)
      return
    }
    let current = true
    void Promise.allSettled(animations.map((a) => a.finished)).then(() => {
      if (current) setLast(undefined)
    })
    return () => {
      current = false
    }
  }, [open, last, ref])
  return open ?? last
}
