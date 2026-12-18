/* What a person sees on a screen, for the checks that ask about a look ("make the button red"): the screen's composed
   HTML rendered in Chromium at its size, and the colours each component copy shows. Reading the CSS instead would
   mean redoing the cascade (which rule wins, a token's value, a rule on a wrapper reaching into the copy); the
   browser already does that, so a red counts however the agent set it, and only where it shows. */
import type { Page } from 'puppeteer-core'
import { DOOP_ATTR } from '../../shared/doopAttrs.ts'
import type { FrameState } from './canvas.ts'

/** The colours every copy on `screen` is painted in (its root and everything inside it: backgrounds, text and
 *  borders, as computed, each colour as an sRGB rgba()), by copy id. */
export type Look = (screen: FrameState) => Promise<Map<string, string[]>>

/** A Look that renders each screen in a page `newPage` opens, closed once read. */
export function lookIn(newPage: () => Promise<Page>): Look {
  return async (screen) => {
    const { width, height } = JSON.parse(screen.box) as { width?: number; height?: number }
    const page = await newPage()
    try {
      await page.setViewport({ width: width ?? 1280, height: height ?? 800 })
      await page.setContent(screen.composed, { waitUntil: 'load', timeout: 20_000 })
      const painted = await page.evaluate(
        (instanceAttr, idAttr) => {
          /* a computed colour keeps its own space (color-mix() and oklch() come out as color(srgb …) or oklch(…)):
             each one painted on a pixel and read back as rgba() */
          const pixel = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
          const srgb = (colour: string) => {
            pixel.clearRect(0, 0, 1, 1)
            pixel.fillStyle = 'transparent'
            pixel.fillStyle = colour
            pixel.fillRect(0, 0, 1, 1)
            const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data
            return `rgba(${r}, ${g}, ${b}, ${a! / 255})`
          }
          const inSrgb = (value: string) =>
            value.replace(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)/g, srgb)
          const found: [string, string[]][] = []
          for (const root of document.querySelectorAll(`[${instanceAttr}][${idAttr}]`)) {
            const colours: string[] = []
            for (const el of [root, ...root.querySelectorAll('*')]) {
              const style = getComputedStyle(el)
              colours.push(
                ...[
                  style.backgroundColor,
                  style.backgroundImage,
                  style.color,
                  style.borderTopColor,
                  style.borderRightColor,
                  style.borderBottomColor,
                  style.borderLeftColor,
                ].map(inSrgb),
              )
            }
            found.push([root.getAttribute(idAttr)!, colours])
          }
          return found
        },
        DOOP_ATTR.instance,
        DOOP_ATTR.id,
      )
      return new Map(painted)
    } finally {
      await page.close()
    }
  }
}
