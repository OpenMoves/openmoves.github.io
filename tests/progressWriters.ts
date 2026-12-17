// Practice answers, Reset progress, Save for new repertoires and saved game lists, written by
// two tabs that both read before either saves, in both arrival orders. Each scenario runs on
// any store: in memory (tests/progressWriters.test.ts) and in real IndexedDB with independent
// connections (tests/race.html). The writers come from outside, so that the same scenarios
// also run against an earlier version's writers, as a control. A check lists problems rather
// than throwing, so that every one is reported. Synthetic data only: made-up games and players,
// served by a stand-in for the Lichess API.

import { hashText } from '../src/doc'
import type { Color } from '../src/pgn/types'
import { buildDeck, type Exercise } from '../src/practice/deck'
import { historyKey, type HistoryData, type HistoryGame } from '../src/practice/gameHistory'
import type { GameQuery } from '../src/practice/gameSources'
import { buildLines } from '../src/practice/lines'
import { summarize, type Answer, type MoveCard, type Outcome as Result, type Progress } from '../src/practice/srs'
import { makeBackup, restoreBackup, type Backup } from '../src/storage/backup'
import { PRACTICE_DEFAULTS_KEY, slotKey, type Slot } from '../src/storage/keys'
import type { KV } from '../src/storage/kv'
import { GENERATION_KEY } from '../src/storage/registry'
import { deleteAllData } from '../src/storage/reset'
import {
  clearSlot, DEFAULT_PRACTICE, readMeta, readProgress, readSettings, saveFile, savePracticeDefaults, saveProgress,
  type PracticeSettings,
} from '../src/storage/slots'
import { guardStorage as releasedGuard } from './released/generation'
import {
  removeGamesWhole, resetProgressWhole, saveAnswersWhole, saveDefaultsWhole, saveGamesWhole,
} from './released/writers'
import { errorName, P, rep, STUDY, type Order, type Outcome, type Stores, type TabGuard } from './staleWriters'

// ---- writers --------------------------------------------------------------------------------

export interface PracticeDeckInfo {
  hash: string
  deck: Exercise[]
}

/** What one version's tabs do when they save. */
export interface Writers {
  name: string
  guard(raw: KV, options: { channel: string; listen: boolean }): Promise<TabGuard>
  /** A Practice page saves the answers given since it opened with `opened`. */
  answer(kv: KV, slot: Slot, opened: Progress, answers: Answer[], deck: PracticeDeckInfo): Promise<unknown>
  /** Reset progress, at `at`. */
  reset(kv: KV, slot: Slot, at: number): Promise<unknown>
  /** Save for new repertoires: `seen` is what the page read when it opened. */
  saveDefaults(kv: KV, settings: PracticeSettings, seen: { value: unknown }): Promise<unknown>
  /** A review page's "Update games" for an account's recent games. */
  searchGames(kv: KV, query: GameQuery, color: Color): Promise<{ savedAt?: number; cacheWarning?: string }>
  /** The Games page's "Update games" for an account's whole history. */
  syncGames(kv: KV, query: GameQuery): Promise<unknown>
  removeGames(kv: KV, query: GameQuery): Promise<unknown>
}

// ---- a stand-in for the Lichess API -----------------------------------------------------------

export interface SiteGame {
  id: string
  createdAt: number
  status: string
  variant: string
  moves: string
  players: { white: { user: { name: string } }; black: { user: { name: string } } }
}

const PLAYED = Date.parse('2024-02-20T14:00:00Z')
export const site = (n: number, moves = 'e4 e5 Nf3 Nc6'): SiteGame => ({
  id: 'gm' + String(n).padStart(6, '0'), createdAt: PLAYED + n * 60_000, status: 'resign', variant: 'standard', moves,
  players: { white: { user: { name: 'Wren' } }, black: { user: { name: 'Robin' } } },
})
export const WREN: GameQuery = { provider: 'lichess', username: 'Wren', from: '', to: '' }

