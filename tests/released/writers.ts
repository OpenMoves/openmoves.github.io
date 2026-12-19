// What a tab of the released version (7f3364c) writes for practice answers, Reset progress,
// Save for new repertoires and saved game lists: whole values, without checking what is stored.
// Taken from its src/practice/PracticeScreen.tsx (answers are applied to the progress the page
// read when it opened, then the whole map is saved), src/storage/slots.ts (saveProgress,
// resetProgress, savePracticeDefaults), src/practice/gameHistory.ts (HistoryWriter.save,
// removeHistory) and src/practice/accountHistory.ts (syncAccount's save, removeAccount).
// The writes go through the released guard in tests/released/generation.ts.

import type { Color } from '../../src/pgn/types'
import { historyEntries, historyKey, type HistoryGame, type HistoryInfo } from '../../src/practice/gameHistory'
import type { GameQuery } from '../../src/practice/gameSources'
import { answer, summarize, type Answer, type Outcome, type Progress } from '../../src/practice/srs'
import { PRACTICE_DEFAULTS_KEY, slotKey, type Slot } from '../../src/storage/keys'
import type { KV } from '../../src/storage/kv'
import type { PracticeSettings } from '../../src/storage/slots'
import type { Exercise } from '../../src/practice/deck'

/** The released PracticeScreen: each answer updates the map it opened with; the map is saved whole. */
export async function saveAnswersWhole(kv: KV, slot: Slot, opened: Progress, answers: readonly Answer[], deck: Exercise[]) {
  let progress = opened
  for (const a of answers) {
    progress = { ...progress, [a.card]: answer(progress[a.card], a.outcome as Outcome, a.at, a.confusedWith, { reviewPace: a.reviewPace }) }
  }
  await kv.put({
    [slotKey('practice', slot, 'progress')]: progress,
    [slotKey('practice', slot, 'summary')]: summarize(deck, progress, Date.now()),
  })
  return progress
}

export async function resetProgressWhole(kv: KV, slot: Slot) {
  await kv.put({ [slotKey('practice', slot, 'progress')]: undefined, [slotKey('practice', slot, 'summary')]: undefined })
}

export async function saveDefaultsWhole(kv: KV, settings: PracticeSettings) {
  await kv.put({ [PRACTICE_DEFAULTS_KEY]: { ...settings, chapters: null } })
}

/** HistoryWriter.save: the games it loaded (saved ones included) replace the stored list. */
export async function saveGamesWhole(kv: KV, query: GameQuery, color: Color, recent: boolean, games: HistoryGame[]) {
  const info: HistoryInfo = { query, count: games.length, savedAt: Date.now(), limited: false }
  await kv.put(historyEntries(historyKey(query, color, recent), info, games))
}

export async function removeGamesWhole(kv: KV, query: GameQuery) {
  const entries: Record<string, undefined> = {}
  for (const color of ['w', 'b'] as const) {
    for (const all of [true, false]) {
      const key = historyKey(query, color, all)
      entries[key] = entries[key + '/games'] = undefined
    }
  }
  await kv.put(entries)
}
