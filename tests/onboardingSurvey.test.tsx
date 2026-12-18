// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { OnboardingSurvey } from '../src/components/OnboardingSurvey'
import type { OnboardingAnswers } from '../shared/onboarding'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const dismiss = vi.fn()
let container: HTMLDivElement
let root: Root
let done: ReturnType<typeof vi.fn<(answers: OnboardingAnswers) => Promise<void>>>

beforeEach(() => {
  dismiss.mockClear()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  done = vi.fn(async () => {})
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

async function render(initial?: OnboardingAnswers) {
  await act(async () => root.render(<OnboardingSurvey initial={initial} onDone={done} onDismiss={dismiss} />))
}

const survey = () => document.querySelector('[data-testid="onboarding-survey"]')!

function button(label: string): HTMLButtonElement {
  const match = [...survey().querySelectorAll('button')].find((b) => b.textContent?.trim() === label)
  if (!match) throw new Error(`no button "${label}"`)
  return match
}

async function click(el: Element) {
  await act(async () => el.dispatchEvent(new MouseEvent('click', { bubbles: true })))
}

const option = (id: string) => survey().querySelector(`[data-option="${id}"]`)!

it('walks the two questions and hands over both answers', async () => {
  await render()
  expect(survey().textContent).toContain('What best describes you?')
  expect(button('Continue').disabled).toBe(true)

  await click(option('vibe_coder'))
  expect(option('vibe_coder').getAttribute('aria-checked')).toBe('true')
  await click(button('Continue'))

  expect(survey().textContent).toContain('What are you here to make first?')
  await click(option('landing_page'))
  await click(button('Open my canvas'))

  expect(done).toHaveBeenCalledExactlyOnceWith({ role: 'vibe_coder', intent: 'landing_page' })
})

it('skips a question as null and still finishes', async () => {
  await render()
  await click(button('Skip'))
  await click(option('email'))
  await click(button('Open my canvas'))
  expect(done).toHaveBeenCalledExactlyOnceWith({ role: null, intent: 'email' })
})

it('goes back without losing an answer, and skipping clears a pick', async () => {
  await render()
  await click(option('designer'))
  await click(button('Continue'))
  await click(button('Back'))
  expect(option('designer').getAttribute('aria-checked')).toBe('true')
  await click(button('Skip'))
  expect(survey().textContent).toContain('What are you here to make first?')
  await click(button('Back'))
  expect(option('designer').getAttribute('aria-checked')).toBe('false')
})

it('starts from the saved answers when reopened from Settings', async () => {
  await render({ role: 'marketer', intent: 'email' })
  expect(option('marketer').getAttribute('aria-checked')).toBe('true')
  await click(button('Continue'))
  expect(option('email').getAttribute('aria-checked')).toBe('true')
})

it('keeps its keys away from the canvas shortcuts, except Escape', async () => {
  await render()
  const seen: string[] = []
  const listener = (e: KeyboardEvent) => seen.push(e.key)
  window.addEventListener('keydown', listener)
  try {
    const tile = option('designer')
    for (const key of [' ', 'v', 'Escape']) {
      await act(async () => tile.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })))
    }
  } finally {
    window.removeEventListener('keydown', listener)
  }
  expect(seen).toEqual(['Escape'])
})

it('keeps the modal open and says so when saving fails', async () => {
  done.mockRejectedValueOnce(new Error('offline'))
  await render()
  await click(button('Skip'))
  await click(button('Skip'))
  expect(survey().textContent).toContain('could not be saved')
  await click(button('Skip'))
  expect(done).toHaveBeenCalledTimes(2)
})

it('allows dismissal after a failed save without trying another write', async () => {
  done.mockRejectedValueOnce(new Error('offline'))
  await render()
  await click(button('Skip'))
  await click(button('Skip'))
  await click(survey().querySelector('[aria-label="Close"]')!)
  expect(dismiss).toHaveBeenCalledOnce()
  expect(done).toHaveBeenCalledOnce()
})
