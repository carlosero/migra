import { afterEach, describe, expect, it, vi } from 'vitest'
import { keepInSync, REFRESH_EVERY_MS } from './sync'

function setup({ online = true, visible = true } = {}) {
  const tasks = { retry: vi.fn(), connectionLost: vi.fn(), connectionBack: vi.fn() }
  const win = Object.assign(new EventTarget(), {
    navigator: { onLine: online },
  }) as unknown as Window
  const doc = Object.assign(new EventTarget(), {
    visibilityState: visible ? 'visible' : 'hidden',
  }) as unknown as Document & { visibilityState: DocumentVisibilityState }
  const stop = keepInSync({ getState: () => tasks }, win, doc)
  const show = (state: DocumentVisibilityState) => {
    doc.visibilityState = state
    doc.dispatchEvent(new Event('visibilitychange'))
  }
  return { tasks, win, stop, show }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('keeping the household in step', () => {
  it('sends what waits as soon as the connection or the app is back', () => {
    const { tasks, win, show, stop } = setup()
    win.dispatchEvent(new Event('online'))
    expect(tasks.connectionBack).toHaveBeenCalledTimes(1)
    show('hidden')
    expect(tasks.retry).not.toHaveBeenCalled()
    show('visible')
    expect(tasks.retry).toHaveBeenCalledTimes(1)
    stop()
  })

  it('says at once when the connection goes, also if it was gone when opening', () => {
    const { tasks, win, stop } = setup()
    expect(tasks.connectionLost).not.toHaveBeenCalled()
    win.dispatchEvent(new Event('offline'))
    expect(tasks.connectionLost).toHaveBeenCalledOnce()
    stop()
    const offline = setup({ online: false })
    expect(offline.tasks.connectionLost).toHaveBeenCalledOnce()
    offline.stop()
  })

  it('asks for what changed elsewhere every 15 s, only while the app is in view', () => {
    vi.useFakeTimers()
    const { tasks, show, stop } = setup()
    vi.advanceTimersByTime(REFRESH_EVERY_MS - 1)
    expect(tasks.retry).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(tasks.retry).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(REFRESH_EVERY_MS)
    expect(tasks.retry).toHaveBeenCalledTimes(2)

    show('hidden')
    vi.advanceTimersByTime(REFRESH_EVERY_MS * 4)
    expect(tasks.retry).toHaveBeenCalledTimes(2)
    stop()
  })

  it('stops following when asked', () => {
    vi.useFakeTimers()
    const { tasks, win, show, stop } = setup()
    stop()
    win.dispatchEvent(new Event('online'))
    win.dispatchEvent(new Event('offline'))
    show('visible')
    vi.advanceTimersByTime(REFRESH_EVERY_MS * 2)
    expect(tasks.retry).not.toHaveBeenCalled()
    expect(tasks.connectionBack).not.toHaveBeenCalled()
    expect(tasks.connectionLost).not.toHaveBeenCalled()
  })
})
