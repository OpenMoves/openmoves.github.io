// Open /tests/browser.html on the Vite dev server. Only the test document
// gets these storage overrides, before any application modules load.
import { check, waitFor as poll } from './pageKit'

const waitFor = (test: () => unknown, message: string) => poll(test, message, 5000, 16)

function button(label: string, scope: Element = document.querySelector('#root')!) {
  const found = Array.from(scope.querySelectorAll('button')).find((b) => b.textContent?.trim() === label)
  check(found instanceof HTMLButtonElement, `Missing button ${label}`)
  return found
}

/** A button, or a link styled as one (the repertoire page's ways out are links). */
function control(label: string, scope: Element = document.querySelector('#root')!) {
  const found = Array.from(scope.querySelectorAll<HTMLElement>('button, a.btn')).find((b) => b.textContent?.trim() === label)
  check(found instanceof HTMLElement, `Missing control ${label}`)
  return found
}

const nextKeys = ['ArrowRight', 'ArrowDown', ' ', 'Enter']

function sendKey(target: Element, key: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })
  target.dispatchEvent(event)
  return event.defaultPrevented
}

function press(key: string) {
  document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
}

function checkWidth() {
  check(document.documentElement.scrollWidth <= window.innerWidth, 'Page scrolls horizontally')
  const dialog = document.querySelector('.study-dialog .dialog-inner')
  if (dialog) check(dialog.scrollWidth <= dialog.clientWidth, 'Dialog scrolls horizontally')
}

function checkTools(active: string) {
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Tools"] a'))
  check(links.map(a => a.textContent?.trim()).join('|') === 'Study|Review mistakes|Reduce', 'Wrong tool labels or order')
  check(links.map(a => a.hash).join('|') === '#/practice|#/games|#/reduce', 'Wrong tool destinations')
  check(links.every(a => a.ariaCurrent === (a.hash === active ? 'page' : null)), 'Wrong current tool')
}

