import { expect, it } from 'vitest'
import { accountId, countRows, type AccountRow } from '../src/practice/accountRows'

const row = (provider: AccountRow['provider'], username: string, included = true): AccountRow => ({ provider, username, included })
const counting = (rows: AccountRow[]) => countRows(rows).filter((c) => c.counts).map((c) => accountId(c.row))

it('counts checked, named rows once per account, case aside, and keeps sites apart', () => {
  const rows = [row('lichess', 'Alice'), row('lichess', ' alice '), row('lichess', 'Bob', false), row('lichess', ''),
    row('chesscom', 'Alice'), row('chesscom', 'Cara')]
  expect(countRows(rows).map(({ duplicate, counts }) => [duplicate, counts])).toEqual([
    [false, true], [true, false], [false, false], [false, false], [false, true], [false, true],
  ])
  expect(counting(rows)).toEqual(['lichess/alice', 'chesscom/alice', 'chesscom/cara'])
  // The first row decides: unchecked, its account doesn't count through a later duplicate.
  expect(counting([row('lichess', 'Alice', false), row('lichess', 'ALICE')])).toEqual([])
})

it('counts only the rows listed now: A and B, then A and C, then B again', () => {
  expect(counting([row('lichess', 'A'), row('lichess', 'B')])).toEqual(['lichess/a', 'lichess/b'])
  expect(counting([row('lichess', 'A'), row('lichess', 'C')])).toEqual(['lichess/a', 'lichess/c'])
  expect(counting([row('lichess', 'A'), row('lichess', 'B')])).toEqual(['lichess/a', 'lichess/b'])
  // Unchecking a row, or leaving it unlisted (Advanced off), drops it from the results only.
  expect(counting([row('lichess', 'A'), row('lichess', 'C', false)])).toEqual(['lichess/a'])
  expect(counting([row('lichess', 'A')])).toEqual(['lichess/a'])
})
