import { writeCanvasClipboard } from './canvasClipboard'
import { prepareCaptureStyles } from './captureStyleAssets'
import type { Frame } from '../../shared/types'
import { buildLayerTree, elementsHtml, insertElements, isElementLocked, replaceElementsWith } from './layers'
import { isStandalonePick, saveFrameHtml, standaloneDocument, standaloneSelector } from './layerEdits'
import { copyFrames, pasteFrameAtScreen, pasteFrameCentered, relativeFrames } from './frameClipboard'
import { requestFrame } from './frameBridge'
import type { Bounds } from './elementRotate'
import { useStore } from './store'
import { ELEMENT_CLIP_KEY, ELEMENT_CLIP_STYLE_KEY, FRAME_CLIP_KEY } from './clipboardKeys'
import { carriedCss, newScope, renameInCss, withCarriedCss } from './styleCarry'
import { DOOP_ATTR } from '../../shared/doopAttrs'

type LayerBox = Bounds & { rotation?: number }

export function writePickedClipboard(
  frame: Frame,
  selectors: string[],
  data?: DataTransfer,
  onWritten?: (token: string) => void,
): boolean {
  const boxes = new Map<string, LayerBox>()
  return writeCanvasClipboard(
    () => copyPicked(frame, selectors, boxes),
    data,
    onWritten,
    () => {
      if (isStandalonePick(frame, selectors)) return
      // Measure before a cut removes the originals. An immediate paste waits on this same copy.
      const measure = selectors.map(async (selector) => {
        const hit = await requestFrame(frame.id, 'doop:locate', { selector }).catch(() => null)
        if (!hit?.rect) return
        const { rect, rotation } = hit
        const { width, height } = rotation && hit.box ? hit.box : rect
        if (!width || !height) return
        boxes.set(selector, {
          x: rect.x + (rect.width - width) / 2,
          y: rect.y + (rect.height - height) / 2,
          width,
          height,
          rotation,
        })
      })
      return Promise.all([prepareCaptureStyles(frame.html), ...measure]).then(() => undefined)
    },
  )
}

export function copyLayer(frame: Frame, selector: string): boolean {
  return copyLayers(frame, [selector])
}

/** Copy what is picked in `frame`. A standalone element's shape is the
 *  element itself, so picking it and copying copies the frame it is: the
 *  paste then lands a second element on the canvas, at the root, rather than
 *  a second shape inside the original's shell. */
export function copyPicked(frame: Frame, selectors: string[], boxes?: Map<string, LayerBox>): boolean {
  if (isStandalonePick(frame, selectors)) {
    return copyFrames([frame])
  }
  return copyLayers(frame, selectors, boxes)
}

/** Copy the elements in document order; a paste lands them together. */
export function copyLayers(frame: Frame, selectors: string[], boxes?: Map<string, LayerBox>): boolean {
  const raw = elementsHtml(frame.html, selectors)
  if (!raw) return false
  /* each copied root wears a scope of its own, with the CSS collected for
     it alone, so two roots from differently themed places keep their own
     values once pasted side by side */
  const roots = outermostInOrder(frame.html, selectors)
  const tpl = document.createElement('template')
  tpl.innerHTML = raw
  const children = [...tpl.content.children]
  if (children.length !== roots.length) return false
  const scopes: string[] = []
  const sheets: string[] = []
  children.forEach((child, i) => {
    const scope = newScope()
    child.setAttribute(DOOP_ATTR.carriedScope, scope)
    scopes.push(scope)
    sheets.push(carriedCss(frame.html, roots[i]!, scope))
  })
  localStorage.setItem(ELEMENT_CLIP_KEY, tpl.innerHTML)
  const styles = { frameId: frame.id, css: sheets, scopes, boxes: roots.map((selector) => boxes?.get(selector)) }
  localStorage.setItem(ELEMENT_CLIP_STYLE_KEY, JSON.stringify(styles))
  localStorage.removeItem(FRAME_CLIP_KEY)
  return true
}

/* the selectors of the outermost picked elements, in document order — the
   order elementsHtml lists them in */
function outermostInOrder(html: string, selectors: string[]): string[] {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const found = selectors
    .map((selector) => {
      try {
        return { selector, el: doc.querySelector(selector) }
      } catch {
        return { selector, el: null }
      }
    })
    .filter((x): x is { selector: string; el: Element } => !!x.el)
  return found
    .filter(({ el }) => !found.some((other) => other.el !== el && other.el.contains(el)))
    .sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    .map(({ selector }) => selector)
}

type ClipStyles = { css: string; sheets?: string[]; scopes?: string[]; boxes?: (LayerBox | null)[] }