let serving: SiteGame[] = []
/** What the site returns from now on, to whichever tab asks next. */
export function serve(games: SiteGame[]) {
  serving = games
}
export function served(): HistoryGame[] {
  return serving.map((g) => ({
    id: g.id, time: g.createdAt, white: g.players.white.user.name, black: g.players.black.user.name, pgn: g.moves + ' *', error: '',
  }))
}

/** Lichess requests get the games served; anything else fails. Restore with the result. */
export function installSite(): () => void {
  const real = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input)
    if (!url.startsWith('https://lichess.org/')) return new Response(null, { status: 404 })
    return new Response(serving.map((g) => JSON.stringify(g)).join('\n'), { headers: { 'content-type': 'application/x-ndjson' } })
  }) as typeof fetch
  return () => {
    globalThis.fetch = real
  }
}

/** The released version (7f3364c): whole values through its guard, see tests/released/writers.ts. */
export const releasedWriters: Writers = {
  name: 'released 7f3364c',
  guard: (raw, options) => releasedGuard(raw, options),
  answer: (kv, slot, opened, answers, deck) => saveAnswersWhole(kv, slot, opened, answers, deck.deck),
  reset: (kv, slot) => resetProgressWhole(kv, slot),
  saveDefaults: (kv, settings) => saveDefaultsWhole(kv, settings),
  async searchGames(kv, query, color) {
    // What it read before loading, plus what the site returned, replaces the stored list.
    const prior = await kv.get<HistoryData>(historyKey(query, color, true) + '/games')
    const games = new Map((prior?.games ?? []).map((g) => [g.id, g]))
    for (const g of served()) games.set(g.id, g)
    await saveGamesWhole(kv, query, color, true, [...games.values()])
    return { savedAt: Date.now() }
  },
  async syncGames(kv, query) {
    await saveGamesWhole(kv, query, 'w', true, served())
  },
  removeGames: (kv, query) => removeGamesWhole(kv, query),
}

// ---- running two tabs -----------------------------------------------------------------------

export interface Tab extends TabGuard {
  w: Writers
}

const settle = (write: () => Promise<unknown>): Promise<Outcome> =>
  write().then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }))

/** The tab's first write waits until `before` has finished: it read first and writes last. */
function holdFirstWrite(tab: Tab, before: () => Promise<unknown>): Tab {
  let fired = false
  const wrap = (kv: KV): KV => ({
    persistent: kv.persistent,
    get: <T,>(key: string) => kv.get<T>(key),
    keys: () => kv.keys(),
    entries: () => kv.entries(),
    async put(entries, options) {
      if (!fired) {
        fired = true
        await before()
      }
      return kv.put(entries, options)
    },
  })
  return { ...tab, kv: wrap(tab.kv), changes: wrap(tab.changes) }
}

async function openTab(stores: Stores, w: Writers, listen = false): Promise<Tab> {
  const guard = await w.guard(await stores.open(), { channel: stores.channel, listen })
  return Object.assign(guard, { w })
}

interface Context {
  /** Reads what is stored now. */
  kv: KV
  a: Tab
  b: Tab
  order: Order
  out: { a: Outcome; b: Outcome }
  seed: Seed
  want(ok: unknown, problem: string): void
  failed(o: Outcome, name: string): boolean
}

interface Seed {
  backup?: Backup
  meta?: unknown
}

export interface Scenario {
  name: string
  /** Tab B's version. */
  b?: 'current' | 'released'
  seed(kv: KV, w: Writers): Promise<Seed>
  open(a: Tab, b: Tab, seed: Seed): Promise<{ a: () => Promise<unknown>; b: () => Promise<unknown> }>
  check(c: Context): Promise<void>
}

const EXPECTED = /^(RepertoireChangedError|StaleDataError|DefaultsChangedError|SavedGamesChangedError)$/

