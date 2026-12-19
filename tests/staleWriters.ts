// Two tabs saving the same repertoire, both having read it before either saves. Each
// scenario runs in both arrival orders on any store: in memory (tests/staleWriters.test.ts)
// and in real IndexedDB with two connections (tests/race.html). A check lists problems
// rather than throwing, so that both runners can report every one. Synthetic data only.

import { hashText } from '../src/doc'
import { parsePgn } from '../src/pgn/parse'
import { AdditionError, applyAddition, planAddition, type ResponseRequest } from '../src/practice/addResponse'
import { makeBackup, restoreBackup, type Backup } from '../src/storage/backup'
import { guardStorage } from '../src/storage/generation'
import { slotKey, type Slot } from '../src/storage/keys'
import { memoryKV, type KV } from '../src/storage/kv'
import { GENERATION_KEY, LEGACY_STATE_KEY, LEGACY_TEXT_KEY } from '../src/storage/registry'
import { deleteAllData } from '../src/storage/reset'
import {
  clearSlot,
  DEFAULT_PRACTICE,
  migrateLegacy,
  readMeta,
  readPracticeSource,
  readReduceState,
  readSettings,
  readText,
  renameSlot,
  saveFile,
  saveReduceState,
  saveSettings,
  type PracticeReduction,
  type ReduceState,
} from '../src/storage/slots'
import { guardStorage as releasedGuard } from './released/generation'
import { repertoire } from './books'
import { fakeLocal } from './fakeLocal'

export const STUDY =
  '[Event "Openings: Ruy"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *\n\n' +
  '[Event "Openings: Sicilian"]\n\n1. e4 c5 2. Nf3 d6 3. d4 *\n\n' +
  '[Event "Openings: French"]\n\n1. e4 e6 2. d4 d5 *\n'
export const OTHER = '[Event "Other"]\n\n1. d4 d5 2. c4 *\n'
export const P: Slot = { color: 'w', id: 'a1b2c3d4e5f60708' }
export const R: Slot = { color: 'w', id: 'b1b2c3d4e5f60708' }

function positionAfter(moves: string, text = STUDY) {
  let p = repertoire(text).roots[0].pos
  for (const san of moves.split(' ')) p = p.moves.find((m) => m.san === san)!.pos
  return p
}

function nodeAfter(moves: string, text = STUDY) {
  const sans = moves.split(' ')
  const last = sans.pop()!
  const p = sans.length ? positionAfter(sans.join(' '), text) : repertoire(text).roots[0].pos
  return p.moves.find((m) => m.san === last)!.id
}

const HASH = hashText(STUDY)
export const SICILIAN: ResponseRequest = { before: positionAfter('e4 c5 Nf3').key, deviation: 'a6', response: 'c3' }
const RUY_A6 = nodeAfter('e4 e5 Nf3 Nc6 Bb5 a6')
const SICILIAN_D4 = nodeAfter('e4 c5 Nf3 d6 d4')
const REVIEWED = positionAfter('e4 c5').id
const FRENCH_E6 = nodeAfter('e4 e6')
/** The playable PGN of a Reduce save that switched the French off. */
const TWO = STUDY.slice(0, STUDY.indexOf('[Event "Openings: French"]')).trimEnd() + '\n'

export function review(text: string, disabled: number[] = [], reviewed: number[] = []): ReduceState {
  return {
    format: 2, hash: hashText(text), nodeCount: repertoire(text).nodes.length, filter: 'all', order: 'depth',
    currentId: null, atEnd: false, disabled, reviewed, savedAt: 1,
    summary: { reviewed: reviewed.length, branches: 3, lines: 3, originalLines: 3 },
  }
}

const reduction = (text: string, chapters: number[] | null): PracticeReduction =>
  ({ original: { text, chapters }, state: review(text) })

