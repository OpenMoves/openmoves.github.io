// Open /tests/engineLinesReal.html on the Vite dev server in a throwaway browser profile, after
// the engine was copied to public/engine (scripts/copy-engine.mjs). The Review's Stockfish area
// with the real engine (lite, single-threaded), not a scripted one: three legal lines for the
// position shown, best first; changing position mid-search never gives one position the other's
// lines; a mate in one; a finished game; turning it off collapses the lines and, once nothing
// needs the engine, it is released, also after the area is removed. Synthetic positions only;
// nothing is stored except the engine's depth preference.

import { Chess } from 'chess.js'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { analysis, type EngineLine } from '../src/engine/analysis'
import { setEvaluation } from '../src/engine/evaluation'
import { formatScore } from '../src/engine/score'
import type { Score } from '../src/engine/uci'
import { EngineArea, lineMoves } from '../src/ui/Evaluation'
import '../src/styles.css'

const DEPTH = 14
const fenAfter = (sans: string[]) => {
  const chess = new Chess()
  for (const san of sans) chess.move(san)
  return chess.fen()
}
const RUY = fenAfter(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']) // Black to move
const ITALIAN = fenAfter(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']) // White to move
const MATE = fenAfter(['e4', 'f6', 'd4', 'g5']) // 3.Qh5#
const OVER = fenAfter(['e4', 'f6', 'd4', 'g5', 'Qh5#'])

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

async function waitFor(test: () => unknown, message: string | (() => string), ms: number) {
  const deadline = performance.now() + ms
  while (!test()) {
    if (performance.now() >= deadline) throw new Error(typeof message === 'function' ? message() : message)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

const log = (line: string) => {
  console.info(line)
  document.querySelector('#log')!.textContent += line + '\n'
}

/** White's view, mates beyond any score. */
const value = (s: Score) => s.mate !== undefined ? (s.mate > 0 ? 1e6 - s.mate : -1e6 - s.mate) : s.cp!

/** Every move of the line is legal in turn from this position. */
function legal(fen: string, pv: readonly string[]) {
  const chess = new Chess(fen)
  try {
    for (const m of pv) chess.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] })
    return pv.length > 0
  } catch {
    return false
  }
}

/** A shown line ("3…Nf6 4.d3 Bd6 …") is legal, move by move, from this position. */
function legalText(fen: string, text: string) {
  const chess = new Chess(fen)
  try {
    for (const token of text.replace(/ …$/, '').split(' ')) chess.move(token.replace(/^\d+(\.|…)/, ''))
    return true
  } catch {
    return false
  }
}

function checkLines(name: string, fen: string, lines: readonly EngineLine[], count = 3) {
  check(lines.length === count, `${name}: ${lines.length} lines`)
  for (const [i, line] of lines.entries()) check(legal(fen, line.pv), `${name}: line ${i + 1} is not legal here: ${line.pv.join(' ')}`)
  check(new Set(lines.map((l) => l.pv[0])).size === lines.length, `${name}: two lines start with the same move`)
  const white = fen.split(' ')[1] === 'w'
  for (let i = 1; i < lines.length; i++) {
    const [a, b] = [value(lines[i - 1].score), value(lines[i].score)]
    check(white ? a >= b : a <= b, `${name}: lines not best first for the side to move`)
  }
}

let show: (fen: string) => void = () => {}
function Harness() {
  const [fen, setFen] = useState(RUY)
  show = setFen
  return <EngineArea area="analysis" fen={fen} place="only" />
}

const metrics: Record<string, unknown>[] = []
;(window as unknown as { __metrics: unknown }).__metrics = metrics

async function run() {
  const inside = analysis as unknown as { watched: Map<string, number>; watchedLines: Map<string, unknown> }
  analysis.setDepth(DEPTH)
  setEvaluation('analysis', false)
  const root = createRoot(document.querySelector('#root')!)
  root.render(<Harness />)
  const toggle = () => document.querySelector<HTMLButtonElement>('.engine-area .eval-toggle[role=switch]')!
  const rows = () => Array.from(document.querySelectorAll('.engine-lines li'))
    .map((li) => li.querySelector('.eval')!.textContent + ' ' + li.querySelector('.engine-pv')!.textContent)
  const pvs = () => Array.from(document.querySelectorAll('.engine-lines .engine-pv')).map((el) => el.textContent!)
  // The screen follows the engine within one redraw (at most ~10 a second).
  const shows = (fen: string) => done(fen) && JSON.stringify(rows()) === JSON.stringify(expected(fen))
  const score = () => document.querySelector('.engine-area .eval-score')?.textContent
  const done = (fen: string) => {
    const l = analysis.linesOf(fen, 3)
    return !!l && analysis.linesDone(l)
  }
  const expected = (fen: string) => (analysis.linesOf(fen, 3)?.lines ?? []).flatMap((l) => {
    const text = lineMoves(fen, l.pv)
    return text ? [`${formatScore(l.score)} ${text}`] : []
  })
  await waitFor(() => toggle(), 'The area did not render', 5000)

  // Off: the switch only, and no engine.
  check(toggle().getAttribute('aria-checked') === 'false' && !document.querySelector('.engine-lines'), 'Not off at first')
  await new Promise((resolve) => setTimeout(resolve, 400))
  check(analysis.status === 'off', 'The engine started while off: ' + analysis.status)

  // On: three legal lines for the position, best first, and the score of the first.
  const started = performance.now()
  toggle().click()
  await waitFor(() => toggle().getAttribute('aria-checked') === 'true', 'The switch did not turn on', 2000)
  await waitFor(() => shows(RUY), () => `No final lines for the Ruy Lopez (${analysis.status}): ` + rows().join(' / ') +
    ' vs ' + expected(RUY).join(' / '), 60_000)
  checkLines('Ruy Lopez', RUY, analysis.linesOf(RUY, 3)!.lines)
  check(score() === formatScore(analysis.linesOf(RUY, 3)!.lines[0].score), `Score ${score()} is not the first line’s`)
  log(`Ruy Lopez (${Math.round(performance.now() - started)} ms): ${rows().join(' / ')}`)
  metrics.push({ position: 'ruy', ms: Math.round(performance.now() - started), lines: rows(), score: score() })

  // A change of position mid-search: wait for the Italian's first line, then jump to the mate.
  // Every line kept for either position is legal there, and whatever is on screen is legal,
  // move by move, from the position on screen.
  const mismatches: string[] = []
  let current = ITALIAN
  const observer = new MutationObserver(() => {
    for (const text of pvs()) if (!legalText(current, text)) mismatches.push(text)
  })
  observer.observe(document.querySelector('#root')!, { subtree: true, childList: true, characterData: true })
  show(ITALIAN)
  await waitFor(() => (analysis.linesOf(ITALIAN, 3)?.lines.length ?? 0) > 0, 'No line for the Italian', 30_000)
  const partial = !done(ITALIAN)
  current = MATE
  show(MATE)
  await waitFor(() => shows(MATE), 'No final lines for the mate position', 60_000)
  const mate = analysis.linesOf(MATE, 3)!.lines
  checkLines('Mate in one', MATE, mate)
  check(mate[0].score.mate === 1 && mate[0].pv[0] === 'd1h5', 'First line is not 3.Qh5#: ' + JSON.stringify(mate[0]))
  check(rows()[0].startsWith('#1 3.Qh5#') && score() === '#1', 'Mate not shown: ' + rows()[0] + ' / ' + score())
  const italian = analysis.linesOf(ITALIAN, 3)?.lines ?? []
  for (const [i, line] of italian.entries()) check(legal(ITALIAN, line.pv), `Italian line ${i + 1} is not legal there: ${line.pv.join(' ')}`)
  observer.disconnect()
  check(mismatches.length === 0, 'Lines of another position on screen: ' + mismatches.slice(0, 3).join(' / '))
  log(`Mate (${partial ? 'Italian stopped mid-search' : 'Italian had finished'}): ${rows().join(' / ')}`)
  metrics.push({ position: 'mate', italianStoppedMidSearch: partial, italianLines: italian.length, lines: rows() })

  // Back to the Italian: complete and legal.
  show(ITALIAN)
  await waitFor(() => shows(ITALIAN), 'No final lines for the Italian', 60_000)
  checkLines('Italian', ITALIAN, analysis.linesOf(ITALIAN, 3)!.lines)
  check(pvs().every((text) => legalText(ITALIAN, text)), 'Shown Italian lines are not legal there')
  metrics.push({ position: 'italian', lines: rows() })

  // A finished game: the result, no lines, no search.
  show(OVER)
  await waitFor(() => score() === '1–0' && !document.querySelector('.engine-lines'), () => 'Finished game not shown: ' + score(), 5000)
  log('Finished game: ' + document.querySelector('.engine-area .eval-readout')!.textContent)

  // Off: the lines go, nothing is watched, and the engine is released after its idle delay.
  show(ITALIAN)
  await waitFor(() => rows().length === 3, 'Cached Italian lines not shown', 5000)
  toggle().click()
  await waitFor(() => !document.querySelector('.engine-lines') && !score() && document.querySelector('.engine-hint'), 'Did not collapse', 2000)
  await waitFor(() => inside.watchedLines.size === 0 && inside.watched.size === 0, 'Still watched after turning off', 2000)
  const off = performance.now()
  await waitFor(() => analysis.status === 'off', () => 'Engine not released after turning off: ' + analysis.status, 40_000)
  log(`Released ${Math.round((performance.now() - off) / 1000)} s after turning off`)
  metrics.push({ released: Math.round(performance.now() - off) })

  // On again, then the area goes away: released as well.
  toggle().click()
  await waitFor(() => rows().length === 3 && analysis.status === 'ready', 'Lines did not come back', 30_000)
  root.unmount()
  await waitFor(() => inside.watchedLines.size === 0 && inside.watched.size === 0, 'Still watched after unmounting', 2000)
  const gone = performance.now()
  await waitFor(() => analysis.status === 'off', () => 'Engine not released after unmounting: ' + analysis.status, 40_000)
  log(`Released ${Math.round((performance.now() - gone) / 1000)} s after the area went away`)
  metrics.push({ releasedAfterUnmount: Math.round(performance.now() - gone) })
}

const output = document.querySelector('#result')!
run().then(
  () => {
    document.title = output.textContent = 'PASS — Stockfish lines with the real engine'
  },
  (error: Error) => {
    document.title = output.textContent = `FAIL — ${error.message}`
    console.error(error)
  },
)
