/** Runs `save` when the tab is hidden, and in the returned cleanup: for an effect. */
export function whenLeaving(save: () => void): () => void {
  const onHide = () => document.visibilityState === 'hidden' && save()
  document.addEventListener('visibilitychange', onHide)
  return () => {
    document.removeEventListener('visibilitychange', onHide)
    save()
  }
}
