import type { StoreApi } from 'zustand'
import { type TasksState, useTasks } from './store'

/** How often the open household asks for changes made elsewhere, while the app is in view. */
export const REFRESH_EVERY_MS = 15_000

type Sync = Pick<TasksState, 'retry' | 'connectionLost' | 'connectionBack'>

/**
 * Keeps the household in step with the server: what waits goes as soon as the
 * connection or the app comes back, the connection going is said at once, and
 * while the app is in view it asks every 15 s for what changed elsewhere
 * (someone else, Claude), which also retries what waits. Returns how to stop.
 */
export function keepInSync(
  tasks: Pick<StoreApi<Sync>, 'getState'> = useTasks,
  win: Window = window,
  doc: Document = document,
): () => void {
  const visible = () => doc.visibilityState === 'visible'
  const retry = () => tasks.getState().retry()
  const back = () => tasks.getState().connectionBack()
  const lost = () => tasks.getState().connectionLost()
  const onVisibility = () => {
    if (visible()) retry()
  }
  const refresh = setInterval(() => {
    if (visible()) retry()
  }, REFRESH_EVERY_MS)

  win.addEventListener('online', back)
  win.addEventListener('offline', lost)
  doc.addEventListener('visibilitychange', onVisibility)
  if (win.navigator.onLine === false) lost()

  return () => {
    clearInterval(refresh)
    win.removeEventListener('online', back)
    win.removeEventListener('offline', lost)
    doc.removeEventListener('visibilitychange', onVisibility)
  }
}
