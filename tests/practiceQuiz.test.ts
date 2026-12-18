import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import type { Color } from '../src/pgn/types'
import { atDepth, buildDeck } from '../src/practice/deck'
import { buildLines } from '../src/practice/lines'
import { PracticeQuiz, scopeText } from '../src/practice/PracticeQuiz'
import { PracticeScreen } from '../src/practice/PracticeScreen'
import { missedKeys, quizAnswer, quizPositions, quizRound, quizTally, shuffled, type Random } from '../src/practice/quiz'
import { buildRepertoire, uciOf } from '../src/repertoire'
import { parseRoute, routeHref } from '../src/router'
import { memoryKV } from '../src/storage/kv'
import { DEFAULT_PRACTICE, type PracticeSettings } from '../src/storage/slots'
import { evaluationOn, setEvaluation } from '../src/engine/evaluation'
import { ToolNav } from '../src/ui/Chrome'
import { PracticeLine } from '../src/ui/SlotCard'
import { summarize, type Progress } from '../src/practice/srs'

const WHITE = `[Event "Open Sicilian"]
1.e4 c5 2.Nf3 d6 (2...Nc6 3.d4) 3.d4 cxd4 4.Nxd4 *
[Event "French"]
1.e4 e6 2.d4 (2.d3) d5 3.Nc3 *`

const BLACK = `[Event "Najdorf"]
1.e4 c5 2.Nf3 d6 (2...Nc6) 3.d4 cxd4 *
[Event "Indian"]
1.d4 Nf6 2.c4 e6 *`

function setup(pgn: string, color: Color, settings: Partial<PracticeSettings> = {}) {
  const rep = buildRepertoire(parsePgn(pgn).games)
  const chapters = settings.chapters ?? null
  const all = buildDeck(buildLines(rep, { color, maxMove: null, chapters }), chapters)
  return { rep, deck: atDepth(all, settings.maxMove ?? null) }
}

const sans = (moves: { san: string }[]) => moves.map((m) => m.san).sort()