/** localStorage as versions before the White/Black slots left it: one file and its review. */
const legacyStorage = (text: string, state: ReduceState) =>
  fakeLocal({ [LEGACY_TEXT_KEY]: text, [LEGACY_STATE_KEY]: JSON.stringify({ ...state, fileName: 'Old.pgn', color: 'w' }) })

// ---- tabs ---------------------------------------------------------------------------------

export interface TabGuard {
  kv: KV
  changes: KV
  stale(): { reason: string } | null
  check(): Promise<boolean>
  close(): void
}

export interface Stores {
  /** A connection to the shared store, as a new tab would open it. */
  open(): Promise<KV>
  /** A unique BroadcastChannel name, so that runs don't hear each other. */
  channel: string
}

/** A store in memory, with connections that don't hear those of another one. */
export function memoryStores(): Stores {
  const raw = memoryKV(true)
  return { open: async () => raw, channel: crypto.randomUUID() }
}

export type Version = 'current' | 'released'

export async function openTab(stores: Stores, version: Version = 'current', listen = false): Promise<TabGuard> {
  const raw = await stores.open()
  const options = { channel: stores.channel, listen }
  return version === 'current' ? guardStorage(raw, options) : releasedGuard(raw, options)
}

/** A tab's store where `before` runs ahead of each of its writes. */
export const beforeWrites = (kv: KV, before: () => Promise<unknown>): KV => ({
  ...kv,
  async put(entries, options) {
    await before()
    return kv.put(entries, options)
  },
})

/** The tab's first write waits until `before` has finished: it read first and writes last. */
function holdFirstWrite<T extends TabGuard>(tab: T, before: () => Promise<unknown>): T {
  let fired = false
  const once = async () => {
    if (fired) return
    fired = true
    await before()
  }
  return { ...tab, kv: beforeWrites(tab.kv, once), changes: beforeWrites(tab.changes, once) }
}

export type Outcome = { ok: true; value: unknown } | { ok: false; error: unknown }
export type Order = 'a-first' | 'b-first'

export const settle = (write: () => Promise<unknown>): Promise<Outcome> =>
  write().then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }))

export function errorName(error: unknown): string {
  if (error instanceof AdditionError) return 'AdditionError'
  return error instanceof Error ? error.name : String(error)
}

export interface Context<T extends TabGuard = TabGuard> {
  /** Reads what is stored now. */
  kv: KV
  a: T
  b: T
  order: Order
  out: { a: Outcome; b: Outcome }
  /** What was stored before either tab saved. */
  seed: Seed
  want(ok: unknown, problem: string): void
  failed(o: Outcome, name: string): boolean
}

export interface Seed {
  meta?: unknown
  backup?: Backup
  legacy?: ReturnType<typeof legacyStorage>
}

export interface Scenario<T extends TabGuard = TabGuard> {
  name: string
  /** Tab B's version. */
  b?: Version
  seed(kv: KV): Promise<Seed>
  /** What each tab reads (and plans) before either saves. Returns their writes. */
  open(a: T, b: T, seed: Seed): Promise<{ a: () => Promise<unknown>; b: () => Promise<unknown> }>
  check(c: Context<T>): Promise<void>
}

/** Every scenario in both orders, each with a name for the run. */
export const inBothOrders = <T extends TabGuard>(scenarios: Scenario<T>[]) => scenarios.flatMap((scenario) => [
  [scenario.name + ' (A saves first)', scenario, 'a-first'] as const,
  [scenario.name + ' (B saves first)', scenario, 'b-first'] as const,
])

/**
 * Runs one scenario in one order, with the tabs `open` returns. A write may be refused with one of
 * the `expected` errors only. Resolves to the problems found.
 */
