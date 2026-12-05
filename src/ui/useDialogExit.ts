import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

/** Keep the modal and its backdrop mounted until the panel finishes fading out. */
export function useDialogExit(ref: RefObject<HTMLElement | null>) {
  const [closing, setClosing] = useState(false)
  const completion = useRef<(() => void) | null>(null)

  function dismiss(onFinished: () => void) {
    if (completion.current) return
    completion.current = onFinished
    setClosing(true)
  }

  useLayoutEffect(() => {
    if (!closing) return
    let mounted = true
    const transitions = ref.current?.getAnimations?.() ?? []
    if (transitions.length === 0) {
      completion.current?.()
      return
    }
    void Promise.allSettled(transitions.map((transition) => transition.finished)).then(() => {
      if (mounted) completion.current?.()
    })
    return () => {
      mounted = false
    }
  }, [closing, ref])

  return { closing, dismiss }
}
