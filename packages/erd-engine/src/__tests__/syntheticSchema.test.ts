import { describe, expect, it } from 'vitest'
import { generateSyntheticErd } from '../fixtures/syntheticSchema.ts'

describe('generateSyntheticErd', () => {
  it('produces deterministic 150-table fixture matching target scale and diff presence', () => {
    const a = generateSyntheticErd('150')
    const b = generateSyntheticErd('150')

    expect(a.tables).toHaveLength(150)
    expect(a.groups).toHaveLength(12)
    expect(a.relations.length).toBeGreaterThanOrEqual(240)
    const colCount = a.tables.reduce((acc, t) => acc + t.columns.length, 0)
    expect(colCount).toBeGreaterThan(1500)
    expect(a.diff.hasDiff).toBe(true)
    expect(a.tables.map((t) => `${t.id}:${t.x}:${t.y}`)).toEqual(
      b.tables.map((t) => `${t.id}:${t.x}:${t.y}`),
    )
  })

  it('produces deterministic 300-table fixture matching target scale and hub fan-out', () => {
    const doc = generateSyntheticErd('300')
    expect(doc.tables).toHaveLength(300)
    expect(doc.groups).toHaveLength(25)
    expect(doc.relations.length).toBeGreaterThanOrEqual(480)
    const colCount = doc.tables.reduce((acc, t) => acc + t.columns.length, 0)
    expect(colCount).toBeGreaterThan(3200)

    const hub1Outgoing = doc.relations.filter(
      (r) => r.sourceTable === 'auth_hub_1',
    )
    expect(hub1Outgoing.length).toBeGreaterThanOrEqual(20)
  })
})
