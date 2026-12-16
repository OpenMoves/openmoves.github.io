import { describe, expect, it } from 'vitest'
import { parseRoute } from '../src/router'

describe('routing', () => {
  it.each(['', '#/', '#/practice', '#/unknown'])('opens Practice for "%s"', (hash) => {
    expect(parseRoute(hash)).toEqual({ page: 'practice', color: null })
  })

  it('keeps explicit links to Reduce and to individual repertoires', () => {
    expect(parseRoute('#/reduce')).toEqual({ page: 'reduce', color: null })
    expect(parseRoute('#/reduce/white')).toEqual({ page: 'reduce', color: 'w' })
    expect(parseRoute('#/practice/black')).toEqual({ page: 'practice', color: 'b' })
  })
})
