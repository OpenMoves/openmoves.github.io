// Open /tests/reduceLanding.html on the Vite dev server through a CDP driver that sends trusted
// clicks or taps and keys (tests/drivers/cdp-run.mjs), in a throwaway browser profile. Synthetic data only: storage is
// temporary (IndexedDB is refused, localStorage is absent), as in tests/deviations.ts, so nothing
// here reads or writes real browser data.
//
// The Reduce landing page lists the Study repertoires of each side above its import options (Lichess
// openings and the other ways to import), after the side's own Reduce files. A side without Study
// repertoires shows its import options first, as before. Each one opens the same Reduce view as the
// Reduce button on its Study card. Listing and opening never add a repertoire or change saved data,
// and the import options below the list still search and import.

import { routeHref } from '../src/router'

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

async function waitFor<T>(test: () => T | Promise<T>, message: string | (() => string), ms = 8000): Promise<NonNullable<T>> {
  const deadline = performance.now() + ms
  for (;;) {
    const value = await test()
    if (value) return value as NonNullable<T>
    if (performance.now() >= deadline) throw new Error(typeof message === 'string' ? message : message())
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

const driver = window as unknown as {
  __driver?: boolean
  __snap?: string | null
  __click?: [number, number] | null
  __keys?: string[] | null
  __metrics?: unknown
}
const metrics: Record<string, unknown>[] = []
driver.__metrics = metrics

async function snap(name: string) {
  if (!driver.__driver) return
  driver.__snap = name
  await waitFor(() => driver.__snap === null, 'Screenshot ' + name + ' timed out', 20000)
}

const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(null)))

/** A trusted click, or a tap on a phone viewport. */
async function tap(el: Element) {
  el.scrollIntoView({ block: 'center' })
  await frame()
  await frame()
  const r = el.getBoundingClientRect()
  check(driver.__driver, 'Trusted input needs the driver')
  const x = Math.round(r.left + r.width / 2)
  const y = Math.round(r.top + r.height / 2)
  const hit = document.elementFromPoint(x, y)
  check(hit && (hit === el || el.contains(hit)), `Something covers ${el.textContent?.trim()} at ${x},${y}`)
  driver.__click = [x, y]
  await waitFor(() => driver.__click === null, 'Click timed out', 10000)
}

async function press(...keys: string[]) {
  check(driver.__driver, 'Trusted keys need the driver')
  driver.__keys = keys
  await waitFor(() => driver.__keys === null, 'Keys timed out', 10000)
}

type Side = 'White' | 'Black'
const column = (side: Side) => document.querySelector<HTMLElement>(`section.slot[aria-label="${side} repertoires"]`)
const studyList = (side: Side) => column(side)?.querySelector<HTMLElement>('.study-list') ?? null
const studyItems = (side: Side) => Array.from(studyList(side)?.querySelectorAll<HTMLElement>('.saved-repertoire') ?? [])
const studyNames = (side: Side) => studyItems(side).map((item) => item.querySelector('strong')?.textContent?.trim() ?? '')
const studyButton = (side: Side, name: string) =>
  studyItems(side).find((item) => item.querySelector('strong')?.textContent?.trim() === name)?.querySelector<HTMLButtonElement>('button') ?? null

function hashText(text: string) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(16)
}

/** The import options of each side, by visible text and controls (generated ids differ per mount). */
function options(side: Side) {
  const panel = column(side)?.querySelector<HTMLElement>('.import-panel')
  if (!panel) return null
  const controls = Array.from(panel.querySelectorAll('button, input, select, textarea, a')).map((el) =>
    [el.tagName, el.getAttribute('type'), el.getAttribute('aria-label'), el.getAttribute('placeholder'), el.textContent?.trim()].join('/'))
  return hashText(panel.innerText.replace(/\s+/g, ' ') + '\n' + controls.join('\n'))
}

/** The blocks of a side's column below its heading, in document order. */
function blocks(side: Side) {
  return Array.from(column(side)?.children ?? []).flatMap((el) =>
    el.matches('header.slot-head') ? [] :
    el.matches('.study-list') ? ['study'] :
    el.matches('.import-panel, .import-progress') ? ['options'] :
    el.matches('article.saved-repertoire') ? ['file'] :
    el.matches('.slot-loading') ? ['loading'] : [el.tagName.toLowerCase() + '.' + el.className])
}

