// Open /tests/race.html on the Vite dev server, in a throwaway browser profile only. Two
// connections to a test-only IndexedDB database stand in for two tabs, so the
// compare-and-write runs in a real browser database. Synthetic data only; the test
// databases are deleted at the end. The app's own database is never opened.
//
// Then every two-tab scenario of tests/staleWriters.ts, in both arrival orders, each in a
// database of its own: repertoire writers merge or refuse, a released-version tab is fenced,
// restore and delete fence everyone, and failed writes change nothing. Then the scenarios of
// tests/progressWriters.ts: practice answers, Reset progress, Save for new repertoires and
// saved game lists (with a stand-in for the Lichess API in this page only).

import { AdditionError, applyAddition, planAddition, type AdditionPlan } from '../src/practice/addResponse'
import { guardStorage } from '../src/storage/generation'
import { ConflictError, DB_NAME, openIndexedDb, type KV, type PutOptions } from '../src/storage/kv'
import { DEFAULT_PRACTICE, readSettings, readText, saveFile, saveSettings } from '../src/storage/slots'
import { buildRepertoire } from '../src/repertoire'
import { parsePgn } from '../src/pgn/parse'
import { runAll } from './progressWriters'
import { announcesEdits, failsWhole, keepsLosing, runScenario, scenarios, type Stores } from './staleWriters'
import { currentWriters } from './writers'

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

const STUDY = '[Event "Ruy"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *\n\n[Event "Sicilian"]\n\n1. e4 c5 2. Nf3 d6 3. d4 *\n'
const slot = { color: 'w', id: 'abad1dea00c0ffee' } as const
const name = 'openmoves-race-test-' + crypto.randomUUID()

function keyAfter(moves: string) {
  let p = buildRepertoire(parsePgn(STUDY).games).roots[0].pos
  for (const san of moves.split(' ')) p = p.moves.find((m) => m.san === san)!.pos
  return p.key
}

/** Runs `other` after this tab's last read and just before its write. */
function interleave(kv: KV, other: () => Promise<unknown>) {
  let fired = false
  return { ...kv, async put(entries: Record<string, unknown>, options?: PutOptions) {
    if (!fired && options?.match) {
      fired = true
      await other()
    }
    return kv.put(entries, options)
  } } as KV
}

async function rejects(promise: Promise<unknown>, type: new (...args: never[]) => Error, message: string) {
  try {
    await promise
  } catch (error) {
    check(error instanceof type, message + ': ' + String(error))
    return error as Error
  }
  throw new Error(message + ': no error')
}

const PREFIX = 'openmoves-race-test-'

function drop(db: string) {
  return new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(db)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
    req.onblocked = () => console.info('delete waiting for connections to close')
  })
}