/** Runs one scenario in one order on a fresh store, with `writers` for this version's tabs. */
export async function runScenario(scenario: Scenario, order: Order, stores: Stores, writers: Writers): Promise<string[]> {
  const problems: string[] = []
  const restoreSite = installSite()
  serve([])
  const a = await openTab(stores, writers)
  let b: Tab | null = null
  try {
    const seed = await scenario.seed(a.kv, writers)
    // B opens after the data was saved, like a tab opened later.
    b = await openTab(stores, scenario.b === 'released' ? releasedWriters : writers)
    let first: (() => Promise<unknown>) | null = null
    const out: Partial<Record<'a' | 'b', Outcome>> = {}
    const held = order === 'a-first' ? 'b' : 'a'
    const lead = held === 'a' ? 'b' : 'a'
    const release = async () => {
      out[lead] = await settle(first!)
    }
    const tabs = {
      a: held === 'a' ? holdFirstWrite(a, release) : a,
      b: held === 'b' ? holdFirstWrite(b, release) : b,
    }
    const writes = await scenario.open(tabs.a, tabs.b, seed)
    first = writes[lead]
    out[held] = await settle(writes[held])
    if (!out[lead]) problems.push(`${held.toUpperCase()} never wrote, so the order wasn't tested`)
    for (const tab of ['a', 'b'] as const) {
      const o = out[tab]
      if (o && !o.ok && !EXPECTED.test(errorName(o.error))) {
        problems.push(`${tab.toUpperCase()} failed unexpectedly: ${errorName(o.error)}: ${(o.error as Error)?.message}`)
      }
    }
    await scenario.check({
      kv: a.kv, a, b, order, seed, out: out as Context['out'],
      want(ok, problem) {
        if (!ok) problems.push(problem)
      },
      failed: (o, name) => !o.ok && errorName(o.error) === name,
    })
  } catch (error) {
    problems.push('Scenario threw: ' + ((error as Error)?.stack ?? String(error)))
  } finally {
    a.close()
    b?.close()
    restoreSite()
  }
  return problems
}

// ---- data -----------------------------------------------------------------------------------

/** All times are fixed, so that runs are repeatable. */
const T = 1_750_000_000_000
const OLD: MoveCard = { stage: 5, due: T - 1_000, right: 9, wrong: 2, last: T - 86_400_000 }

let cached: PracticeDeckInfo | null = null
/** White's moves in STUDY: 1.e4, 2.Nf3 (two positions), 3.Bb5, 3.d4 and 2.d4. */
export function practiceDeck(): PracticeDeckInfo {
  cached ??= { hash: hashText(STUDY), deck: buildDeck(buildLines(rep(STUDY), { color: 'w', maxMove: null, chapters: null }), null) }
  return cached
}
const K = (i: number) => practiceDeck().deck[i].key

const said = (card: number, outcome: Result, at: number): Answer => ({ card: K(card), outcome, at })
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const summaryKey = slotKey('practice', P, 'summary')
const value = <T,>(o: Outcome) => (o.ok ? (o.value as T) : undefined)

async function seedPractice(kv: KV, progress: Progress = { [K(0)]: OLD }) {
  await saveFile(kv, 'practice', P, 'Mine.pgn', STUDY)
  if (Object.keys(progress).length) await saveProgress(kv, P, progress, summarize(practiceDeck().deck, progress, T))
  return { meta: await readMeta(kv, 'practice', P) }
}

const opened = (tab: Tab) => readProgress(tab.kv, P)

/** No card carries history from before a reset: the old cards had 9 right answers. */
function noOldHistory(c: Context, p: Progress) {
  const old = Object.entries(p).filter(([, card]) => card.right >= 9).map(([key]) => key)
  c.want(!old.length, 'history from before the reset came back: ' + old.join(', '))
}

const D0: PracticeSettings = { ...DEFAULT_PRACTICE, maxMove: 8 }
const DA: PracticeSettings = { ...DEFAULT_PRACTICE, sound: false }
const DB: PracticeSettings = { ...DEFAULT_PRACTICE, autoNext: true }
const seenDefaults = async (tab: Tab) => ({ value: await tab.kv.get<unknown>(PRACTICE_DEFAULTS_KEY) })
const storedDefaults = (kv: KV) => kv.get<PracticeSettings>(PRACTICE_DEFAULTS_KEY)

