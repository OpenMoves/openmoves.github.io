import { describe, expect, it } from 'vitest'
import { addDismissed, fingerprint, readDismissed, warningKey } from '../src/pages/reviewNotices'
import type { AccountHistory } from '../src/practice/accountHistory'
import { invalidMoves } from '../src/practice/gameCheck'
import { localCategory, REVIEW_PREFIX } from '../src/storage/registry'

const game = (id: string, unreadable = false) => ({ id, ...(unreadable ? { error: invalidMoves } : {}) })

function history(username: string, partial: string, ids: [string, boolean][], provider: 'lichess' | 'chesscom' = 'lichess') {
  return {
    account: { provider, username },
    games: ids.map(([id, unreadable]) => game(id, unreadable)),
    savedAt: 1,
    partial,
  } as unknown as AccountHistory
}

const warning = 'Skipped 2 games with unreadable moves.'

describe('closed review warnings', () => {
  it('fingerprints are short, stable and reveal nothing', () => {
    const key = fingerprint('lichess wren ' + warning)
    expect(key).toMatch(/^[0-9a-z]{1,12}$/)
    expect(fingerprint('lichess wren ' + warning)).toBe(key)
    expect(fingerprint('lichess wren ' + warning + ' ')).not.toBe(key)
  })

  it('treats the same account, text and unreadable games as the same warning', () => {
    const base = warningKey(history('Wren', warning, [['a1', true], ['a2', true], ['a3', false]]))
    // Username case and game order do not matter.
    expect(warningKey(history('wren', warning, [['a2', true], ['a3', false], ['a1', true]]))).toBe(base)
    expect(base).not.toMatch(/wren|skipped|lichess/i)
  })

  it('shows a warning again when anything about it changes', () => {
    const base = warningKey(history('Wren', warning, [['a1', true], ['a2', true]]))
    const changed = [
      warningKey(history('Robin', warning, [['a1', true], ['a2', true]])),
      warningKey(history('Wren', warning, [['a1', true], ['a2', true]], 'chesscom')),
      warningKey(history('Wren', 'Skipped 3 games with unreadable moves.', [['a1', true], ['a2', true], ['a4', true]])),
      // The same count with a different game is a different warning.
      warningKey(history('Wren', warning, [['a1', true], ['a5', true]])),
      warningKey(history('Wren', 'History may be incomplete. ' + warning, [['a1', true], ['a2', true]])),
    ]
    for (const key of changed) expect(key).not.toBe(base)
    expect(new Set(changed).size).toBe(changed.length)
  })

  it('reads only well-formed fingerprints and keeps the newest 24', () => {
    expect(readDismissed(null)).toEqual([])
    expect(readDismissed('')).toEqual([])
    expect(readDismissed('abc,NOT-OK,,1z2y,' + 'x'.repeat(13))).toEqual(['abc', '1z2y'])
    const many = Array.from({ length: 30 }, (_, i) => 'k' + i)
    expect(readDismissed(many.join(','))).toEqual(many.slice(0, 24))
    expect(addDismissed(['a', 'b'], ['c', 'a'])).toEqual(['c', 'a', 'b'])
    expect(addDismissed(many.slice(0, 24), ['new'])).toEqual(['new', ...many.slice(0, 23)])
  })

  it('is a registered review preference, so backups and deletion include it', () => {
    expect(localCategory(REVIEW_PREFIX + 'dismissed')).toBe('review')
  })
})