async function run() {
  check(name !== DB_NAME && name.startsWith(PREFIX), 'Refusing to touch the app database')
  // A page reloaded mid-run (for example by a dev-server update) can leave its test database.
  for (const { name: old } of await indexedDB.databases()) {
    if (old?.startsWith(PREFIX)) {
      await drop(old)
      console.info('removed a leftover test database')
    }
  }
  const a = await openIndexedDb(name)
  const b = await openIndexedDb(name)
  check(a.persistent && b.persistent, 'Expected IndexedDB')
  const tabA = await guardStorage(a, { channel: name + '-a', listen: false })
  const tabB = await guardStorage(b, { channel: name + '-b', listen: false })
  const steps: string[] = []

  // 1. Raw compare-and-write between two connections, ordered by transaction creation.
  await a.put({ s: 1 })
  const first = b.put({ s: 9 })
  const second = a.put({ x: 2 }, { match: { s: 1 } })
  await first
  await rejects(second, ConflictError, 'A write planned from old data went through')
  check((await b.get('x')) === undefined && (await b.get('s')) === 9, 'A conflicting write was partly applied')
  const third = a.put({ x: 3 }, { match: { s: 9 } })
  const fourth = b.put({ s: 10 })
  await Promise.all([third, fourth])
  check((await b.get('x')) === 3 && (await a.get('s')) === 10, 'An earlier matching write was refused or lost')
  steps.push('raw: later write refused, earlier write kept')

  // 2. The whole add-response path, with another tab saving settings in the gap.
  await saveFile(tabA.kv, 'practice', slot, 'Mine.pgn', STUDY)
  await saveSettings(tabA.kv, slot, { ...DEFAULT_PRACTICE, chapters: [1], maxMove: null })
  const result = await planAddition(tabA.kv, slot, { before: keyAfter('e4 c5 Nf3'), deviation: 'a6', response: 'c3' })
  check(result.kind === 'plan', 'Expected a plan')
  const plan: AdditionPlan = result.plan
  const racing = interleave(tabA.kv, () => saveSettings(tabB.kv, slot, { ...DEFAULT_PRACTICE, chapters: [1], maxMove: 7 }))
  const error = await rejects(applyAddition(racing, plan), AdditionError, 'The addition overwrote another tab')
  check(error.message === 'This repertoire changed in the meantime. Nothing was changed. Try again.', 'Wrong message: ' + error.message)
  const fresh = await openIndexedDb(name)
  check((await readSettings(fresh, slot)).maxMove === 7, 'The other tab’s settings were lost')
  check((await readText(fresh, 'practice', slot)) === STUDY, 'The repertoire changed after a refused write')
  check(tabA.stale() === null, 'A conflict must not mark the tab stale')
  steps.push('add-response: refused, other tab kept')

  // 3. Planned again, it goes through and keeps both changes.
  const again = await planAddition(tabA.kv, slot, { before: keyAfter('e4 c5 Nf3'), deviation: 'a6', response: 'c3' })
  check(again.kind === 'plan', 'Expected a second plan')
  await applyAddition(tabA.kv, again.plan)
  const text = (await readText(fresh, 'practice', slot))!
  check(text.startsWith(STUDY.trimEnd()) && text.includes('[ChapterName "Added in Review · 2…a6 3.c3"]'), 'Addition missing')
  const settings = await readSettings(fresh, slot)
  check(settings.maxMove === 7 && JSON.stringify(settings.chapters) === '[1,2]', 'Settings not merged: ' + JSON.stringify(settings))
  steps.push('retry: written, both changes kept')
  tabA.close()
  tabB.close()
  console.info('race steps: ' + steps.join('; '))

  // 4. The stale-writer scenarios, each in a fresh database with two connections.
  const problems: string[] = []
  let runs = 0
  const fresh2 = (): Stores => {
    const db = PREFIX + crypto.randomUUID()
    check(db !== DB_NAME, 'Refusing to touch the app database')
    created.push(db)
    return { open: () => openIndexedDb(db), channel: db }
  }
  const report = (label: string, found: string[]) => {
    runs++
    for (const problem of found) problems.push(label + ': ' + problem)
    console.info((found.length ? 'FAIL ' : 'ok   ') + label + (found.length ? ' — ' + found.join(' | ') : ''))
  }
  for (const scenario of scenarios) {
    for (const order of ['a-first', 'b-first'] as const) {
      report(`${scenario.name} [${order}]`, await runScenario(scenario, order, fresh2()))
    }
  }
  report('repeated conflicts', await keepsLosing(fresh2()))
  report('failed write', await failsWhole(fresh2()))
  report('released tabs told to reload', await announcesEdits(fresh2(), (ms) => new Promise((r) => setTimeout(r, ms))))
  const repertoireRuns = runs
  await runAll(fresh2, currentWriters, report)
  const progressRuns = runs - repertoireRuns
  ;(window as unknown as { __metrics: unknown }).__metrics = { scenarioRuns: runs, repertoireRuns, progressRuns, problems }
  check(!problems.length, `${problems.length} problem(s) in ${runs} runs: ${problems.join(' || ')}`)
  console.info(`stale writers: ${repertoireRuns} repertoire runs and ${progressRuns} progress, defaults and games runs, no problems`)
}

const created: string[] = []

async function remove() {
  await drop(name)
  for (const db of created) await drop(db)
  const left = (await indexedDB.databases()).map((d) => d.name)
  check(!left.some((d) => d?.startsWith(PREFIX)), 'Test database was not deleted')
  console.info('test database deleted; databases left: ' + JSON.stringify(left))
}

const output = document.querySelector('#result')!
run().finally(remove).then(
  () => {
    document.title = output.textContent = 'PASS — add-response and stale-writer race tests'
  },
  (error: Error) => {
    document.title = output.textContent = `FAIL — ${error.message}`
    console.error(error)
  },
)
