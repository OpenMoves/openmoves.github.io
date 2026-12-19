// Helpers shared by the browser test pages (tests/*.html), which fail by throwing. Only types are
// imported from the app here: a page replaces browser storage before the app's modules load.

import type { Color } from '../src/pgn/types'

/** What a page hands to its driver (see tests/drivers/cdp-run.mjs), which clears each request. */
export const driver = window as unknown as {
  __driver?: boolean
  __snap?: string | null
  __click?: [number, number] | null
  __keys?: string[] | null
  __metrics?: unknown
}

export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Checks `test` every `every` ms until it returns a truthy value, and returns that value. After
 * `ms` it fails with `message`; a function message describes the state when the wait timed out.
 */
export async function waitFor<T>(
  test: () => T | Promise<T>,
  message: string | (() => string | Promise<string>),
  ms = 8000,
  every = 25,
): Promise<NonNullable<T>> {
  const deadline = performance.now() + ms
  for (;;) {
    const value = await test()
    if (value) return value as NonNullable<T>
    if (performance.now() >= deadline) throw new Error(typeof message === 'string' ? message : await message())
    await sleep(every)
  }
}

export const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve))

/** A line in the page's log, and in the driver's. */
export function log(line: string) {
  console.info(line)
  document.querySelector('#log')!.textContent += line + '\n'
}

/**
 * Shows how the page's run ended, in the page and in its title, which the driver waits for. The
 * app sets the title on every page: this keeps the result there.
 */
export function report(run: Promise<unknown>, name: string) {
  const show = (text: string) => {
    document.querySelector('#result')!.textContent = text
    document.title = text
    setInterval(() => {
      if (document.title !== text) document.title = text
    }, 100)
  }
  run.then(() => show('PASS — ' + name), (error: Error) => {
    show('FAIL — ' + error.message)
    console.error(error)
  })
}

// ---- trusted input and screenshots, from the driver -------------------------------------------

/** Lets the driver take a screenshot. Without one, carries on at once. */
export async function snap(name: string) {
  if (!driver.__driver) return
  driver.__snap = name
  await waitFor(() => driver.__snap === null, 'Screenshot ' + name + ' timed out', 20000)
}

/** A trusted tap at a point of the viewport. */
export async function tap(x: number, y: number) {
  check(driver.__driver, 'Tapping needs the CDP driver (cdp-run.mjs) for trusted input')
  driver.__click = [Math.round(x), Math.round(y)]
  await waitFor(() => driver.__click === null, 'Tap timed out', 10000)
}

/** Trusted key presses, in order, on whatever has focus. */
export async function press(...keys: string[]) {
  check(driver.__driver, 'Keys need the CDP driver (cdp-run.mjs) for trusted input')
  driver.__keys = keys
  await waitFor(() => driver.__keys === null, 'Keys ' + keys.join(' ') + ' timed out', 20000)
}

// ---- what is on screen -----------------------------------------------------------------------

/** The first button in `scope` whose text is `label`, or matches it. */
export function findButton(label: string | RegExp, scope: ParentNode = document) {
  return Array.from(scope.querySelectorAll('button')).find((b) => {
    const text = b.textContent?.trim() ?? ''
    return typeof label === 'string' ? text === label : label.test(text)
  })
}

export function button(label: string | RegExp, scope?: ParentNode) {
  const found = findButton(label, scope)
  check(found, `Missing button ${label}`)
  return found
}

/** Types into a React-controlled field. */
export function type(field: HTMLInputElement | HTMLTextAreaElement, text: string) {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, text)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

export function choose(select: HTMLSelectElement, value: string) {
  select.value = value
  select.dispatchEvent(new Event('change', { bubbles: true }))
}

/** The middle of a square on the practice board, seen from `color`'s side. */
export function square(name: string, color: Color = 'w'): [number, number] {
  const board = document.querySelector('.drill-board cg-board')
  check(board, 'Missing practice board')
  const r = board.getBoundingClientRect()
  const file = name.charCodeAt(0) - 97
  const rank = Number(name[1]) - 1
  const col = color === 'w' ? file : 7 - file
  const row = color === 'w' ? 7 - rank : rank
  return [r.left + (r.width * (col + 0.5)) / 8, r.top + (r.height * (row + 0.5)) / 8]
}

// ---- the app on a test database, or with storage refused ---------------------------------------

const factory = window.indexedDB

/** Deletes the test databases named after `prefix`: this run's, or one a reloaded page left. */
export async function dropDatabases(prefix: string) {
  const names = async () => (await factory.databases()).map((d) => d.name ?? '')
  for (const name of await names()) {
    if (!name.startsWith(prefix)) continue
    await new Promise<void>((resolve, reject) => {
      const req = factory.deleteDatabase(name)
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error)
      req.onblocked = () => console.info('delete waiting for connections to close')
    })
  }
  const left = await names()
  check(!left.some((name) => name.startsWith(prefix)), 'Test database was not deleted')
  console.info('test databases deleted; databases left: ' + JSON.stringify(left))
}

/** Opens `testDb` whenever the app opens its own database, in this test document only. */
export function redirectDatabase(testDb: string) {
  const open = factory.open.bind(factory)
  Object.defineProperty(window, 'indexedDB', {
    value: new Proxy(factory, {
      get(target, prop) {
        if (prop === 'open') return (name: string, version?: number) => open(name === 'openup' ? testDb : name, version)
        const value = Reflect.get(target, prop)
        return typeof value === 'function' ? value.bind(target) : value
      },
    }),
  })
}

/**
 * Starts the app on a new test database, with Stockfish off, and opens a second connection to it
 * with its own guard: another tab (`other`).
 */
export async function openApp(prefix: string) {
  await dropDatabases(prefix)
  const db = prefix + crypto.randomUUID()
  redirectDatabase(db)
  history.replaceState(null, '', '#/practice')
  const { openIndexedDb } = await import('../src/storage/kv')
  const { guardStorage } = await import('../src/storage/generation')
  const slots = await import('../src/storage/slots')
  await import('../src/main')
  const { setEvaluation } = await import('../src/engine/evaluation')
  for (const area of ['reduce', 'opponent'] as const) setEvaluation(area, false)
  await waitFor(() => slots.currentStore(), 'The app did not open its store')
  const other = await guardStorage(await openIndexedDb(db), { channel: db, listen: false })
  return { db, openIndexedDb, slots, other, kv: other.kv }
}

/** Takes browser storage away. The app's request to open its database fails on `onerror`. */
export function refuseStorage() {
  const request: { name?: string; onerror?: () => void } = {}
  Object.defineProperty(window, 'indexedDB', { value: { open: (name: string) => Object.assign(request, { name }) } })
  Object.defineProperty(window, 'localStorage', { value: null })
  Object.defineProperty(navigator, 'storage', { value: undefined })
  return request
}

/** Starts the app at `hash` with temporary storage only, and waits until `ready`. */
export async function openTemporaryApp(hash: string, ready: () => unknown) {
  const request = refuseStorage()
  history.replaceState(null, '', hash)
  await import('../src/main')
  const slots = await import('../src/storage/slots')
  await waitFor(() => request.onerror, 'Database open did not start')
  request.onerror!()
  await waitFor(ready, hash + ' did not open with temporary storage')
  const kv = slots.store()
  check(!kv.persistent, 'Expected temporary storage')
  return { slots, kv }
}