/** The side's column shows these blocks in this order, from top to bottom on screen too. */
function checkOrder(phase: string, side: Side, want: string[]) {
  const got = blocks(side)
  check(got.join(',') === want.join(','), `${phase}: ${side} shows ${got.join(', ') || 'nothing'}, expected ${want.join(', ')}`)
  const shown = Array.from(column(side)!.children).filter((el) => !el.matches('header.slot-head'))
  for (let i = 1; i < shown.length; i++) {
    const above = shown[i - 1].getBoundingClientRect()
    const below = shown[i].getBoundingClientRect()
    check(above.bottom <= below.top + 1, `${phase}: ${side} draws ${got[i]} (top ${Math.round(below.top)}) above ${got[i - 1]} (bottom ${Math.round(above.bottom)})`)
  }
  if (want.includes('options')) {
    const label = column(side)!.querySelector('.import-panel .opening-filters strong')?.textContent?.trim()
    check(label === 'Lichess openings', `${phase}: ${side} import options show "${label}", not Lichess openings`)
  }
  metrics.push({ phase: 'order', at: phase, side, blocks: got })
}

function checkWidth(phase: string) {
  const over = document.documentElement.scrollWidth - innerWidth
  check(over <= 1, `${phase}: the page scrolls sideways by ${over}px`)
}

/** The Study landing page, once it has replaced whatever was shown before. */
async function studyLanding(phase: string) {
  location.hash = '#/practice'
  await waitFor(() => document.title === 'OpenMoves · Repertoires' && document.querySelector('.start-main section.slot') &&
    !document.querySelector('.study-list, .review, .slot-loading'), phase + ': Study landing did not open')
  await frame()
}

async function landing(phase: string) {
  // Opening another page first remounts the landing page, which reads the library again.
  await studyLanding(phase)
  location.hash = '#/reduce'
  await waitFor(() => document.title === 'OpenMoves · Choose lines to keep' && column('White') && column('Black') &&
    !document.querySelector('.slot-loading'), phase + ': Reduce landing did not open')
  await frame()
}

/** What the Reduce view shows once open. */
async function openedView(phase: string) {
  const chip = await waitFor(() => document.querySelector('.review .file-chip'), phase + ': Reduce view did not open', 12000)
  await waitFor(() => document.querySelector('.review .stats'), phase + ': Reduce view has no stats')
  return {
    hash: location.hash,
    title: document.title,
    file: chip.textContent?.trim(),
    side: document.querySelector('.review .side-chip')?.textContent?.trim(),
    stats: document.querySelector('.review .stats')?.textContent?.replace(/\s+/g, ' ').trim(),
  }
}

async function leaveView() {
  location.hash = '#/practice'
  await waitFor(() => !document.querySelector('.review'), 'Reduce view did not close')
}

const BOOK_W1 = '[Event "Main"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 *\n\n[Event "Two knights"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. d3 *\n'
const BOOK_W2 = '[Event "Sicilian"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 *\n'
const BOOK_B1 = '[Event "Against e4"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 *\n\n[Event "Against d4"]\n\n1. d4 d5 2. c4 e6 3. Nc3 Nf6 *\n'
const BOOK_R1 = '[Event "Reduce file"]\n\n1. d4 d5 2. c4 c6 3. Nf3 Nf6 *\n'

