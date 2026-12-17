import { expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import type { Color } from '../src/pgn/types'
import { buildDeck } from '../src/practice/deck'
import { buildLines } from '../src/practice/lines'
import { questionNotes } from '../src/practice/notes'
import { buildRepertoire, sourceComments } from '../src/repertoire'

function deckFor(pgn: string, color: Color = 'w', chapters: number[] | null = null) {
  const { games, warnings } = parsePgn(pgn)
  expect(warnings).toEqual([])
  return buildDeck(buildLines(buildRepertoire(games), { color, maxMove: null, chapters }), chapters)
}

it('keeps notes on either side of a source move, removing commands and repeated text', () => {
  const { games } = parsePgn('1.e4 ({Another way.} 1.d4 {Another way. [%cal Gd2d4]} {Note B.}) *')
  expect(sourceComments(games[0].root.children[1])).toEqual(['Another way.', 'Note B.'])
})

it('labels the intro, the previous move and the answer once, including when playing Black', () => {
  const pgn = '{Intro.} 1.e4 {Note A.} e5 {Note B.} 2.Nf3 {Note C.} Nc6 {Note D.} *'
  const white = deckFor(pgn)
  const black = deckFor(pgn, 'b')
  const intro = { label: 'Introduction', text: 'Intro.' }
  const first = { label: '1.e4', text: 'Note A.' }
  const reply = { label: '1…e5', text: 'Note B.' }
  const second = { label: '2.Nf3', text: 'Note C.' }
  expect(questionNotes(white[0], null)).toEqual([intro, first])
  expect(questionNotes(black[0], null)).toEqual([intro, first, reply])
  expect(questionNotes(white[1], null)).toEqual([reply, second])
  expect(questionNotes(black[1], null)).toEqual([second, { label: '2…Nc6', text: 'Note D.' }])
})

it('uses the selected source for shared moves and skips empty or command-only annotations', () => {
  const pgn = `[Event "A"]
{First intro.} 1.e4 {First note.} e5 *
[Event "B"]
{Second intro.} 1.e4 {Second intro.} {Second note.} e6 {[%eval 0.2]} 2.d4 *`
  const deck = deckFor(pgn, 'w', [1])
  expect(questionNotes(deck[0], [1])).toEqual([
    { label: 'Introduction', text: 'Second intro.' },
    { label: '1.e4', text: 'Second note.' },
  ])
  expect(questionNotes(deck[0], [0])).toEqual([])
  expect(questionNotes(deck[1], [1])).toEqual([])
})

it('follows the selected chapter through a transposition instead of using the first source', () => {
  const pgn = `[Event "A"]
1.Nf3 d5 2.d4 Nf6 {A via Nf6.} 3.c4 {A continuation.} *
[Event "B"]
1.d4 Nf6 2.Nf3 d5 {B via d5.} 3.c4 {B continuation.} *`
  const item = deckFor(pgn, 'w', [1]).find((i) => i.move.san === 'c4')!
  expect(item.move.chapters).toEqual([0])
  expect(questionNotes(item, [1])).toEqual([
    { label: '2…d5', text: 'B via d5.' },
    { label: '3.c4', text: 'B continuation.' },
  ])
})
