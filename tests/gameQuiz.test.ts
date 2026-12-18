import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { GameResults, type GameBatch } from '../src/practice/GameResults'
import { checkGames } from '../src/practice/gameCheck'
import { buildRepertoire } from '../src/repertoire'
import { DEFAULT_PRACTICE } from '../src/storage/slots'

const rep = buildRepertoire(parsePgn(`[Event "Nf3 and Nc3"]
1.e4 e5 {Secret answer Nf3} 2.Nf3 (2.Nc3) Nc6 *`).games)

function render(batch: GameBatch, props: Partial<Parameters<typeof GameResults>[0]> = {}) {
  const html = renderToStaticMarkup(createElement(GameResults, {
    batch, rep, color: 'w', practicing: false, settings: { ...DEFAULT_PRACTICE, showNew: true },
    onPractice() {}, onChange() {}, onCancel() {}, onReset() {}, ...props,
  }))
  // Include accessible text and collapsed elements, excluding the inline chess piece sprites.
  return html.replace(/<style>.*?<\/style>/gs, '')
}

it('keeps move cues out of the quiz, including other positions and skipped PGNs', async () => {
  const rows = await checkGames(`[White "Robin"]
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
1.e4 e5 2.Qz9 *`, rep, 'w', undefined, true)
  const batch = { rows, player: 'Robin', includeUnnamed: false }
  const learn = render(batch)
  expect(learn).toMatch(/arrow-played/)
  expect(learn).toMatch(/arrow-keep/)
  for (const san of ['Nf3', 'Nc3', 'Bc4']) expect(learn).toContain(san)
  const quiz = render({ ...batch, quiz: true, detail: { ...rows[0], result: rows[0].result! } })
  expect(quiz).toContain('Position 1 of 2')
  expect(quiz).toContain('White to move')
  // Typing a move is one keyboard step away, not a field on screen.
  expect(quiz).toContain('move-keyboard-reveal')
  expect(quiz).toContain('Type a move')
  expect(quiz).not.toContain('aria-label="Your move"')
  expect(quiz).toContain('Invalid game')
  expect(quiz).not.toMatch(/Nf3|Nc3|Bc4|d4|e4|Qz9|Secret|Show move|Hint|Repertoire moves/)
  expect(quiz).not.toMatch(/arrow-keep|arrow-played|analysis-arrows|departure-groups|checked-games|game-score|drill-path|continuation/)
})

it('shows no game score when there is nothing to review or quiz', async () => {
  const rows = await checkGames('1.e4 c5 *', rep, 'w', undefined, true)
  const batch = { rows, player: '', includeUnnamed: false }
  for (const html of [render(batch), render({ ...batch, quiz: true })]) {
    expect(html).toContain('No deviations in the latest encounters (up to 10 per position).')
    expect(html).not.toMatch(/c5|e4|e5|analysis-board|game-score/)
  }
})

it('shows each count once with a compact breakdown, retaining dates and partial results', () => {
  const html = render({
    rows: [], player: 'Robin', includeUnnamed: false, quiz: true,
    source: {
      query: { provider: 'lichess', username: 'Robin', from: '', to: '' },
      checked: 28, received: 39, skipped: { 'Non-standard games': 11 },
      recent: { limit: 3, groups: [], encounters: 44, positions: 17 },
      partial: 'Loading cancelled.', cacheWarning: 'Saved games are unchanged.',
    },
  })
  expect(html).toContain('39 processed · 28 checked')
  expect(html.match(/11 skipped/g)).toHaveLength(1)
  expect(html).toMatch(/<summary[^>]*>11 skipped<\/summary>.*Non-standard games/)
  expect(html).toContain('Last 3 per position · 0 flagged / 17 positions')
  expect(html).toMatch(/<details class="game-method">.*Includes repertoire moves\..*game starts \(UTC\).*Compared with your repertoire, not engine-scored\..*<\/details>/)
  const visible = html.replace(/<details[^>]*>.*?<\/details>/gs, '')
  expect(visible).toContain('Partial results. Loading cancelled.')
  expect(visible).toContain('Saved games are unchanged.')
  expect(visible).not.toContain('Rare positions')
  expect(visible).not.toContain('Full-history scan')
})

it('keeps the date range, game limit and saved-copy status of Opponent deviations visible', () => {
  const html = render({
    rows: [], player: 'Robin', includeUnnamed: false, opponent: true,
    source: {
      query: { provider: 'chesscom', username: 'Robin', from: '2024-02-01', to: '2024-02-29' },
      checked: 500, received: 500, skipped: {}, partial: 'Reached the 500-game limit.',
      openedLocally: true, savedAt: 1709280000000,
    },
  }, { replySetting: { window: 2, onChange() {} }, parts: [] })
  expect(html).toContain('2024-02-01 – 2024-02-29 UTC · End dates')
  // The saved time is local, in the same style as the UTC dates.
  expect(html).toMatch(/Saved copy · 2024-0[23]-\d\d \d\d:\d\d local time/)
  expect(html).toContain('Partial results. Reached the 500-game limit.')
  expect(html).toContain('500 processed · 500 checked · 0 skipped')
})
