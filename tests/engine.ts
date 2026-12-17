// Open /tests/engine.html on the Vite dev server in a throwaway browser profile, after the
// engine was copied to public/engine (scripts/copy-engine.mjs). Opponent-deviation verdicts
// from the real Stockfish (lite, single-threaded), not a scripted one: a lost piece and a
// sound move after the same deviation, a missed and a found mate in one, and both colors.
// Synthetic games only; nothing is stored except the engine's depth preference.

import { analysis } from '../src/engine/analysis'
import { parsePgn } from '../src/pgn/parse'
import type { Color } from '../src/pgn/types'
import { createGameChecker } from '../src/practice/gameCheck'
import {
  assessReply, episodeVerdict, evaluationPlan, groupDeviations, type EpisodeVerdict, type MoveVerdict, type ReplyMove,
} from '../src/practice/opponentDeviations'
import { buildRepertoire } from '../src/repertoire'

const WHITE = '[Event "Ruy"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *\n\n[Event "Sicilian"]\n\n1. e4 c5 2. Nf3 d6 *\n\n[Event "French"]\n\n1. e4 e6 2. d4 d5 *\n'
const BLACK = '[Event "Open"]\n\n1. e4 e5 2. Nf3 Nc6 *\n'
const WINDOW = 3
const DEPTH = 14

const game = (n: number, white: string, black: string, moves: string) =>
  `[Event "Synthetic ${n}"]\n[White "${white}"]\n[Black "${black}"]\n[Date "2026.12.0${n}"]\n\n${moves}\n`

interface Expect {
  status: 'mistake' | 'clean'
  /** Index of the first mistake among your replies. */
  first?: number
  mate?: string
  /** A measured centipawn loss above (or below) the threshold. */
  loss?: 'over' | 'under'
}

const cases: { color: Color; book: string; pgn: string; name: string; want: Expect }[] = [
  { name: 'White gives a piece after 3…Nf6', color: 'w', book: WHITE,
    pgn: game(1, 'me', 'them', '1. e4 e5 2. Nf3 Nc6 3. Bb5 Nf6 4. Nxe5 Nxe5 *'), want: { status: 'mistake', first: 0, loss: 'over' } },
  { name: 'White castles after 3…Nf6', color: 'w', book: WHITE,
    pgn: game(2, 'me', 'them', '1. e4 e5 2. Nf3 Nc6 3. Bb5 Nf6 4. O-O Nxe4 *'), want: { status: 'clean', loss: 'under' } },
  { name: 'White misses mate in one after 1…f6', color: 'w', book: WHITE,
    pgn: game(3, 'me', 'them', '1. e4 f6 2. d4 g5 3. Nc3 *'), want: { status: 'mistake', first: 1, mate: 'misses mate' } },
  { name: 'White mates after 1…f6', color: 'w', book: WHITE,
    pgn: game(4, 'me', 'them', '1. e4 f6 2. d4 g5 3. Qh5# 1-0'), want: { status: 'clean' } },
  { name: 'Black loses the rook after 2.Qh5', color: 'b', book: BLACK,
    pgn: game(5, 'them', 'me', '1. e4 e5 2. Qh5 g6 3. Qxe5+ *'), want: { status: 'mistake', first: 0, loss: 'over' } },
  { name: 'Black defends after 2.Qh5', color: 'b', book: BLACK,
    pgn: game(6, 'them', 'me', '1. e4 e5 2. Qh5 Nc6 3. Bc4 *'), want: { status: 'clean', loss: 'under' } },
]

const log = (line: string) => {
  console.info(line)
  document.querySelector('#log')!.textContent += line + '\n'
}

function describe(v: MoveVerdict) {
  if (v.status !== 'scored') return v.status
  const score = (s: { cp?: number; mate?: number }) => (s.mate !== undefined ? '#' + s.mate : String(s.cp))
  return `played ${score(v.played)} vs best ${v.best.san} ${score(v.best.score)} at depth ${v.depth}` +
    (v.loss !== null ? `, loss ${v.loss}` : '') + (v.mate ? `, ${v.mate}` : '') + (v.mistake ? ' (mistake)' : '')
}

async function verdicts(color: Color, book: string, pgn: string, deadline: number): Promise<EpisodeVerdict[]> {
  const rep = buildRepertoire(parsePgn(book).games)
  const rows = await createGameChecker(rep, color, false, true)(pgn)
  const checked = rows.flatMap((row) => (row.result ? [{ ...row, result: row.result }] : []))
  const groups = groupDeviations(checked)
  if (!groups.length) throw new Error('No deviation found in ' + pgn)
  const plan = evaluationPlan(groups, WINDOW)
  analysis.focus(plan.targets)
  const judge = (reply: ReplyMove) => {
    const target = plan.targetOf(reply)
    return assessReply(reply, target, target && analysis.get(target), color)
  }
  for (;;) {
    const list = groups.flatMap((g) => g.episodes.map(({ deviation }) => episodeVerdict(deviation, WINDOW, judge)))
    if (!list.some((v) => v.status === 'pending')) return list
    if (performance.now() > deadline) throw new Error('Stockfish did not finish in time (status ' + analysis.status + ')')
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}

async function run() {
  analysis.setDepth(DEPTH)
  analysis.setEnabled(true)
  const problems: string[] = []
  const results: Record<string, unknown>[] = []
  const deadline = performance.now() + 150_000
  for (const c of cases) {
    const [episode] = await verdicts(c.color, c.book, c.pgn, deadline)
    const first = episode.replies[episode.first]?.verdict
    const shown = episode.replies.map(({ reply, verdict }) => `${reply.san}: ${describe(verdict)}`).join('; ')
    log(`${c.name} → ${episode.status}${episode.first >= 0 ? ` at reply ${episode.first + 1}` : ''} — ${shown}`)
    results.push({ name: c.name, status: episode.status, first: episode.first, replies: shown })
    const want = c.want
    if (episode.status !== want.status) problems.push(`${c.name}: expected ${want.status}, got ${episode.status}`)
    if (want.first !== undefined && episode.first !== want.first) problems.push(`${c.name}: first mistake at ${episode.first}`)
    if (want.mate && (first?.status !== 'scored' || first.mate !== want.mate || first.loss !== null)) {
      problems.push(`${c.name}: expected “${want.mate}” with no centipawn loss`)
    }
    const scored = episode.replies.map((r) => r.verdict).filter((v) => v.status === 'scored')
    if (want.loss === 'over' && !(first?.status === 'scored' && first.loss !== null && first.loss > 100)) {
      problems.push(`${c.name}: expected a measured loss over 100`)
    }
    if (want.loss === 'under' && !scored.every((v) => v.status === 'scored' && v.loss !== null && v.loss <= 100)) {
      problems.push(`${c.name}: expected every move within 100 centipawns`)
    }
  }
  analysis.focus([])
  ;(window as unknown as { __metrics: unknown }).__metrics = { depth: DEPTH, window: WINDOW, results, problems }
  if (problems.length) throw new Error(problems.join(' | '))
}

const output = document.querySelector('#result')!
run().then(
  () => {
    document.title = output.textContent = 'PASS — opponent deviations with the real Stockfish'
  },
  (error: Error) => {
    document.title = output.textContent = `FAIL — ${error.message}`
    console.error(error)
  },
)
