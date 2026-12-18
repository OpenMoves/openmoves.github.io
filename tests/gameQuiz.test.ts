import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { GameResults, type GameBatch } from '../src/practice/GameResults'
import { readPgnGames } from '../src/practice/gameCheck'
import { pgnRecords } from '../src/practice/pgnFiles'
import { reviewGames } from '../src/practice/reviewGames'
import { buildRepertoire } from '../src/repertoire'
import { DEFAULT_PRACTICE } from '../src/storage/slots'

const rep = buildRepertoire(parsePgn(`[Event "Nf3 and Nc3"]
1.e4 e5 {Secret answer Nf3} 2.Nf3 (2.Nc3) Nc6 *`).games)

function render(batch: GameBatch) {
  const html = renderToStaticMarkup(createElement(GameResults, {
    batch, rep, color: 'w', practicing: false, settings: { ...DEFAULT_PRACTICE, showNew: true },
    onPractice() {}, onChange() {},
  }))
  // Include accessible text and collapsed elements, excluding the inline chess piece sprites.
  return html.replace(/<style>.*?<\/style>/gs, '')
}

/** An uploaded PGN, reviewed as Robin with White. */
async function review(pgn: string): Promise<GameBatch> {
  const id = '0123456789abcdef'
  const { games } = pgnRecords(id, await readPgnGames(pgn))
  const local = await reviewGames([{ account: { provider: 'pgn', username: 'Robin', id, name: 'games.pgn' }, games, start: 0, end: Infinity }],
    rep, 'w', true, new AbortController().signal)
  return { rows: local.rows, local: { ...local, label: 'White · games.pgn' } }
}

it('keeps move cues out of the quiz, including other positions and skipped games', async () => {
  const batch = await review(`[White "Robin"]
[Black "Pat"]
[Date "2025.06.04"]
1.e4 e5 2.Bc4 *

[White "Robin"]
[Black "Pat"]
[Date "2025.06.03"]
1.e4 e5 2.Bc4 *

[White "Robin"]
[Black "Pat"]
[Date "2025.06.02"]
1.d4 d5 *

[White "Robin"]
[Black "Pat"]
[Date "2025.06.01"]
1.e4 e5 2.Qz9 *`)
  const learn = render(batch)
  expect(learn).toMatch(/arrow-played/)
  expect(learn).toMatch(/arrow-keep/)
  for (const san of ['Nf3', 'Nc3', 'Bc4']) expect(learn).toContain(san)
  const quiz = render({ ...batch, quiz: true, detail: batch.local.rows[0] })
  expect(quiz).toContain('Position 1 of 2')
  expect(quiz).toContain('White to move')
  // Typing a move is one keyboard step away, not a field on screen.
  expect(quiz).toContain('move-keyboard-reveal')
  expect(quiz).toContain('Type a move')
  expect(quiz).not.toContain('aria-label="Your move"')
  expect(quiz).toContain('Invalid game or moves')
  expect(quiz).not.toMatch(/Nf3|Nc3|Bc4|d4|e4|Qz9|Secret|Show move|Hint|Repertoire moves/)
  expect(quiz).not.toMatch(/arrow-keep|arrow-played|analysis-arrows|departure-groups|checked-games|game-score|drill-path|continuation/)
})

it('shows no game score when there is nothing to review or quiz', async () => {
  const batch = await review('[White "Robin"]\n[Black "Pat"]\n\n1.e4 c5 *')
  for (const html of [render(batch), render({ ...batch, quiz: true })]) {
    expect(html).toContain('No deviations in the latest encounters (up to 10 per position).')
    expect(html).not.toMatch(/c5|e4|e5|analysis-board|game-score/)
  }
})

it('shows each count once with a compact breakdown', () => {
  const html = render({
    rows: [], quiz: true,
    local: {
      label: 'White · Lichess', rows: [], checked: 28, received: 39, skipped: { 'Non-standard games': 11 },
      recent: { limit: 3, groups: [], encounters: 44, positions: 17 },
    },
  })
  expect(html).toContain('39 processed · 28 checked')
  expect(html.match(/11 skipped/g)).toHaveLength(1)
  expect(html).toMatch(/<summary[^>]*>11 skipped<\/summary>.*Non-standard games/)
  expect(html).toContain('Last 3 per position · 0 flagged / 17 positions')
  expect(html).toMatch(/<details class="game-method">.*Includes repertoire moves\..*Compared with your repertoire, not engine-scored\..*<\/details>/)
  const visible = html.replace(/<details[^>]*>.*?<\/details>/gs, '')
  expect(visible).not.toContain('Rare positions')
  expect(visible).not.toContain('Full-history scan')
})
