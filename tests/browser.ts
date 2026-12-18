// Open /tests/browser.html on the Vite dev server. Only the test document
// gets these storage overrides, before any application modules load.
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

async function waitFor(test: () => unknown, message: string) {
  const deadline = performance.now() + 5000
  while (!test()) {
    check(performance.now() < deadline, message)
    await new Promise((resolve) => setTimeout(resolve, 16))
  }
}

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
  check(document.body.innerText.includes('Deletion needs access to saved data'), 'Missing explanation for unavailable deletion')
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

  // Exercise the original bookmarked per-repertoire search, including Back/Forward.
  location.hash += '/games'
  await waitFor(() => analysis(), 'Missing game check')
  check(!study() && location.hash.endsWith('/games'), 'Checker did not open on its own page')
  check(analysis()?.querySelector('h1')?.textContent === 'Review mistakes', 'Missing game checker title')
  const sources = Array.from(analysis()!.querySelectorAll('[aria-label="Game source"] button'), (b) => b.textContent)
  check(sources.join('|') === 'Lichess|Chess.com|PGN', 'Wrong source order')
  check(button('Lichess').getAttribute('aria-pressed') === 'true', 'Lichess was not selected by default')
  check(button('Last few encounters').getAttribute('aria-pressed') === 'true', 'Missing default last-five comparison')
  const recentLimit = () => document.querySelector<HTMLSelectElement>('.encounter-settings select')!
  check(recentLimit().value === '5' && recentLimit().options.length === 20, 'Wrong default encounter limit')
  check(button('Load all games').disabled && !analysis()?.querySelector('textarea'), 'Should wait for a username')
  async function choosePgn(recent = false) {
    button('PGN').click()
    await waitFor(() => analysis()?.querySelector('textarea'), 'Missing PGN input')
    if (!recent) button('First departure').click()
    await waitFor(() => button(recent ? 'Last few encounters' : 'First departure').getAttribute('aria-pressed') === 'true',
      'Wrong PGN comparison mode')
  }
  async function leaveGames() {
    button('← Back to Study').click()
    await waitFor(() => document.querySelector('.session-actions'), 'Could not return to Study')
    await waitFor(() => document.activeElement === control('Review mistakes'), 'Did not restore Review mistakes focus')
    check(!analysis() && !location.hash.endsWith('/games'), 'Stale game view')
  }
  await choosePgn()
  check(visible().includes('Check games from a PGN against your'), 'Missing PGN guidance')
  check(visible().includes('Games stay in this tab'), 'Missing local-only notice')
  checkWidth()
  const pasteGame = (text: string) => {
    const input = analysis()!.querySelector('textarea')!
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const gameError = () => analysis()?.querySelector('[role="alert"]')
  const checkInvalidGame = async () => {
    pasteGame('1. e4 e5 2. Qz9 *')
    button('Check PGN').click()
    await waitFor(() => gameError()?.textContent?.includes('Qz9'), 'Missing invalid move error')
  }
  await checkInvalidGame()
  pasteGame('1.e4 c5')
  check(!gameError(), 'Stale game error after editing the PGN')
  button('Check PGN').click()
  await waitFor(() => visible().includes('Your opponent played 1…c5'), 'Missing opponent departure')
  check(!visible().includes('Practice this position'), 'Offered a drill for the wrong side')
  button('Check another PGN').click()
  await waitFor(() => analysis()?.querySelector('textarea'), 'Could not check another game')
  await checkInvalidGame()
  const files = new DataTransfer()
  files.items.add(new File(['1.d4 {Private game.} d5 *'], 'game.pgn'))
  const upload = analysis()!.querySelector<HTMLInputElement>('input[type=file]')!
  upload.files = files.files
  upload.dispatchEvent(new Event('change', { bubbles: true }))
  check(!gameError(), 'Stale game error while reading a replacement file')
  await waitFor(() => !!analysis()?.querySelector('.departure-board'), 'Missing single game position')
  check(visible().includes('1.d4') && visible().includes('1.e4') && !visible().includes('Private game.'), 'Wrong game context')
  button('1.e4 →').click()
  await waitFor(() => visible().includes('Source note.'), 'Missing prepared move source')
  check(!study(), 'Opened a modal in game analysis')
  button('← Back to game').click()
  await waitFor(() => visible().includes('Practice this position'), 'Lost game after exploring')

  checkWidth()
  button('Practice this position').click()
  await waitFor(() => analysis()?.querySelector('cg-board') && visible().includes('Return to results'), 'Missing game exercise')
  check(document.querySelector('.analysis-feedback h2')?.textContent === 'White to move', 'Exercise gave away the move')
  button('Show move').click()
  await waitFor(() => document.querySelector('.analysis-feedback h2')?.textContent === 'Play 1.e4', 'Missing game hint')
  button('Return to results').click()
  await waitFor(() => !!analysis()?.querySelector('.departure-board') && visible().includes('Practice this position'), 'Lost single game after practice')
  await leaveGames()
  check(document.querySelector('.counts')?.textContent?.includes('1 new'), 'Game check changed the review schedule')
  for (const key of await kv.keys()) {
    check(!JSON.stringify(await kv.get(key)).includes('Private game.'), 'Stored game PGN')
  }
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
  const tagged = (moves: string) => `[White "Robin"]\n[Black "Pat"]\n${moves} *`
  const historyPgn = [
    tagged('1.d4'),
    '[White "Pat"]\n[Black "robin"]\n1.e4 c5 *',
    tagged('1.e4 c5'),
    tagged('1.e4 e5 2.Qz9'),
    tagged('1.e4 e5 2.Nf3'),
    tagged('1.e4 e5'),
    tagged('1.d4 d5 2.Nf3 Nf6 3.e3'),
    '1.e4 *',
    '[Site "https://lichess.org/ab234567"]\n' + tagged('1.Nf3 d5 2.d4 Nf6 3.g3'),
    '[Site "https://lichess.org/ab234567/white"]\n' + tagged('1.Nf3 d5 2.d4 Nf6 3.g3'),
  ].join('\n\n')
  const results = () => Array.from(analysis()!.querySelectorAll<HTMLButtonElement>('[aria-label="Game results"] button'))
  const groups = () => analysis()!.querySelectorAll<HTMLButtonElement>('.departure-groups button')
  const selected = () => analysis()!.querySelector<HTMLButtonElement>('.departure-groups button[aria-pressed=true]')
  function play(text: string) {
    const input = analysis()!.querySelector<HTMLInputElement>('[aria-label="Your move"]')
    check(input && !input.readOnly, 'Expected a playable analysis board')
    const keyboard = input.closest('details')
    if (keyboard && !keyboard.open) keyboard.querySelector('summary')!.click()
    input.focus()
    input.value = text
    input.form!.requestSubmit()
  }
  for (const mode of ['paste', 'upload']) {
    location.hash += '/games'
    await waitFor(() => analysis(), 'Missing bulk input')
    await choosePgn()
    if (mode === 'paste') {
      pasteGame(historyPgn)
      button('Check PGN').click()
    } else {
      const files = new DataTransfer()
      files.items.add(new File([historyPgn], 'history.pgn'))
      const upload = analysis()!.querySelector<HTMLInputElement>('input[type=file]')!
      upload.files = files.files
      upload.dispatchEvent(new Event('change', { bubbles: true }))
    }
    await waitFor(() => analysis()?.querySelector('.game-player select'), 'Missing player selection')
    check(!results().length, 'Attributed games before confirming the player')
    const player = analysis()!.querySelector('select')!
    player.value = 'Robin'
    player.dispatchEvent(new Event('change', { bubbles: true }))
    await waitFor(() => results().length === 2, 'Incorrect number of PGN departures')
    check(groups().length === 2 && selected() === groups()[0], 'Expected highest frequency position first')
    check(visible().includes('3.e3') && visible().includes('3.g3') && visible().includes('3.c4'), 'Missing moves')
    check(visible().includes('not engine-scored'), 'Unclear comparison type')
    check(results().every((row) => row.innerText.includes('3.')), 'Matching games included other positions')
    const board = () => analysis()!.querySelector('.analysis-board')!
    check(board().getAttribute('aria-label')?.includes('2.Nf3 Nf6'), 'Missing transposed line')
    check(board().querySelectorAll('.arrow-played').length === 2 && board().querySelectorAll('.arrow-keep').length === 1,
      'Plotted the wrong departures or preparation')
    const pawnSquares = () => Array.from(board().querySelectorAll('cg-board piece.white.pawn'), (p) =>
      (p as Element & { cgKey: string }).cgKey)
    await waitFor(() => pawnSquares().includes('e2') && pawnSquares().includes('g2'), 'Board advanced past the departure')
    button('2 games ↓').click()
    await waitFor(() => document.activeElement?.textContent === 'Matching games (2)', 'Could not jump to matching games')
    groups()[0].focus()
    press('ArrowDown')
    await waitFor(() => document.activeElement === groups()[1] && selected() === groups()[1], 'Keyboard selection')
    check(results().length === 1 && board().getAttribute('aria-label')?.includes('Starting position'), 'Missing singleton')
    press('Home')
    // Home moves focus on the next animation frame. Wait for it before typing.
    await waitFor(() => selected() === groups()[0] && document.activeElement === selected(), 'Could not return to first position')
    if (mode === 'paste') {
      play('Qz9')
      await waitFor(() => visible().includes('Enter a legal move'), 'Accepted invalid keyboard input')
      const field = document.activeElement!
      const next = button('Next →', analysis()!)
      check(next.getAttribute('aria-keyshortcuts') === 'ArrowRight ArrowDown Space Enter', 'Missing Next shortcuts')
      for (const key of nextKeys) {
        check(!sendKey(field, key), 'Position shortcut hijacked the move field')
        for (const option of ['altKey', 'shiftKey', 'metaKey', 'ctrlKey', 'isComposing'])
          check(!sendKey(document.body, key, { [option]: true }), 'Consumed modified shortcut ' + option)
      }
      let clicks = 0
      next.addEventListener('click', () => clicks++)
      for (const [i, key] of nextKeys.entries()) {
        play('c4')
        await waitFor(() => visible().includes('In prep · 3.c4'), 'Lost move before shortcut')
        sendKey(document.body, key, { repeat: true })
        check(clicks === i, 'Repeat advanced a position')
        check(sendKey(document.body, key), 'Missing position shortcut ' + key)
        await waitFor(() => selected() === groups()[1], 'Did not advance to the next position')
        check(sendKey(document.body, key, { repeat: true }), 'Held Next leaked into the following position')
        document.body.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }))
        check(clicks === i + 1 && !sendKey(document.body, key), 'Double activation or enabled last Next')
        check(!study() && !document.querySelector('.trainer'), 'Left analysis when advancing')
        groups()[0].click()
        await waitFor(() => selected() === groups()[0] && analysis()?.querySelector('.analysis-move'), 'Could not switch back')
        if (i === 0) {
          // Leave the next board before the old 500 ms timer would fire.
          await new Promise(resolve => setTimeout(resolve, 650))
          check(selected() === groups()[0], 'Old timer moved the new board')
        }
      }
      play('c4')
      await waitFor(() => selected() === groups()[1], 'Explicit auto-advance ignored')
      groups()[0].click()
      await waitFor(() => selected() === groups()[0], 'Could not return after auto-advance')
    }
    button('All checked games').click()
    await waitFor(() => results().length === 6, 'Incorrect number of games as White')
    const moves = ['1.d4', '1…c5', 'Line ended before 2.Nf3', 'Full match', '3.e3', '3.g3']
    check(results().every((r, i) => r.innerText.includes(moves[i])), 'Wrong game order or departure')
    // By its summary: on a phone, the open "Type a move" disclosure comes first.
    const skipped = Array.from(analysis()!.querySelectorAll('details'))
      .find((details) => /\bskipped\b/.test(details.querySelector('summary')?.textContent ?? ''))!
    check(skipped, 'Missing skipped games')
    skipped.open = true
    for (const reason of ['You played Black', 'Qz9', 'Missing player names', 'Duplicate game']) {
      check(skipped.innerText.includes(reason), 'Missing reason for skipping a game')
    }
    checkWidth()
    analysis()!.querySelector<HTMLInputElement>('input[type=checkbox]')!.click()
    await waitFor(() => visible().includes('7 checked'), 'Opt-in included the wrong games')
    button('All checked games').click()
    await waitFor(() => results().length === 7, 'Missing result after changing filter')
    results()[0].click()
    await waitFor(() => visible().includes('You played 1.d4'), 'Could not inspect a game')
    button('Practice this position').click()
    await waitFor(() => analysis()?.querySelector('cg-board') && visible().includes('Return to results'), 'Missing unscored practice')
    check(!analysis()?.querySelector('.analysis-arrows, .prepared, .game-score, .checked-games'), 'Practice revealed moves')
    check(selected() === groups()[1] && !visible().includes('3.c4'), 'Wrong position or leaked line during practice')
    button('Show move').click()
    await waitFor(() => document.querySelector('.analysis-feedback h2')?.textContent === 'Play 1.e4', 'Wrong practice move')
    button('Return to results').click()
    await waitFor(() => analysis() && results().length === 7 && document.activeElement === results()[0], 'Lost the game list or filters after practice')
    check(visible().includes('You played 1.d4') && selected() === groups()[1], 'Lost open game after practice')
    button('Check another PGN').click()
    await waitFor(() => analysis()?.querySelector('textarea'), 'Missing new search')
    pasteGame([tagged('1.e4 c5'), tagged('1.e4 e5'), tagged('1.e4 e5 2.Nf3')].join('\n\n'))
    button('Check PGN').click()
    await waitFor(() => analysis()?.querySelector('select'), 'Missing no-departure PGN prompt')
    const select = analysis()!.querySelector('select')!
    select.value = 'Robin'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await waitFor(() => visible().includes('No deviations by you'), 'Missing no-departure state')
    check(!groups().length && results().length === 3 && !analysis()?.querySelector('.board'), 'Incorrect empty analysis')
    button('Check another PGN').click()
    await waitFor(() => analysis()?.querySelector('textarea'), 'Cannot reset PGN')
    await leaveGames()
  }
  // Missing dates require an explicit file order. Only the last five
  // encounters count, even when the earliest game is the only departure.
  location.hash += '/games'
  await waitFor(() => analysis(), 'Missing recent game checker')
  await choosePgn(true)
  pasteGame(['1.d4', ...Array(5).fill('1.e4')].map(tagged).join('\n\n'))
  button('Check PGN').click()
  await waitFor(() => analysis()?.querySelector('.game-player select'), 'Missing recent player')
  function choose(select: HTMLSelectElement, value: string) {
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }
  choose(analysis()!.querySelector('select')!, 'Robin')
  await waitFor(() => visible().includes('Some dates are missing'), 'Missing chronology warning')
  check(!groups().length, 'Guessed order of undated games')
  // Read again each time: below the widest layout, choosing a position moves the summary with
  // these controls after the board, which replaces them.
  const order = () => analysis()!.querySelectorAll<HTMLSelectElement>('.game-player select')[1]
  choose(order(), 'oldest')
  await waitFor(() => visible().includes('No deviations in the latest'), 'Five matches did not clear departure')
  choose(recentLimit(), '6')
  await waitFor(() => results().length === 6 && visible().includes('1 deviation in 6 encounters'), 'Lost the sixth encounter')
  choose(recentLimit(), '1')
  await waitFor(() => !groups().length && visible().includes('No deviations in the latest encounter'), 'Old PGN result persisted')
  order().focus()
  choose(order(), 'newest')
  await waitFor(() => results().length === 1 && visible().includes('1 deviation in 1 encounter'), 'Wrong latest encounter')
  check(document.activeElement === order(), 'Changing the file order lost focus')
  choose(recentLimit(), '5')
  await waitFor(() => results().length === 5, 'Could not reverse file order')
  check(visible().includes('1 deviation in 5 encounters') && visible().includes('Date unknown'), 'Incorrect undated visits')
  checkWidth()
  button('Check another PGN').click()
  await waitFor(() => analysis()?.querySelector('textarea'), 'Cannot reset recent PGN')
  pasteGame(['1.d4', '1.c4', '1.Nf3 d5 2.d4 Nf6 3.e3'].map(tagged).join('\n\n'))
  button('Check PGN').click()
  await waitFor(() => analysis()?.querySelector('.game-player select'), 'Missing recent player')
  choose(analysis()!.querySelector('select')!, 'Robin')
  await waitFor(() => analysis()?.querySelectorAll('.game-player select').length === 2, 'Missing recent file order')
  choose(analysis()!.querySelectorAll('select')[1], 'oldest')
  await waitFor(() => groups().length === 2, 'Missing recent positions')
  check(groups()[0].innerText.includes('2 of 3') && groups()[1].innerText.includes('1 of 1'), 'Wrong recent counts')
  button('Practice this position').click()
  await waitFor(() => visible().includes('Show move'), 'Could not practice recent positions')
  groups()[0].focus()
  press('End')
  await waitFor(() => selected() === groups()[1] && document.activeElement === selected(), 'No recent keyboard navigation')
  check(visible().includes('Show move'), 'Lost practice when switching')
  press('ArrowLeft')
  await waitFor(() => selected() === groups()[0] && document.activeElement === selected(), 'No previous recent position')
  play('Nf3')
  await waitFor(() => visible().includes('In prep · 1.Nf3'), 'Prepared alternative was rejected')
  await waitFor(() => analysis()?.querySelector('.continuation')?.textContent?.includes('1…d5'), 'Missing next reply')
  check(sendKey(analysis()!.querySelector('.analysis-panel')!, ' '), 'Space did not leave the continuation')
  await waitFor(() => selected() === groups()[1] && visible().includes('Show move'), 'Practice did not continue inline')
  history.back()
  await waitFor(() => results().length === 1 && selected() === groups()[1], 'Back lost recent position')
  history.forward()
  await waitFor(() => visible().includes('Show move') && selected() === groups()[1], 'Forward lost the exercise')
  button('Return to results').click()
  await waitFor(() => visible().includes('Practice this position'), 'Lost recent results')
  history.back()
  await waitFor(() => !analysis(), 'Back did not reach the repertoire')
  history.forward()
  await waitFor(() => analysis() && results().length === 1 && selected() === groups()[1], 'Forward discarded the batch')
  button('Check another PGN').click()
  await waitFor(() => analysis()?.querySelector('textarea'), 'Missing new PGN after navigation')
  await leaveGames()
  // The test page must never send account or game data over the network.
  const fetchBefore = window.fetch
  const requests: string[] = []
  const when = Date.parse('2024-02-29T22:30:00Z')
  const games = ['d4', 'd4 d5', 'c4', 'e4 c5', 'e4 c5', 'e4 e5', 'e4 e5 Nf3', 'Nf3 d5 d4 Nf6 e3']
  const base = 'https://api.chess.com/pub/player/robin/games/'
  let stall = false
  let releaseStale!: () => void
  let outdated!: AbortSignal
  let importing = false
  let releaseRateLimit!: () => void
  const pendingMonth = new Promise<void>((resolve) => { releaseRateLimit = resolve })
  const first = Date.parse('2024-01-07T03:00:00Z')
  const last = Date.parse('2024-03-02T02:30:00Z')
  window.fetch = async (input, init) => {
    const req = new Request(input, init)
    const url = new URL(req.url)
    if (url.origin === location.origin && url.pathname.endsWith('.wav')) return new Response(null, { status: 404 })
    requests.push(req.url)
    if (url.pathname.endsWith('/stale')) {
      outdated = req.signal
      await new Promise<void>((resolve) => { releaseStale = resolve })
      return Response.json({ createdAt: last })
    }
    if (url.pathname.endsWith('/missing')) return new Response(null, { status: 404 })
    if (url.pathname.endsWith('/empty')) return new Response('')
    if (url.pathname.endsWith('/slow')) return new Response(null, { status: 429 })
    if (url.pathname.endsWith('/offline')) throw new TypeError('offline')
    if (url.pathname.endsWith('/oneday'))
      return url.searchParams.has('sort') ? Response.json({ createdAt: when }) : new Response('')
    if (stall) return new Promise((_, reject) => {
      req.signal.addEventListener('abort', () => reject(req.signal.reason), { once: true })
    })
    if (req.url.startsWith('https://lichess.org/api/games/user/robin?')) {
      if (url.searchParams.get('moves') === 'false') {
        const createdAt = url.searchParams.get('sort') === 'dateAsc' ? first : last
        return Response.json({ createdAt, status: 'mate' })
      }
      const scan = url.searchParams.has('until') ? games : [...games, 'Nf3 d5 d4 Nf6 c4']
      return new Response(scan.map((moves, i) => JSON.stringify({
        id: String(i), createdAt: i === games.length ? last : when + i * 1000, moves, variant: 'standard', status: 'mate',
        players: { white: { user: { name: 'Robin' } }, black: { user: { name: 'Pat' } } },
      })).join('\n'))
    }
    if (req.url === base + 'archives')
      return Response.json({ archives: [base + '2024/01', base + '2024/02', base + '2024/03'] })
    if (!importing && [base + '2024/01', base + '2024/03'].includes(req.url)) {
      const time = req.url.endsWith('01') ? first : last
      return Response.json({ games: [{ end_time: time / 1000 }] })
    }
    if (req.url === base + '2024/03') return Response.json({ games: [{
      url: 'https://www.chess.com/game/live/20', rules: 'chess', end_time: last / 1000,
      white: { username: 'Robin' }, black: { username: 'Pat' }, pgn: tagged('Nf3 d5 d4 Nf6 c4'),
    }] })
    if (req.url === base + '2024/01') {
      await pendingMonth
      return new Response(null, { status: 429 })
    }
    if (req.url === base + '2024/02') return Response.json({
      games: games.map((moves, i) => ({
        url: 'https://www.chess.com/game/live/' + i, rules: 'chess', end_time: when / 1000,
        white: { username: 'Robin' }, black: { username: 'Pat' }, pgn: tagged(moves),
      })),
    })
    throw new Error('Unexpected test request')
  }
  try {
    location.hash += '/games'
    await waitFor(() => analysis(), 'Missing game history')
    button('First departure').click()
    await waitFor(() => visible().includes('Find dates'), 'Missing username and date lookup')
    const finished = () => analysis()?.querySelector('.game-results') && !visible().includes('Cancel')
    const fields = () => analysis()!.querySelectorAll<HTMLInputElement>('.game-query input')
    const sliders = () => analysis()!.querySelectorAll<HTMLInputElement>('input[type=range]')
    const input = (element: HTMLInputElement, value: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value)
      element.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const fill = (i: number, value: string) => input(fields()[i], value)
    const dates = () => [fields()[1].value, fields()[2].value].join('/')
    const lookup = async (name: string) => {
      fill(0, name)
      button('Find dates').click()
      await waitFor(() => fields().length === 3, 'No dates or recovery for ' + name)
    }
    async function checkCancelledAnalysis() {
      location.hash += '/games'
      await waitFor(() => analysis(), 'Missing checker for cancelled import')
      button('First departure').click()
      await waitFor(() => visible().includes('Find dates'), 'Missing Lichess lookup')
      await lookup('Robin')
      const before = requests.length
      const mock = window.fetch
      let send!: (...indices: number[]) => void
      let cancelled = false
      window.fetch = async (request, init) => {
        const response = await mock(request, init)
        if (!response.ok) return response
        const records = (await response.text()).split('\n')
        return new Response(new ReadableStream({
          start(controller) {
            send = (...indices) => {
              const chunk = indices.map((i) => records[i]).join('\n') + '\n'
              controller.enqueue(new TextEncoder().encode(chunk))
            }
            // First d4 and the third-move departure tie, with the latter first.
            send(7, 0)
          },
          cancel() { cancelled = true },
        }))
      }
      button('Load games').click()
      await waitFor(() => groups().length === 2 && visible().includes('2 checked'), 'No live Lichess positions')
      check(groups()[1].innerText.includes('Starting position'), 'Unexpected live ranking')
      check(Array.from(analysis()!.querySelectorAll('[role=status]')).some((el) => el.textContent?.includes('Loading')),
        'Missing live loading status')
      groups()[1].click()
      await waitFor(() => selected() === groups()[1], 'Could not switch live positions')
      function checkContext(position: number, partial = false) {
        if (partial) {
          check(analysis()?.querySelector('.warn[role=alert]')?.textContent?.includes('Loading cancelled'), 'Lost partial warning')
          check(!visible().includes('In progress'), 'Cancelled import still shown as running')
        } else {
          check(visible().includes('In progress') && !button('Cancel').disabled, 'No live indicator or cancellation')
        }
        check(!document.querySelector('dialog[open], [aria-modal=true], .trainer'), 'Practice left the analysis board')
        check(groups().length === 2 && selected() === groups()[position], 'Lost ranked selection')
        check(analysis()?.querySelector('cg-board'), 'Missing live analysis board')
        checkWidth()
      }
      button('Practice this position').click()
      await waitFor(() => visible().includes('Show move'), 'Practice did not start in analysis')
      checkContext(1)
      const board = analysis()!.querySelector('cg-board')!
      const move = analysis()!.querySelector<HTMLInputElement>('[aria-label="Your move"]')!
      move.focus()
      input(move, 'Nf3')
      send(1, 2)
      await waitFor(() => groups()[0].innerText.includes('3 games'), 'Live Lichess ranking never changed')
      checkContext(0)
      check(board.isConnected && document.activeElement === move && move.value === 'Nf3', 'Reorder reset board or typed move')
      move.form!.requestSubmit()
      const reply = () => analysis()?.querySelector('.continuation')?.textContent?.includes('1…d5')
      await waitFor(() => visible().includes('In prep · 1.Nf3') && reply(), 'Missing continuation while loading')
      send(3, 4, 5, 6)
      await waitFor(() => visible().includes('8 checked'), 'Missing later Lichess games')
      checkContext(0)
      check(reply(), 'New games cleared the played move')
      button('1…d5').click()
      await waitFor(() => visible().includes('Show repertoire moves'), 'Could not follow a saved reply')
      check(!visible().includes('2.d4'), 'Revealed the next answer in practice')
      play('d4')
      await waitFor(() => visible().includes('In prep · 2.d4') && visible().includes('2…Nf6'), 'Missing next line')
      button('Cancel').click()
      await waitFor(() => finished() && visible().includes('Loading cancelled'), 'Missing cancelled analysis')
      check(cancelled && visible().includes('8 checked'), 'Incomplete import counts or stream still open')
      checkContext(0, true)
      check(visible().includes('In prep · 2.d4') && visible().includes('2…Nf6'), 'Cancellation cleared the continuation')
      button('← Back one move').click()
      await waitFor(() => visible().includes('In prep · 1…d5'), 'Missing previous move')
      button('Show repertoire moves').click()
      await waitFor(() => visible().includes('2.d4'), 'Could not reveal a saved continuation')
      const next = analysis()?.querySelector<HTMLButtonElement>('button[aria-label="Next position"]')
      check(next, 'No position navigation during practice')
      next.click()
      await waitFor(() => selected() === groups()[1], 'Could not switch during practice')
      check(visible().includes('Show move'), 'Switching positions ended practice')
      checkContext(1, true)
      history.back()
      await waitFor(() => visible().includes('Practice this position'), 'Back did not return to analysis')
      checkContext(1, true)
      check(results().length === 1 && results()[0].innerText.includes('3.e3'), 'Lost matching game on Back')
      check(requests.length === before + 1, 'Re-fetched games while practicing')
      await leaveGames()
    }
    check(fields().length === 1 && !sliders().length && !visible().includes('Load games'), 'Expected username first')

    // This document has no localStorage. Typed names should still survive in-tab navigation.
    async function selectSite(site: string, name: string) {
      button(site).click()
      await waitFor(() => button(site).getAttribute('aria-pressed') === 'true' && fields()[0]?.value === name,
        'Wrong remembered username for ' + site)
    }
    fill(0, 'Robin_L')
    await selectSite('Chess.com', '')
    fill(0, 'Robin-C')
    await choosePgn()
    await selectSite('Lichess', 'Robin_L')
    fill(0, 'Robin_L2')
    await selectSite('Chess.com', 'Robin-C')
    fill(0, 'Robin-C2')
    await selectSite('Lichess', 'Robin_L2')
    await leaveGames()
    location.hash += '/games'
    await waitFor(() => analysis()?.querySelector<HTMLInputElement>('.game-query input')?.value === 'Robin_L2',
      'Lichess username was not restored on return')
    await selectSite('Chess.com', 'Robin-C2')
    button('Clear').click()
    await waitFor(() => !fields()[0].value && fields()[0] === document.activeElement, 'Clear did not focus the empty username')
    await selectSite('Lichess', 'Robin_L2')
    fill(0, '')
    await selectSite('Chess.com', '')
    await selectSite('Lichess', '')
    button('First departure').click()
    await waitFor(() => visible().includes('Find dates'), 'Missing date lookup after clearing usernames')
    check(button('Find dates').disabled && requests.length === 0, 'Remembering names triggered a lookup or import')

    fill(0, 'stale')
    check(requests.length === 0, 'Lookup as user typed')
    button('Find dates').click()
    await waitFor(() => visible().includes('Finding first'), 'No lookup status')
    fill(0, 'missing')
    check(outdated.aborted, 'Old lookup still active')
    await lookup('missing')
    releaseStale()
    await new Promise(requestAnimationFrame)
    check(visible().includes('unavailable') && dates() === '/' && !sliders().length, 'Stale or invented history')
    check(Number(requests.length) === 2, 'Stale response triggered more requests')
    await lookup('empty')
    check(visible().includes('No public games') && button('Load games').disabled, 'Misleading empty history')
    await lookup('slow')
    check(visible().includes('rate limit'), 'No rate-limit feedback')
    await lookup('offline')
    check(visible().includes('connection') && visible().includes('manually'), 'No lookup recovery')
    fill(1, '2024-02-29')
    fill(2, '2024-02-29')
    check(!button('Load games').disabled && !sliders().length, 'Cannot enter manual dates')
    button('Load games').click()
    await waitFor(() => !!gameError(), 'No import error')
    check(visible().includes('connection') && dates() === '2024-02-29/2024-02-29', 'Lost manual range on error')
    await lookup('oneday')
    check(dates() === '2024-02-29/2024-02-29' && !button('Load games').disabled, 'One-day account unusable')
    button('Load games').click()
    await waitFor(() => visible().includes('No public games found for these dates'), 'Empty import is unclear')
    check(!groups().length && !results().length && !button('Load games').disabled, 'Empty import blocked retry')
    fill(0, 'Robin')
    stall = true
    button('Find dates').click()
    await waitFor(() => visible().includes('Finding first'), 'Missing lookup cancel')
    button('Cancel').click()
    await waitFor(() => visible().includes('lookup cancelled'), 'Failed to cancel lookup')
    stall = false
    for (const site of ['Lichess', 'Chess.com']) {
      importing = false
      const before = requests.length
      button(site).click()
      await waitFor(() => button(site).getAttribute('aria-pressed') === 'true', 'Cannot select provider')
      if (site === 'Chess.com') {
        check(fields().length === 1 && !fields()[0].value, 'Reused dates or username across sites')
        fill(0, 'Robin')
      }
      button('Find dates').click()
      await waitFor(() => sliders().length === 2, 'Missing slider for ' + site)
      const expected = before + (site === 'Lichess' ? 2 : 3)
      check(visible().includes(site === 'Lichess' ? 'Game start' : 'Game end'), 'Missing UTC date rule')
      check(visible().includes('500') && dates() === '2024-01-07/2024-03-02', 'Wrong history default or limit')
      fill(1, '2024-03-01')
      fill(2, '2024-02-29')
      check(gameError()?.textContent?.includes('start date') && button('Load games').disabled, 'Allowed reversed dates')
      fill(1, '2024-01-01')
      check(gameError()?.textContent?.includes('within') && !sliders().length, 'Allowed dates outside history')
      fill(1, '2024-02-28')
      const [start, end] = sliders()
      check(start.getAttribute('aria-label') === 'Start date' && end.getAttribute('aria-label') === 'End date', 'Slider labels')
      check(end.valueAsNumber === start.valueAsNumber + 1, 'Edits not reflected on both handles')
      start.focus()
      input(start, end.value)
      check(dates() === '2024-02-29/2024-02-29' && document.activeElement === start, 'Lost focus on leap day')
      input(end, end.max)
      check(dates() === '2024-02-29/2024-03-02', 'End handle moved start')
      button('Full history').click()
      await waitFor(() => dates() === '2024-01-07/2024-03-02', 'Failed to restore full range')
      fill(2, '2024-02-29')
      end.focus()
      press('Enter')
      check(Number(requests.length) === expected, 'Implicit import before submission')
      checkWidth()
      for (const name of ['PGN', 'Lichess', 'Chess.com']) {
        check(button(name).scrollWidth <= button(name).clientWidth, 'Clipped source name')
      }
      if (site === 'Lichess') {
        stall = true
        button('Load games').click()
        await waitFor(() => document.activeElement?.textContent === 'Cancel', 'Missing keyboard cancellation')
        check(start.disabled && end.disabled, 'Dates could change while loading')
        const sent = new URL(requests[expected])
        check(Number(sent.searchParams.get('since')) === first - 3 * 3600000 - 1, 'Wrong selected start')
        check(Number(sent.searchParams.get('until')) === Date.parse('2024-03-01T00:00:00Z'), 'Wrong selected end')
        button('Cancel').click()
        await waitFor(() => visible().includes('Loading cancelled'), 'Could not cancel game import')
        check(Number(requests.length) === expected + 1, 'Cancel started another request')
        stall = false
      }
      const preLoad = requests.length
      importing = true
      button('Load games').click()
      if (site === 'Chess.com') {
        await waitFor(() => groups().length === 2 && visible().includes('8 checked'), 'No live Chess.com positions')
        check(visible().includes('In progress') && !button('Cancel').disabled, 'Missing live Chess.com status')
        groups()[0].click()
        await waitFor(() => selected() === groups()[0] && results().length === 3, 'Cannot inspect live Chess.com games')
        button('Practice this position').click()
        await waitFor(() => visible().includes('Show move'), 'Cannot practice during Chess.com import')
        play('Nf3')
        await waitFor(() => analysis()?.querySelector('.continuation')?.textContent?.includes('1…d5'),
          'No Chess.com continuation during load')
        checkWidth()
        releaseRateLimit()
        await waitFor(() => finished() && visible().includes('rate limit'), 'Missing 429 warning during practice')
        check(selected() === groups()[0] && visible().includes('In prep · 1.Nf3'), 'Rate limit cleared active move')
        check(!visible().includes('In progress') && !document.querySelector('dialog[open], .trainer'), 'Stale or modal results')
        button('Return to results').click()
      }
      await waitFor(() => finished() && visible().includes('Practice this position'), 'Unfinished search on ' + site)
      await waitFor(() => results().length === 3, 'Missing games from ' + site)
      check(visible().includes('Partial results') === (site === 'Chess.com'), 'Incorrect partial status')
      check(groups().length === 2 && groups()[0].innerText.includes('3 games'), 'Wrong position count')
      check(visible().includes('1.d4 ×2') && visible().includes('1.c4 ×1'), 'Wrong move totals')
      check(results().every((r) => r.innerText.includes('You left prep')), 'Mixed in other results')
      checkWidth()
      button('Next →').click()
      await waitFor(() => selected() === groups()[1] && results().length === 1, 'Could not advance position')
      check(results()[0].innerText.includes('3.e3'), 'Game is for the wrong position')
      button('Practice this position').click()
      await waitFor(() => analysis()?.querySelector('cg-board') && visible().includes('Return to results'), 'Missing unscored position practice')
      button('Return to results').click()
      await waitFor(() => results().length === 1 && selected() === groups()[1], 'Lost position after practice')
      button('← Prev').click()
      await waitFor(() => selected() === groups()[0] && results().length === 3, 'Could not go back one position')
      // Chess.com monthly archives are read in reverse order.
      const gameIndex = results().findIndex((row) => row.innerText.includes('1.d4'))
      check(gameIndex >= 0, 'Missing 1.d4 game')
      results()[gameIndex].click()
      await waitFor(() => visible().includes('You played 1.d4'), 'Could not inspect public game')
      check(analysis()?.querySelector('.game-score')?.textContent?.includes('d4'), 'No game moves')
      button('← Back to games').click()
      await waitFor(() => analysis() && results()[gameIndex] === document.activeElement, 'Lost game focus')
      results()[gameIndex].click()
      await waitFor(() => visible().includes('You played 1.d4'), 'Could not reopen public game')
      button('Practice this position').click()
      await waitFor(() => analysis()?.querySelector('cg-board') && visible().includes('Return to results'), 'Missing public game practice')
      button('Show move').click()
      button('Return to results').click()
      await waitFor(() => analysis() && results()[gameIndex] === document.activeElement, 'Lost game focus after practice')
      check(results().length === 3, 'Lost departure filter after practice')
      button('All checked games').click()
      await waitFor(() => results().length === games.length, 'Could not display all games')
      button('Change search').click()
      await waitFor(() => analysis()?.querySelector('.game-query input') === document.activeElement, 'Lost search focus')
      check((document.activeElement as HTMLInputElement).value === 'Robin', 'Lost the search')
      check(dates() === '2024-01-07/2024-02-29', 'Lost selection after practice')
      check(sliders()[1].getAttribute('aria-valuetext') === '2024-02-29 UTC', 'Lost end date')
      check(sliders()[1].max === end.max && sliders()[0].min === start.min, 'Lost history after practice')
      check(Number(requests.length) === preLoad + (site === 'Lichess' ? 1 : 3), 'Unrequested fetch')

      const beforeScan = requests.length
      button('Last few encounters').click()
      await waitFor(() => visible().includes('Load all games'), 'Missing whole history scan')
      check(fields().length === 1 && !sliders().length, 'Old date filter still shown')
      fields()[0].focus()
      press('Enter')
      check(Number(requests.length) === beforeScan, 'Mode or username triggered a scan')
      button('Load all games').click()
      await waitFor(() => finished() && results().length === 2, 'Missing complete encounters from ' + site)
      check(visible().includes('Partial results') === (site === 'Chess.com'), 'Incorrect full-history status')
      check(visible().includes('9 checked') && visible().includes('1 deviation in 2 encounters'), 'Incorrect full counts')
      check(groups().length === 1 && groups()[0].innerText.includes('2024-02-29'), 'Clean position or wrong date')
      check(results()[0].innerText.includes('In prep') && results()[0].innerText.includes('2024-03-02'), 'Date filter leaked into history')
      check(results()[1].innerText.includes('You left prep'), 'Missing recent departure')
      checkWidth()
      results()[0].click()
      await waitFor(() => visible().includes('In your current repertoire'), 'Prepared visit mislabeled')
      button('← Back to games').click()
      await waitFor(() => results()[0] === document.activeElement, 'Lost encounter after returning')
      button('Practice this position').click()
      await waitFor(() => analysis()?.querySelector('cg-board') && visible().includes('Return to results'), 'Missing recent position practice')
      button('Show move').click()
      button('Return to results').click()
      await waitFor(() => analysis() && results().length === 2, 'Lost encounters after practice')
      button('Change search').click()
      await waitFor(() => visible().includes('Load all games'), 'Lost comparison mode')
      button('First departure').click()
      await waitFor(() => sliders().length === 2, 'Cannot return to date range')
      check(dates() === '2024-01-07/2024-02-29', 'Dates changed during scan')
      check(Number(requests.length) === beforeScan + (site === 'Lichess' ? 1 : 4), 'Extra requests in whole history mode')
    }
    await leaveGames()
    await checkCancelledAnalysis()

    // Out-of-order records can retire a position while its line is in use.
    // Test Black's numbering, the alternate prepared move and a clean restart.
    const blackSlot = { color: 'b', id: 'feed000000000002' } as const
    await saveFile(kv, 'practice', blackSlot, 'Black.pgn', '1.e4 e5 (1...c5 2.Nf3 d6) 2.Nf3 Nc6 *')
    location.hash = '#/practice/black/' + blackSlot.id
    await waitFor(() => document.querySelector('.setup-title h1')?.textContent === 'Black', 'Missing Black test slot')
    location.hash += '/games'
    await waitFor(() => analysis()?.querySelector('.game-query input'), 'Missing new checker')
    fill(0, 'Robin')
    let stream!: ReadableStreamDefaultController<Uint8Array>
    let loads = 0
    window.fetch = async (input, init) => {
      const req = new Request(input, init)
      if (!req.url.startsWith('https://lichess.org/api/games/user/robin?')) throw new Error('Unexpected test request')
      loads++
      return new Response(new ReadableStream({ start(controller) { stream = controller } }))
    }
    let serial = 0
    function sendGame(moves: string) {
      stream.enqueue(new TextEncoder().encode(JSON.stringify({
        id: 'b' + ++serial, createdAt: when + serial * 1000, variant: 'standard', status: 'mate', moves,
        players: { white: { user: { name: 'Pat' } }, black: { user: { name: 'Robin' } } },
      }) + '\n'))
    }
    button('Load all games').click()
    await waitFor(() => loads === 1, 'Missing live Black import')
    sendGame('e4 d5')
    await waitFor(() => groups().length === 1 && visible().includes('In progress'), 'Missing Black position')
    play('c5')
    await waitFor(() => visible().includes('In prep · 1…c5') && visible().includes('2.Nf3'), 'Wrong Black continuation')
    button('2.Nf3').click()
    await waitFor(() => visible().includes('2…d6'), 'Missing next Black decision')
    const originalBoard = analysis()!.querySelector('cg-board')
    for (let i = 0; i < 5; i++) sendGame('e4 e5')
    await waitFor(() => visible().includes('No longer flagged'), 'Stale live flag')
    check(!groups().length && visible().includes('0 flagged'), 'Kept a retired position in the ranking')
    check(originalBoard?.isConnected && visible().includes('2…d6'), 'Lost in-flight line when position retired')
    stream.close()
    await waitFor(() => finished() && !visible().includes('In progress'), 'Scan did not complete')
    play('d6')
    await waitFor(() => visible().includes('End of saved line'), 'Missing end of Black line')
    checkWidth()
    button('Change search').click()
    await waitFor(() => visible().includes('Load all games'), 'Cannot restart after streaming')
    button('Load all games').click()
    await waitFor(() => loads === 2, 'No fresh import')
    sendGame('e4 e5')
    stream.close()
    await waitFor(() => finished() && visible().includes('No deviations in the latest'), 'Missing clean result')
    check(!analysis()?.querySelector('cg-board') && visible().includes('1 checked'), 'Stale line from a previous scan')
  } finally {
    window.fetch = fetchBefore
  }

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

  // This harness lives under /tests/, away from the app's bundled engine.
  // These checks exercise the repertoire switches and never need an evaluation.
  const { analysis: engine } = await import('../src/engine/analysis')
  engine.setEnabled(false)
  const card = document.querySelector('article[aria-label="Batch.pgn"]')!
  check(button('Study →', card).classList.contains('primary'), 'Study lost its primary action')
  check(!button('Practice', card).classList.contains('primary'), 'Practice should be secondary')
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
        items[3].getAttribute('data-provider') === 'chesscom' && items[4].textContent === 'PGN or custom search' &&
        items[5].classList.contains('encounter-settings'), 'Review filters moved')
      check(items[0].querySelector('button')?.textContent === 'Last few encounters', 'Recent mode must be first')
      // One Advanced settings: the encounter limit and the switch for several accounts per site.
      const summaries = Array.from(filterPanel().querySelectorAll('summary'), (s) => s.textContent)
      check(items[5].querySelector('summary')?.textContent === 'Advanced settings' &&
        !!items[5].querySelector('select') && !!items[5].querySelector('.account-options input[type="checkbox"]') &&
        summaries.filter((s) => s?.startsWith('Advanced')).length === 1, 'Review should have one Advanced settings')
    }
    checkOrder()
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
      button('Hide filters').click()
      await waitFor(() => filterPanel().hidden, 'Cannot hide the filters')
      button('Show filters').click()
      await waitFor(() => !filterPanel().hidden, 'Cannot restore sidebar')
    }
    otherBook()!.click()
    await waitFor(() => groups()[0]?.innerText.includes('1 of 2'), 'Second repertoire did not cover d4')
    button('First departure').click()
    await waitFor(() => document.querySelector('.comparison-mode button[aria-pressed=true]')?.textContent === 'First departure'
      && groups().length === 1, 'Local first departure filter did not finish')
    button('Last few encounters').click()
    await waitFor(() => groups()[0]?.innerText.includes('1 of 2'), 'Missing local recent encounters')
    const sourceToggle = provider().querySelector<HTMLInputElement>('input[type=checkbox]')!
    sourceToggle.click()
    await waitFor(() => !document.querySelector('.game-results'), 'Deselected source still visible')
    sourceToggle.click()
    await waitFor(() => groups()[0]?.innerText.includes('1 of 2'), 'Could not restore local source')
    // The same warning stays closed when its source is selected again; the results stay partial.
    check(!notice() && document.querySelector('.review-stage .partial-label')?.getAttribute('title')?.includes('unreadable'),
      'A reselected source should keep its closed warning closed and its results marked partial')
    check(recentLimit().value === '5', 'Recent limit missing after changing modes')
    choose(recentLimit(), '1')
    await waitFor(() => groups()[0]?.innerText.includes('1 of 1'), 'Cached comparison kept older moves')
    choose(recentLimit(), '20')
    await waitFor(() => groups()[0]?.innerText.includes('1 of 2'), 'Short history used the limit as the denominator')
    choose(recentLimit(), '5')
    await waitFor(() => visible().includes('Last 5 per position · 1 flagged'), 'Did not restore five encounters')
    check(downloads === 1, 'Local comparison triggered another download')
    checkWidth()
    button('Update games', provider()).click()
    await waitFor(() => Number(downloads) === 2, 'Update did not start')
    button('Cancel', provider()).click()
    await waitFor(() => provider().textContent?.includes('Cancelled.'), 'Cancel submitted another update')
    check(Number(downloads) === 2 && groups().length === 1, 'Cancel cleared saved results or retried')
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