function clipStyles(): ClipStyles | null {
  try {
    const raw = localStorage.getItem(ELEMENT_CLIP_STYLE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (parsed && typeof parsed === 'object' && 'css' in parsed) {
      if (typeof parsed.css === 'string') return parsed as ClipStyles
      if (Array.isArray(parsed.css)) return { ...parsed, sheets: parsed.css, css: parsed.css.join('\n') }
    }
  } catch {
    /* an older clip, or a value this code did not write */
  }
  return null
}

export function hasElementClip(): boolean {
  return !!localStorage.getItem(ELEMENT_CLIP_KEY)
}

/** Give each outermost layer its own transparent frame, just like dragging it out. */
export function pasteLayersOnCanvas(canvasId: string, at?: { x: number; y: number }) {
  const tpl = document.createElement('template')
  tpl.innerHTML = localStorage.getItem(ELEMENT_CLIP_KEY) ?? ''
  for (const el of tpl.content.querySelectorAll(`[${DOOP_ATTR.id}]`)) el.removeAttribute(DOOP_ATTR.id)
  const styles = clipStyles()
  // If the source couldn't measure a layer, put it after the others in the row.
  const measured = styles?.boxes?.filter((b) => b !== null) ?? []
  const top = measured.length ? Math.min(...measured.map((b) => b.y)) : 0
  let next = measured.length ? Math.max(...measured.map((b) => b.x + b.width)) + 40 : 0
  const { frames } = relativeFrames(
    [...tpl.content.children].flatMap((root, i) => {
      // The HTML parser drops a row or cell outside a table.
      const doc = standaloneDocument(
        root.matches('caption,colgroup,col,thead,tbody,tfoot,tr,th,td')
          ? `<table style="border-spacing:0">${root.outerHTML}</table>`
          : root.outerHTML,
      )
      if (!doc) return []
      const css = styles?.sheets?.[i] ?? styles?.css ?? ''
      const html = withCarriedCss(doc, css, styles?.scopes?.[i])
      const name = buildLayerTree(html)[0]?.label ?? 'Layer'
      const box = styles?.boxes?.[i] ?? { x: next, y: top, width: 120, height: 120 }
      if (!styles?.boxes?.[i]) next += box.width + 40
      return [
        { html, name, ...box, width: Math.max(1, Math.round(box.width)), height: Math.max(1, Math.round(box.height)) },
      ]
    }),
  )
  if (!frames.length) return false
  if (at) pasteFrameAtScreen(canvasId, at.x, at.y, frames)
  else pasteFrameCentered(canvasId, frames)
  return true
}

/** Paste after the picked layer, or at the end of a frame's empty surface;
 *  every pasted layer ends up picked. */
export function pasteLayer(frame: Frame, selector: string | null): boolean {
  const live = useStore.getState().canvas?.frames.find((f) => f.id === frame.id)
  const html = localStorage.getItem(ELEMENT_CLIP_KEY)
  if (!live || live.locked || !html || (selector && isElementLocked(live.html, selector))) return false
  const standalone = standaloneSelector(live)
  if (standalone && (!selector || selector === standalone)) return pasteLayersOnCanvas(live.canvasId)
  /* each paste wears scopes of its own, so two pastes of one copy never
     share rules or animations */
  const styles = clipStyles()
  const fresh = new Map((styles?.scopes ?? []).map((old) => [old, newScope()]))
  const rescope = (text: string) => [...fresh].reduce((t, [old, next]) => t.split(old).join(next), text)
  const inserted = insertElements(live.html, selector, rescope(html))
  if (!inserted) return false
  /* one sheet for every pasted root */
  const pasted = styles
    ? withCarriedCss(inserted.html, renameInCss(rescope(styles.css), inserted.renamed), [...fresh.values()])
    : inserted.html
  saveFrameHtml(live, pasted)
  const store = useStore.getState()
  store.pickElement(null)
  for (const pasted of inserted.selectors) store.toggleElement({ frameId: frame.id, selector: pasted })
  return true
}

/** ⇧⌘R on layers: the picked layers give way to the copied ones, which
 *  land where the first of them was and end up picked. */
export function replaceWithClip(frame: Frame, selectors: string[]): boolean {
  const live = useStore.getState().canvas?.frames.find((f) => f.id === frame.id)
  const html = localStorage.getItem(ELEMENT_CLIP_KEY)
  if (!live || live.locked || !html || !selectors.length) return false
  const styles = clipStyles()
  const fresh = new Map((styles?.scopes ?? []).map((old) => [old, newScope()]))
  const rescope = (text: string) => [...fresh].reduce((t, [old, next]) => t.split(old).join(next), text)
  const replaced = replaceElementsWith(live.html, selectors, rescope(html))
  if (!replaced) return false
  const pasted = styles
    ? withCarriedCss(replaced.html, renameInCss(rescope(styles.css), replaced.renamed), [...fresh.values()])
    : replaced.html
  saveFrameHtml(live, pasted)
  useStore.getState().pickElements(frame.id, replaced.selectors)
  return true
}