async function run() {
  const request: { onerror?: () => void } = {}
  let databaseName = ''
  const open = (name: string) => {
    databaseName = name
    return request
  }
  Object.defineProperty(window, 'indexedDB', { value: { open } })
  Object.defineProperty(window, 'localStorage', { value: null })
  Object.defineProperty(navigator, 'storage', { value: undefined })
  history.replaceState(null, '', '#/practice')
  await import('../src/main')
  const { store, saveFile } = await import('../src/storage/slots')

  // Keep the database open request pending through the first render.
  await waitFor(() => request.onerror, 'Database open did not start')
  check(databaseName === 'openup', 'Database rename would hide saved libraries')
  const loading = document.querySelector<HTMLElement>('#root main [role="status"]')
  check(loading?.offsetHeight && loading.innerText, 'Blank screen while opening storage')
  request.onerror!()
  await waitFor(() => document.querySelector('.import-panel'), 'Temporary library did not open')
  check(document.querySelector('.brand[aria-label="OpenMoves, start page"] span')?.textContent === 'OpenMoves', 'Missing library brand')
  await waitFor(() => document.title === 'OpenMoves · Repertoires', 'Wrong library title')
  checkTools('#/practice')
  checkWidth()
  const kv = store()
  check(!kv.persistent && document.querySelector('.storage-note[role="alert"]'), 'Missing temporary storage warning')
  // Backups live on their own page, one small link from the tools.
  const dataEntry = document.querySelector<HTMLAnchorElement>('.app-head nav.tabs + a.data-entry')
  check(dataEntry?.offsetWidth && dataEntry.textContent?.trim() === 'Your data', 'Missing Your data link after the tools')
  check(!Array.from(document.querySelectorAll('#root main button')).some((b) => /backup/i.test(b.textContent ?? '')), 'Backup controls are back on the overview')
  dataEntry.click()
  await waitFor(() => document.title === 'OpenMoves · Your data', 'Your data did not open')
  check(document.querySelector('.data-entry[aria-current="page"]'), 'Your data is not marked current')
  // Nothing is saved yet, so there is nothing to back up; restoring is never offered in a
  // temporary session. Once it holds something, Create backup is offered (checked below).
  check(button('Restore backup…').disabled && button('Create backup').disabled &&
    !!document.querySelector('.data-page')?.textContent?.includes('Nothing to back up yet.'), 'Unsafe temporary backup controls')
  check(document.querySelector('.data-page [role="alert"]')?.textContent?.includes('Temporary session'), 'Missing temporary warning')
  checkWidth()
  // No shared write lock in temporary mode. A tab with memory-only data
  // must not erase preferences that belong to a persistent tab.
  check(button('Delete all data…').disabled, 'Unsafe temporary deletion')
  check(document.body.innerText.includes('This tab hasn’t saved anything'), 'Missing explanation for unavailable deletion')
  history.back()
  await waitFor(() => document.querySelector('.import-panel'), 'Library did not come back')

  // Browse the local index only. Each color has an independent picker.
  function sideCard(side: string) {
    const card = document.querySelector('.slot[aria-label="' + side + ' repertoires"]')
    check(card, 'Missing ' + side + ' library')
    return card
  }
  for (const [side, name] of [['White', 'Vienna Game'], ['Black', 'Sicilian Najdorf']]) {
    const card = sideCard(side)
    const search = card.querySelector<HTMLInputElement>('input[type=search]')
    const choices = () => Array.from(card.querySelectorAll<HTMLButtonElement>('.opening-list button[aria-label^="Import "]'))
    check(search?.offsetWidth && choices().length > 1, 'No default opening picker for ' + side)
    check(choices().every((b) => b.ariaLabel?.endsWith(' for ' + side)), 'Mixed study colors in ' + side)
    for (const label of ['Upload PGN', 'Lichess link', 'Paste PGN']) {
      check(button(label, card).offsetWidth, 'Hidden ' + label + ' for ' + side)
    }
    const list = card.querySelector<HTMLElement>('.opening-list')!
    check(list.scrollHeight > list.clientHeight && getComputedStyle(list).overflowY === 'auto', 'Openings must scroll inside the card')
    check(!card.querySelector('.opening-pages'), 'Unexpected opening pagination')
    choices()[0].focus()
    press('End')
    await waitFor(() => document.activeElement === choices().at(-1) && list.scrollTop > 0, 'Cannot reach final study')
    list.scrollTop = list.scrollHeight
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, name)
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await waitFor(() => choices().length === 1, 'Opening search did not filter ' + side)
    check(list.scrollTop === 0, 'Opening filter did not reset the list')
    check(choices()[0].ariaLabel === 'Import ' + name + ' for ' + side, 'Wrong filtered opening')
    search.focus()
    press('ArrowDown')
    check(document.activeElement === choices()[0], 'Could not reach the filtered import by keyboard')
    checkWidth()
  }

  // A failed read must not look like an empty library. Retry must show the original file.
  await saveFile(kv, 'reduce', 'w', 'Example.pgn', '1.e4 {Source note.} e5 *')
  // Something to keep now: the temporary library can be backed up, and still not restored over.
  document.querySelector<HTMLAnchorElement>('.app-head a.data-entry')!.click()
  await waitFor(() => document.title === 'OpenMoves · Your data' && !button('Create backup').disabled, 'Temporary library cannot be backed up')
  check(button('Restore backup…').disabled, 'Unsafe temporary restore')
  history.back()
  await waitFor(() => document.querySelector('.import-panel'), 'Library did not come back after Your data')
  const keys = kv.keys
  let rejectRead!: (error: Error) => void
  const pending = new Promise<string[]>((_, reject) => {
    rejectRead = reject
  })
  kv.keys = () => pending
  document.querySelector<HTMLAnchorElement>('nav a[href="#/reduce"]')!.click()
  await waitFor(() => document.querySelector('.slot-loading[role="status"]'), 'Missing library loading state')
  checkTools('#/reduce')
  rejectRead(new Error('Simulated read failure'))
  await waitFor(() => document.querySelector('.read-error[role="alert"]'), 'Missing library read error')
  check(!document.querySelector('.import-panel'), 'Failed read presented as an empty library')
  kv.keys = keys
  button('Retry').click()
  await waitFor(() => document.querySelector('article[aria-label="Example.pgn"]'), 'Retry did not recover the file')
  check(!document.querySelector('.read-error'), 'Stale read error after recovery')
  check(!document.querySelector('.hero p'), 'Returning users saw first steps')

  const menu = document.querySelector<HTMLButtonElement>('article [aria-haspopup="menu"]')!
  menu.focus()
  press('ArrowDown')
  await waitFor(() => document.activeElement?.textContent === 'Rename', 'Menu did not focus its first action')
  press('End')
  check(document.activeElement === button('Remove'), 'End did not reach Remove')
  press('Escape')
  await waitFor(() => !document.querySelector('[role="menu"]'), 'Escape did not dismiss menu')
  check(document.activeElement === menu, 'Focus did not return to the menu button')
  menu.click()
  await waitFor(() => document.querySelector('[role="menu"]'), 'Menu failed to reopen')
  checkWidth()
  press('ArrowDown')
  check(document.activeElement === button('Replace…'), 'ArrowDown did not reach Replace')
  button('Replace…').click()
  await waitFor(() => document.querySelector('.replace-head'), 'Could not replace repertoire')
  check(!document.querySelector('article .chip'), 'Replace offered a sample')
  check(!document.querySelector('article .opening-list'), 'Replace opened the Add picker')
  check(document.querySelector('article .dropzone'), 'Replace lost its upload button')
  check(sideCard('Black').querySelector('.opening-list'), 'Empty Reduce slot did not start with openings')
  button('Cancel').click()
  await waitFor(() => !document.querySelector('.replace-head'), 'Could not cancel Replace')
  const reduceCard = sideCard('White')
  button('+ Add repertoire', reduceCard).click()
  await waitFor(() => reduceCard.querySelector('.opening-list'), 'Add did not show White openings in Reduce')
  button('Cancel', reduceCard).click()
  await waitFor(() => !reduceCard.querySelector('.import-panel'), 'Could not cancel Add in Reduce')

  const get = kv.get
  kv.get = async () => {
    throw new Error('Simulated file read failure')
  }
  button('Review →').click()
  await waitFor(() => document.querySelector('.loading-card .error'), 'Missing file read error')
  kv.get = get
  button('Retry').click()
  await waitFor(() => document.querySelector('.nav-bottom'), 'Single line did not open')
  check(document.querySelector('.review .brand span')?.textContent === 'OpenMoves', 'Missing Reduce brand')
  await waitFor(() => document.title === 'OpenMoves · Reduce · Example', 'Wrong Reduce title')
  check(!document.querySelector('.nav-btns'), 'Single line offered unnecessary navigation')
  checkWidth()
  check(!button('Download PGN').classList.contains('primary'), 'Download should be secondary')
  check(button('Add to my repertoire').classList.contains('primary'), 'Missing primary practice action')
  button('Add to my repertoire').click()
  await waitFor(() => document.querySelector('.session-actions'), 'Could not practice a single line')
  const study = () => document.querySelector<HTMLDialogElement>('.study-dialog')
  const analysis = () => document.querySelector<HTMLElement>('main.game-page')
  const visible = () => study()?.innerText ?? analysis()?.innerText ?? ''
  button('Explore lines').focus()
  button('Explore lines').click()
  await waitFor(() => study()?.open, 'Missing explorer')
  press('ArrowRight')
  await waitFor(() => visible().includes('Source note.'), 'Missing source comment')
  press('ArrowRight')
  await waitFor(() => visible().includes('1…e5'), 'Missing opponent move')
  press('ArrowLeft')
  await waitFor(() => visible().includes('Source note.'), 'Did not return to the annotated move')
  const explorer = study()!.querySelector('.study-grid')!
  for (const key of nextKeys) {
    check(sendKey(explorer, key), 'Study did not handle Next ' + key)
    await waitFor(() => visible().includes('1…e5'), 'Study failed to advance')
    check(button('Next →', explorer).disabled && !sendKey(explorer, key), 'Study skipped the end of the line')
    press('ArrowLeft')
    await waitFor(() => visible().includes('Source note.'), 'Lost study Back')
  }
  checkWidth()
  study()!.close()
  await waitFor(() => !study(), 'Explorer did not close')
  check(document.activeElement === button('Explore lines'), 'Explorer did not return focus')

  // Study's old Review mistakes link opens Review for this repertoire.
  const studyUrl = location.hash
  location.hash += '/games'
  await waitFor(() => analysis()?.querySelector('.review-workspace'), 'The old Study link did not open Review')
  location.hash = studyUrl
  await waitFor(() => document.querySelector('.session-actions'), 'Could not return to Study')
  button('Learn 1 new move →').click()
  await waitFor(() => document.querySelector('cg-board'), 'Trainer did not start')
  checkTools('#/practice')
  check(document.querySelector('.trainer .brand span')?.textContent === 'OpenMoves', 'Missing trainer brand')
  check(document.title === 'OpenMoves · Study · White', 'Wrong Study title')
  check(document.querySelector('.live-settings:not([open])'), 'Study settings started expanded')
  check(!document.title.includes('Example') && !document.querySelector('.file-chip'), 'Trainer revealed a file name')
  check(document.querySelector('.temporary-banner'), 'Missing in-session storage warning')
  checkWidth()

  const timing = Array.from(document.querySelectorAll('.live-settings label'))
    .find(label => label.textContent?.includes('Advance automatically'))?.querySelector('input')
  check(timing && !timing.checked, 'Practice should wait for Next by default')
  for (const key of nextKeys) check(!sendKey(document.body, key), 'Unanswered exercise consumed Next')
  const originalUrl = location.hash
  const activeBoard = document.querySelector('.trainer cg-board')
  const practiceNav = document.querySelector<HTMLAnchorElement>('.trainer nav a[href="#/games"]')!
  practiceNav.focus()
  practiceNav.click()
  const leavePrompt = () => document.querySelector('.trainer dialog[open]')?.textContent ?? ''
  await waitFor(() => leavePrompt().includes('until reload'), 'Missing temporary progress prompt')
  check(document.activeElement === button('Keep studying'), 'Leaving should require an explicit choice')
  button('Keep studying').click()
  await waitFor(() => !document.querySelector('dialog[open]'), 'Could not keep studying')
  check(location.hash === originalUrl && document.querySelector('cg-board') === activeBoard, 'Cancel reset the board')
  check(document.activeElement === practiceNav, 'Cancel lost the navigation focus')

  // Delay and then fail a settings transaction that was already in progress when leaving.
  const write = kv.put
  let failWrite!: () => void
  kv.put = entries => Object.keys(entries).some(key => key.endsWith('/settings'))
    ? new Promise<void>((_, reject) => { failWrite = () => reject(new Error('Synthetic storage failure')) })
    : write(entries)
  const sounds = document.querySelector<HTMLButtonElement>('.trainer .sound-toggle')!
  sounds.click()
  await waitFor(() => failWrite, 'Expected the sound preference to be saved')
  button('Reduce this repertoire').click()
  await waitFor(() => document.querySelector('.trainer dialog[open]'), 'Missing leave prompt')
  check(button('End and leave').disabled && location.hash === originalUrl, 'Left before saving')
  kv.put = write
  failWrite()
  await waitFor(() => leavePrompt().includes('Leave without saving'), 'Failed save was hidden')
  check(location.hash === originalUrl && document.querySelector('cg-board') === activeBoard, 'Save failure closed practice')
  button('Retry').click()
  await waitFor(() => leavePrompt().includes('End and leave') && !button('End and leave').disabled, 'Could not retry save')
  button('End and leave').click()
  await waitFor(() => document.querySelector('.review .top-actions'), 'Could not reduce from an active session')
  button('Add to my repertoire').click()
  await waitFor(() => document.querySelector('.session-actions'), 'Could not return from Reduce')
  check(location.hash === originalUrl, 'Reduce created a duplicate Practice repertoire')

  // Use another synthetic slot with a scheduled review. A history must never
  // replace this repertoire, enroll game moves, or grade a position drill.
  const { readProgress, readSettings, readText, slotKey } = await import('../src/storage/slots')
  const { answer } = await import('../src/practice/srs')
  const { START_FEN } = await import('../src/pgn/types')
  const { positionKey } = await import('../src/repertoire')
  const slot = { color: 'w', id: 'feed000000000001' } as const
  const source = '1.e4 (1.Nf3 d5 2.d4 Nf6 3.c4) e5 *'
  const saved = { [positionKey(START_FEN) + '|e4']: answer(undefined, 'right', Date.now()) }
  await saveFile(kv, 'practice', slot, 'Batch.pgn', source)
  await kv.put({
    [slotKey('practice', slot, 'progress')]: saved,
    [slotKey('practice', slot, 'settings')]: { autoNext: true, advanceDelay: 500 },
  })
  const settings = await readSettings(kv, slot)
  const writes: string[] = []
  kv.put = entries => {
    writes.push(...Object.keys(entries))
    return write(entries)
  }
  location.hash = '#/practice/white/' + slot.id
  await waitFor(() => document.querySelector('.setup-title h1')?.textContent === 'Batch', 'Missing test repertoire')
  // A remount with an old document must not republish progress or preferences.
  const summaryKey = slotKey('practice', slot, 'summary')
  await waitFor(() => writes.includes(summaryKey), 'Missing initial library counts')
  await new Promise(resolve => setTimeout(resolve, 450))
  kv.put = write
  check(writes.filter(key => key.includes(slot.id)).every(key => key === summaryKey), 'Viewing a file rewrote saved answers or settings')
  const groups = () => analysis()!.querySelectorAll<HTMLButtonElement>('.departure-groups button')
  // This harness lives under /tests/, away from the app's bundled engine. Opponent deviations
  // are searched here, never scored, and the checks after them never need an evaluation.
  const { analysis: engine } = await import('../src/engine/analysis')
  engine.setEnabled(false)
  const fetchBefore = window.fetch
  const when = Date.parse('2024-02-29T22:30:00Z')

  // A Black repertoire too, so both sides list saved repertoires and offer + Add repertoire.
  await saveFile(kv, 'practice', { color: 'b', id: 'feed000000000002' }, 'Black.pgn', '1.e4 e5 (1...c5 2.Nf3 d6) 2.Nf3 Nc6 *')

  // Leaving the slot flushes any pending progress writes.
  location.hash = '#/practice'
  await waitFor(() => document.querySelector('article.saved-repertoire'), 'Could not return to library')
  for (const side of ['White', 'Black']) {
    const card = sideCard(side)
    button('+ Add repertoire', card).click()
    await waitFor(() => card.querySelector('.opening-list'), 'Add did not start with openings for ' + side)
    for (const [method, field] of [['Lichess link', 'input[type=text]'], ['Paste PGN', 'textarea']]) {
      button(method, card).click()
      await waitFor(() => card.querySelector('.import-panel ' + field), 'Could not switch to ' + method)
      if (method === 'Paste PGN') press('Escape')
      else button('Browse openings', card).click()
      await waitFor(() => card.querySelector('input[type=search]:focus'), 'Could not return to openings')
    }
    button('Cancel', card).click()
    await waitFor(() => !card.querySelector('.import-panel'), 'Could not cancel Add for ' + side)
  }
  check(JSON.stringify(await readProgress(kv, slot)) === JSON.stringify(saved), 'Bulk check changed review data')
  check(JSON.stringify(await readSettings(kv, slot)) === JSON.stringify(settings), 'Bulk check changed settings')
  check((await readText(kv, 'practice', slot)) === source, 'Bulk check replaced the repertoire')
  for (const key of await kv.keys()) check(!JSON.stringify(await kv.get(key)).includes('Robin'), 'Saved game history')

  const card = document.querySelector('article[aria-label="Batch.pgn"]')!
  check(button('Study →', card).classList.contains('primary'), 'Study lost its primary action')
  const actions = Array.from(card.querySelectorAll('.row-actions > button'), (b) => b.textContent?.trim())
  check(actions.join('|') === 'Study →|Review mistakes|Reduce', 'Card actions should be Study, Review mistakes, then Reduce')
  check(!button('Reduce', card).classList.contains('primary'), 'Reduce should be secondary')
  button('Reduce', card).click()
  const alternative = () => document.querySelector<HTMLButtonElement>('.cand-toggle[title*="Nf3"]')
  await waitFor(() => alternative(), 'Missing first branch')
  check(document.querySelector('[aria-label="Filter by side"] [aria-checked="true"]')?.textContent === 'My moves',
    'New Reduce review must start at my moves')
  const reduceNext = button('Next →')
  const editable = document.createElement('div')
  editable.contentEditable = 'true'
  document.body.append(editable)
  for (const key of nextKeys) {
    check(!sendKey(editable, key), 'Shortcut took over editable content')
    check(!sendKey(alternative()!, key), 'Shortcut took over a candidate switch')
    const handled = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    handled.preventDefault()
    document.body.dispatchEvent(handled)
    await new Promise(resolve => requestAnimationFrame(resolve))
    check(!reduceNext.disabled && alternative(), 'Previously handled key advanced Reduce')
    check(sendKey(document.body, key), 'Missing Reduce Next ' + key)
    await waitFor(() => reduceNext.disabled, 'Reduce Next did not reach summary')
    check(!sendKey(document.body, key), 'Disabled Reduce Next consumed key')
    sendKey(document.body, 'ArrowLeft')
    await waitFor(() => alternative(), 'Lost Reduce Back')
  }
  editable.remove()
  for (const enabled of [false, true]) {
    await waitFor(() => alternative(), 'Missing original alternative')
    check(alternative()!.ariaChecked === String(!enabled), 'Lost switch state')
    for (const row of document.querySelectorAll('.cand')) {
      const move = row.querySelector('.cand-move')!.getBoundingClientRect()
      const actions = row.querySelector('.cand-side')!.getBoundingClientRect()
      check(move.right <= actions.left || move.bottom <= actions.top, 'Actions cover the Reduce switch')
    }
    alternative()!.click()
    await waitFor(() => alternative()?.ariaChecked === String(enabled), 'Switch did not change')
    checkWidth()
    button('Add to my repertoire').click()
    await waitFor(() => document.querySelector('.session-actions'), 'Missing practice setup after save')
    check(location.hash === '#/practice/white/' + slot.id, 'Wrong Practice identity after saving')
    check((await readText(kv, 'practice', slot))?.includes('Nf3') === enabled, 'Unexpected playable moves')
    check(JSON.stringify(await readProgress(kv, slot)) === JSON.stringify(saved), 'Lost scheduled review')
    if (!enabled) control('Reduce this repertoire').click()
  }

  // Cached review uses the same position matcher, with one validated union of books.
  await saveFile(kv, 'practice', { color: 'w', id: 'feed000000000003' }, 'Second.pgn', '1.d4 d5 *')
  const { saveGameUsername } = await import('../src/storage/gameUsernames')
  saveGameUsername('lichess', 'Fixture')
  saveGameUsername('chesscom', 'OtherFixture')
  let downloads = 0
  window.fetch = async (input, init) => {
    downloads++
    check(new Request(input, init).url.startsWith('https://lichess.org/api/games/user/fixture?'), 'Unexpected provider')
    if (downloads !== 1) return new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
    })
    return new Response(['d4', 'c4', 'e4 Qz9'].map((moves, i) => JSON.stringify({
      id: 'fixture' + i, createdAt: when + i, variant: 'standard', status: 'mate', moves,
      players: { white: { user: { name: 'Fixture' } }, black: { user: { name: 'Pat' } } },
    })).join('\n'))
  }
  try {
    control('Review mistakes').click()
    const provider = () => document.querySelector('.account-card[data-provider=lichess]')!
    const otherBook = () => Array.from(document.querySelectorAll('.book-list label'))
      .find((label) => label.textContent === 'Second')?.querySelector('input')
    await waitFor(() => provider() && !button('Load all games', provider()).disabled, 'Missing saved game setup')
    checkTools('#/games')
    check(!otherBook()?.checked && !downloads, 'Shortcut used the wrong books or downloaded automatically')
    const phone = window.matchMedia('(max-width: 800px)').matches
    const filterPanel = () => document.querySelector<HTMLElement>('.review-filters')!
    const initial = document.querySelector<SVGSVGElement>('.review-placeholder .board')?.getBoundingClientRect()
    check(initial && initial.width > 200, 'Show an oriented board before the first import')
    function checkOrder() {
      const items = Array.from(filterPanel().querySelectorAll('.comparison-mode, .review-books, .account-card, .review-sources > button, .encounter-settings'))
      check(items.length === 6 && items[0].classList.contains('comparison-mode') &&
        items[1].classList.contains('review-books') && items[2] === provider() &&
        items[3].getAttribute('data-provider') === 'chesscom' && items[4].textContent === 'Upload PGN' &&
        items[5].classList.contains('encounter-settings'), 'Review filters moved')
      check(items[0].querySelector('button')?.textContent === 'My deviations', 'My deviations must be first')
      // One Advanced settings: the encounter limit and the switch for several accounts per site.
      const summaries = Array.from(filterPanel().querySelectorAll('summary'), (s) => s.textContent)
      check(items[5].querySelector('summary')?.textContent === 'Advanced settings' &&
        !!items[5].querySelector('.encounter-limit input') && !!items[5].querySelector('.account-options input[type="checkbox"]') &&
        summaries.filter((s) => s?.startsWith('Advanced')).length === 1, 'Review should have one Advanced settings')
    }
    checkOrder()
    const recentLimit = () => document.querySelector<HTMLInputElement>('.encounter-limit input')!
    check(recentLimit().value === '10' && !!recentLimit().closest('.encounter-limit')?.textContent?.includes('(default 10)'),
      'Wrong default encounter limit')
    // Types a number of encounters per position and applies it with Enter.
    async function setLimit(value: string) {
      const field = recentLimit()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
      field.dispatchEvent(new Event('input', { bubbles: true }))
      await new Promise(requestAnimationFrame)
      recentLimit().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    }
    const setup = filterPanel().getBoundingClientRect()
    check(phone ? setup.top >= initial.bottom : setup.right <= initial.left, 'Setup pushed the initial board down')
    if (phone) check(button('Set up games').getAttribute('aria-controls') === filterPanel().id, 'Missing account setup shortcut')
    button('Load all games', provider()).click()
    await waitFor(() => visible().includes('2 of 2') && groups().length === 1, 'Missing first repertoire departures')
    checkOrder()
    // A partial history is its own warning (errors use the expandable Review status). Closing it
    // leaves nothing behind until it changes, while the results stay marked Partial.
    const notice = () => document.querySelector<HTMLElement>('.review-warning.partial-notice')
    await waitFor(() => notice()?.innerText.includes('Skipped 1 game'), 'Missing partial history notice')
    check(!notice()?.innerText.includes('Chess.com') && !provider().textContent?.includes('unreadable'),
      'A missing optional source or a duplicate warning appeared in Review')
    check(notice()!.innerText.includes('Partial results') && notice()!.innerText.includes('unreadable'),
      'The partial notice should name the skipped game')
    notice()!.querySelector<HTMLButtonElement>('[aria-label="Close the partial results warning"]')!.click()
    await waitFor(() => !notice() && document.activeElement === document.querySelector('.review-stage'),
      'Closing the partial notice did not return focus to the board')
    const marker = document.querySelector<HTMLElement>('.review-stage .partial-label')
    check(marker?.textContent === 'Partial' && marker.title.includes('unreadable'),
      'The results should stay marked partial, with the skipped game, after closing the notice')
    const diagram = () => document.querySelector<HTMLElement>('.review-stage .analysis-board')!
    const boardBox = diagram().getBoundingClientRect()
    const details = document.querySelector<HTMLElement>('.departure-info')!
    const ranking = document.querySelector<HTMLElement>('.position-ranking')!
    check(ranking.querySelector('h2')?.textContent === 'Deviations', 'Unexpected ranking label')
    check(details.getBoundingClientRect().top >= boardBox.bottom, 'Position details must follow the board')
    if (window.innerWidth >= 1150) {
      const box = ranking.getBoundingClientRect()
      check(box.left >= boardBox.right && box.top <= boardBox.top && box.width < boardBox.width,
        'The ranked list should start beside the board')
    }
    check(boardBox.width > 200 && boardBox.bottom <= window.innerHeight, 'Board is not visible on entry')
    check(document.querySelector('.game-summary-card')!.getBoundingClientRect().top >= boardBox.bottom,
      'Summary should follow the board')
    if (phone) {
      check(filterPanel().hidden && button('Filters').getAttribute('aria-expanded') === 'false', 'Filters should start closed')
      button('Filters').click()
      await waitFor(() => document.activeElement === filterPanel(), 'Opening filters lost focus')
      press('Escape')
      await waitFor(() => filterPanel().hidden && document.activeElement === button('Filters'), 'Escape should return focus')
      button('Filters').click()
      await waitFor(() => !filterPanel().hidden, 'Cannot reopen filters')
    } else {
      check(filterPanel().getBoundingClientRect().right <= boardBox.left, 'Filters should sit beside the board')
      check(!document.querySelector('.filter-toggle'), 'Wide screens keep the filters open, with no button to hide them')
    }
    otherBook()!.click()
    await waitFor(() => groups()[0]?.innerText.includes('1 of 2'), 'Second repertoire did not cover d4')
    button('Opponent deviations').click()
    await waitFor(() => document.querySelector('.comparison-mode button[aria-pressed=true]')?.textContent === 'Opponent deviations'
      && !!document.querySelector('.deviation-results') && !groups().length, 'Could not switch to Opponent deviations')
    button('My deviations').click()
    await waitFor(() => groups()[0]?.innerText.includes('1 of 2'), 'Missing local recent encounters')
    const sourceToggle = provider().querySelector<HTMLInputElement>('input[type=checkbox]')!
    sourceToggle.click()
    await waitFor(() => !document.querySelector('.game-results'), 'Deselected source still visible')
    sourceToggle.click()
    await waitFor(() => groups()[0]?.innerText.includes('1 of 2'), 'Could not restore local source')
    // The same warning stays closed when its source is selected again; the results stay partial.
    check(!notice() && document.querySelector('.review-stage .partial-label')?.getAttribute('title')?.includes('unreadable'),
      'A reselected source should keep its closed warning closed and its results marked partial')
    check(recentLimit().value === '10', 'Recent limit missing after changing modes')
    await setLimit('1')
    await waitFor(() => groups()[0]?.innerText.includes('1 of 1'), 'Cached comparison kept older moves')
    await setLimit('20')
    await waitFor(() => groups()[0]?.innerText.includes('1 of 2'), 'Short history used the limit as the denominator')
    button('Use default').click()
    await waitFor(() => visible().includes('Last 10 per position · 1 flagged'), 'Did not restore ten encounters')
    check(downloads === 1, 'Local comparison triggered another download')
    checkWidth()
    button('Update games', provider()).click()
    await waitFor(() => Number(downloads) === 2, 'Update did not start')
    button('Cancel', provider()).click()
    await waitFor(() => provider().textContent?.includes('Cancelled.'), 'Cancel submitted another update')
    check(Number(downloads) === 2 && groups().length === 1, 'Cancel cleared saved results or retried')

    // An uploaded PGN is a card of its own beside the accounts: its games count while it is
    // checked and your name in them is known, and Delete removes it from this browser.
    const pgnCard = () => filterPanel().querySelector<HTMLElement>('.pgn-card')
    const pgnInput = filterPanel().querySelector<HTMLInputElement>('.review-sources input[type=file]')!
    const upload = new DataTransfer()
    upload.items.add(new File(['[White "Robin"]\n[Black "Pat"]\n[Date "2024.02.20"]\n\n1.b3 e5 *\n\n' +
      '[White "Kim"]\n[Black "Lee"]\n[Date "2024.02.21"]\n\n1.e4 e5 *'], 'club.pgn'))
    pgnInput.files = upload.files
    pgnInput.dispatchEvent(new Event('change', { bubbles: true }))
    const pgnName = () => pgnCard()?.querySelector<HTMLSelectElement>('.game-player select')
    await waitFor(() => pgnName(), 'Missing the uploaded PGN, or the choice of your name in it')
    check(pgnCard()!.getAttribute('aria-label') === 'PGN club.pgn' && pgnCard()!.innerText.includes('2 games') &&
      pgnCard()!.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked, 'The PGN card should name the file, count its games and start checked')
    check(groups()[0]?.innerText.includes('1 of 2'), 'Counted a PGN before knowing your name in it')
    pgnName()!.value = 'Robin'
    pgnName()!.dispatchEvent(new Event('change', { bubbles: true }))
    await waitFor(() => groups()[0]?.innerText.includes('2 of 3'), 'The PGN’s game did not count')
    pgnCard()!.querySelector<HTMLInputElement>('input[type=checkbox]')!.click()
    await waitFor(() => groups()[0]?.innerText.includes('1 of 2'), 'An unchecked PGN still counted')
    button('Delete', pgnCard()!).click()
    await waitFor(() => document.querySelector('dialog[open]')?.textContent?.includes('club.pgn'), 'Missing the question before deleting a PGN')
    button('Delete', document.querySelector('dialog[open]')!).click()
    await waitFor(() => !pgnCard() && !document.querySelector('dialog[open]'), 'The deleted PGN is still listed')
    check(!(await kv.keys()).some((key) => key.startsWith('pgn-files/')), 'The deleted PGN is still saved')
    if (phone) {
      button('View board').click()
      await waitFor(() => filterPanel().hidden && document.activeElement?.classList.contains('review-stage'),
        'View board should focus the review')
      check(diagram().getBoundingClientRect().top >= 0, 'View board scrolled past the position')
    }
    document.querySelector<HTMLAnchorElement>('nav a[href="#/practice"]')!.click()
    await waitFor(() => document.querySelector('article[aria-label="Batch.pgn"]'), 'Missing review shortcut')
    button('Review mistakes', document.querySelector('article[aria-label="Batch.pgn"]')!).click()
    await waitFor(() => analysis() && groups()[0]?.innerText.includes('2 of 2'), 'Card did not reuse the right local history')
    document.querySelector<HTMLAnchorElement>('nav a[href="#/games"]')!.click()
    await waitFor(() => otherBook()?.checked && groups()[0]?.innerText.includes('1 of 2'), 'Review did not use all books')
    check(location.hash === '#/games' && document.querySelector('h1')?.textContent === 'Review mistakes',
      'Review should show opening departures at the existing route')
    check(Number(downloads) === 2, 'Navigation caused a download')
    check(JSON.stringify(await readProgress(kv, slot)) === JSON.stringify(saved), 'Comparison changed review data')
  } finally {
    window.fetch = fetchBefore
  }

  // Learn spans all selected new moves. Emptying the chapter selection must
  // leave the drill without starting an unrelated round or trapping focus.
  const book = { color: 'w', id: '1ea0000000000001' } as const
  await saveFile(kv, 'practice', book, 'Continuous.pgn',
    '[Event "Line A"]\n1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Ba4 Nf6 5.O-O Be7 6.Re1 *\n\n[Event "Line B"]\n1.d4 *')
  location.hash = '#/practice/white/' + book.id
  await waitFor(() => document.querySelector('.setup-title h1')?.textContent === 'Continuous', 'Missing learning fixture')
  button('Learn 7 new moves →').click()
  await waitFor(() => document.querySelector('.drill-stats h2')?.textContent?.includes('0 of 7 new moves'), 'Learning was capped')
  const chapters = document.querySelector<HTMLElement>('.live-settings .chapter-bulk')!
  button('None', chapters).click()
  await waitFor(() => document.querySelector('.practice-setup [role="status"][tabindex="-1"]'), 'Learning did not exit to setup')
  check(document.activeElement?.textContent === 'No more new moves in this selection.', 'Missing focused exhaustion notice')
  check(!document.querySelector('.trainer') && !document.body.innerText.includes('Session complete'), 'Unexpected completion page')
  check(!document.querySelector('.session-actions button'), 'Offered a drill for an empty selection')
  button('All', document.querySelector('.chapter-bulk')!).click()
  await waitFor(() => document.querySelector('.session-actions button'), 'Could not expand the selection again')
  check(!document.querySelector('.practice-setup [role="status"][tabindex="-1"]'), 'Stale exhaustion notice')
  check(!Object.keys(await readProgress(kv, book)).length, 'Changing selection recorded an answer')
  checkWidth()
}

const result = document.querySelector('#result')!
run().then(
  () => {
    document.title = result.textContent = 'PASS — OpenMoves browser tests'
  },
  (error: Error) => {
    document.title = result.textContent = `FAIL — ${error.message}`
  },
)
