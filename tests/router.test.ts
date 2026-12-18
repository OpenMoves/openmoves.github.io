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

  it('opens Reduce for a specific Practice copy including a legacy slot', () => {
    for (const path of ['#/reduce/white/practice', '#/reduce/black/874c356741b18f40/practice']) {
      expect(parseRoute(path).editPractice).toBe(true)
      expect(routeHref(parseRoute(path))).toBe(path)
    }
    expect(parseRoute('#/reduce/white/bad/practice')).toEqual({ page: 'reduce', color: null })
  })

  it('keeps Games and its drills addressable with or without a Practice shortcut', () => {
    for (const path of ['#/games', '#/games/white', '#/games/black/6b306763cbdcdf62']) {
      expect(parseRoute(path).page).toBe('games')
      expect(routeHref(parseRoute(path))).toBe(path)
      expect(parseRoute(path + '/practice')).toEqual({ ...parseRoute(path), drill: true })
      expect(routeHref({ ...parseRoute(path), drill: true })).toBe(path + '/practice')
    }
    expect(parseRoute('#/games/white/bad')).toEqual({ page: 'games', color: null })
  })

  it('opens Review for links to Study’s old Review mistakes page', () => {
    expect(parseRoute('#/practice/white/games')).toEqual({ page: 'games', color: 'w' })
    expect(parseRoute('#/practice/black/6b306763cbdcdf62/games')).toEqual({ page: 'games', color: 'b', id: '6b306763cbdcdf62' })
    expect(parseRoute('#/practice/black/6b306763cbdcdf62/games/practice')).toEqual({ page: 'games', color: 'b', id: '6b306763cbdcdf62' })
    for (const path of ['#/reduce/white/games', '#/practice/white/bad/games', '#/practice/white/games/other',
      '#/practice/white/bad/games/practice', '#/reduce/white/games/practice']) {
      expect(parseRoute(path).color).toBeNull()
    }
  })

  it('keeps explicit links to Reduce and to individual repertoires', () => {
    expect(parseRoute('#/reduce')).toEqual({ page: 'reduce', color: null })
    expect(parseRoute('#/reduce/white')).toEqual({ page: 'reduce', color: 'w' })
    expect(parseRoute('#/practice/black')).toEqual({ page: 'practice', color: 'b' })
  })
})