export async function runTabs<T extends TabGuard>(
  scenario: Scenario<T>, order: Order, open: (version?: Version) => Promise<T>, expected: RegExp,
): Promise<string[]> {
  const problems: string[] = []
  const a = await open()
  let b: T | null = null
  try {
    const seed = await scenario.seed(a.kv)
    // B opens after the data was saved, like a tab opened later.
    b = await open(scenario.b)
    let first: (() => Promise<unknown>) | null = null
    const out: Partial<Record<'a' | 'b', Outcome>> = {}
    const held = order === 'a-first' ? 'b' : 'a'
    const lead = held === 'a' ? 'b' : 'a'
    const release = async () => {
      out[lead] = await settle(first!)
    }
    const writes = await scenario.open(
      held === 'a' ? holdFirstWrite(a, release) : a, held === 'b' ? holdFirstWrite(b, release) : b, seed)
    first = writes[lead]
    out[held] = await settle(writes[held])
    if (!out[lead]) problems.push(`${held.toUpperCase()} never wrote, so the order wasn't tested`)
    for (const tab of ['a', 'b'] as const) {
      const o = out[tab]
      if (o && !o.ok && !expected.test(errorName(o.error))) {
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
  }
  return problems
}

/** Runs one of the scenarios below on a fresh store. */
export const runScenario = (scenario: Scenario, order: Order, stores: Stores) =>
  runTabs(scenario, order, (version) => openTab(stores, version), /^(AdditionError|RepertoireChangedError|StaleDataError)$/)

// ---- reading and writing ------------------------------------------------------------------

async function settingsTab(kv: KV, slot = P) {
  const [base, meta, text] = await Promise.all([readSettings(kv, slot), readMeta(kv, 'practice', slot), readText(kv, 'practice', slot)])
  return { base, hash: meta!.hash, chapters: parsePgn(text!).games.length }
}

async function addition(kv: KV) {
  const planned = await planAddition(kv, P, SICILIAN)
  if (planned.kind !== 'plan') throw new Error('No plan: ' + planned.message)
  return () => applyAddition(kv, planned.plan)
}

/** Another try after a refusal, from what is stored now: the change isn't lost. */
async function addAgain(c: Context) {
  const again = await settle(await addition(c.kv))
  c.want(again.ok, 'Adding the response again failed: ' + (!again.ok && (again.error as Error).message))
}

const games = async (kv: KV, slot = P) => parsePgn((await readText(kv, 'practice', slot)) ?? '').games.length
const chapters = async (kv: KV, slot = P) => (await readSettings(kv, slot)).chapters
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

async function seedPractice(kv: KV, selected: number[] | null = [0, 1, 2], withSource = false): Promise<Seed> {
  await saveFile(kv, 'practice', P, 'Mine.pgn', STUDY, undefined, withSource ? reduction(STUDY, [0, 1, 2]) : undefined)
  await saveSettings(kv, P, { ...DEFAULT_PRACTICE, chapters: selected })
  return { meta: await kv.get(slotKey('practice', P, 'meta')) }
}

async function seedReduce(kv: KV): Promise<Seed> {
  await saveFile(kv, 'reduce', R, 'Mine.pgn', STUDY)
  await saveReduceState(kv, R, review(STUDY))
  return {}
}

// ---- the scenarios ------------------------------------------------------------------------

export const scenarios: Scenario[] = [
  {
    name: 'Practice chapter list vs an added response',
    seed: (kv) => seedPractice(kv),
    async open(a, b) {
      const add = await addition(a.kv)
      const view = await settingsTab(b.kv)
      return { a: add, b: () => saveSettings(b.kv, P, { ...view.base, chapters: [1, 2] }, view) }
    },
    async check(c) {
      if (c.order === 'a-first') {
        c.want(c.out.a.ok, 'the addition failed')
        c.want(c.failed(c.out.b, 'RepertoireChangedError'), 'the stale chapter list was not refused')
        c.want(same(await chapters(c.kv), [0, 1, 2, 3]), 'the added chapter was dropped from the selection')
      } else {
        c.want(c.out.b.ok, 'the chapter list failed')
        c.want(c.failed(c.out.a, 'AdditionError'), 'the addition was not refused after the chapter change')
        c.want(same(await chapters(c.kv), [1, 2]) && (await games(c.kv)) === 3, 'the chapter list was not kept as saved')
        await addAgain(c)
        c.want(same(await chapters(c.kv), [1, 2, 3]), 'the retry lost the chapter list or the new chapter')
      }
      c.want((await games(c.kv)) === 4, 'the stored PGN does not have the added chapter')
    },
  },
  {
    name: 'Practice setting vs an added response',
    seed: (kv) => seedPractice(kv),
    async open(a, b) {
      const add = await addition(a.kv)
      const view = await settingsTab(b.kv)
      return { a: add, b: () => saveSettings(b.kv, P, { ...view.base, sound: false }, view) }
    },
    async check(c) {
      c.want(c.out.b.ok, 'the setting was not saved')
      if (c.order === 'b-first') {
        c.want(c.failed(c.out.a, 'AdditionError'), 'the addition was written over newer settings')
        await addAgain(c)
      } else c.want(c.out.a.ok, 'the addition failed')
      const stored = await readSettings(c.kv, P)
      c.want(stored.sound === false, 'the setting was lost')
      c.want(same(stored.chapters, [0, 1, 2, 3]), 'the added chapter was dropped from the selection')
      c.want((await games(c.kv)) === 4, 'the stored PGN does not have the added chapter')
    },
  },
  {
    name: 'Two Practice tabs change the chapter list',
    seed: (kv) => seedPractice(kv, [0, 1]),
    async open(a, b) {
      const [one, two] = await Promise.all([settingsTab(a.kv), settingsTab(b.kv)])
      return {
        a: () => saveSettings(a.kv, P, { ...one.base, chapters: [0, 1, 2] }, one),
        b: () => saveSettings(b.kv, P, { ...two.base, chapters: [1] }, two),
      }
    },
    async check(c) {
      c.want(c.out.a.ok && c.out.b.ok, 'a chapter change was refused')
      c.want(same(await chapters(c.kv), [1, 2]), 'chapter changes were not merged: ' + JSON.stringify(await chapters(c.kv)))
    },
  },
  {
    name: 'Reduce save to the practice copy vs an added response',
    seed: (kv) => seedPractice(kv, [0, 1, 2], true),
    async open(a, b) {
      const add = await addition(a.kv)
      const saved: PracticeReduction = { original: { text: STUDY, chapters: [0, 1] }, state: review(STUDY, [FRENCH_E6]) }
      return { a: add, b: () => saveFile(b.kv, 'practice', P, 'Mine.pgn', TWO, undefined, saved, HASH) }
    },
    async check(c) {
      if (c.order === 'a-first') {
        c.want(c.out.a.ok, 'the addition failed')
        c.want(c.failed(c.out.b, 'RepertoireChangedError'), 'the stale Reduce save was not refused')
        c.want((await games(c.kv)) === 4, 'the playable PGN lost the added chapter')
      } else {
        c.want(c.out.b.ok, 'the Reduce save failed')
        c.want(c.failed(c.out.a, 'AdditionError'), 'the addition was written over the Reduce save')
        c.want((await readText(c.kv, 'practice', P)) === TWO, 'the Reduce save is missing')
        await addAgain(c)
        c.want((await games(c.kv)) === 3, 'the Reduce save or the added chapter is missing from the playable PGN')
        c.want(same((await readReduceState(c.kv, P, 'practice'))?.disabled.length, 1), 'the Reduce switches were lost')
      }
      const source = await readPracticeSource(c.kv, P)
      c.want(parsePgn(source?.text ?? '').games.length === 4, 'the saved source lost the added chapter')
    },
  },
  {
    name: 'Replace (import) vs an added response',
    seed: (kv) => seedPractice(kv),
    async open(a, b) {
      return { a: await addition(a.kv), b: () => saveFile(b.kv, 'practice', P, 'Other.pgn', OTHER, undefined, undefined, HASH) }
    },
    async check(c) {
      const text = await readText(c.kv, 'practice', P)
      if (c.order === 'a-first') {
        c.want(c.failed(c.out.b, 'RepertoireChangedError'), 'the replace confirmed before the addition was not refused')
        c.want((await games(c.kv)) === 4, 'the added response was replaced')
      } else {
        c.want(c.failed(c.out.a, 'AdditionError'), 'the addition went into the replaced file')
        c.want(text === OTHER, 'the replacement is missing')
      }
    },
  },
  {
    name: 'Rename vs an added response',
    seed: (kv) => seedPractice(kv),
    async open(a, b) {
      return { a: await addition(a.kv), b: () => renameSlot(b.kv, 'practice', P, 'Renamed') }
    },
    async check(c) {
      c.want(c.out.b.ok, 'the rename failed')
      if (!c.out.a.ok) {
        c.want(c.order === 'b-first' && c.failed(c.out.a, 'AdditionError'), 'the addition failed unexpectedly')
        await addAgain(c)
      }
      const meta = await readMeta(c.kv, 'practice', P)
      const text = await readText(c.kv, 'practice', P)
      c.want(meta?.fileName === 'Renamed', 'the new name was lost')
      c.want(meta?.hash === hashText(text ?? ''), 'the name was saved with an old hash')
      c.want((await games(c.kv)) === 4, 'the added chapter was lost')
    },
  },
  {
    name: 'Remove vs an added response',
    seed: (kv) => seedPractice(kv),
    async open(a, b, seed) {
      return { a: await addition(a.kv), b: () => clearSlot(b.kv, 'practice', P, { meta: seed.meta }) }
    },
    async check(c) {
      const keys = (await c.kv.keys()).filter((key) => key.startsWith('practice/white/' + P.id + '/'))
      if (c.order === 'a-first') {
        c.want(c.failed(c.out.b, 'RepertoireChangedError'), 'a repertoire changed after the confirmation was removed')
        c.want((await games(c.kv)) === 4, 'the added response is gone')
      } else {
        c.want(c.out.b.ok, 'the removal failed')
        c.want(c.failed(c.out.a, 'AdditionError'), 'the addition was written after the removal')
        c.want(!keys.length, 'a removed repertoire came back: ' + keys.join(', '))
      }
    },
  },
  {
    name: 'Two Reduce tabs switch different moves',
    seed: seedReduce,
    async open(a, b) {
      const [one, two] = await Promise.all([readReduceState(a.kv, R), readReduceState(b.kv, R)])
      return {
        a: () => saveReduceState(a.kv, R, review(STUDY, [RUY_A6]), one!),
        b: () => saveReduceState(b.kv, R, review(STUDY, [SICILIAN_D4], [REVIEWED]), two!),
      }
    },
    async check(c) {
      c.want(c.out.a.ok && c.out.b.ok, 'a Reduce save was refused')
      const stored = await readReduceState(c.kv, R)
      c.want(same(stored?.disabled, [RUY_A6, SICILIAN_D4].sort((x, y) => x - y)), 'switches were lost: ' + JSON.stringify(stored?.disabled))
      c.want(same(stored?.reviewed, [REVIEWED]), 'reviewed positions were lost')
      const second = c.order === 'a-first' ? c.out.b : c.out.a
      c.want(second.ok && (second.value as { merged: boolean }).merged, 'the later save did not report the merge')
    },
  },
  {
    name: 'Reduce autosave vs a replaced file',
    seed: seedReduce,
    async open(a, b) {
      const base = await readReduceState(a.kv, R)
      return {
        a: () => saveReduceState(a.kv, R, review(STUDY, [RUY_A6]), base!),
        b: () => saveFile(b.kv, 'reduce', R, 'New.pgn', OTHER, undefined, undefined, HASH),
      }
    },
    async check(c) {
      c.want(c.out.b.ok, 'the confirmed replace failed')
      c.want((await readText(c.kv, 'reduce', R)) === OTHER, 'the replacement is missing')
      if (c.order === 'b-first') c.want(c.failed(c.out.a, 'RepertoireChangedError'), 'an old review was saved for the new file')
      c.want((await readReduceState(c.kv, R)) === null, 'the new file has a review of the old one')
    },
  },
  {
    // Every tab moves old data when it starts. Here the file was moved and the review
    // wasn't yet, as when two tabs start together; the other tab saves a review meanwhile.
    name: 'Moving old saved data vs a review saved in another tab',
    async seed(kv) {
      await saveFile(kv, 'reduce', 'w', 'Old.pgn', STUDY)
      return { legacy: legacyStorage(STUDY, review(STUDY, [RUY_A6])) }
    },
    async open(a, b, seed) {
      return {
        a: () => migrateLegacy(a.kv, seed.legacy!),
        b: () => saveReduceState(b.kv, 'w', review(STUDY, [SICILIAN_D4]), review(STUDY)),
      }
    },
    async check(c) {
      const stored = await readReduceState(c.kv, 'w')
      const left = c.seed.legacy!.map.size
      c.want(c.out.b.ok, 'the review was not saved')
      if (c.order === 'a-first') {
        c.want(c.out.a.ok && c.out.a.value === 'w', 'the old data was not moved')
        c.want(same(stored?.disabled, [RUY_A6, SICILIAN_D4].sort((x, y) => x - y)), 'switches were lost: ' + JSON.stringify(stored?.disabled))
        c.want(left === 0, 'the old copy was kept after it was moved')
      } else {
        c.want(c.out.a.ok && c.out.a.value === null, 'the old data was moved over the newer review')
        c.want(same(stored?.disabled, [SICILIAN_D4]), 'the newer review was replaced: ' + JSON.stringify(stored?.disabled))
        c.want(left === 2, 'the old copy was removed although it was not moved')
      }
      c.want((await readText(c.kv, 'reduce', 'w')) === STUDY, 'the moved file changed')
    },
  },
  {
    name: 'A tab of the released version vs an added response',
    b: 'released',
    seed: (kv) => seedPractice(kv),
    async open(a, b) {
      const add = await addition(a.kv)
      const base = await readSettings(b.kv, P)
      // What the released saveSettings does: write the whole object it holds.
      return { a: add, b: () => b.kv.put({ [slotKey('practice', P, 'settings')]: { ...base, chapters: [1, 2] } }) }
    },
    async check(c) {
      if (c.order === 'a-first') {
        c.want(c.out.a.ok, 'the addition failed')
        c.want(c.failed(c.out.b, 'StaleDataError'), 'the released tab wrote over the addition')
        c.want(c.b.stale() !== null, 'the released tab was not told to reload')
        c.want(same(await chapters(c.kv), [0, 1, 2, 3]), 'the added chapter was dropped from the selection')
      } else {
        c.want(c.out.b.ok, 'the released tab could not save before any change')
        c.want(c.failed(c.out.a, 'AdditionError'), 'the addition was written over the released tab’s save')
        await addAgain(c)
        c.want(same(await chapters(c.kv), [1, 2, 3]), 'the released tab’s chapter list was lost')
      }
      c.want((await games(c.kv)) === 4, 'the stored PGN does not have the added chapter')
      c.want(c.a.stale() === null, 'this version’s tab became stale')
    },
  },
  {
    name: 'Restore a backup vs a chapter change',
    async seed(kv) {
      const seed = await seedPractice(kv, [0, 1])
      return { ...seed, backup: await makeBackup(kv, null) }
    },
    async open(a, b, seed) {
      const view = await settingsTab(b.kv)
      return {
        a: () => restoreBackup(a.changes, null, seed.backup!),
        b: () => saveSettings(b.kv, P, { ...view.base, chapters: [0, 1, 2] }, view),
      }
    },
    async check(c) {
      c.want(c.out.a.ok, 'the restore failed')
      if (c.order === 'a-first') c.want(c.failed(c.out.b, 'StaleDataError'), 'a tab saved over a restored backup')
      c.want(same(await chapters(c.kv), [0, 1]), 'the restored settings were changed')
      c.want(!(await c.b.check()), 'the other tab was not told to reload')
    },
  },
  {
    name: 'Delete all data vs an added response',
    seed: (kv) => seedPractice(kv),
    async open(a, b) {
      return { a: () => deleteAllData(a.changes, null), b: await addition(b.kv) }
    },
    async check(c) {
      c.want(c.out.a.ok, 'deleting failed')
      if (c.order === 'a-first') c.want(c.failed(c.out.b, 'StaleDataError'), 'an addition was saved after deleting')
      const left = (await c.kv.keys()).filter((key) => key !== GENERATION_KEY)
      c.want(!left.length, 'data is left after deleting: ' + left.join(', '))
      c.want(!(await c.b.check()), 'the adding tab was not told to reload')
    },
  },
]

// ---- failures -----------------------------------------------------------------------------

/** Every write by `kv` comes second to another one: the writer gives up and changes nothing. */
export async function keepsLosing(stores: Stores): Promise<string[]> {
  const problems: string[] = []
  const a = await openTab(stores)
  const b = await openTab(stores)
  try {
    await seedPractice(a.kv, [0, 1])
    let n = 0
    const busy = beforeWrites(a.kv, () =>
      b.kv.put({ [slotKey('practice', P, 'settings')]: { ...DEFAULT_PRACTICE, chapters: [0, 1], volume: ++n } }))
    const view = await settingsTab(a.kv)
    const out = await settle(() => saveSettings(busy, P, { ...view.base, chapters: [0, 1, 2] }, view))
    if (out.ok || errorName(out.error) !== 'ConflictError') problems.push('expected a ConflictError, got ' + (out.ok ? 'success' : errorName(out.error)))
    const stored = await readSettings(a.kv, P)
    if (!same(stored.chapters, [0, 1]) || stored.volume !== n) problems.push('a refused write changed the settings')
    if (n !== 5) problems.push(`expected 5 attempts, saw ${n}`)
  } finally {
    a.close()
    b.close()
  }
  return problems
}

/** A write that can't be stored (here: a value IndexedDB can't copy) changes nothing at all,
 * including the revision that fences released tabs. */
export async function failsWhole(stores: Stores): Promise<string[]> {
  const problems: string[] = []
  const a = await openTab(stores)
  try {
    await seedPractice(a.kv, [0, 1])
    const before = await a.kv.entries()
    const view = await settingsTab(a.kv)
    const broken = { ...view.base, chapters: [0, 1, 2], volume: (() => 1) as unknown as number }
    const out = await settle(() => saveSettings(a.kv, P, broken, view))
    if (out.ok) problems.push('a value that can’t be stored was accepted')
    if (!same(await a.kv.entries(), before)) problems.push('a failed write changed stored data')
  } finally {
    a.close()
  }
  return problems
}

/** Released tabs hear about a repertoire change right away; tabs of this version don't
 * mistake it for a restore. */
export async function announcesEdits(stores: Stores, wait: (ms: number) => Promise<void>): Promise<string[]> {
  const problems: string[] = []
  const a = await openTab(stores, 'current', true)
  await seedPractice(a.kv)
  const old = await openTab(stores, 'released', true)
  const current = await openTab(stores, 'current', true)
  try {
    if (old.stale() || current.stale()) problems.push('a tab was stale before any change')
    await renameSlot(a.kv, 'practice', P, 'Renamed')
    for (let i = 0; i < 50 && !old.stale(); i++) await wait(20)
    if (old.stale()?.reason !== 'changed') problems.push('the released tab was not told to reload')
    if (current.stale()) problems.push('a tab of this version was told to reload after an ordinary change')
    if (!(await current.check())) problems.push('a tab of this version is out of date after an ordinary change')
    if (await old.check()) problems.push('the released tab still counts as current')
  } finally {
    a.close()
    old.close()
    current.close()
  }
  return problems
}
