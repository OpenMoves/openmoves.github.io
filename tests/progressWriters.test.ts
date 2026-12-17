// Practice answers, Reset progress, Save for new repertoires and saved game lists against
// another tab that saved first, in both orders. The same scenarios run in real IndexedDB in
// tests/race.html. Synthetic data only.

import { describe, expect, it } from 'vitest'
import { answer, applyAnswers, type Answer, type MoveCard } from '../src/practice/srs'
import { guardStorage } from '../src/storage/generation'
import { memoryKV } from '../src/storage/kv'
import { GENERATION_KEY } from '../src/storage/registry'
import {
  DEFAULT_PRACTICE, readSavedPracticeDefaults, readSettings, resetProgress, saveFile, savePracticeDefaults, saveSettings,
} from '../src/storage/slots'
import { answersFailWhole, answersKeepLosing, runScenario, scenarios } from './progressWriters'
import { guardStorage as releasedGuard } from './released/generation'
import { P, STUDY, type Stores } from './staleWriters'
import { currentWriters } from './writers'

let run = 0
function memoryStores(): Stores {
  const raw = memoryKV(true)
  return { open: async () => raw, channel: 'openmoves-progress-test-' + run++ }
}

describe('two tabs saving progress, defaults and games, in both orders', () => {
  for (const scenario of scenarios) {
    for (const order of ['a-first', 'b-first'] as const) {
      it(`${scenario.name} (${order === 'a-first' ? 'A' : 'B'} saves first)`, async () => {
        expect(await runScenario(scenario, order, memoryStores(), currentWriters)).toEqual([])
      })
    }
  }
  it('gives up after repeated conflicts, keeping the other tab’s answers', async () => {
    expect(await answersKeepLosing(memoryStores(), currentWriters)).toEqual([])
  })
  it('writes nothing, not even the revision, when the save itself fails', async () => {
    expect(await answersFailWhole(memoryStores(), currentWriters)).toEqual([])
  })
})

const T = 1_000_000
const card = (over: Partial<MoveCard> = {}): MoveCard => ({ stage: 2, due: T + 100, right: 4, wrong: 1, last: T - 50, ...over })
const said = (outcome: Answer['outcome'], at: number, key = 'k'): Answer => ({ card: key, outcome, at })

describe('applying answers to stored progress', () => {
  it('applies them in order like answering here, and leaves other moves alone', () => {
    const other = card({ stage: 4 })
    const { progress, dropped } = applyAnswers({ other }, [said('learned', T), said('right', T + 10)])
    expect(dropped).toBe(0)
    expect(progress.other).toBe(other)
    // Learned, then recalled once it was due: the first rung, as in the trainer.
    expect(progress.k).toEqual(answer(answer(undefined, 'learned', T), 'right', T + 10))
    expect(progress.k).toMatchObject({ stage: 1, right: 1, wrong: 0, last: T + 10 })
  })

  it('counts an answer older than the stored one without changing its schedule', () => {
    const newer = card({ stage: 3, last: T + 500, due: T + 9_000 })
    const { progress } = applyAnswers({ k: newer }, [said('wrong', T + 100), said('right', T + 200), said('learned', T + 300)])
    expect(progress.k).toEqual({ ...newer, right: newer.right + 1, wrong: newer.wrong + 1 })
  })

  it('drops answers given at or before a reset, and keeps later ones as new history', () => {
    const { progress, dropped } = applyAnswers({}, [said('right', T), said('wrong', T + 5), said('right', T + 6, 'j')], T + 5)
    expect(dropped).toBe(2)
    expect(progress.k).toBeUndefined()
    expect(progress.j).toMatchObject({ stage: 1, right: 1, wrong: 0 })
  })
})

describe('the reset time', () => {
  it('stays with the settings through settings saves, file updates and saved defaults', async () => {
    const kv = memoryKV(true)
    await saveFile(kv, 'practice', P, 'Mine.pgn', STUDY)
    const at = await resetProgress(kv, P, 5_000)
    expect(at).toBe(5_000)
    // An earlier reset saved later never moves it back.
    expect(await resetProgress(kv, P, 4_000)).toBe(5_000)
    const opened = await readSettings(kv, P)
    // A page's own settings (even without the field, as after "Restore original settings") don't touch it.
    const { progressResetAt: _, ...plain } = { ...opened, maxMove: 4 }
    await saveSettings(kv, P, plain, { base: opened, hash: (await saveFile(kv, 'practice', P, 'Mine.pgn', STUDY)).hash, chapters: 3 })
    expect((await readSettings(kv, P)).progressResetAt).toBe(5_000)
    await saveSettings(kv, P, { ...DEFAULT_PRACTICE })
    expect((await readSettings(kv, P)).progressResetAt).toBe(5_000)
    await saveFile(kv, 'practice', P, 'Mine.pgn', STUDY + '\n[Event "More"]\n\n1. d4 *\n')
    expect((await readSettings(kv, P)).progressResetAt).toBe(5_000)
    await savePracticeDefaults(kv, await readSettings(kv, P))
    const defaults = await kv.get<object>('practice/defaults')
    expect(defaults && 'progressResetAt' in defaults).toBe(false)
    expect(await readSavedPracticeDefaults(kv)).not.toHaveProperty('progressResetAt')
  })

  it('is refused for a removed repertoire, without leaving keys behind', async () => {
    const kv = memoryKV(true)
    await expect(resetProgress(kv, P, 1)).rejects.toThrow(/removed in another tab/)
    expect(await kv.keys()).toEqual([])
  })
})

describe('tabs of the released version and practice progress', () => {
  it('are told to reload as soon as answers are saved here', async () => {
    const raw = memoryKV(true)
    const current = await guardStorage(raw, { listen: false })
    await saveFile(current.kv, 'practice', P, 'Mine.pgn', STUDY)
    const old = await releasedGuard(raw, { listen: false })
    const before = await raw.get(GENERATION_KEY)
    await currentWriters.answer(current.kv, P, {}, [{ card: 'x|e4', outcome: 'right', at: Date.now() }], { hash: '', deck: [] })
    expect(await raw.get(GENERATION_KEY)).not.toBe(before)
    expect(await old.check()).toBe(false)
    current.close()
    old.close()
  })
})
