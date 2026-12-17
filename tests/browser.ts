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

function press(key: string) {
  document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
}

function checkWidth() {
  check(document.documentElement.scrollWidth <= window.innerWidth, 'Page scrolls horizontally')
  const dialog = document.querySelector('.study-dialog .dialog-inner')
  if (dialog) check(dialog.scrollWidth <= dialog.clientWidth, 'Dialog scrolls horizontally')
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
  checkWidth()
  const kv = store()
  check(!kv.persistent && document.querySelector('.storage-note[role="alert"]'), 'Missing temporary storage warning')
  check(button('Restore backup').disabled && !button('Create backup').disabled, 'Unsafe temporary backup controls')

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
  const keys = kv.keys
  let rejectRead!: (error: Error) => void
  const pending = new Promise<string[]>((_, reject) => {
    rejectRead = reject
  })
  kv.keys = () => pending
  document.querySelector<HTMLAnchorElement>('nav a[href="#/reduce"]')!.click()
  await waitFor(() => document.querySelector('.slot-loading[role="status"]'), 'Missing library loading state')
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
  checkWidth()
  study()!.close()
  await waitFor(() => !study(), 'Explorer did not close')
  check(document.activeElement === button('Explore lines'), 'Explorer did not return focus')

  // Exercise the original bookmarked per-repertoire search, including Back/Forward.
  location.hash += '/games'
  await waitFor(() => analysis(), 'Missing game check')
  check(!study() && location.hash.endsWith('/games'), 'Checker did not open on its own page')
  check(analysis()?.querySelector('h1')?.textContent === 'Review deviations', 'Missing game checker title')
  const sources = Array.from(analysis()!.querySelectorAll('[aria-label="Game source"] button'), (b) => b.textContent)
  check(sources.join('|') === 'Lichess|Chess.com|PGN', 'Wrong source order')
  check(button('Lichess').getAttribute('aria-pressed') === 'true', 'Lichess was not selected by default')
  check(button('Last 5 encounters').getAttribute('aria-pressed') === 'true', 'Missing default last-five comparison')
  check(button('Load all games').disabled && !analysis()?.querySelector('textarea'), 'Should wait for a username')
  async function choosePgn(recent = false) {
    button('PGN').click()
    await waitFor(() => analysis()?.querySelector('textarea'), 'Missing PGN input')
    if (!recent) button('First departure').click()
    await waitFor(() => button(recent ? 'Last 5 encounters' : 'First departure').getAttribute('aria-pressed') === 'true',
      'Wrong PGN comparison mode')
  }
  async function leaveGames() {
    button('← Back to practice').click()
    await waitFor(() => document.querySelector('.session-actions'), 'Could not return to practice')
    await waitFor(() => document.activeElement === button('Review deviations'), 'Did not restore Review deviations focus')
    check(!analysis() && !location.hash.endsWith('/games'), 'Stale game view')
  }
  await choosePgn()
  check(visible().includes('Paste or upload a PGN with one or more games'), 'Missing multi-game PGN guidance')
  check(visible().includes('For multiple games, you’ll choose your player name'), 'Missing player selection guidance')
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
  check(document.querySelector('.trainer .brand span')?.textContent === 'OpenMoves', 'Missing trainer brand')
  check(document.title === 'OpenMoves · Practice · White', 'Wrong practice title')
  check(document.querySelector('.live-settings:not([open])'), 'Practice settings started expanded')
  check(!document.title.includes('Example') && !document.querySelector('.file-chip'), 'Trainer revealed a file name')
  check(document.querySelector('.temporary-banner'), 'Missing in-session storage warning')
  checkWidth()

  const originalUrl = location.hash
  button('Reduce this repertoire').click()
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
  await kv.put({ [slotKey('practice', slot, 'progress')]: saved })
  const settings = await readSettings(kv, slot)
  location.hash = '#/practice/white/' + slot.id
  await waitFor(() => document.querySelector('.setup-title h1')?.textContent === 'Batch', 'Missing test repertoire')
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
    check(visible().includes('No Stockfish evaluation'), 'Unclear comparison type')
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
      press('ArrowRight')
      check(selected() === groups()[0], 'Position shortcut hijacked the move field')
      play('c4')
      await waitFor(() => visible().includes('In prep · 3.c4'), 'Could not play directly on the analysis board')
      await waitFor(() => selected() === groups()[1], 'Did not advance to the next position')
      check(!study() && !document.querySelector('.trainer'), 'Left analysis when advancing')
      groups()[0].click()
      await waitFor(() => selected() === groups()[0], 'Could not switch back after playing')
    }
    button('All checked games').click()
    await waitFor(() => results().length === 6, 'Incorrect number of games as White')
    const moves = ['1.d4', '1…c5', 'Line ended before 2.Nf3', 'Full match', '3.e3', '3.g3']
    check(results().every((r, i) => r.innerText.includes(moves[i])), 'Wrong game order or departure')
    const skipped = analysis()!.querySelector('details')!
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
    await waitFor(() => visible().includes('No departures by you'), 'Missing no-departure state')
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
  const order = analysis()!.querySelectorAll('select')[1]
  choose(order, 'oldest')
  await waitFor(() => visible().includes('No departures in the latest'), 'Five matches did not clear departure')
  choose(order, 'newest')
  await waitFor(() => results().length === 5, 'Could not reverse file order')
  check(visible().includes('1 departure in 5 encounters') && visible().includes('Date unknown'), 'Incorrect undated visits')
  checkWidth()
  button('Check another PGN').click()
  await waitFor(() => analysis()?.querySelector('textarea'), 'Cannot reset recent PGN')
  pasteGame(['1.d4', '1.c4', '1.Nf3 d5 2.d4 Nf6 3.e3'].map(tagged).join('\n\n'))
  button('Check PGN').click()
  await waitFor(() => analysis()?.querySelector('.game-player select'), 'Missing recent player')
  choose(analysis()!.querySelector('select')!, 'Robin')
  await waitFor(() => analysis()?.querySelectorAll('select').length === 2, 'Missing recent file order')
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
  button('Next →').click()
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
      button('Last 5 encounters').click()
      await waitFor(() => visible().includes('Load all games'), 'Missing whole history scan')
      check(fields().length === 1 && !sliders().length, 'Old date filter still shown')
      fields()[0].focus()
      press('Enter')
      check(Number(requests.length) === beforeScan, 'Mode or username triggered a scan')
      button('Load all games').click()
      await waitFor(() => finished() && results().length === 2, 'Missing complete encounters from ' + site)
      check(visible().includes('Partial results') === (site === 'Chess.com'), 'Incorrect full-history status')
      check(visible().includes('9 checked') && visible().includes('1 departure in 2 encounters'), 'Incorrect full counts')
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
    await waitFor(() => finished() && visible().includes('No departures in the latest'), 'Missing clean result')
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
  check(button('Practice →', card).classList.contains('primary'), 'Practice lost its primary action')
  check(!button('Reduce', card).classList.contains('primary'), 'Reduce should be secondary')
  button('Reduce', card).click()
  const alternative = () => document.querySelector<HTMLButtonElement>('.cand-toggle[title*="Nf3"]')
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
    if (!enabled) button('Reduce this repertoire').click()
  }

  // Cached review uses the same position matcher, with one validated union of books.
  await saveFile(kv, 'practice', { color: 'w', id: 'feed000000000003' }, 'Second.pgn', '1.d4 d5 *')
  const { saveGameUsername } = await import('../src/storage/gameUsernames')
  saveGameUsername('lichess', 'Fixture')
  saveGameUsername('chesscom', '')
  let downloads = 0
  window.fetch = async (input, init) => {
    downloads++
    check(new Request(input, init).url.startsWith('https://lichess.org/api/games/user/fixture?'), 'Unexpected provider')
    if (downloads !== 1) return new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
    })
    return new Response(['d4', 'c4'].map((moves, i) => JSON.stringify({
      id: 'fixture' + i, createdAt: when + i, variant: 'standard', status: 'mate', moves,
      players: { white: { user: { name: 'Fixture' } }, black: { user: { name: 'Pat' } } },
    })).join('\n'))
  }
  try {
    button('Review deviations').click()
    const provider = () => document.querySelector('.account-card[data-provider=lichess]')!
    const otherBook = () => Array.from(document.querySelectorAll('.book-list label'))
      .find((label) => label.textContent === 'Second')?.querySelector('input')
    await waitFor(() => provider() && !button('Load all games', provider()).disabled, 'Missing saved game setup')
    check(!otherBook()?.checked && !downloads, 'Shortcut used the wrong books or downloaded automatically')
    button('Load all games', provider()).click()
    await waitFor(() => visible().includes('2 of 2') && groups().length === 1, 'Missing first repertoire departures')
    otherBook()!.click()
    await waitFor(() => groups()[0]?.innerText.includes('1 of 2'), 'Second repertoire did not cover d4')
    button('First departure').click()
    await waitFor(() => document.querySelector('.comparison-mode button[aria-pressed=true]')?.textContent === 'First departure'
      && groups().length === 1, 'Local first departure filter did not finish')
    button('Last 5 encounters').click()
    await waitFor(() => groups()[0]?.innerText.includes('1 of 2'), 'Missing local recent encounters')
    const sourceToggle = provider().querySelector<HTMLInputElement>('input[type=checkbox]')!
    sourceToggle.click()
    await waitFor(() => !document.querySelector('.game-results'), 'Deselected source still visible')
    sourceToggle.click()
    await waitFor(() => groups()[0]?.innerText.includes('1 of 2'), 'Could not restore local source')
    check(downloads === 1, 'Local comparison triggered another download')
    checkWidth()
    button('Update games', provider()).click()
    await waitFor(() => Number(downloads) === 2, 'Update did not start')
    button('Cancel', provider()).click()
    await waitFor(() => provider().textContent?.includes('Cancelled.'), 'Cancel submitted another update')
    check(Number(downloads) === 2 && groups().length === 1, 'Cancel cleared saved results or retried')
    document.querySelector<HTMLAnchorElement>('nav a[href="#/practice"]')!.click()
    await waitFor(() => document.querySelector('article[aria-label="Batch.pgn"]'), 'Missing review shortcut')
    button('Review deviations', document.querySelector('article[aria-label="Batch.pgn"]')!).click()
    await waitFor(() => analysis() && groups()[0]?.innerText.includes('2 of 2'), 'Card did not reuse the right local history')
    document.querySelector<HTMLAnchorElement>('nav a[href="#/games"]')!.click()
    await waitFor(() => otherBook()?.checked && groups()[0]?.innerText.includes('1 of 2'), 'Games did not use all books')
    check(Number(downloads) === 2, 'Navigation caused a download')
    check(JSON.stringify(await readProgress(kv, slot)) === JSON.stringify(saved), 'Comparison changed review data')
  } finally {
    window.fetch = fetchBefore
  }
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
