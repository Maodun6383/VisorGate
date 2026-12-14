import { describe, expect, it } from 'vitest'
import { baseLevels, classifyTraffic, Traffic, trafficClasses } from '../src/classify'

describe('traffic colours', () => {
  // Approximate colours of Google's traffic layer.
  it.each([
    ['green (free)', [99, 214, 104], Traffic.Free],
    ['orange (slow)', [255, 151, 77], Traffic.Slow],
    ['yellow-orange (slow)', [240, 190, 60], Traffic.Slow],
    ['red (jam)', [242, 60, 50], Traffic.Jam],
    ['dark red (jam)', [129, 31, 31], Traffic.Jam],
  ])('%s', (_name, [r, g, b], want) => {
    expect(classifyTraffic(r, g, b, 255)).toBe(want)
  })
  it('ignores greys, near-black and faint edges', () => {
    expect(classifyTraffic(200, 200, 200, 255)).toBe(Traffic.None)
    expect(classifyTraffic(20, 10, 10, 255)).toBe(Traffic.None)
    expect(classifyTraffic(242, 60, 50, 40)).toBe(Traffic.None)
  })
  it('works on a whole RGBA buffer', () => {
    const px = [242, 60, 50, 255, 0, 0, 0, 0, 255, 151, 77, 255]
    expect(Array.from(trafficClasses(px, 3))).toEqual([Traffic.Jam, Traffic.None, Traffic.Slow])
  })
})

describe('base levels', () => {
  it('maps the three road greys to dim levels', () => {
    const px = [255, 255, 255, 255, 0xb4, 0xb4, 0xb4, 255, 0x6e, 0x6e, 0x6e, 255, 0, 0, 0, 255]
    expect(Array.from(baseLevels(px, 4))).toEqual([6, 4, 3, 0])
  })
  it('treats transparent pixels as ground', () => {
    expect(Array.from(baseLevels([255, 255, 255, 0], 1))).toEqual([0])
  })
})
