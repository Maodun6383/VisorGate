import { describe, expect, it } from 'vitest'
import { etaLine, formatDistance, maneuverLabel } from '../src/turncard'

describe('turn card text', () => {
  it('formats distances for a glance', () => {
    expect(formatDistance(347)).toEqual({ value: '350', unit: 'm' })
    expect(formatDistance(42)).toEqual({ value: '40', unit: 'm' })
    expect(formatDistance(1234)).toEqual({ value: '1,2', unit: 'km' })
    expect(formatDistance(15400)).toEqual({ value: '15', unit: 'km' })
  })
  it('labels manoeuvres in Turkish', () => {
    expect(maneuverLabel(10, null)).toBe('Sağa dön')
    expect(maneuverLabel(15, null)).toBe('Sola dön')
    expect(maneuverLabel(26, 2)).toBe('Göbek: 2. çıkış')
    expect(maneuverLabel(4, null)).toBe('Varış')
  })
  it('builds the ETA line', () => {
    const now = new Date(2026, 11, 15, 14, 34)
    expect(etaLine(now, 18 * 60, 12400)).toBe('14:52 · 18 dk · 12,4 km')
    expect(etaLine(now, 75 * 60, 80000)).toBe('15:49 · 1 sa 15 dk · 80 km')
  })
})
