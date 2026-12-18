// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { ClientIntegration } from '../src/integrations'
import { ImportModal } from '../src/components/import/ImportModal'
import { importSources } from '../src/components/importSourceList'

vi.mock('../src/integrations/optionalIntegrations', () => ({
  optionalIntegrations: [
    {
      id: 'example',
      name: 'Example',
      isConnected: () => true,
      importPosition: 'file',
      importLink: {
        matches: (url) => url.startsWith('https://files.example/'),
        action: 'canvas.importPage',
        progress: 'Reading document',
        run: async (_id, url) => ({ created: [url] }),
      },
      importSource: (t) => ({ title: t('panels.importTitle'), blurb: 'Example file', icon: null }),
      ImportSection: ({ busy, setBusy, onDone }) => (
        <button
          data-example
          onClick={() => {
            if (busy) {
              setBusy(false)
              onDone(['new-frame'], 0)
            } else setBusy(true)
          }}
        >
          {busy ? 'Finish' : 'Start'}
        </button>
      ),
    },
  ] satisfies ClientIntegration[],
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('lists a file reader without requiring an integration settings card', () => {
  const sources = importSources()
  expect(sources.map((source) => source.id)).toEqual(['website', 'storybook', 'example', 'liveapp', 'github'])
  expect(sources.find((source) => source.id === 'example')?.blurb).toBe('Example file')
})

async function withPicker(
  source: string,
  exercise: (close: ReturnType<typeof vi.fn>, done: ReturnType<typeof vi.fn>) => Promise<void>,
) {
  const holder = document.createElement('div')
  document.body.appendChild(holder)
  const root = createRoot(holder)
  const onClose = vi.fn()
  const onDone = vi.fn()
  try {
    await act(async () =>
      root.render(
        <ImportModal
          canvasId="example"
          installPass={null}
          installError={null}
          initialSource={source}
          onClose={onClose}
          onDone={onDone}
          onImporting={vi.fn()}
          onQueued={vi.fn()}
          onConnectAgent={vi.fn()}
        />,
      ),
    )
    await exercise(onClose, onDone)
  } finally {
    act(() => root.unmount())
    holder.remove()
  }
}

it('keeps the picker open during an import and passes the resulting frames to the canvas', async () => {
  await withPicker('example', async (onClose, onDone) => {
    const click = async (selector: string) => {
      await act(async () => document.querySelector<HTMLButtonElement>(selector)!.click())
    }
    await click('[data-example]')
    await click('button[aria-label="Close"]')
    expect(onClose).not.toHaveBeenCalled()
    await click('[data-example]')
    expect(onDone).toHaveBeenCalledWith(['new-frame'], 0)
    await click('button[aria-label="Close"]')
    expect(onClose).toHaveBeenCalledOnce()
  })
})

it('routes a recognized link from Website to its reader and skips site discovery', async () => {
  await withPicker('website', async (_onClose, onDone) => {
    const field = document.querySelector<HTMLInputElement>('#import-url')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'files.example/document')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onDone).toHaveBeenCalledWith(['https://files.example/document'], 0)
  })
})
