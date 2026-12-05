import { useLayoutEffect, useRef, type RefObject } from 'react'

/** Mark a new result without moving the control or restarting its contents. */
export function revealChange(element: Element | null | undefined) {
  if (
    !element?.animate ||
    !element.getClientRects().length ||
    matchMedia('(prefers-reduced-motion: reduce)').matches
  ) return
  const id = 'workspace-change'
  element.getAnimations().find((animation) => animation.id === id)?.cancel()
  return element.animate([{ opacity: 0.55 }, { opacity: 1 }], { id, duration: 140, easing: 'ease-out' })
}

/** Replay for a new success, including a repeated action with identical text. */
export function useSuccessFeedback<T extends HTMLElement>(
  feedback: { text: string; error?: boolean } | null | undefined,
) {
  const ref = useRef<T>(null)
  const success = feedback?.error ? null : feedback
  useLayoutEffect(() => {
    if (!success) return
    const animation = revealChange(ref.current)
    return () => animation?.cancel()
  }, [success])
  return ref
}

/** Only signal a view change, so typing or loading more items keeps the current view still. */
export function useViewChange(root: RefObject<HTMLElement | null>, view: string, selector: string) {
  const previous = useRef(view)
  useLayoutEffect(() => {
    if (previous.current !== view) revealChange(root.current?.querySelector(selector))
    previous.current = view
  }, [root, view, selector])
}

/** An explicit add action marks one row in the following commit. Loading a draft marks none. */
export function useAddedRow(root: RefObject<HTMLElement | null>) {
  const pending = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!pending.current) return
    revealChange(root.current?.querySelector(pending.current))
    pending.current = null
  })
  return (selector: string) => {
    pending.current = selector
  }
}
