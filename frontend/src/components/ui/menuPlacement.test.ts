import { describe, expect, it } from 'vitest'
import { placeMenu } from './Menu'

const rect = (top: number, left: number, w = 32, h = 32) => ({ top, left, right: left + w, bottom: top + h, width: w, height: h }) as DOMRect
const view = { width: 1000, height: 700 }
const menu = { width: 192, height: 150 }

describe('placeMenu', () => {
  it('opens downwards when there is room', () => {
    const p = placeMenu(rect(100, 500), menu, view, 'right')
    expect(p.top).toBe(136)
    expect(p.bottom).toBeUndefined()
  })
  it('opens upwards near the bottom of the screen', () => {
    const p = placeMenu(rect(660, 500), menu, view, 'right')
    expect(p.bottom).toBe(700 - 660 + 4)
    expect(p.top).toBeUndefined()
    expect(p.maxHeight).toBeGreaterThanOrEqual(menu.height)
  })
  it('keeps the menu on screen horizontally', () => {
    expect(placeMenu(rect(100, 2), menu, view, 'right').left).toBe(8) // would start left of the screen
    expect(placeMenu(rect(100, 990), menu, view, 'left').left).toBe(1000 - 192 - 8)
  })
  it('on a short screen picks the larger side and limits the height so every option can scroll into view', () => {
    const tiny = { width: 400, height: 260 }
    const p = placeMenu(rect(150, 100), { width: 192, height: 300 }, tiny, 'left')
    expect(p.maxHeight).toBeLessThan(300)
    expect(p.maxHeight).toBeLessThanOrEqual(260)
  })
})
