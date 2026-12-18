// This version's writers for the scenarios in tests/progressWriters.ts: what its pages call.

import { removeAccount, syncAccount } from '../src/practice/accountHistory'
import { guardStorage } from '../src/storage/generation'
import { resetProgress, saveAnswers, savePracticeDefaults } from '../src/storage/slots'
import type { Writers } from './progressWriters'

export const currentWriters: Writers = {
  name: 'this version',
  guard: (raw, options) => guardStorage(raw, options),
  answer: (kv, slot, _opened, answers, deck) => saveAnswers(kv, slot, answers, deck),
  reset: (kv, slot, at) => resetProgress(kv, slot, at),
  saveDefaults: (kv, settings, seen) => savePracticeDefaults(kv, settings, seen),
  syncGames: (kv, query) => syncAccount(kv, query, new AbortController().signal, () => {}),
  removeGames: (kv, query) => removeAccount(kv, query),
}
