// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

vi.mock('../src/lib/navigate', () => ({ navigate: vi.fn() }))
vi.mock('../src/lib/auth', () => ({ authClient: {} }))
vi.mock('../src/lib/shell', async (load) => ({ ...(await load<object>()), isDesktopShell: () => true }))
vi.mock('../src/lib/api', () => ({
  api: { workingCanvases: vi.fn(() => new Promise(() => {})), createCanvas: () => new Promise(() => {}) },
}))
vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))

const { api } = await import('../src/lib/api')
const { useStore } = await import('../src/lib/store')
const { navigate } = await import('../src/lib/navigate')
const { DesktopTabs } = await import('../src/components/DesktopTabs')
const { useTabs } = await import('../src/lib/desktop')

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

const order = () => useTabs.getState().tabs.map((t) => t.id)
const listEl = () => {
  const el = container.querySelector<HTMLElement>('[role="tablist"]')
  if (!el) throw new Error('tab strip not rendered')
  return el
}
const tabEls = () => Array.from(listEl().children) as HTMLElement[]

/* happy-dom gives every element a zero rect; the drag's geometry needs
   real ones, so each tab reports a 100px-wide box laid out side by side */
const rect = (left: number, width: number) =>
  ({ left, right: left + width, top: 0, bottom: 36, width, height: 36, x: left, y: 0, toJSON: () => {} }) as DOMRect
function stubRects() {
  tabEls().forEach((el, i) => {
    el.getBoundingClientRect = () => rect(i * 100, 100)
  })
}

function pointer(type: string, clientX: number) {
  return new PointerEvent(type, { clientX, button: 0, pointerId: 7, pointerType: 'mouse', bubbles: true })
}
const down = (el: HTMLElement, x: number) =>
  act(() => {
    el.dispatchEvent(pointer('pointerdown', x))
  })
const move = (x: number) =>
  act(() => {
    document.dispatchEvent(pointer('pointermove', x))
  })
const release = (x: number) =>
  act(() => {
    document.dispatchEvent(pointer('pointerup', x))
  })
const click = (el: HTMLElement) =>
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })

beforeEach(() => {
  vi.mocked(navigate).mockClear()
  vi.mocked(api.workingCanvases).mockClear()
  useTabs.setState({
    tabs: [
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
      { id: 'c', name: 'C' },
    ],
  })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<DesktopTabs path="/c/a" />))
  stubRects()
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  history.replaceState(null, '', '/')
  vi.useRealTimers()
  useStore.setState(useStore.getInitialState())
})

function load(url: string, names = ['first', 'second']) {
  history.replaceState(null, '', url)
  const id = location.pathname.split('/')[2]!
  /* The route changes before the previous room's canvas leaves the store. */
  act(() => root.render(<DesktopTabs path={location.pathname} />))
  act(() => useStore.getState().setCanvas(null))
  const pages = names.map((name) => ({ id: `${id}:${name}`, name }))
  act(() =>
    useStore.getState().setCanvas({ id, name: id.toUpperCase(), pages, frames: [], createdAt: 0, updatedAt: 0 }),
  )
}