const recentKey = historyKey(WREN, 'w', true)
const savedIds = async (kv: KV) => ((await kv.get<HistoryData>(recentKey + '/games'))?.games ?? []).map((g) => g.id).sort()
const ids = (...n: number[]) => n.map((i) => site(i).id).sort()
const gameKeys = async (kv: KV) => (await kv.keys()).filter((key) => key.startsWith('game-history/'))
const otherTab = /another tab/i

// ---- scenarios ------------------------------------------------------------------------------

export const scenarios: Scenario[] = [
  {
    name: 'Two Practice tabs answer different moves and one move both',
    seed: (kv) => seedPractice(kv),
    async open(a, b) {
      const [pa, pb] = await Promise.all([opened(a), opened(b)])
      return {
        a: () => a.w.answer(a.kv, P, pa, [said(1, 'right', T + 1), said(2, 'wrong', T + 2)], practiceDeck()),
        b: () => b.w.answer(b.kv, P, pb, [said(3, 'learned', T + 3), said(1, 'wrong', T + 4)], practiceDeck()),
      }
    },
    async check(c) {
      c.want(c.out.a.ok && c.out.b.ok, 'a save failed')
      const p = await readProgress(c.kv, P)
      c.want(same(p[K(0)], OLD), 'a move neither tab answered changed')
      c.want(p[K(2)]?.wrong === 1, 'A’s miss on another move was lost')
      c.want(p[K(3)] !== undefined, 'B’s newly learned move was lost')
      const both = p[K(1)]
      c.want(both?.right === 1 && both?.wrong === 1, 'an answer to the move both tabs answered was lost: ' + JSON.stringify(both))
      c.want(both?.last === T + 4 && both?.stage === 0, 'the latest answer (B’s miss) does not decide when the move comes back')
      const summary = await c.kv.get<{ moves?: (number | null)[] }>(summaryKey)
      c.want(summary?.moves?.length === practiceDeck().deck.length && summary.moves.filter((due) => due !== null).length === 4,
        'the start page counts leave out answers: ' + JSON.stringify(summary?.moves))
    },
  },
  {
    name: 'Reset progress vs answers given before it in another tab',
    seed: (kv) => seedPractice(kv, { [K(0)]: OLD, [K(1)]: OLD }),
    async open(a, b) {
      const pb = await opened(b)
      return {
        a: () => a.w.reset(a.kv, P, T + 10),
        b: () => b.w.answer(b.kv, P, pb, [said(0, 'right', T + 5), said(2, 'learned', T + 6)], practiceDeck()),
      }
    },
    async check(c) {
      c.want(c.out.a.ok && c.out.b.ok, 'a write failed')
      const p = await readProgress(c.kv, P)
      c.want(!Object.keys(p).length, 'answers from before the reset are stored: ' + Object.keys(p).length)
      c.want((await readSettings(c.kv, P)).progressResetAt === T + 10, 'the time of the reset was not kept')
      const summary = await c.kv.get<{ moves?: (number | null)[] }>(summaryKey)
      c.want(!summary || summary.moves?.every((due) => due === null), 'the start page still counts cleared answers')
      if (c.order === 'a-first') {
        c.want(value<{ dropped?: number }>(c.out.b)?.dropped === 2, 'B was not told its two answers were cleared')
      }
    },
  },
  {
    name: 'Reset progress vs answers given after it in a tab still showing the old progress',
    seed: (kv) => seedPractice(kv, { [K(0)]: OLD, [K(1)]: OLD }),
    async open(a, b) {
      const pb = await opened(b)
      return {
        a: () => a.w.reset(a.kv, P, T + 10),
        b: () => b.w.answer(b.kv, P, pb, [said(0, 'right', T + 20), said(2, 'learned', T + 21)], practiceDeck()),
      }
    },
    async check(c) {
      c.want(c.out.a.ok && c.out.b.ok, 'a write failed')
      const p = await readProgress(c.kv, P)
      noOldHistory(c, p)
      if (c.order === 'a-first') {
        c.want(p[K(0)]?.right === 1 && p[K(0)]?.wrong === 0 && p[K(0)]?.stage === 1, 'the answer after the reset was not kept as new history: ' + JSON.stringify(p[K(0)]))
        c.want(p[K(2)] !== undefined, 'a move learned after the reset was lost')
        c.want(p[K(1)] === undefined, 'a move nobody answered since the reset has its old history again')
        c.want(value<{ resetAt?: number }>(c.out.b)?.resetAt === T + 10, 'B was not told about the reset')
      } else {
        // The reset was saved last: it clears what is stored when it is saved.
        c.want(!Object.keys(p).length, 'the reset left answers behind')
      }
    },
  },
  {
    name: 'Answers vs a tab of the released version answering too',
    b: 'released',
    seed: (kv) => seedPractice(kv),
    async open(a, b) {
      const [pa, pb] = await Promise.all([opened(a), opened(b)])
      return {
        a: () => a.w.answer(a.kv, P, pa, [said(1, 'right', T + 1)], practiceDeck()),
        b: () => b.w.answer(b.kv, P, pb, [said(2, 'wrong', T + 2)], practiceDeck()),
      }
    },
    async check(c) {
      const p = await readProgress(c.kv, P)
      c.want(p[K(1)]?.right === 1, 'this version’s answer was lost')
      c.want(same(p[K(0)], OLD), 'an unanswered move changed')
      if (c.order === 'a-first') {
        c.want(c.failed(c.out.b, 'StaleDataError'), 'the released tab saved its whole map over newer answers')
        c.want(!(await c.b.check()), 'the released tab was not told to reload')
      } else {
        c.want(c.out.b.ok && p[K(2)]?.wrong === 1, 'the released tab’s answer was lost')
      }
    },
  },
  {
    name: 'Reset progress in a released tab vs answers here',
    b: 'released',
    seed: (kv) => seedPractice(kv),
    async open(a, b) {
      const pa = await opened(a)
      return {
        a: () => a.w.answer(a.kv, P, pa, [said(1, 'right', T + 20)], practiceDeck()),
        b: () => b.w.reset(b.kv, P, T + 10),
      }
    },
    async check(c) {
      c.want(c.out.a.ok, 'the answer could not be saved')
      const p = await readProgress(c.kv, P)
      if (c.order === 'a-first') {
        c.want(c.failed(c.out.b, 'StaleDataError'), 'the released tab reset without being told to reload first')
        c.want(p[K(1)]?.right === 1 && same(p[K(0)], OLD), 'answers were lost')
      } else {
        c.want(c.out.b.ok, 'the released reset failed')
        noOldHistory(c, p)
        c.want(p[K(1)]?.right === 1, 'the answer given here was lost')
      }
    },
  },
  {
    name: 'Save for new repertoires in two tabs',
    async seed(kv) {
      await savePracticeDefaults(kv, D0)
      return {}
    },
    async open(a, b) {
      const [sa, sb] = await Promise.all([seenDefaults(a), seenDefaults(b)])
      return { a: () => a.w.saveDefaults(a.kv, DA, sa), b: () => b.w.saveDefaults(b.kv, DB, sb) }
    },
    async check(c) {
      const [first, second] = c.order === 'a-first' ? (['a', 'b'] as const) : (['b', 'a'] as const)
      const mine = { a: DA, b: DB }
      c.want(c.out[first].ok, 'the first save failed')
      c.want(c.failed(c.out[second], 'DefaultsChangedError'), 'the second save replaced the other tab’s defaults without asking')
      const stored = await storedDefaults(c.kv)
      c.want(same(stored, { ...mine[first], chapters: null }), 'the stored defaults are not the first tab’s: ' + JSON.stringify(stored))
      // Asked, the person chooses to replace them: from what is stored now, it goes through.
      const out = c.out[second]
      if (!out.ok) {
        const current = (out.error as { current?: unknown }).current
        const tab = c[second]
        await tab.w.saveDefaults(tab.kv, mine[second], { value: current })
        c.want(same(await storedDefaults(c.kv), { ...mine[second], chapters: null }), 'replacing after the question failed')
      }
      c.want(!('progressResetAt' in ((await storedDefaults(c.kv)) ?? {})), 'a reset time leaked into the defaults')
    },
  },
  {
    name: 'Save for new repertoires vs a released tab',
    b: 'released',
    async seed(kv) {
      await savePracticeDefaults(kv, D0)
      return {}
    },
    async open(a, b) {
      const [sa, sb] = await Promise.all([seenDefaults(a), seenDefaults(b)])
      return { a: () => a.w.saveDefaults(a.kv, DA, sa), b: () => b.w.saveDefaults(b.kv, DB, sb) }
    },
    async check(c) {
      const stored = await storedDefaults(c.kv)
      if (c.order === 'a-first') {
        c.want(c.out.a.ok && c.failed(c.out.b, 'StaleDataError'), 'the released tab replaced newer defaults')
        c.want(same(stored, { ...DA, chapters: null }), 'this version’s defaults were lost')
      } else {
        c.want(c.out.b.ok && c.failed(c.out.a, 'DefaultsChangedError'), 'the released tab’s defaults were replaced without asking')
        c.want(same(stored, { ...DB, chapters: null }), 'the released tab’s defaults were lost')
      }
    },
  },
  {
    name: 'Two review pages save the same account’s games',
    async seed(kv, w) {
      serve([site(1)])
      const saved = await w.searchGames(kv, WREN, 'w')
      if (!saved.savedAt) throw new Error('seeding games failed: ' + saved.cacheWarning)
      return {}
    },
    async open(a, b) {
      return {
        a: async () => (serve([site(2), site(1)]), a.w.searchGames(a.kv, WREN, 'w')),
        b: async () => (serve([site(3), site(1)]), b.w.searchGames(b.kv, WREN, 'w')),
      }
    },
    async check(c) {
      const [first, second] = c.order === 'a-first' ? (['a', 'b'] as const) : (['b', 'a'] as const)
      const got = { a: value<{ savedAt?: number; cacheWarning?: string }>(c.out.a), b: value<{ savedAt?: number; cacheWarning?: string }>(c.out.b) }
      c.want(got[first]?.savedAt && !got[first]?.cacheWarning, 'the first save failed')
      c.want(!got[second]?.savedAt && otherTab.test(got[second]?.cacheWarning ?? ''),
        'the second save replaced the other tab’s games, or said nothing: ' + got[second]?.cacheWarning)
      c.want(same(await savedIds(c.kv), first === 'a' ? ids(1, 2) : ids(1, 3)), 'the stored games are not the first save’s')
    },
  },
  {
    name: 'Removing saved games vs a review page loading them',
    async seed(kv, w) {
      serve([site(1)])
      await w.searchGames(kv, WREN, 'w')
      return {}
    },
    async open(a, b) {
      return {
        a: () => a.w.removeGames(a.kv, WREN),
        b: async () => (serve([site(2), site(1)]), b.w.searchGames(b.kv, WREN, 'w')),
      }
    },
    async check(c) {
      c.want(c.out.a.ok, 'removing failed')
      c.want(!(await gameKeys(c.kv)).length, 'removed games are back: ' + (await gameKeys(c.kv)).join(', '))
      if (c.order === 'a-first') {
        c.want(otherTab.test(value<{ cacheWarning?: string }>(c.out.b)?.cacheWarning ?? ''), 'the loading page did not say why nothing was saved')
      }
    },
  },
  {
    name: 'Two Games pages update the same account',
    async seed(kv, w) {
      serve([site(1)])
      await w.syncGames(kv, WREN)
      return {}
    },
    async open(a, b) {
      return {
        a: async () => (serve([site(2), site(1)]), a.w.syncGames(a.kv, WREN)),
        b: async () => (serve([site(3), site(1)]), b.w.syncGames(b.kv, WREN)),
      }
    },
    async check(c) {
      const [first, second] = c.order === 'a-first' ? (['a', 'b'] as const) : (['b', 'a'] as const)
      c.want(c.out[first].ok, 'the first update failed')
      c.want(c.failed(c.out[second], 'SavedGamesChangedError'), 'the second update replaced the other tab’s games without saying so')
      c.want(same(await savedIds(c.kv), first === 'a' ? ids(1, 2) : ids(1, 3)), 'the stored games are not the first update’s')
    },
  },
  {
    name: 'Games page update vs removing the games',
    async seed(kv, w) {
      serve([site(1)])
      await w.syncGames(kv, WREN)
      return {}
    },
    async open(a, b) {
      return { a: () => a.w.removeGames(a.kv, WREN), b: async () => (serve([site(2), site(1)]), b.w.syncGames(b.kv, WREN)) }
    },
    async check(c) {
      c.want(c.out.a.ok, 'removing failed')
      c.want(!(await gameKeys(c.kv)).length, 'removed games are back')
      if (c.order === 'a-first') c.want(c.failed(c.out.b, 'SavedGamesChangedError'), 'the update did not say why nothing was saved')
    },
  },
  {
    name: 'Saved games vs a released tab',
    b: 'released',
    async seed(kv, w) {
      serve([site(1)])
      await w.searchGames(kv, WREN, 'w')
      return {}
    },
    async open(a, b) {
      return {
        a: async () => (serve([site(2), site(1)]), a.w.searchGames(a.kv, WREN, 'w')),
        b: async () => (serve([site(3), site(1)]), b.w.searchGames(b.kv, WREN, 'w')),
      }
    },
    async check(c) {
      if (c.order === 'a-first') {
        c.want(c.failed(c.out.b, 'StaleDataError'), 'the released tab replaced newer saved games')
        c.want(same(await savedIds(c.kv), ids(1, 2)), 'this version’s saved games were lost')
      } else {
        c.want(otherTab.test(value<{ cacheWarning?: string }>(c.out.a)?.cacheWarning ?? ''), 'the released tab’s games were replaced without saying so')
        c.want(same(await savedIds(c.kv), ids(1, 3)), 'the released tab’s saved games were lost')
      }
    },
  },
  {
    name: 'Restore a backup vs answers',
    async seed(kv) {
      await seedPractice(kv)
      return { backup: await makeBackup(kv, null) }
    },
    async open(a, b, seed) {
      const pb = await opened(b)
      return {
        a: () => restoreBackup(a.changes, null, seed.backup!),
        b: () => b.w.answer(b.kv, P, pb, [said(1, 'right', T + 1)], practiceDeck()),
      }
    },
    async check(c) {
      c.want(c.out.a.ok, 'the restore failed')
      if (c.order === 'a-first') c.want(c.failed(c.out.b, 'StaleDataError'), 'answers were saved over a restored backup')
      c.want(same(await readProgress(c.kv, P), { [K(0)]: OLD }), 'the restored progress was changed')
      c.want(!(await c.b.check()), 'the answering tab was not told to reload')
    },
  },
  {
    name: 'Delete all data vs Save for new repertoires',
    async seed(kv) {
      await savePracticeDefaults(kv, D0)
      return {}
    },
    async open(a, b) {
      const sb = await seenDefaults(b)
      return { a: () => deleteAllData(a.changes, null), b: () => b.w.saveDefaults(b.kv, DB, sb) }
    },
    async check(c) {
      c.want(c.out.a.ok, 'deleting failed')
      if (c.order === 'a-first') c.want(c.failed(c.out.b, 'StaleDataError'), 'defaults were saved after deleting')
      const left = (await c.kv.keys()).filter((key) => key !== GENERATION_KEY)
      c.want(!left.length, 'data is left after deleting: ' + left.join(', '))
      c.want(!(await c.b.check()), 'the saving tab was not told to reload')
    },
  },
  {
    name: 'Removed repertoire vs answers',
    seed: (kv) => seedPractice(kv),
    async open(a, b, seed) {
      const pb = await opened(b)
      return {
        a: () => clearSlot(a.kv, 'practice', P, { meta: seed.meta }),
        b: () => b.w.answer(b.kv, P, pb, [said(1, 'right', T + 1)], practiceDeck()),
      }
    },
    async check(c) {
      c.want(c.out.a.ok, 'removing failed')
      const left = (await c.kv.keys()).filter((key) => key.startsWith(slotKey('practice', P, 'meta').replace(/meta$/, '')))
      c.want(!left.length, 'progress of a removed repertoire was left behind: ' + left.join(', '))
      if (c.order === 'a-first') c.want(c.failed(c.out.b, 'RepertoireChangedError'), 'B was not told the repertoire was removed')
    },
  },
]

