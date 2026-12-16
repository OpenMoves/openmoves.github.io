import { describe, expect, it } from 'vitest'
import { parseRoute, routeHref } from '../src/router'

describe('routing', () => {
  it.each(['', '#/', '#/practice', '#/unknown'])('opens Practice for "%s"', (hash) => {
    expect(parseRoute(hash)).toEqual({ page: 'practice', color: null })
  })

  it('keeps each repertoire in the URL, including while switching within a side', () => {
    const practice = { page: 'practice', color: 'w', id: '6b306763cbdcdf62' } as const
    const reduce = { page: 'reduce', color: 'b', id: '874c356741b18f40' } as const
    expect(routeHref(practice)).toBe('#/practice/white/6b306763cbdcdf62')
    expect(parseRoute(routeHref(practice))).toEqual(practice)
    expect(parseRoute(routeHref(reduce))).toEqual(reduce)
    expect(parseRoute('#/practice/white/bad-id')).toEqual({ page: 'practice', color: null })
    expect(parseRoute('#/reduce/black/874c356741b18f40/extra')).toEqual({ page: 'reduce', color: null })
  })

  it('keeps explicit links to Reduce and to individual repertoires', () => {
    expect(parseRoute('#/reduce')).toEqual({ page: 'reduce', color: null })
    expect(parseRoute('#/reduce/white')).toEqual({ page: 'reduce', color: 'w' })
    expect(parseRoute('#/practice/black')).toEqual({ page: 'practice', color: 'b' })
  })
})