it("returns to each tab's own page by click and Enter", () => {
  const lastVisit = () => vi.mocked(navigate).mock.lastCall![0]
  load('/c/a')
  vi.mocked(api.workingCanvases).mockClear()
  act(() => useStore.getState().setActivePage('a:second'))
  expect(api.workingCanvases).not.toHaveBeenCalled()

  click(tabEls()[1]!)
  expect(navigate).toHaveBeenLastCalledWith('/c/b')
  load(lastVisit())
  act(() => useStore.getState().setActivePage('b:second'))
  click(tabEls()[0]!)
  load(lastVisit())
  expect(useStore.getState().activePageId).toBe('a:second')

  act(() => {
    tabEls()[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  load(lastVisit())
  expect(useStore.getState().activePageId).toBe('b:second')

  /* A collaborator deleted A's saved page while B was open. */
  click(tabEls()[0]!)
  load(lastVisit(), ['first'])
  expect(useStore.getState().activePageId).toBe('a:first')
})

it('leaves the active link alone and remembers the editor page while playing a prototype', () => {
  load('/c/a?page=a%3Asecond')
  click(tabEls()[0]!)
  expect(navigate).not.toHaveBeenCalled()
  load('/c/a/proto?page=a%3Afirst')
  click(tabEls()[0]!)
  expect(navigate).toHaveBeenLastCalledWith('/c/a?page=a%3Asecond')
})

it('shows live work on the selected tab and refreshes the other tabs together', async () => {
  const dots = () => tabEls().map((el) => !!el.querySelector('[data-slot="dot-matrix"]'))
  vi.useFakeTimers()
  const check = vi.mocked(api.workingCanvases)
  check.mockResolvedValueOnce(['c']).mockResolvedValueOnce([])
  await act(async () => {
    root.render(<DesktopTabs path="/c/b" />)
    useStore.setState({
      canvas: { id: 'b' } as NonNullable<ReturnType<typeof useStore.getState>['canvas']>,
      connected: true,
      presences: { bot: { clientId: 'bot', name: 'Agent', kind: 'agent', color: '#000', status: 'Drawing' } },
    })
  })
  expect(check).toHaveBeenLastCalledWith(['a', 'c'])
  expect(dots()).toEqual([false, true, true])
  expect(tabEls()[2]!.getAttribute('aria-label')).toContain('Working')
  act(() => useStore.setState({ presences: {} }))
  expect(dots()).toEqual([false, false, true])
  await act(async () => vi.advanceTimersByTimeAsync(5000))
  expect(dots()).toEqual([false, false, false])
})

it('ignores a late result from before a tab switch and pauses checks while hidden', async () => {
  vi.useFakeTimers()
  const check = vi.mocked(api.workingCanvases)
  let finish!: (ids: string[]) => void
  const late = new Promise<string[]>((resolve) => {
    finish = resolve
  })
  check.mockReturnValueOnce(late).mockResolvedValueOnce(['a']).mockResolvedValueOnce([])
  await act(async () => root.render(<DesktopTabs path="/c/b" />))
  await act(async () => root.render(<DesktopTabs path="/c/c" />))
  await act(async () => finish(['c']))
  const dot = () => tabEls()[0]!.querySelector('[data-slot="dot-matrix"]')
  expect(dot()).toBeTruthy()
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  try {
    check.mockClear()
    await act(async () => vi.advanceTimersByTimeAsync(5000))
    expect(check).not.toHaveBeenCalled()
    hidden.mockReturnValue(false)
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(check).toHaveBeenCalledWith(['a', 'b'])
    expect(dot()).toBeNull()
  } finally {
    hidden.mockRestore()
  }
})

describe('DesktopTabs drag reorder', () => {
  it('navigates on a click that never crossed the drag threshold', () => {
    const tab = tabEls()[1]!
    down(tab, 150)
    move(152)
    release(152)
    click(tab)
    expect(navigate).toHaveBeenCalledWith('/c/b')
    expect(order()).toEqual(['a', 'b', 'c'])
  })

  it('reorders on a drag past a sibling midpoint and swallows the drop click', () => {
    down(tabEls()[1]!, 150)
    move(40) /* past a's midpoint at 50 → drop slot 0 */
    release(40)
    expect(order()).toEqual(['b', 'a', 'c'])
    click(tabEls()[0]!)
    expect(navigate).not.toHaveBeenCalled()
  })

  it('cancels on Escape and swallows the release click too', () => {
    down(tabEls()[0]!, 50)
    move(160)
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    release(160)
    click(tabEls()[1]!)
    expect(order()).toEqual(['a', 'b', 'c'])
    expect(navigate).not.toHaveBeenCalled()
  })

  it('drops the gesture when the tab list changes mid-drag', () => {
    down(tabEls()[0]!, 50)
    move(160)
    act(() => useTabs.setState({ tabs: useTabs.getState().tabs.slice(0, 2) }))
    release(160)
    click(tabEls()[1]!)
    /* the stale gesture applies no move, and its click goes nowhere */
    expect(order()).toEqual(['a', 'b'])
    expect(navigate).not.toHaveBeenCalled()
  })

  it('tracks the drop slot through a strip scroll mid-drag', () => {
    down(tabEls()[0]!, 50)
    move(160) /* slot 1 at this point: 160 has passed b's midpoint (150) only */
    act(() => {
      listEl().scrollLeft = 100
      listEl().dispatchEvent(new Event('scroll'))
    })
    release(160)
    /* the scroll listener re-slots in content coordinates: 160 + 100 has
       passed c's midpoint (250) as well, landing a last instead of second */
    expect(order()).toEqual(['b', 'c', 'a'])
  })
})