// ---- failures -------------------------------------------------------------------------------

/** Every save loses to another tab's answer: the writer gives up, and only the other answers stay. */
export async function answersKeepLosing(stores: Stores, w: Writers): Promise<string[]> {
  const problems: string[] = []
  const a = await openTab(stores, w)
  const b = await openTab(stores, w)
  try {
    await seedPractice(a.kv)
    let n = 0
    const busy: KV = {
      ...a.kv,
      get: <T,>(key: string) => a.kv.get<T>(key),
      async put(entries, options) {
        n++
        await b.w.answer(b.kv, P, await readProgress(b.kv, P), [said(2, 'right', T + n)], practiceDeck())
        return a.kv.put(entries, options)
      },
    }
    const view = await readProgress(a.kv, P)
    const out = await settle(() => w.answer(busy, P, view, [said(1, 'wrong', T + 100)], practiceDeck()))
    if (out.ok || errorName(out.error) !== 'ConflictError') problems.push('expected a ConflictError, got ' + (out.ok ? 'success' : errorName(out.error)))
    const p = await readProgress(a.kv, P)
    if (p[K(1)]) problems.push('a refused save was stored')
    if (p[K(2)]?.right !== n) problems.push(`the other tab’s ${n} answers are not all stored: ${p[K(2)]?.right}`)
    if (n !== 5) problems.push(`expected 5 attempts, saw ${n}`)
  } finally {
    a.close()
    b.close()
  }
  return problems
}