/** Small deterministic generator for repeatable shuffles. */
function seeded(seed: number): Random {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('practice positions', () => {
  it('asks each White decision once and accepts every prepared move there', () => {
    const { deck } = setup(WHITE, 'w')
    const quiz = quizPositions(deck)
    expect(deck).toHaveLength(8)
    expect(quiz).toHaveLength(7)
    expect(new Set(quiz.map((q) => q.key)).size).toBe(7)
    expect(quiz.every((q) => q.position.turn === 'w')).toBe(true)
    const french = quiz.find((q) => q.accepted.length === 2)!
    expect(sans(french.accepted)).toEqual(['d3', 'd4'])
    expect(quizAnswer(french, 'd2d4')?.san).toBe('d4')
    expect(quizAnswer(french, 'd2d3')?.san).toBe('d3')
    expect(quizAnswer(french, 'g1f3')).toBeNull()
    // The move order shown never includes the answer.
    for (const q of quiz) {
      const shown = q.item.line.moves.slice(0, q.item.ply)
      expect(shown.at(-1)?.color ?? 'b').toBe('b')
      expect(q.item.position).toBe(q.position)
    }
  })

  it('asks only Black decisions for a Black repertoire', () => {
    const { deck } = setup(BLACK, 'b')
    const quiz = quizPositions(deck)
    expect(quiz).toHaveLength(5)
    expect(quiz.every((q) => q.position.turn === 'b' && q.item.ply > 0)).toBe(true)
    const choice = quiz.find((q) => q.accepted.length === 2)!
    expect(sans(choice.accepted)).toEqual(['Nc6', 'd6'])
    expect(quizAnswer(choice, 'b8c6')?.san).toBe('Nc6')
    expect(quizAnswer(choice, 'e7e5')).toBeNull()
  })

  it('follows the selected depth and chapters', () => {
    expect(quizPositions(setup(WHITE, 'w', { maxMove: 2 }).deck).map((q) => q.item.move.moveNo).sort()).toEqual([1, 2, 2])
    const french = quizPositions(setup(WHITE, 'w', { chapters: [1] }).deck)
    expect(french).toHaveLength(3)
    expect(french.flatMap((q) => q.items.map((i) => i.move.san)).sort()).toEqual(['Nc3', 'd3', 'd4', 'e4'])
    expect(quizPositions(setup(WHITE, 'w', { chapters: [] }).deck)).toEqual([])
    expect(quizPositions(setup(BLACK, 'b', { maxMove: 1 }).deck).map((q) => q.item.move.san).sort()).toEqual(['Nf6', 'c5'])
  })

  it('accepts a prepared move from a chapter outside the selection', () => {
    const { deck } = setup('[Event "A"]\n1.d4 d5 2.c4 *\n[Event "B"]\n1.d4 d5 2.Nf3 *', 'w', { chapters: [0] })
    const quiz = quizPositions(deck)
    const second = quiz.find((q) => q.item.move.moveNo === 2)!
    expect(second.items.map((i) => i.move.san)).toEqual(['c4'])
    expect(sans(second.accepted)).toEqual(['Nf3', 'c4'])
    expect(second.accepted[0].san).toBe('c4')
    expect(quizAnswer(second, 'g1f3')?.san).toBe('Nf3')
  })

  it('matches castling and promotion in board notation', () => {
    const { deck } = setup('1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 4.O-O *', 'w')
    const castle = quizPositions(deck).find((q) => q.item.move.san === 'O-O')!
    expect(uciOf(castle.accepted[0])).toBe('e1g1')
    expect(quizAnswer(castle, 'e1g1')?.san).toBe('O-O')
    const promote = quizPositions(setup('[FEN "8/P6k/8/8/8/8/8/K7 w - - 0 1"]\n1.a8=Q *', 'w').deck)
    expect(quizAnswer(promote[0], 'a7a8q')?.san).toBe('a8=Q')
    expect(quizAnswer(promote[0], 'a7a8n')).toBeNull()
  })

  it('has nothing to ask in an empty selection', () => {
    expect(quizPositions([])).toEqual([])
    expect(quizRound([], seeded(1))).toEqual([])
    expect(quizTally([], {})).toEqual({ correct: 0, missed: 0, left: 0 })
  })
})

describe('random rounds', () => {
  const keys = Array.from({ length: 6 }, (_, i) => 'p' + i)

  it('visits every position once per round, in a different order each time', () => {
    const random = seeded(7)
    const orders = new Set<string>()
    for (let i = 0; i < 50; i++) {
      const order = quizRound(keys, random)
      expect([...order].sort()).toEqual(keys)
      orders.add(order.join())
    }
    expect(orders.size).toBeGreaterThan(30)
    expect(shuffled(keys, seeded(3))).toEqual(shuffled(keys, seeded(3)))
    expect(keys).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p5'])
  })

  it('spreads the first question evenly', () => {
    const random = seeded(11)
    const first = new Map<string, number>()
    const rounds = 6000
    for (let i = 0; i < rounds; i++) {
      const key = quizRound(keys, random)[0]
      first.set(key, (first.get(key) ?? 0) + 1)
    }
    for (const key of keys) expect(Math.abs(first.get(key)! / rounds - 1 / keys.length)).toBeLessThan(0.025)
  })

  it('never repeats the last position at the start of the next round', () => {
    for (let seed = 0; seed < 300; seed++) {
      const random = seeded(seed)
      const order = quizRound(keys, random, 'p2')
      expect(order[0]).not.toBe('p2')
      expect([...order].sort()).toEqual(keys)
      expect(quizRound(['p2', 'p4'], random, 'p2')).toEqual(['p4', 'p2'])
    }
    expect(quizRound(['p2'], seeded(1), 'p2')).toEqual(['p2'])
    // A generator returning its upper bound stays in range.
    expect([...quizRound(keys, () => 0.9999999999, 'p0')].sort()).toEqual(keys)
  })

  it('counts first tries and collects misses for a retry', () => {
    const order = ['a', 'b', 'c', 'd']
    const results = { a: 'correct', c: 'missed', d: 'missed', other: 'missed' } as const
    expect(quizTally(order, results)).toEqual({ correct: 1, missed: 2, left: 1 })
    expect(missedKeys(order, results)).toEqual(['c', 'd'])
    expect(quizTally(order, { a: 'correct', b: 'correct', c: 'missed', d: 'correct' }).left).toBe(0)
  })
})

describe('practice route', () => {
  it('opens Practice for a named or legacy Study repertoire and returns the same link', () => {
    for (const path of ['#/practice/white/quiz', '#/practice/black/6b306763cbdcdf62/quiz']) {
      const route = parseRoute(path)
      expect(route).toMatchObject({ page: 'practice', quiz: true })
      expect(route.games).toBeUndefined()
      expect(routeHref(route)).toBe(path)
      expect(routeHref({ ...route, quiz: undefined })).toBe(path.replace(/\/quiz$/, ''))
    }
    expect(parseRoute('#/practice/black/6b306763cbdcdf62')).toEqual({ page: 'practice', color: 'b', id: '6b306763cbdcdf62' })
  })

  it('rejects Practice links outside a repertoire', () => {
    for (const path of ['#/practice/quiz', '#/reduce/white/quiz', '#/practice/white/bad/quiz', '#/practice/white/games/quiz',
      '#/practice/white/quiz/games']) {
      expect(parseRoute(path).quiz).toBeUndefined()
    }
    expect(parseRoute('#/practice/white/quiz/games').color).toBeNull()
    expect(parseRoute('#/practice/white/6b306763cbdcdf62/games')).toMatchObject({ games: true })
  })
})

function doc(pgn: string, color: Color, settings: PracticeSettings) {
  const rep = buildRepertoire(parsePgn(pgn).games)
  return { slot: { color }, fileName: 'Synthetic.pgn', hash: '', rep, warnings: [], settings, progress: {} }
}

function quizMarkup(pgn: string, color: Color, settings: PracticeSettings = DEFAULT_PRACTICE) {
  const { deck } = setup(pgn, color, settings)
  return {
    deck,
    html: renderToStaticMarkup(
      createElement(PracticeQuiz, {
        color,
        doc: doc(pgn, color, settings),
        deck,
        settings,
        saveFailed: false,
        random: seeded(5),
        onSettings() {},
        onExit() {},
      }),
    ),
  }
}

const section = (html: string, name: string) => html.match(new RegExp(`<section class="${name}".*?</section>`, 's'))?.[0] ?? ''

describe('practice screen', () => {
  it.each(['w', 'b'] as const)('hides the prepared move until an answer for %s', (color) => {
    const pgn = color === 'w' ? WHITE : BLACK
    const { deck, html } = quizMarkup(pgn, color)
    const quiz = quizPositions(deck)
    const first = quiz.find((q) => q.key === quizRound(quiz.map((q) => q.key), seeded(5))[0])!
    const task = section(html, 'card drill-task')
    expect(task).toContain(`${color === 'w' ? 'White' : 'Black'} to move`)
    expect(task).toContain('Show answer')
    expect(task).toContain('aria-label="Your move"')
    expect(task).not.toContain('Next →')
    for (const move of first.accepted) expect(task).not.toContain(move.san)
    expect(task).not.toMatch(/Open Sicilian|French|Najdorf|Indian/)
    expect(section(html, 'card drill-stats')).toContain(`Position 1 of ${quiz.length}`)
    expect(html).toContain('Unscored. Your Study schedule doesn’t change.')
    // Practice, not Study, is the highlighted tool while the quiz is open.
    expect(html).toMatch(/<a href="#\/practice">Study<\/a><a href="#\/practice\/(white|black)(\/[0-9a-f]+)?\/quiz" aria-current="page">Practice<\/a>/)
    expect(html.match(/aria-current="page"/g)).toHaveLength(1)
    expect(html).toContain('End practice')
    // Reconciled with the engine work: the board offers one explicit evaluation
    // switch, off, with no bar, score or engine until it is used.
    const main = html.match(/<main.*<\/main>/s)?.[0] ?? ''
    expect(main.match(/class="eval-toggle" role="switch" aria-checked="false"/g)).toHaveLength(1)
    expect(main).not.toMatch(/eval-bar|eval-readout|data-bar|Loading Stockfish/)
  })

  it('keeps its evaluation switch separate from Study and the other boards', () => {
    const main = () => quizMarkup(WHITE, 'w').html.match(/<main.*<\/main>/s)?.[0] ?? ''
    try {
      for (const area of ['practice', 'drill', 'analysis', 'reduce', 'openings'] as const) setEvaluation(area, true)
      expect(main()).toContain('role="switch" aria-checked="false"')
      expect(main()).not.toMatch(/eval-bar|eval-readout/)
      setEvaluation('quiz', true)
      expect(main()).toMatch(/data-bar.*class="eval-bar"/s)
      expect(main()).toContain('role="switch" aria-checked="true"')
    } finally {
      for (const area of ['practice', 'quiz', 'drill', 'analysis', 'reduce', 'openings'] as const) setEvaluation(area, false)
    }
    expect(evaluationOn('quiz')).toBe(false)
  })

  it('explains an empty selection', () => {
    const none = quizMarkup(WHITE, 'w', { ...DEFAULT_PRACTICE, chapters: [] }).html
    expect(none).toContain('Nothing to practice')
    expect(none).toContain('Pick at least one chapter')
    expect(none).toContain('Back to Study')
    const black = quizMarkup('1.e4 *', 'b').html
    expect(black).toContain('No Black moves in this selection')
  })

  it('describes the scope it uses', () => {
    const titles = ['A', 'B', 'C']
    expect(scopeText(DEFAULT_PRACTICE, titles)).toBe('All moves · All 3 chapters')
    expect(scopeText({ ...DEFAULT_PRACTICE, maxMove: 8, chapters: [0, 2] }, titles)).toBe('Up to move 8 · 2 of 3 chapters')
    expect(scopeText({ ...DEFAULT_PRACTICE, maxMove: 4 }, ['Only'])).toBe('Up to move 4')
  })

  it('offers Practice next to the Study sessions without changing them', () => {
    const render = (settings: PracticeSettings) => renderToStaticMarkup(
      createElement(PracticeScreen, {
        color: 'w',
        doc: doc(WHITE, 'w', settings),
        guard: { kv: memoryKV(true), check: async () => true } as never,
      }),
    )
    const html = render(DEFAULT_PRACTICE)
    expect(html).toContain('Learn 8 new moves →')
    expect(html).toMatch(/<h2 id="practice-title">Practice<\/h2>/)
    expect(html).toMatch(/id="start-practice">Practice 7 positions →/)
    expect(html).toMatch(/aria-current="page">Study</)
    // The repertoire page's way out are links, so they open in a new tab and show their address.
    expect(html).toMatch(/<a class="btn ghost" href="#\/practice">← All repertoires<\/a>/)
    expect(html).toMatch(/<a class="btn" href="#\/reduce\/white(\/[^"/]+)?\/practice">Reduce this repertoire<\/a>/)
    expect(html).toMatch(/<a class="btn" id="review-games" href="#\/games\/white(\/[^"/]+)?">Review mistakes<\/a>/)
    expect(html).not.toMatch(/>Practice<\/a>/)
    const empty = render({ ...DEFAULT_PRACTICE, chapters: [] })
    expect(empty).not.toContain('start-practice')
    expect(empty).toContain('No positions to practice in this selection.')
  })

  it.each([['w', 'White'], ['b', 'Black']] as const)('counts %s moves in the library as the repertoire page does', (color, side) => {
    const pgn = color === 'w' ? WHITE : BLACK
    const settings = { ...DEFAULT_PRACTICE, chapters: [0] }
    const page = renderToStaticMarkup(
      createElement(PracticeScreen, { color, doc: doc(pgn, color, settings), guard: { kv: memoryKV(true), check: async () => true } as never }),
    )
    const { deck } = setup(pgn, color, settings)
    const now = Date.now()
    const card = (items: typeof deck, progress: Progress = {}) => renderToStaticMarkup(
      createElement(PracticeLine, {
        info: { slot: { color }, meta: { fileName: 'Synthetic.pgn', hash: '', size: 0, savedAt: now }, review: null, practice: summarize(items, progress, now) },
      }),
    ).match(/<p class="slot-stats">(.*?)<\/p>/)![1].replace(/<[^>]+>/g, '')
    // Both count your own moves in the chosen chapters, one per position.
    expect(page).toContain(`<span class="muted">${deck.length} ${side} moves</span>`)
    expect(card(deck)).toBe(`${deck.length} new ${side} moves`)
    const learned = { [deck[0].key]: { due: now + 86_400_000 } } as unknown as Progress
    expect(card(deck, learned)).toBe(`${deck.length} ${side} moves · ${deck.length - 1} new · 1 up to date`)
    expect(card(deck.slice(0, 1))).toBe(`1 new ${side} move`)
    expect(card(deck.slice(0, 1), learned)).toBe(`1 ${side} move · 1 up to date`)
  })
})

