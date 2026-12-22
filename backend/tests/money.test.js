import { describe, expect, it } from 'vitest'
import { formatInr, maskName } from '../src/utils/money.js'

describe('maskName', () => {
  it.each([
    ['Rahul Sharma', 'R***l'],
    ['Priya', 'P***a'],
    ['Sam', 'S***m'],
    ['Al', 'A*'],
    ['X', '*'],
    ['  Rahul  ', 'R***l'],
    ['', '***'],
    [null, '***'],
    ['Éloïse', 'É***e'],
  ])('masks %j as %j', (input, expected) => {
    expect(maskName(input)).toBe(expected)
  })
})

describe('formatInr', () => {
  it('formats rupees with Indian grouping and drops .00', () => {
    expect(formatInr('1000.00')).toMatch(/1,000$/)
    expect(formatInr('125000.50')).toMatch(/1,25,000\.5/)
  })
})