/** A save that can't be stored (an answer IndexedDB can't copy) changes nothing, not even the revision. */
export async function answersFailWhole(stores: Stores, w: Writers): Promise<string[]> {
  const problems: string[] = []
  const a = await openTab(stores, w)
  try {
    await seedPractice(a.kv)
    const before = await a.kv.entries()
    const broken = { ...said(1, 'wrong', T + 1), confusedWith: (() => 'x') as unknown as string }
    const out = await settle(() => w.answer(a.kv, P, {}, [broken], practiceDeck()))
    if (out.ok) problems.push('an answer that can’t be stored was accepted')
    if (!same(await a.kv.entries(), before)) problems.push('a failed save changed stored data')
  } finally {
    a.close()
  }
  return problems
}

/** Runs every scenario in both orders, then the failures. Calls `report` for each run. */
export async function runAll(fresh: () => Stores, w: Writers, report: (label: string, problems: string[]) => void) {
  for (const scenario of scenarios) {
    for (const order of ['a-first', 'b-first'] as const) {
      report(`${scenario.name} [${order}]`, await runScenario(scenario, order, fresh(), w))
    }
  }
  report('answers keep losing to another tab', await answersKeepLosing(fresh(), w))
  report('answers that can’t be stored', await answersFailWhole(fresh(), w))
}
