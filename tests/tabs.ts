// Open /tests/tabs.html on the Vite dev server, in a throwaway browser profile only. The app
// runs on a test-only IndexedDB database (its open request is redirected before any app
// module loads); a second connection to it stands in for another tab. What each screen does
// when that tab saved first: Reduce shows the other tab's switches and keeps its own, Practice
// refuses a chapter choice for a changed file and says so, and updating a practice copy from
// Reduce names the responses it would remove. Synthetic data; the database is deleted after.

import type { Guard } from '../src/storage/generation'
import type { KV } from '../src/storage/kv'
import { P, SICILIAN, STUDY } from './staleWriters'

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

async function waitFor<T>(test: () => T | Promise<T>, message: string, ms = 8000): Promise<NonNullable<T>> {
  const deadline = performance.now() + ms
  for (;;) {
    const value = await test()
    if (value) return value as NonNullable<T>
    check(performance.now() < deadline, message)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

function button(label: string, scope: ParentNode = document) {
  const found = Array.from(scope.querySelectorAll('button')).find((b) => b.textContent?.trim() === label)
  check(found instanceof HTMLButtonElement, `Missing button ${label}`)
  return found
}

/** Lets an outside driver take a screenshot. Without one, carries on at once. */
async function snap(name: string) {
  const w = window as unknown as { __driver?: boolean; __snap?: string | null }
  if (!w.__driver) return
  w.__snap = name
  await waitFor(() => w.__snap === null, 'Screenshot ' + name + ' timed out', 20000)
}

const PREFIX = 'openmoves-tabs-test-'
const TEST_DB = PREFIX + crypto.randomUUID()
const factory = window.indexedDB
const metrics: Record<string, unknown> = {}
;(window as unknown as { __metrics: unknown }).__metrics = metrics

// Branch points for White on both sides of 1…e5 and 1…c5.
const REDUCE = '[Event "A"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 *\n\n[Event "B"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 *\n\n' +
  '[Event "C"]\n\n1. e4 c5 2. Nf3 d6 3. d4 *\n\n[Event "D"]\n\n1. e4 c5 2. c3 *\n'
const R = { color: 'w', id: 'c0ffee0000000001' } as const
const SOURCE = { color: 'w', id: 'c0ffee0000000002' } as const
const COPY = { color: 'w', id: 'c0ffee0000000003' } as const

function drop(name: string) {
  return new Promise<void>((resolve, reject) => {
    const req = factory.deleteDatabase(name)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
  })
}

async function run() {
  for (const { name } of await factory.databases()) if (name?.startsWith(PREFIX)) await drop(name)
  // Only the app's own database name is redirected, and only in this test document.
  const open = factory.open.bind(factory)
  Object.defineProperty(window, 'indexedDB', {
    value: new Proxy(factory, {
      get(target, prop) {
        if (prop === 'open') return (name: string, version?: number) => open(name === 'openup' ? TEST_DB : name, version)
        const value = Reflect.get(target, prop)
        return typeof value === 'function' ? value.bind(target) : value
      },
    }),
  })
  history.replaceState(null, '', '#/practice')
  const { openIndexedDb } = await import('../src/storage/kv')
  const { guardStorage } = await import('../src/storage/generation')
  const slots = await import('../src/storage/slots')
  const { applyAddition, planAddition } = await import('../src/practice/addResponse')
  await import('../src/main')
  const { analysis } = await import('../src/engine/analysis')
  analysis.setEnabled(false)
  await waitFor(() => slots.currentStore(), 'The app did not open its store')

  // The other tab: its own connection and guard.
  const other: Guard = await guardStorage(await openIndexedDb(TEST_DB), { channel: TEST_DB, listen: false })
  const kv: KV = other.kv
  await slots.saveFile(kv, 'reduce', R, 'Branches.pgn', REDUCE)
  await slots.saveFile(kv, 'practice', P, 'Mine.pgn', STUDY)
  await slots.saveSettings(kv, P, { ...slots.DEFAULT_PRACTICE, chapters: [0, 1, 2] })

  // ---- Reduce: the other tab's switch shows up here, and this tab's edits stay ----------
  location.hash = '#/reduce/white/' + R.id
  const toggle = (move: string) => document.querySelector<HTMLButtonElement>(`.cand-toggle[title*="${move}"]`)
  await waitFor(() => toggle('c3'), 'Missing the 2.c3 switch')
  const nodeOf = async (san: string) => {
    const { buildRepertoire } = await import('../src/repertoire')
    const { parsePgn } = await import('../src/pgn/parse')
    return buildRepertoire(parsePgn(REDUCE).games).nodes.find((n) => n.san === san)!.id
  }
  const c3 = await nodeOf('c3')
  const bc4 = await nodeOf('Bc4')
  toggle('c3')!.click()
  const stored = async () => slots.readReduceState(kv, R)
  await waitFor(async () => (await stored())?.disabled.includes(c3), 'This tab’s switch was not saved')
  const state = (await stored())!
  // Saved by the other tab in the meantime: 3.Bc4 off.
  await slots.saveReduceState(kv, R, { ...state, disabled: [...state.disabled, bc4].sort((a, b) => a - b), savedAt: Date.now() }, state)
  toggle('c3')!.click()
  await waitFor(async () => {
    const s = await stored()
    return s && !s.disabled.includes(c3) && s.disabled.includes(bc4)
  }, 'The merge lost a switch')
  button('Next →').click()
  await waitFor(() => toggle('Bc4'), 'Missing the 3.Bc4 switch')
  await waitFor(() => toggle('Bc4')!.ariaChecked === 'false', 'The other tab’s switch is not shown here')
  await snap('reduce-merged')
  check(toggle('Bb5')!.ariaChecked === 'true', 'A switch changed that no tab changed')
  metrics.reduce = { disabled: (await stored())!.disabled, shownOff: 'Bc4' }
  console.info('reduce: the other tab’s 3.Bc4 switch is shown, this tab’s 2.c3 edit kept')

  // ---- Practice: a chapter choice for a file changed in the other tab is refused --------
  location.hash = '#/practice/white/' + P.id
  await waitFor(() => document.querySelector('.chapter-bulk'), 'Missing the chapter choice')
  const planned = await planAddition(kv, P, SICILIAN)
  check(planned.kind === 'plan', 'No plan')
  await applyAddition(kv, planned.plan)
  button('None', document.querySelector('.chapter-bulk')!).click()
  const alert = await waitFor(() => Array.from(document.querySelectorAll('.warn[role=alert]'))
    .find((n) => n.textContent?.includes('changed in another tab')), 'No message about the other tab')
  check(alert.textContent!.includes('Your chapter choice wasn’t saved.'), 'Unclear message: ' + alert.textContent)
  check(JSON.stringify((await slots.readSettings(kv, P)).chapters) === '[0,1,2,3]', 'The added chapter was dropped from the selection')
  metrics.practice = { message: alert.textContent, chapters: (await slots.readSettings(kv, P)).chapters }
  alert.scrollIntoView({ block: 'center' })
  await snap('practice-conflict')
  console.info('practice: chapter choice refused with a message; the added chapter stays selected')

  // ---- Updating a practice copy from Reduce names the responses it would remove ---------
  await slots.saveFile(kv, 'reduce', SOURCE, 'Source.pgn', STUDY)
  const reduction = { original: { text: STUDY, chapters: [0, 1, 2] }, state: (await import('./staleWriters')).review(STUDY) }
  await slots.saveFile(kv, 'practice', COPY, 'Source (reduced).pgn', STUDY, SOURCE.id, reduction)
  const second = await planAddition(kv, COPY, SICILIAN)
  check(second.kind === 'plan', 'No plan for the copy')
  await applyAddition(kv, second.plan)
  const copyText = await slots.readText(kv, 'practice', COPY)
  location.hash = '#/reduce/white/' + SOURCE.id
  await waitFor(() => Array.from(document.querySelectorAll('button')).some((b) => b.textContent?.trim() === 'Add to my repertoire'),
    'Missing Add to my repertoire')
  button('Add to my repertoire').click()
  const dialog = await waitFor(() => document.querySelector<HTMLDialogElement>('dialog.ask[open]'), 'No update question')
  const said = dialog.innerText
  check(said.includes('Added in Review · 2…a6 3.c3') && said.includes('Updating the copy would remove it.'), 'The question does not name the response: ' + said)
  check(button('Add new copy', dialog).classList.contains('primary') && button('Update and remove', dialog).classList.contains('danger'),
    'Keeping both is not the suggested choice')
  await snap('update-copy')
  button('Add new copy', dialog).click()
  await waitFor(() => location.hash.startsWith('#/practice/white/') && !location.hash.endsWith(COPY.id), 'No new copy opened')
  check((await slots.readText(kv, 'practice', COPY)) === copyText, 'The copy with the added response changed')
  const copies = (await slots.listSlots(kv, 'practice')).filter((i) => i.meta.reducedFrom === SOURCE.id)
  check(copies.length === 2, 'Expected the old copy and a new one')
  metrics.update = { question: said.replace(/\s+/g, ' ').slice(0, 300), copies: copies.length }
  console.info('update copy: the response was named, and a new copy kept both')
  other.close()
}

async function cleanup() {
  await drop(TEST_DB)
  const left = (await factory.databases()).map((d) => d.name)
  check(!left.some((name) => name?.startsWith(PREFIX)), 'Test database was not deleted')
  console.info('test database deleted; databases left: ' + JSON.stringify(left))
}

const result = document.querySelector('#result')!
run().finally(cleanup).then(
  () => {
    document.title = result.textContent = 'PASS — two-tab screen tests'
  },
  (error: Error) => {
    document.title = result.textContent = `FAIL — ${error.message}`
    console.error(error)
  },
)