describe('tool tabs', () => {
  const nav = (props: Parameters<typeof ToolNav>[0]) => renderToStaticMarkup(createElement(ToolNav, props))

  it('highlight Study, and Practice instead while Practice is open', () => {
    const study = nav({ page: 'practice' })
    expect(study).toMatch(/<a href="#\/practice" aria-current="page">Study<\/a>/)
    expect(study).not.toContain('>Practice<')
    const practice = nav({ page: 'practice', practice: routeHref({ page: 'practice', color: 'b', id: 'a1b2c3d4e5f60718', quiz: true }) })
    expect(practice).toMatch(/<a href="#\/practice">Study<\/a><a href="#\/practice\/black\/a1b2c3d4e5f60718\/quiz" aria-current="page">Practice<\/a>/)
    expect(practice.match(/aria-current="page"/g)).toHaveLength(1)
    expect(practice.match(/<nav.*<\/nav>/s)?.[0].match(/<a /g)).toHaveLength(4)
  })

  it('leave the other tools as they were', () => {
    expect(nav({ page: 'games' })).toMatch(/<a href="#\/games" aria-current="page">Review mistakes<\/a>/)
    expect(nav({ page: 'reduce' })).toMatch(/<a href="#\/reduce" aria-current="page">Reduce<\/a>/)
    expect(nav({ page: 'data' })).not.toMatch(/aria-current="page">(Study|Practice|Review mistakes|Reduce)</)
    for (const page of ['games', 'reduce', 'data'] as const) expect(nav({ page })).not.toContain('>Practice<')
  })
})