async function run() {
  const request: { onerror?: () => void } = {}
  Object.defineProperty(window, 'indexedDB', { value: { open: () => request } })
  Object.defineProperty(window, 'localStorage', { value: null })
  Object.defineProperty(navigator, 'storage', { value: undefined })
  history.replaceState(null, '', '#/reduce')
  await import('../src/main')
  const slots = await import('../src/storage/slots')
  await waitFor(() => request.onerror, 'Database open did not start')
  request.onerror!()
  await waitFor(() => column('White') && column('Black') && !document.querySelector('.slot-loading'), 'Reduce landing did not open')
  const kv = slots.store()
  check(!kv.persistent, 'Expected temporary storage')
  const phone = matchMedia('(max-width: 600px)').matches

  // No Study repertoires: the page is as before.
  const zero = { white: options('White'), black: options('Black') }
  check(zero.white && zero.black, 'zero: the import options are missing')
  check(!document.querySelector('.study-list'), 'zero: a Study list is shown without Study repertoires')
  checkOrder('zero', 'White', ['options'])
  checkOrder('zero', 'Black', ['options'])
  metrics.push({ phase: 'zero', options: zero, text: column('White')!.innerText.replace(/\s+/g, ' ').slice(0, 160) })
  checkWidth('zero')
  await snap('zero')

  // One White repertoire, with Study settings and progress.
  const when = Date.UTC(2026, 11, 1)
  const white1 = { color: 'w', id: 'aaaa000000000001' } as const
  await slots.saveFile(kv, 'practice', white1, 'Alpha White.pgn', BOOK_W1)
  await slots.saveSettings(kv, white1, { ...slots.DEFAULT_PRACTICE, maxMove: 8, chapters: [0] })
  await slots.saveProgress(kv, white1, { 'w1|a': { stage: 2, due: when, right: 3, wrong: 1, last: when - 86400000 } } as never,
    { savedAt: when, moves: [1] } as never)
  await landing('one')
  await waitFor(() => studyItems('White').length === 1, () => `one: White lists ${studyItems('White').length} Study repertoires`)
  check(studyNames('White').join('|') === 'Alpha White', 'one: wrong name ' + studyNames('White').join('|'))
  check(!studyList('Black'), 'one: Black lists Study repertoires it does not have')
  check(options('White') === zero.white && options('Black') === zero.black, 'one: the import options changed')
  checkOrder('one', 'White', ['study', 'options'])
  checkOrder('one', 'Black', ['options'])
  checkWidth('one')
  await snap('one-white')

  // The Study list is read separately from the Reduce files: when it comes late, the import options
  // wait for it instead of showing first and then moving down.
  {
    await studyLanding('late')
    const late = new Set([slots.slotKey('practice', white1, 'meta'), slots.slotKey('practice', white1, 'summary')])
    const get = kv.get
    let delayed = 0
    kv.get = async function <T>(key: string) {
      if (late.has(key)) {
        delayed++
        await new Promise((resolve) => setTimeout(resolve, 400))
      }
      return get.call(kv, key) as Promise<T | undefined>
    }
    const seen: string[] = []
    // Only the Reduce landing: the Study landing has columns with the same names.
    const record = () => {
      if (document.querySelector('.hero h1')?.textContent !== 'Choose lines to keep' || !column('White')) return
      const state = blocks('White').join(',') || 'nothing'
      if (seen[seen.length - 1] !== state) seen.push(state)
    }
    const watch = new MutationObserver(record)
    watch.observe(document.body, { childList: true, subtree: true })
    try {
      location.hash = '#/reduce'
      await waitFor(() => blocks('White').join(',') === 'study,options' && blocks('Black').join(',') === 'options',
        () => 'late: Reduce landing shows White ' + blocks('White').join(', ') + '; Black ' + blocks('Black').join(', '))
      record()
    } finally {
      watch.disconnect()
      kv.get = get
    }
    metrics.push({ phase: 'late', delayed, seen })
    check(delayed > 0, 'late: the Study list was not read late')
    check(seen.every((state) => ['nothing', 'loading', 'study,options'].includes(state)),
      'late: White showed ' + seen.join(' → '))
    check(seen.includes('loading'), 'late: White never waited for the Study list: ' + seen.join(' → '))
  }

  // Two White and one Black repertoire, and a file imported in Reduce itself.
  await new Promise((resolve) => setTimeout(resolve, 5))
  const white2 = { color: 'w', id: 'aaaa000000000002' } as const
  await slots.saveFile(kv, 'practice', white2, 'Beta White.pgn', BOOK_W2)
  await new Promise((resolve) => setTimeout(resolve, 5))
  const black1 = { color: 'b', id: 'bbbb000000000001' } as const
  await slots.saveFile(kv, 'practice', black1, 'Gamma Black.pgn', BOOK_B1)
  await slots.saveProgress(kv, black1, { 'b1|a': { stage: 1, due: when, right: 1, wrong: 0, last: when - 3600000 } } as never,
    { savedAt: when, moves: [2] } as never)
  const reduce1 = { color: 'w', id: 'cccc000000000001' } as const
  await slots.saveFile(kv, 'reduce', reduce1, 'Delta Reduce.pgn', BOOK_R1)

  // The Study landing order, for comparison.
  await studyLanding('order')
  await waitFor(() => document.querySelectorAll('.start-main section.slot article.saved-repertoire').length === 3, 'Study landing does not list 3 repertoires')
  const studyOrder = (side: Side) => Array.from(document.querySelectorAll(`section.slot[aria-label="${side} repertoires"] article.saved-repertoire strong`))
    .map((el) => el.textContent?.trim())
  const expected = { White: studyOrder('White').join('|'), Black: studyOrder('Black').join('|') }
  const studyReduce = Array.from(document.querySelectorAll<HTMLButtonElement>('.start-main section.slot button'))
    .find((b) => b.textContent?.trim() === 'Reduce')!
  const studyHeight = Math.round(studyReduce.getBoundingClientRect().height)

  metrics.push({ phase: 'study-order', expected })
  await landing('multiple')
  await waitFor(() => studyItems('White').length === 2 && studyItems('Black').length === 1,
    () => `multiple: lists ${studyItems('White').length} White and ${studyItems('Black').length} Black Study repertoires`)
  check(studyNames('White').join('|') === expected.White, `multiple: White order ${studyNames('White').join('|')} ≠ Study ${expected.White}`)
  check(studyNames('Black').join('|') === expected.Black, `multiple: Black order ${studyNames('Black').join('|')} ≠ Study ${expected.Black}`)
  // The Reduce file is still listed as before, outside the Study list, with its own button.
  const reduceItem = Array.from(column('White')!.querySelectorAll<HTMLElement>('article.saved-repertoire'))
    .find((item) => !item.closest('.study-list') && item.querySelector('strong')?.textContent?.trim() === 'Delta Reduce')
  check(reduceItem && Array.from(reduceItem.querySelectorAll('button')).some((b) => b.textContent?.trim() === 'Review →'),
    'multiple: the Reduce file is not listed as before')
  // With a Reduce file, White's import options sit behind + Add repertoire, as before.
  const add = Array.from(column('White')!.querySelectorAll('button')).find((b) => b.textContent?.trim() === '+ Add repertoire')
  check(add, 'multiple: + Add repertoire missing')
  check(options('Black') === zero.black, 'multiple: Black import options changed')
  // The list sits above the options, after the side's own Reduce file, in its own side's column.
  checkOrder('multiple', 'White', ['file', 'study'])
  checkOrder('multiple', 'Black', ['study', 'options'])
  for (const side of ['White', 'Black'] as const) {
    const list = studyList(side)!
    const col = column(side)!.getBoundingClientRect()
    const box = list.getBoundingClientRect()
    check(box.left >= col.left - 1 && box.right <= col.right + 1, `multiple: ${side} list outside its column`)
    const heading = list.querySelector('h3')
    check(heading && list.getAttribute('aria-labelledby') === heading.id, `multiple: ${side} list has no heading label`)
    for (const item of studyItems(side)) {
      const name = item.querySelector('strong')!.textContent!.trim()
      const action = item.querySelector<HTMLButtonElement>('button')!
      const label = action.getAttribute('aria-label') ?? action.textContent ?? ''
      check(action.textContent?.trim() === 'Reduce →', `multiple: ${name} shows "${action.textContent?.trim()}"`)
      check(label.includes(name) && label.includes('Reduce'), `multiple: button for ${name} is named "${label}"`)
      check(!action.disabled, `multiple: button for ${name} is disabled`)
      const r = action.getBoundingClientRect()
      // WCAG 2.2 AA target size, and the same height as the Study card's Reduce button.
      check(r.width >= 24 && r.height >= 24, `multiple: button for ${name} is ${Math.round(r.width)}×${Math.round(r.height)}`)
      check(Math.abs(Math.round(r.height) - studyHeight) <= 1, `multiple: button for ${name} is ${Math.round(r.height)}px tall, Study's ${studyHeight}px`)
      metrics.push({ phase: 'item', side, name, label, width: Math.round(r.width), height: Math.round(r.height), studyHeight })
    }
  }
  if (phone) {
    check(studyList('White')!.getBoundingClientRect().bottom <= column('Black')!.getBoundingClientRect().top + 1,
      'phone: the White list is not under the White column')
  }
  checkWidth('multiple')
  await snap('multiple')
  add.click()
  await waitFor(() => column('White')!.querySelector('.import-panel'), 'multiple: + Add repertoire shows no import options')
  metrics.push({ phase: 'adding', options: options('White') })
  // Opened by + Add repertoire, the import options come after the Study list too.
  checkOrder('adding', 'White', ['file', 'study', 'options'])
  await snap('multiple-adding')

  // Opening: the same view as the Study card's Reduce button, and nothing is written.
  const dump = async () => new Map((await kv.entries()).map(([key, value]) => [key, JSON.stringify(value)]))
  const before = await dump()
  const cases = [
    { slot: white1, side: 'White' as const, name: 'Alpha White', file: 'Alpha White.pgn' },
    { slot: white2, side: 'White' as const, name: 'Beta White', file: 'Beta White.pgn' },
    { slot: black1, side: 'Black' as const, name: 'Gamma Black', file: 'Gamma Black.pgn' },
  ]
  for (const c of cases) {
    const want = routeHref({ page: 'reduce', ...c.slot, editPractice: true })
    await studyLanding(c.name)
    const card = await waitFor(() => document.querySelector(`section.slot article.saved-repertoire[aria-label="${c.file}"]`), `${c.name}: Study card missing`)
    const reduceButton = Array.from(card.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Reduce')
    check(reduceButton, `${c.name}: Study card has no Reduce button`)
    await tap(reduceButton)
    const fromStudy = await openedView(c.name + ' from Study')
    await leaveView()
    await landing(c.name)
    const action = await waitFor(() => studyButton(c.side, c.name), `${c.name}: not listed on the Reduce landing`)
    await tap(action)
    const fromReduce = await openedView(c.name + ' from Reduce')
    metrics.push({ phase: 'open', name: c.name, want, fromStudy, fromReduce })
    check(fromStudy.hash === want, `${c.name}: Study card opened ${fromStudy.hash}, not ${want}`)
    check(JSON.stringify(fromReduce) === JSON.stringify(fromStudy),
      `${c.name}: opened ${JSON.stringify(fromReduce)} instead of ${JSON.stringify(fromStudy)}`)
    if (c === cases[0]) await snap('opened-from-reduce')
    await leaveView()
  }

  // Keyboard: Tab reaches the list in order and Enter opens the repertoire.
  if (!phone) {
    await landing('keyboard')
    const links = studyItems('White').map((item) => item.querySelector<HTMLButtonElement>('button')!)
    const focusable = Array.from(document.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
    )).filter((el) => el.getClientRects().length > 0)
    const before0 = focusable[focusable.indexOf(links[0]) - 1]
    check(before0, 'keyboard: nothing to start from')
    before0.focus()
    await press('Tab')
    check(document.activeElement === links[0], `keyboard: Tab reached ${document.activeElement?.textContent?.trim()} instead of the first Study repertoire`)
    await press('Tab')
    check(document.activeElement === links[1], 'keyboard: second Tab did not reach the second Study repertoire')
    await press('Shift+Tab')
    check(document.activeElement === links[0], 'keyboard: Shift+Tab did not go back')
    const outline = getComputedStyle(links[0]).outlineStyle
    metrics.push({ phase: 'keyboard', outline })
    await snap('keyboard-focus')
    const first = studyNames('White')[0]
    const slot = [white1, white2].find((s) => cases.some((c) => c.slot === s && c.name === first))!
    await press('Enter')
    const view = await openedView('keyboard')
    check(view.hash === routeHref({ page: 'reduce', ...slot, editPractice: true }), `keyboard: Enter on ${first} opened ${view.hash}`)
    metrics.push({ phase: 'keyboard-open', first, hash: view.hash })
    await leaveView()
  }

  const after = await dump()
  const added = [...after.keys()].filter((key) => !before.has(key))
  const removed = [...before.keys()].filter((key) => !after.has(key))
  const changed = [...before.keys()].filter((key) => after.has(key) && after.get(key) !== before.get(key))
  metrics.push({ phase: 'data', keys: before.size, added, removed, changed })
  check(!added.length && !removed.length && !changed.length,
    `data: opening changed storage (added ${added.join(', ')}; removed ${removed.join(', ')}; changed ${changed.join(', ')})`)
  const listed = (await slots.listSlots(kv, 'practice')).length + (await slots.listSlots(kv, 'reduce')).length
  check(listed === 4, `data: ${listed} repertoires stored, expected 4`)

  // Search: the options below Black's list still filter the openings, and the list stays as it was.
  await landing('search')
  checkOrder('search', 'Black', ['study', 'options'])
  const black = column('Black')!
  const status = () => black.querySelector('.import-panel .opening-filters [role=status]')?.textContent?.trim() ?? ''
  const items = () => Array.from(black.querySelectorAll('.import-panel .opening-list li:not(.no-openings)'))
  const all = items().length
  const firstName = items()[0]?.querySelector('h3')?.textContent?.trim() ?? ''
  check(all > 1 && firstName, `search: Black lists ${all} openings, first "${firstName}"`)
  const allStatus = status()
  const search = black.querySelector<HTMLInputElement>('.import-panel input[type=search]')!
  const typeInto = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  typeInto(search, firstName)
  await waitFor(() => status() !== allStatus && items().length >= 1 && items().length < all,
    () => `search: "${firstName}" shows ${items().length} of ${all} (${status()})`)
  check(items().some((li) => li.textContent?.includes(firstName)), `search: "${firstName}" is not among the results`)
  check(studyNames('Black').join('|') === expected.Black, 'search: the Study list changed while searching')
  checkOrder('search', 'Black', ['study', 'options'])
  metrics.push({ phase: 'search', query: firstName, all, found: items().length, status: status() })
  await snap('search')
  typeInto(search, '')
  await waitFor(() => items().length === all, 'search: clearing the search does not list every opening again')

  // Import: Paste PGN below Black's list adds a Reduce file for Black, which then comes first.
  const paste = Array.from(black.querySelectorAll<HTMLButtonElement>('.import-panel button')).find((b) => b.textContent?.trim() === 'Paste PGN')
  check(paste, 'import: Paste PGN missing')
  await tap(paste)
  const text = await waitFor(() => black.querySelector<HTMLTextAreaElement>('.import-panel textarea[aria-label="PGN text"]'), 'import: no PGN text box')
  typeInto(text, '[Event "Echo"]\n\n1. d4 Nf6 2. c4 e6 3. Nc3 Bb4 *\n')
  const name = black.querySelector<HTMLInputElement>('.import-panel input[aria-label="Repertoire name"]')!
  typeInto(name, 'Echo Black')
  const submit = Array.from(black.querySelectorAll<HTMLButtonElement>('.import-panel button')).find((b) => b.textContent?.trim() === 'Import PGN')
  check(submit && !submit.disabled, 'import: Import PGN is not available')
  await tap(submit)
  const imported = await openedView('import')
  check(imported.file?.includes('Echo Black') && imported.side?.includes('Black'), 'import: opened ' + JSON.stringify(imported))
  metrics.push({ phase: 'import', imported })
  await leaveView()
  await landing('imported')
  await waitFor(() => blocks('Black').join(',') === 'file,study', () => 'imported: Black shows ' + blocks('Black').join(', '))
  checkOrder('imported', 'Black', ['file', 'study'])
  check(studyNames('Black').join('|') === expected.Black, 'imported: the Study list changed')
  const reduceFiles = (await slots.listSlots(kv, 'reduce')).map((info) => info.meta.fileName).sort()
  const studyFiles = (await slots.listSlots(kv, 'practice')).map((info) => info.meta.fileName).sort()
  check(reduceFiles.join('|') === 'Delta Reduce.pgn|Echo Black.pgn' || reduceFiles.join('|') === 'Delta Reduce.pgn|Echo Black',
    'imported: Reduce files are ' + reduceFiles.join(', '))
  check(studyFiles.join('|') === 'Alpha White.pgn|Beta White.pgn|Gamma Black.pgn', 'imported: Study files are ' + studyFiles.join(', '))
  metrics.push({ phase: 'imported', reduceFiles, studyFiles })
  await snap('imported')

  await landing('final')
  checkWidth('final')
  metrics.push({ phase: 'final', innerWidth, innerHeight, phone })
}

const output = document.getElementById('result')!
/** The app sets the title on every page: keep the result there for the driver. */
function finish(result: string) {
  output.textContent = result
  document.title = result
  setInterval(() => {
    if (document.title !== result) document.title = result
  }, 100)
}
run().then(
  () => finish('PASS reduce landing'),
  (error: unknown) => {
    finish('FAIL ' + (error instanceof Error ? error.message : String(error)))
    console.error(error)
  },
)
