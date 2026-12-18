// DevTools-protocol driver for tests/reviewApp.html. Usage:
//   node review-drive.mjs <cdpPort> <origin> <outDir> <scenario> [scenario...]
// Connects to an already started headless Chrome (throwaway profile). Every protocol call and
// wait is time-bound; steps are logged as they run; a scenario passes only if it ends without
// a failed check and without page exceptions, console errors or unexpected network requests.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [port, origin, out, ...names] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a)

const version = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json())
const ws = new WebSocket(version.webSocketDebuggerUrl)
await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no })
let nextId = 0
const waiting = new Map()
const handlers = new Set()
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data)
  if (msg.id && waiting.has(msg.id)) {
    const w = waiting.get(msg.id)
    waiting.delete(msg.id)
    clearTimeout(w.timer)
    if (msg.error) w.no(new Error(w.method + ': ' + msg.error.message))
    else w.ok(msg.result)
  } else for (const h of handlers) h(msg)
}
function send(method, params = {}, sessionId, ms = 20000) {
  return new Promise((ok, no) => {
    const id = ++nextId
    const timer = setTimeout(() => { waiting.delete(id); no(new Error('timeout ' + method)) }, ms)
    waiting.set(id, { ok, no, timer, method })
    ws.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }))
  })
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let lastPage = null
class Page {
  problems = []
  static async open(label) {
    const page = new Page()
    lastPage = page
    page.label = label
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
    page.targetId = targetId
    page.session = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId
    handlers.add((m) => {
      if (m.sessionId !== page.session) return
      if (m.method === 'Runtime.exceptionThrown') page.problems.push('exception: ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text))
      else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'assert'].includes(m.params.type)) page.problems.push('console.' + m.params.type + ': ' + m.params.args.map((a) => a.value ?? a.description).join(' '))
      else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/favicon/.test(m.params.entry.url ?? '')) page.problems.push('log: ' + m.params.entry.text)
    })
    for (const d of ['Runtime', 'Page', 'Log']) await page.cmd(d + '.enable')
    return page
  }
  cmd(method, params, ms) { return send(method, params, this.session, ms) }
  async viewport(width, height, mobile = false) {
    this.size = { width, height, mobile }
    await this.cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile })
    await this.cmd('Emulation.setTouchEmulationEnabled', mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false })
  }
  async goto(url) {
    await this.cmd('Page.navigate', { url })
    await this.waitFor('window.__ready === true && !!document.querySelector("#root > *")', 'app ready after navigation', 15000)
  }
  async reload() {
    await this.cmd('Page.reload', { ignoreCache: false })
    await sleep(100)
    await this.waitFor('window.__ready === true && !!document.querySelector("#root > *")', 'app ready after reload', 15000)
  }
  async eval(expression) {
    const r = await this.cmd('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error('eval failed: ' + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text) + ' in ' + expression.slice(0, 120))
    return r.result.value
  }
  async waitFor(expression, label, ms = 8000) {
    const deadline = Date.now() + ms
    for (;;) {
      let value
      // Elements don't survive returnByValue: report them as true.
      try { value = await this.eval(`(() => { try { const v = (${expression}); return v instanceof Element ? true : v } catch { return undefined } })()`) } catch { value = undefined }
      if (value) return value
      if (Date.now() > deadline) throw new Error(`[${this.label}] timed out waiting for ${label}`)
      await sleep(50)
    }
  }
  /** Centre of the element an expression returns, after scrolling it into view if needed. */
  async center(expr, label) {
    const box = await this.waitFor(`(() => { const e = ${expr}; if (!e) return null; const r0 = e.getBoundingClientRect();
      if (r0.top < 0 || r0.bottom > innerHeight) e.scrollIntoView({ block: 'center' });
      const r = e.getBoundingClientRect(); if (!r.width || !r.height) return null;
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`, label ?? expr)
    await sleep(30)
    return box
  }
  async click(expr, label) {
    const { x, y } = await this.center(expr, label)
    if (this.size?.mobile) return this.tapAt(x, y)
    await this.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await this.cmd('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await this.cmd('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  }
  async tapAt(x, y) {
    await this.cmd('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    await this.cmd('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  async key(key) {
    const map = {
      Tab: ['Tab', 9], Enter: ['Enter', 13, '\r'], Escape: ['Escape', 27], ' ': ['Space', 32, ' '],
      ArrowLeft: ['ArrowLeft', 37], ArrowUp: ['ArrowUp', 38], ArrowRight: ['ArrowRight', 39], ArrowDown: ['ArrowDown', 40],
      Home: ['Home', 36], End: ['End', 35], Backspace: ['Backspace', 8],
    }
    const shift = key.startsWith('Shift+')
    const name = shift ? key.slice(6) : key
    const [code, vk, text] = map[name] ?? ['Key' + name.toUpperCase(), name.toUpperCase().charCodeAt(0), name]
    const modifiers = shift ? 8 : 0
    await this.cmd('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, text, unmodifiedText: text, modifiers })
    await this.cmd('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers })
    await sleep(40)
  }
  async typeText(text) { for (const ch of text) await this.key(ch) }
  async shot(name) {
    const { data } = await this.cmd('Page.captureScreenshot', { format: 'png' })
    const file = join(out, name + '.png')
    writeFileSync(file, Buffer.from(data, 'base64'))
    log(`[${this.label}] screenshot ${file}`)
  }
  async close() { await send('Target.closeTarget', { targetId: this.targetId }).catch(() => {}) }
}

// ---- helpers used by scenarios --------------------------------------------------------------

/** JS for the first element matching a selector whose trimmed text is (or matches) `text`. */
const byText = (sel, text) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => ${
  text instanceof RegExp ? `${text}.test(e.textContent.trim())` : `e.textContent.trim() === ${JSON.stringify(text)}`})`
const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`
const rectOf = (expr) => `(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), height: Math.round(r.height) } })()`
// The largest visible board: chessground (.cg-wrap) or the static SVG board.
const boardExpr = `[...document.querySelectorAll('.cg-wrap, svg.board')].filter((b) => b.getBoundingClientRect().width > 0).sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0]`

const results = []
function check(ok, message) { if (!ok) throw new Error(message) }

async function fresh(label) {
  // One origin per run, cleared between scenarios: nothing here touches any real profile.
  const page = await Page.open(label)
  await page.cmd('Storage.clearDataForOrigin', { origin, storageTypes: 'all' })
  return page
}

async function seeded(page, url = '/tests/reviewApp.html#/practice') {
  await page.goto(origin + url)
  await page.waitFor(`!!document.querySelector('.import-panel, .start-main')`, 'library', 15000)
  await page.eval('window.__seed()')
}

async function loadLichess(page, name) {
  const field = q('.account-card[data-provider=lichess] input[aria-label="Lichess username"]')
  await page.waitFor(field, 'Lichess card', 15000)
  if ((await page.eval(`${field}.value`)) !== name) {
    if (await page.eval(`document.querySelector('#review-filters').hidden`)) {
      await page.click(q('.filter-toggle'), 'open filters')
      await sleep(400) // the drawer scrolls itself into view
    }
    await page.click(field, 'username field')
    await page.eval(`${field}.select()`)
    await page.typeText(name)
    const typed = await page.eval(`${field}.value`)
    check(typed === name, `typed ${typed}, wanted ${name}`)
  }
  // The button is disabled while saved games are read.
  const submit = q('.account-card[data-provider=lichess] form button[type=submit]')
  await page.waitFor(`${submit} && !${submit}.disabled`, 'Load/Update enabled', 15000)
  await page.click(submit, 'Load/Update button')
  const count = `${q('.account-card[data-provider=lichess] .game-summary .small')}?.textContent ?? ''`
  await page.waitFor(`/saved/.test(${count}) && !document.querySelector('.account-card[data-provider=lichess] form button[type=button]')`, 'games saved', 20000)
  if (!(await page.eval(`${q('.account-card[data-provider=lichess] .game-summary input[type=checkbox]')}.checked`))) {
    // On a phone the filters close into a drawer once games are saved.
    if (await page.eval(`document.querySelector('#review-filters').hidden`)) {
      await page.click(q('.filter-toggle'), 'open filters')
      await sleep(400)
    }
    await page.click(q('.account-card[data-provider=lichess] .game-summary input[type=checkbox]'), 'include Lichess')
    await page.waitFor(`${q('.account-card[data-provider=lichess] .game-summary input[type=checkbox]')}.checked`, 'Lichess included', 4000)
  }
  if (await page.eval(`!!document.querySelector('.view-board')`)) await page.click(q('.view-board'), 'view board')
}

const scenarios = {}

scenarios.baseline = async () => {
  const page = await fresh('baseline')
  await page.viewport(1024, 664)
  await seeded(page)
  const metrics = {}
  // Study reference: learn the White repertoire.
  await page.goto(origin + '/tests/reviewApp.html#/practice/white/aaaa000000000001')
  await page.click(byText('button', /^Learn \d+ new moves?/), 'Learn button')
  await page.waitFor(boardExpr, 'Study board')
  await sleep(600)
  metrics.study = await page.eval(rectOf(boardExpr))
  await page.shot('baseline-study-1024x664')
  await page.click(byText('button', 'End session'))
  // Review: load SynthA and look at Learn, Quiz and opponent deviations.
  await page.goto(origin + '/tests/reviewApp.html#/games')
  await loadLichess(page, 'SynthA')
  await page.waitFor(boardExpr, 'review board', 15000)
  await sleep(500)
  metrics.learn = await page.eval(rectOf(boardExpr))
  metrics.notice = await page.eval(rectOf(q('.review-warning')))
  await page.shot('baseline-learn-1024x664')
  await page.click(byText('.game-mode label', 'Quiz'))
  await page.waitFor(`!!document.querySelector('.game-quiz')`, 'quiz')
  await sleep(500)
  metrics.quiz = await page.eval(rectOf(boardExpr))
  await page.shot('baseline-quiz-1024x664')
  await page.click(byText('.game-mode label', 'Learn'))
  await page.click(byText('.comparison-mode button', 'Opponent deviations'))
  await page.waitFor(`!!document.querySelector('.deviation-board :is(.cg-wrap, svg.board)')`, 'deviation board', 15000)
  await sleep(800)
  metrics.deviations = await page.eval(rectOf(boardExpr))
  await page.shot('baseline-deviations-1024x664')
  await page.eval('window.scrollTo(0, 0)')
  await page.goto(origin + '/tests/reviewApp.html#/data')
  await page.waitFor(`!!document.querySelector('.data-page, main')`, 'data page')
  await sleep(400)
  await page.cmd('Emulation.setDeviceMetricsOverride', { width: 1024, height: 2400, deviceScaleFactor: 1, mobile: false })
  await page.shot('baseline-data-1024-full')
  metrics.problems = page.problems
  metrics.unexpected = await page.eval('window.__unexpected')
  log('metrics', JSON.stringify(metrics))
  await page.close()
}


// ---- board rectangle comparison ------------------------------------------------------------

const VIEW = (process.env.VIEW ?? '1024x664').split('x').map(Number)
const tag = VIEW.join('x')
const same = (a, b) => a && b && ['left', 'top', 'width', 'height'].every((k) => Math.abs(a[k] - b[k]) <= 1)
const headExpr = `document.querySelector('.app-head, .trainer > .topbar')`

/** Measures the board after it settles; records the header and the board. */
async function measure(page, rects, name, shot = true) {
  await page.waitFor(boardExpr, name + ' board', 15000)
  // Rectangles are compared as each view opens: at the top of the page.
  await page.eval('window.scrollTo(0, 0)')
  await sleep(450)
  const r = await page.eval(rectOf(boardExpr))
  const head = await page.eval(rectOf(headExpr))
  const overflow = await page.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth')
  rects[name] = { ...r, head: head?.height, overflow }
  log(name, JSON.stringify(rects[name]))
  if (shot) await page.shot(`rects-${tag}-${name}`)
}

scenarios.rects = async () => {
  const page = await fresh('rects')
  await page.viewport(VIEW[0], VIEW[1])
  await seeded(page)
  const rects = {}
  await page.goto(origin + '/tests/reviewApp.html#/practice/white/aaaa000000000001')
  await page.click(byText('button', /^Learn \d+ new moves?/), 'Learn button')
  await measure(page, rects, 'study')
  await page.click(byText('button', 'End session'))
  await page.goto(origin + '/tests/reviewApp.html#/games')
  await measure(page, rects, 'review-start')
  rects.heading = await page.eval(rectOf(q('.review-side h1')))
  await loadLichess(page, 'SynthA')
  await page.waitFor(`!!document.querySelector('.departure-board .cg-wrap')`, 'learn board', 15000)
  await measure(page, rects, 'recent-learn-warning')
  rects.warning = await page.eval(rectOf(q('.partial-notice')))
  rects.positions = await page.eval(rectOf(q('.position-ranking')))
  rects.headingAfter = await page.eval(rectOf(q('.review-side h1')))
  await page.click(q('.partial-notice .notice-close'), 'close warning')
  await page.waitFor(`!document.querySelector('.partial-notice')`, 'warning gone')
  await measure(page, rects, 'recent-learn-dismissed')
  await page.click(q('button[aria-label="Next position"]'), 'next position')
  await measure(page, rects, 'recent-learn-next')
  await page.click(q('.filter-toggle'), 'hide filters')
  await page.waitFor(`document.querySelector('#review-filters').hidden`, 'filters hidden')
  await measure(page, rects, 'filters-hidden')
  await page.click(q('.filter-toggle'), 'show filters')
  // Integration: the Stockfish area has a copy under the board for narrow layouts, hidden here.
  await page.click(`[...document.querySelectorAll('.departure-board .eval-toggle')].find((e) => e.getClientRects().length)`, 'evaluation on')
  await page.waitFor(`!!document.querySelector('.departure-board .eval-bar')`, 'eval bar')
  await measure(page, rects, 'eval-on')
  await page.click(`[...document.querySelectorAll('.departure-board .eval-toggle')].find((e) => e.getClientRects().length)`, 'evaluation off')
  await page.click(byText('.comparison-mode button', 'First departure'), 'first departure')
  await measure(page, rects, 'first-learn')
  await page.click(byText('.game-mode label', 'Quiz'), 'quiz')
  await page.waitFor(`!!document.querySelector('.game-quiz .cg-wrap')`, 'quiz board')
  await measure(page, rects, 'quiz')
  rects.quizTypeVisible = await page.eval(`[...document.querySelectorAll('.game-quiz input, .game-quiz summary')].some((e) => e.getBoundingClientRect().width > 2)`)
  await page.click(byText('.game-mode label', 'Learn'), 'learn')
  await page.click(byText('.comparison-mode button', 'Opponent deviations'), 'deviations')
  await page.waitFor(`!!document.querySelector('.deviation-board :is(.cg-wrap, svg.board)')`, 'deviation board', 15000)
  await measure(page, rects, 'deviations')
  rects.devSide = await page.eval(rectOf(q('.deviation-board .position-ranking')))
  await page.click(q('.deviation-board button[aria-label="Next position"]'), 'next deviation')
  await measure(page, rects, 'deviations-next')
  await page.goto(origin + '/tests/reviewApp.html#/reduce/white/aaaa000000000001/practice')
  await page.waitFor(`!!document.querySelector('.review .review-main svg.board')`, 'reduce board', 15000)
  await measure(page, rects, 'reduce')
  const boards = Object.entries(rects).filter(([, r]) => r && r.width && 'overflow' in r)
  const ref = rects['recent-learn-warning']
  for (const [name, r] of boards) {
    check(same(r, ref), `${name} board ${JSON.stringify(r)} differs from Review ${JSON.stringify(ref)}`)
    check(r.overflow <= 0, `${name}: horizontal overflow ${r.overflow}px`)
    check(r.head === ref.head, `${name}: header ${r.head}px, Review ${ref.head}px`)
  }
  check(rects.warning.top > ref.top + ref.height, 'warning is not below the board')
  // Board/UI: the list of positions is right of the board, under the Evaluation.
  check(rects.positions.left >= ref.left + ref.width && Math.abs(rects.positions.top - ref.top) <= 2, 'Positions are not right of the board')
  check(!rects.quizTypeVisible, 'quiz shows a typed-move field')
  check(Math.abs(rects.heading.top - ref.top) < 16, `heading at ${rects.heading.top}, board at ${ref.top}`)
  check(rects.devSide.left >= ref.left + ref.width && rects.devSide.top - ref.top < 16, `deviation positions at ${JSON.stringify(rects.devSide)}, board at ${ref.top}`)
  rects.problems = page.problems
  rects.unexpected = await page.eval('window.__unexpected')
  check(!page.problems.length, 'page problems: ' + JSON.stringify(page.problems))
  writeFileSync(join(out, `rects-${tag}.json`), JSON.stringify(rects, null, 1))
  await page.close()
}


// ---- phones and tablets: the board fits, notices stay below it, nothing overflows ----------

scenarios.debugload = async () => {
  const page = await fresh('debugload')
  await page.viewport(VIEW[0], VIEW[1], VIEW[0] < 800)
  await seeded(page)
  await page.goto(origin + '/tests/reviewApp.html#/games')
  await page.waitFor(`${q('.account-card[data-provider=lichess] input[aria-label="Lichess username"]')}`, 'Lichess card', 15000)
  await page.click(q('.account-card[data-provider=lichess] input'))
  await page.typeText('SynthA')
  await page.click(`${q('.account-card[data-provider=lichess] form button[type=submit]')}`, 'Load/Update button')
  await page.waitFor(`/saved/.test(${q('.account-card[data-provider=lichess] .game-summary .small')}?.textContent ?? '')`, 'games saved', 20000)
  await page.click(q('.filter-toggle'), 'open filters')
  await sleep(400)
  const cb = q('.account-card[data-provider=lichess] .game-summary input[type=checkbox]')
  log('target', JSON.stringify(await page.eval(`(() => { const e = ${cb}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const hit = document.elementFromPoint(x, y); return { r: { x, y, w: r.width, h: r.height }, hit: hit?.outerHTML.slice(0, 120), same: hit === e || hit?.contains(e) || e.closest('label')?.contains(hit), innerHeight, vv: visualViewport.height } })()`)))
  await page.click(cb, 'include')
  await sleep(300)
  for (let i = 0; i < 2; i++) {
    log('state', JSON.stringify(await page.eval(`({ hidden: document.querySelector('#review-filters')?.hidden, below: document.querySelector('.review-workspace')?.dataset.below, checked: ${q('.account-card[data-provider=lichess] .game-summary input[type=checkbox]')}?.checked, box: ${rectOf(q('.account-card[data-provider=lichess] .game-summary input[type=checkbox]'))}, view: !!document.querySelector('.view-board'), active: document.activeElement?.outerHTML.slice(0, 80) })`)))
    await sleep(300)
  }
  await page.shot('debugload')
  await page.close()
}

scenarios.mobile = async () => {
  const page = await fresh('mobile')
  const touch = VIEW[0] < 800
  await page.viewport(VIEW[0], VIEW[1], touch)
  await seeded(page)
  const rects = {}
  const fits = (name) => {
    const r = rects[name]
    check(r.left >= 0 && r.right <= VIEW[0], `${name}: board ${JSON.stringify(r)} wider than the screen`)
    check(r.overflow <= 0, `${name}: horizontal overflow ${r.overflow}px`)
  }
  await page.goto(origin + '/tests/reviewApp.html#/practice/white/aaaa000000000001')
  await page.click(byText('button', /^Learn \d+ new moves?/), 'Learn button')
  await measure(page, rects, 'study')
  fits('study')
  await page.click(byText('button', 'End session'))
  await page.goto(origin + '/tests/reviewApp.html#/games')
  await measure(page, rects, 'review-start')
  fits('review-start')
  await loadLichess(page, 'SynthA')
  await page.waitFor(`!!document.querySelector('.departure-board .cg-wrap')`, 'learn board', 15000)
  await page.waitFor(`!!document.querySelector('.partial-notice')`, 'warning', 8000)
  await measure(page, rects, 'learn-warning')
  fits('learn-warning')
  rects.warning = await page.eval(rectOf(q('.partial-notice')))
  check(rects.warning.top >= rects['learn-warning'].bottom, 'warning above the board')
  await page.click(q('.partial-notice .notice-close'), 'close warning')
  await page.waitFor(`!document.querySelector('.partial-notice') && !/Partial results/.test(document.querySelector('.review-stage').innerText.replace(/Partial\b(?! results)/g, ''))`, 'warning and link gone')
  await measure(page, rects, 'learn-dismissed')
  check(same(rects['learn-dismissed'], rects['learn-warning']), 'board moved when the warning closed')
  await page.click(byText('.game-mode label', 'Quiz'), 'quiz')
  await page.waitFor(`!!document.querySelector('.game-quiz .cg-wrap')`, 'quiz board')
  await measure(page, rects, 'quiz')
  fits('quiz')
  rects.quizTypeVisible = await page.eval(`[...document.querySelectorAll('.game-quiz input, .game-quiz summary, .game-quiz .move-keyboard-reveal')].some((e) => e.getBoundingClientRect().width > 2)`)
  check(!rects.quizTypeVisible, 'quiz shows a typed-move field')
  await page.click(byText('.comparison-mode button', 'Opponent deviations'), 'deviations')
  await page.waitFor(`!!document.querySelector('.deviation-board :is(.cg-wrap, svg.board)')`, 'deviation board', 15000)
  await measure(page, rects, 'deviations')
  fits('deviations')
  await page.goto(origin + '/tests/reviewApp.html#/reduce/white/aaaa000000000001/practice')
  await page.waitFor(`!!document.querySelector('.review .review-main svg.board')`, 'reduce board', 15000)
  await measure(page, rects, 'reduce')
  fits('reduce')
  check(!page.problems.length, 'page problems: ' + JSON.stringify(page.problems))
  writeFileSync(join(out, `mobile-${tag}.json`), JSON.stringify(rects, null, 1))
  await page.close()
}


// ---- closing a partial-results warning ---------------------------------------------------------

const notice = `!!document.querySelector('.partial-notice')`
const noticeText = `(document.querySelector('.partial-notice')?.innerText ?? '')`
const residue = `/Partial results/.test([...document.querySelectorAll('.review-stage button, .review-stage .review-warning')].map((e) => e.innerText).join(' '))`
const prefKey = 'openmoves.review.v1.dismissed'

async function settled(page) {
  await page.waitFor(`!!document.querySelector('.departure-board .cg-wrap')`, 'review board', 15000)
  await sleep(700)
}

scenarios.dismiss = async () => {
  const page = await fresh('dismiss')
  await page.viewport(1024, 664)
  await seeded(page)
  await page.goto(origin + '/tests/reviewApp.html#/games')
  await loadLichess(page, 'SynthA')
  await settled(page)
  await page.waitFor(`/Skipped 4 games/.test(${noticeText})`, 'SynthA warning (4 games)')
  const live = await page.eval(`document.querySelector('.review-live').textContent`)
  check(/Partial results\. Lichess · Skipped 4 games/.test(live), 'warning not in the live region: ' + live)
  // Keyboard: Enter on the close button.
  await page.eval(`document.querySelector('.partial-notice .notice-close').focus()`)
  await page.key('Enter')
  await page.waitFor(`!${notice}`, 'warning closed by Enter')
  check(!(await page.eval(residue)), 'a Partial results link or banner is left')
  check(await page.eval(`document.activeElement?.classList.contains('review-stage')`), 'focus was lost when the warning closed')
  check(await page.eval(`!!document.querySelector('.position-ranking .partial-label')`), 'results no longer say they are partial')
  const stored = await page.eval(`localStorage.getItem('${prefKey}')`)
  check(stored && /^[0-9a-z,]+$/.test(stored) && !/synth|skipped|lichess/i.test(stored), 'stored value is not just fingerprints: ' + stored)
  log('stored', stored)
  await page.shot('dismiss-closed')
  // Reload and navigation: it stays closed.
  await page.reload()
  await settled(page)
  check(!(await page.eval(notice)) && !(await page.eval(residue)), 'warning back after reload')
  await page.goto(origin + '/tests/reviewApp.html#/practice')
  await page.waitFor(`!!document.querySelector('.start-main')`, 'Study')
  await page.goto(origin + '/tests/reviewApp.html#/games')
  await settled(page)
  check(!(await page.eval(notice)), 'warning back after navigation')
  // Another account has its own warning; Escape closes it.
  await loadLichess(page, 'SynthB')
  await settled(page)
  await page.waitFor(`/Skipped 2 games/.test(${noticeText})`, 'SynthB warning (2 games)')
  await page.eval(`document.querySelector('.partial-notice .notice-close').focus()`)
  await page.key('Escape')
  await page.waitFor(`!${notice}`, 'warning closed by Escape')
  // An account without unreadable games has no warning; SynthA's stays closed.
  await loadLichess(page, 'SynthC')
  await settled(page)
  check(!(await page.eval(notice)), 'SynthC shows a warning')
  await loadLichess(page, 'SynthA')
  await settled(page)
  check(!(await page.eval(notice)), 'closed SynthA warning came back')
  // A new error is never hidden by a closed warning: a complete history refuses a new
  // unreadable game, and says so.
  await page.goto(origin + '/tests/reviewApp.html?variant=changed#/games')
  await loadLichess(page, 'SynthA')
  await page.waitFor(`/Lichess returned 1 invalid game record/.test(document.querySelector('.review-stage').innerText)`, 'update error shown')
  check(!(await page.eval(notice)), 'closed warning came back with the error')
  await page.shot('dismiss-error-still-shown')
  // A changed warning (one more unreadable game) shows again, in this tab and another.
  await page.click(byText('.account-card[data-provider=lichess] summary', 'Manage saved games'), 'manage')
  await page.click(byText('.account-card[data-provider=lichess] button', 'Remove saved games'), 'remove')
  await page.click(byText('dialog[open] button', 'Remove'), 'confirm remove')
  await page.waitFor(`/Saved games removed/.test(document.querySelector('.account-card[data-provider=lichess]').innerText)`, 'removed')
  await loadLichess(page, 'SynthA')
  await settled(page)
  await page.waitFor(`/Skipped 5 games/.test(${noticeText})`, 'changed warning (5 games)')
  const other = await Page.open('dismiss-tab2')
  await other.viewport(1024, 664)
  await other.goto(origin + '/tests/reviewApp.html?variant=changed#/games')
  await settled(other)
  await other.waitFor(`/Skipped 5 games/.test(${noticeText})`, 'warning in the second tab')
  await page.click(q('.partial-notice .notice-close'), 'close in the first tab')
  await other.waitFor(`!${notice}`, 'second tab follows', 5000)
  await other.shot('dismiss-second-tab')
  check(!other.problems.length, 'second tab problems: ' + JSON.stringify(other.problems))
  await other.close()
  check(!page.problems.length, 'page problems: ' + JSON.stringify(page.problems))
  await page.close()
}

// Opponent deviations keeps Stockfish's scores in the app's store: after a reload, the same
// results come back without a single scoring search (depth 12; the board's Evaluation is apart).
scenarios.keptscores = async () => {
  const page = await fresh('keptscores')
  await page.viewport(1024, 664)
  await seeded(page)
  await page.goto(origin + '/tests/reviewApp.html#/games')
  await loadLichess(page, 'SynthA')
  await settled(page)
  await page.click(byText('.comparison-mode button', 'Opponent deviations'))
  const status = `(document.querySelector('.deviation-engine')?.innerText ?? '')`
  const ranking = `(document.querySelector('.position-ranking')?.innerText ?? '')`
  const scoring = `window.__searches.filter((c) => / depth 12( |$)/.test(c))`
  const kept = `new Promise((ok, no) => { const r = indexedDB.open('openup'); r.onerror = () => no(r.error); r.onsuccess = () => {
    const db = r.result; const g = db.transaction('kv').objectStore('kv').get('engine-scores/v1');
    g.onsuccess = () => { db.close(); ok(g.result ? Object.keys(g.result.positions).length : 0) }; g.onerror = () => { db.close(); no(g.error) } } })`
  await page.waitFor(`!!document.querySelector('.deviation-board :is(.cg-wrap, svg.board)')`, 'deviation board', 15000)
  await page.waitFor(`/All scored/.test(${status})`, 'all scored', 20000)
  const first = { searches: (await page.eval(scoring)).length, status: await page.eval(status), ranking: await page.eval(ranking) }
  log('first visit', JSON.stringify({ searches: first.searches, status: first.status }))
  check(first.searches > 0, 'nothing was scored on the first visit')
  check(first.ranking.length > 0, 'no results on the first visit')
  // Saved a moment after the results.
  await sleep(3000)
  const positions = await page.eval(kept)
  log('positions saved', positions)
  check(positions > 0, 'no scores saved')
  await page.shot('keptscores-first')

  await page.reload()
  await page.waitFor(`!!document.querySelector('.deviation-board :is(.cg-wrap, svg.board), .departure-board .cg-wrap')`, 'review after reload', 15000)
  if (!(await page.eval(`!!document.querySelector('.deviation-board')`))) await page.click(byText('.comparison-mode button', 'Opponent deviations'))
  await page.waitFor(`!!document.querySelector('.deviation-board :is(.cg-wrap, svg.board)')`, 'deviation board after reload', 15000)
  await page.waitFor(`/All scored/.test(${status})`, 'all scored after reload', 15000)
  await sleep(1500)
  const again = { searches: await page.eval(scoring), status: await page.eval(status), ranking: await page.eval(ranking) }
  log('after reload', JSON.stringify({ searches: again.searches.length, status: again.status }))
  check(!again.searches.length, `${again.searches.length} scoring searches after the reload: ${again.searches.slice(0, 5).join(' | ')}`)
  check(again.status === first.status, `status changed: ${first.status} → ${again.status}`)
  check(again.ranking === first.ranking, 'results changed after the reload')
  await page.shot('keptscores-after-reload')
  check(!page.problems.length, 'page problems: ' + JSON.stringify(page.problems))
  await page.close()
}

// Without localStorage the warning stays closed for this tab, through in-app navigation.
scenarios.nostorage = async () => {
  const page = await fresh('nostorage')
  await page.viewport(1024, 664)
  await seeded(page)
  await page.cmd('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('Blocked', 'SecurityError') } })` })
  await page.goto(origin + '/tests/reviewApp.html?blocked#/games')
  check(await page.eval(`(() => { try { localStorage; return false } catch { return true } })()`), 'localStorage still available')
  await loadLichess(page, 'SynthA')
  await settled(page)
  await page.waitFor(`/Skipped 4 games/.test(${noticeText})`, 'warning')
  await page.click(q('.partial-notice .notice-close'), 'close')
  await page.waitFor(`!${notice}`, 'closed')
  // In-app navigation keeps this page (and its memory); a new address would not.
  await page.eval(`location.hash = '#/practice'`)
  await page.waitFor(`!!document.querySelector('.start-main') && !document.querySelector('.review-workspace')`, 'Study')
  await page.eval(`location.hash = '#/games'`)
  await loadLichess(page, 'SynthA')
  await settled(page)
  check(!(await page.eval(notice)), 'warning back after in-app navigation: ' + await page.eval(noticeText))
  await page.reload()
  await loadLichess(page, 'SynthA')
  await settled(page)
  await page.waitFor(`/Skipped 4 games/.test(${noticeText})`, 'after a reload the warning shows again (nothing stored)')
  log('problems', JSON.stringify(page.problems))
  check(!page.problems.some((p) => /exception/.test(p)), 'exceptions: ' + JSON.stringify(page.problems))
  await page.close()
}

// ---- Quiz: no typed-move field by default; keyboard, mouse and touch all answer ---------------

async function squareCenter(page, square) {
  const r = await page.eval(rectOf(q('.game-quiz .cg-wrap')))
  const file = square.charCodeAt(0) - 97, rank = Number(square[1]) - 1
  const size = r.width / 8
  return { x: r.left + (file + 0.5) * size, y: r.top + (7 - rank + 0.5) * size }
}

scenarios.quizkeys = async () => {
  const touch = VIEW[0] < 800
  const page = await fresh('quizkeys')
  await page.viewport(VIEW[0], VIEW[1], touch)
  await seeded(page)
  await page.goto(origin + '/tests/reviewApp.html#/games')
  await loadLichess(page, 'SynthA')
  await settled(page)
  await page.click(byText('.game-mode label', 'Quiz'), 'quiz')
  await page.waitFor(`!!document.querySelector('.game-quiz .cg-wrap')`, 'quiz board')
  await page.eval('window.scrollTo(0, 0)')
  await sleep(300)
  check(!(await page.eval(`[...document.querySelectorAll('.game-quiz input, .game-quiz summary, .game-quiz .move-keyboard-reveal')].some((e) => e.getBoundingClientRect().width > 2)`)), 'a typed-move field is visible')
  // Pointer or touch: a wrong move, graded at once.
  const a2 = await squareCenter(page, 'a2'), a3 = await squareCenter(page, 'a3')
  if (touch) {
    await page.tapAt(a2.x, a2.y); await sleep(150); await page.tapAt(a3.x, a3.y)
  } else {
    await page.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a2.x, y: a2.y })
    await page.cmd('Input.dispatchMouseEvent', { type: 'mousePressed', x: a2.x, y: a2.y, button: 'left', clickCount: 1 })
    for (let i = 1; i <= 6; i++) await page.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a2.x, y: a2.y + (a3.y - a2.y) * i / 6, button: 'left' })
    await page.cmd('Input.dispatchMouseEvent', { type: 'mouseReleased', x: a3.x, y: a3.y, button: 'left', clickCount: 1 })
  }
  await page.waitFor(`/Incorrect · a3/.test(document.querySelector('.game-quiz .departure-info').innerText)`, (touch ? 'touch' : 'mouse') + ' move graded')
  const answer = await page.eval(`document.querySelector('.game-quiz .departure-info strong')?.textContent.split(' or ')[0]`)
  log('prepared', answer)
  await page.click(byText('.game-quiz button', 'Try again'), 'try again')
  if (!touch) {
    // Keyboard: Tab reaches "Type a move", which then shows; the typed move is graded.
    await page.eval(`document.querySelector('.game-quiz .departure-info').querySelector('h2')?.setAttribute('tabindex', '-1'); document.querySelector('.game-quiz .departure-info h2').focus()`)
    let found = false
    for (let i = 0; i < 12 && !found; i++) {
      await page.key('Tab')
      found = await page.eval(`document.activeElement?.classList.contains('move-keyboard-reveal')`)
    }
    check(found, 'Tab never reached Type a move')
    const shown = await page.eval(rectOf('document.activeElement'))
    check(shown.width > 20, 'focused Type a move is not visible: ' + JSON.stringify(shown))
    await page.shot('quiz-keyboard-focus')
    await page.key('Enter')
    await page.waitFor(`document.activeElement?.matches('.game-quiz input[aria-label="Your move"]')`, 'move field focused')
    await page.typeText('h3')
    await page.key('Enter')
    await page.waitFor(`/Incorrect · h3/.test(document.querySelector('.game-quiz .departure-info').innerText)`, 'typed wrong move graded')
    await page.click(byText('.game-quiz button', 'Try again'), 'try again')
    await page.waitFor(`!!document.querySelector('.game-quiz input[aria-label="Your move"]')`, 'field stays open')
    await page.eval(`document.querySelector('.game-quiz input[aria-label="Your move"]').focus()`)
    await page.typeText(answer)
    await page.key('Enter')
    await page.waitFor(`/Correct · /.test(document.querySelector('.game-quiz .departure-info').innerText)`, 'typed answer correct')
    await page.waitFor(`/Position 2 of/.test(document.querySelector('.position-nav').innerText)`, 'next position after 3 s', 6000)
    check(await page.eval(`!!document.querySelector('.game-quiz input[aria-label="Your move"]')`), 'field closed on the next position')
    await page.shot('quiz-keyboard-next')
  }
  check(!page.problems.length, 'page problems: ' + JSON.stringify(page.problems))
  await page.close()
}

// ---- Reduce: the shared header asks before leaving unapplied changes --------------------------

scenarios.reduceguard = async () => {
  const page = await fresh('reduceguard')
  await page.viewport(1024, 664)
  await seeded(page)
  await page.goto(origin + '/tests/reviewApp.html#/reduce/white/aaaa000000000001/practice')
  await page.waitFor(`!!document.querySelector('.review .review-main svg.board')`, 'reduce board', 15000)
  await page.click(byText('.nav-options button', 'All'), 'All positions')
  await page.waitFor(`!!document.querySelector('.cand-toggle')`, 'move switches')
  await page.click(q('.cand-toggle'), 'switch a move off')
  await page.waitFor(`/Unsaved changes/.test(document.querySelector('.reduce-side').innerText)`, 'unsaved changes')
  const header = await page.eval(`[...document.querySelectorAll('.app-head a')].map((a) => a.textContent.trim()).join('|')`)
  check(header === 'OpenMoves|Study|Review mistakes|Reduce|Your data', 'header: ' + header)
  await page.click(byText('.app-head a', 'Study'), 'Study tab')
  await page.waitFor(`/Leave without adding your changes/.test(document.querySelector('dialog[open]')?.innerText ?? '')`, 'leave dialog')
  await page.shot('reduce-leave-dialog')
  await page.click(byText('dialog[open] button', 'Cancel'), 'stay')
  await sleep(300)
  check(/#\/reduce\//.test(await page.eval('location.hash')), 'left the page after Cancel')
  check(/Unsaved changes/.test(await page.eval(`document.querySelector('.reduce-side').innerText`)), 'changes lost after Cancel')
  await page.click(byText('.app-head a', 'Review mistakes'), 'Review tab')
  await page.waitFor(`!!document.querySelector('dialog[open]')`, 'leave dialog again')
  await page.click(byText('dialog[open] button', 'Leave'), 'leave')
  await page.waitFor(`location.hash.startsWith('#/games')`, 'on Review')
  check(!page.problems.length, 'page problems: ' + JSON.stringify(page.problems))
  await page.close()
}


// ---- board pages: one board, Evaluation top right, bar at the right edge (board/UI task) ------

scenarios.boardui = async () => {
  const [W, H] = VIEW
  const wide = W >= 1000
  const touch = W < 800
  const page = await fresh('boardui')
  await page.viewport(W, H, touch)
  await page.goto(origin + '/tests/boardUi.html#/practice')
  await page.waitFor(`!!document.querySelector('.import-panel, .start-main')`, 'library', 15000)
  await page.eval('window.__seed().then(() => window.__seedBoardUi())')
  const failures = []
  const expect = (ok, message) => { if (!ok) { failures.push(message); log('  ✗ ' + message) } }
  const facts = {}
  // Rectangles of the first visible match of each selector, plus the board.
  const rects = (sels) => page.eval(`(() => {
    const vis = (s) => [...document.querySelectorAll(s)].find((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden')
    const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right), width: Math.round(b.width), height: Math.round(b.height) } }
    const out = { board: r(${boardExpr}), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth }
    for (const [k, s] of Object.entries(${JSON.stringify(sels)})) out[k] = r(vis(s))
    return out })()`)
  const at = async (name, sels) => {
    await page.eval('window.scrollTo(0, 0)')
    await sleep(350)
    const r = await rects(sels)
    facts[name] = r
    log(name, JSON.stringify(r))
    await page.shot(`boardui-${tag}-${name}`)
    expect(r.board && r.board.width > 100, `${name}: no board`)
    expect(r.overflow <= 0, `${name}: horizontal overflow ${r.overflow}px`)
    return r
  }
  // The analysis panel is right of the board, level with its top, on a wide page; under it otherwise.
  const rightOf = (name, r, key, maxDrop = 40) => {
    const e = r[key]
    if (!e || !r.board) return expect(false, `${name}: no ${key}`)
    if (wide) {
      expect(e.left >= r.board.right + 16, `${name}: ${key} left ${e.left}, board right ${r.board.right}`)
      expect(e.top >= r.board.top - 2 && e.top - r.board.top <= maxDrop, `${name}: ${key} top ${e.top}, board top ${r.board.top}`)
    } else expect(e.top >= r.board.bottom - 2 || e.left >= r.board.right + 16, `${name}: ${key} ${JSON.stringify(e)} overlaps the board ${JSON.stringify(r.board)}`)
  }
  const sameBoard = (name, a, b) => !wide || expect(a && b && ['left', 'top', 'width', 'height'].every((k) => Math.abs(a[k] - b[k]) <= 1), `${name}: board ${JSON.stringify(a)} moved from ${JSON.stringify(b)}`)
  const mode = async (sel, text) => {
    if (await page.eval(`!!document.querySelector('#review-filters')?.hidden`)) {
      await page.click(q('.filter-toggle'), 'open filters')
      await sleep(400)
    }
    await page.click(byText(sel, text), text)
  }
  const toggleOn = async (scope, label) => {
    const sw = `[...document.querySelectorAll(${JSON.stringify(scope + ' .eval-toggle')})].find((e) => e.getClientRects().length)`
    await page.click(sw, label + ' switch')
    await page.waitFor(`${sw}?.getAttribute('aria-checked') === 'true'`, label + ' on')
    await page.waitFor(`!!document.querySelector('.eval-frame[data-bar] .eval-bar')`, label + ' bar')
    await page.waitFor(`[...document.querySelectorAll('.engine-area[data-on] .engine-lines li')].some((e) => e.getClientRects().length)`, label + ' best lines', 10000)
    return sw
  }
  const barCheck = async (name, panelKey, orientation) => {
    await sleep(150)
    const r = await rects({ bar: '.eval-frame[data-bar] .eval-bar', drawn: '.eval-frame[data-bar] :is(cg-container, svg.board)', panel: panelKey, score: '.engine-area[data-on] .eval-score', lines: '.engine-area[data-on] .engine-lines' })
    await page.shot(`boardui-${tag}-${name}`)
    facts[name] = r
    log(name, JSON.stringify(r))
    expect(r.bar && r.bar.left >= r.board.right - 1, `${name}: bar ${JSON.stringify(r.bar)} not at the board's right edge ${r.board?.right}`)
    expect(r.bar && r.drawn && Math.abs(r.bar.top - r.drawn.top) <= 2 && Math.abs(r.bar.height - r.drawn.height) <= 2, `${name}: bar ${JSON.stringify(r.bar)} not as tall as the board ${JSON.stringify(r.drawn)}`)
    if (wide && r.panel) expect(r.bar.right <= r.panel.left, `${name}: bar overlaps the panel`)
    expect(!!r.score && !!r.lines, `${name}: no score or lines`)
    expect(await page.eval(`document.querySelector('.eval-bar')?.dataset.orientation`) === orientation, `${name}: bar orientation`)
    return r
  }
  const toggleOff = async (sw, label) => {
    await page.click(sw, label + ' switch off')
    await page.waitFor(`!document.querySelector('.eval-frame[data-bar]') && !document.querySelector('.engine-lines')`, label + ' off')
  }

  // ---- Study, White and Black ----
  let ref
  for (const [color, id] of [['white', 'aaaa000000000001'], ['black', 'bbbb000000000001']]) {
    await page.goto(origin + `/tests/boardUi.html#/practice/${color}/${id}`)
    await page.click(byText('button', /^Learn \d+ new moves?/), 'Learn button')
    await page.waitFor(boardExpr, 'Study board')
    const r = await at('study-' + color, { engine: '.drill-task > .engine-area[data-place=top]', task: '.drill-task' })
    ref ??= r.board
    rightOf('study-' + color, r, 'engine')
    if (wide) expect(Math.abs(r.task.top - r.board.top) <= 2, 'study: card not level with the board')
    expect(!(await page.eval(`!!document.querySelector('.drill-board .eval-line, .drill-board .engine-area')`)), 'study: evaluation still under the board')
    const sw = await toggleOn('.drill-task', 'study')
    await barCheck('study-' + color + '-eval', '.drill-task', color)
    sameBoard('study eval on', (await rects({})).board, r.board)
    expect(await page.eval(`document.querySelector('.drill-task > .engine-area').getAttribute('aria-live') === 'off'`), 'study: score inside the live question')
    await toggleOff(sw, 'study')
    await page.click(byText('button', 'End session'))
  }

  // ---- Review: the starting board while nothing is loaded ----
  await page.goto(origin + '/tests/boardUi.html#/games')
  await page.waitFor(`!!document.querySelector('.review-placeholder .eval-frame')`, 'placeholder board', 15000)
  const start = await at('review-start', { engine: '.review-placeholder > .engine-card' })
  rightOf('review-start', start, 'engine')

  // ---- Review mistakes: list right under Evaluation, details below the board ----
  await loadLichess(page, 'SynthA')
  await page.waitFor(`!!document.querySelector('.departure-board .cg-wrap')`, 'learn board', 15000)
  if (await page.eval(`!!document.querySelector('.partial-notice .notice-close')`)) {
    await page.click(q('.partial-notice .notice-close'), 'close warning')
    await page.waitFor(`!document.querySelector('.partial-notice')`, 'warning gone')
  }
  const sels = { ranking: '.departure-board > .position-ranking', slot: '.position-ranking > .engine-slot > .engine-area', under: '.position-diagram > .engine-area[data-place=under]', info: '.departure-board .departure-info', nav: '.departure-board > .position-nav' }
  const learn = await at('review-learn', sels)
  if (wide) {
    sameBoard('review vs study', learn.board, ref)
    rightOf('review-learn', learn, 'ranking', 2)
    expect(learn.slot && learn.slot.top - learn.ranking.top < 30, 'review: Evaluation not at the top of the list')
    expect(!learn.under, 'review: a second Evaluation under the board')
    expect(learn.info && learn.info.top >= learn.board.bottom && Math.abs(learn.info.left - learn.board.left) <= 1 && Math.abs(learn.info.width - learn.board.width) <= 1, `review: details ${JSON.stringify(learn.info)} not below the board`)
  } else {
    expect(learn.under && learn.under.top >= learn.board.bottom - 2, 'review (narrow): Evaluation not under the board')
    expect(!learn.slot, 'review (narrow): a second Evaluation beside the list')
  }
  const details = await page.eval(`(() => { const i = document.querySelector('.departure-board .departure-info'); return {
    counts: /\\d+ deviations? in \\d+ encounters?/.test(i.innerText), entry: !!i.querySelector('.analysis-move, .move-keyboard-reveal, .move-keyboard'),
    offPrep: /Off prep|You played/.test(i.innerText), prepared: /Prepared/.test(i.innerText), arrows: !!i.querySelector('.arrow-switch'),
    practice: !!i.querySelector('.practice-position'), line: !!i.querySelector('p.muted') } })()`)
  log('details', JSON.stringify(details))
  for (const [k, v] of Object.entries(details)) expect(v, 'review details card: no ' + k)
  const words = await page.eval(`document.querySelector('.departure-board').textContent`)
  expect(!/departure/i.test(words), 'review: "departure" wording left: ' + (words.match(/.{0,30}departure.{0,30}/i) ?? [''])[0])
  expect(/Most deviations first|Partial|In progress/.test(words) && /Deviations in up to \d+ encounters? per position/.test(words), 'review: list wording: ' + JSON.stringify(words.slice(-400)))
  const sw = await toggleOn('.departure-board', 'review')
  await barCheck('review-learn-eval', '.departure-board > .position-ranking', 'white')
  sameBoard('review eval on', (await rects({})).board, learn.board)
  await page.click(q('.departure-board button[aria-label="Next position"]'), 'next position')
  await sleep(300)
  const next = await rects({ slot: '.position-ranking > .engine-slot > .engine-area[data-on]' })
  sameBoard('review next', next.board, learn.board)
  expect(!!next.slot || !wide, 'review next: Evaluation went off or moved')
  await toggleOff(sw, 'review')
  // Practising one position: the same Evaluation, its own (drill) switch.
  await page.click(q('.departure-board .practice-position'), 'practice this position')
  await page.waitFor(`/Return to results/.test(document.querySelector('.departure-board')?.innerText ?? '')`, 'practising')
  const practising = await at('review-practice', { engine: '.departure-board .engine-area' })
  expect(!!practising.engine, 'review practice: no Evaluation')
  expect(await page.eval(`[...document.querySelectorAll('.departure-board .engine-area')].filter((e) => e.getClientRects().length).length`) === 1, 'review practice: Evaluation shown twice')
  if (wide) expect(await page.eval(`!!document.querySelector('.position-ranking > .engine-slot > .engine-area')?.getClientRects().length`), 'review practice: Evaluation not at the top of the list')
  expect(await page.eval(`[...document.querySelectorAll('.departure-board .eval-toggle')].filter((e) => e.getClientRects().length).every((e) => e.getAttribute('aria-checked') === 'false')`), 'review practice: switch not off by default')
  await page.click(byText('.departure-board button', 'Return to results'), 'return to results')
  await page.waitFor(`!!document.querySelector('.departure-board .practice-position')`, 'back to results')
  // First departure (mode name kept): its count wording.
  await mode('.comparison-mode button', 'First departure')
  await page.waitFor(`/First deviations from your prep/.test(document.querySelector('.departure-board')?.textContent ?? '')`, 'first deviations wording')
  // Quiz: Evaluation first in the question's card.
  await mode('.game-mode label', 'Quiz')
  await page.waitFor(`!!document.querySelector('.game-quiz .cg-wrap')`, 'quiz board')
  const quiz = await at('review-quiz', { engine: '.game-quiz .departure-info > .engine-area[data-place=top]' })
  if (wide) sameBoard('quiz', quiz.board, learn.board)
  rightOf('review-quiz', quiz, 'engine')
  expect(!(await page.eval(`!!document.querySelector('.game-quiz .position-diagram .eval-line')`)), 'quiz: evaluation still under the board')
  await mode('.game-mode label', 'Learn')
  // Opponent deviations: laid out like Last few encounters, with the bar too, and the Evaluation
  // at the top of the list of positions.
  await mode('.comparison-mode button', 'Opponent deviations')
  await page.waitFor(`!!document.querySelector('.deviation-board .eval-frame :is(.cg-wrap, svg.board)')`, 'deviation board', 15000)
  const dev = await at('review-deviations', { engine: '.deviation-board .engine-area', side: '.deviation-board > .position-ranking' })
  if (wide) sameBoard('deviations', dev.board, learn.board)
  rightOf('review-deviations', dev, 'engine')
  if (wide) expect(await page.eval(`!!document.querySelector('.deviation-board > .position-ranking > .engine-slot > .engine-area')?.getClientRects().length`), 'deviations: Evaluation not at the top of the list')
  const dsw = await toggleOn('.deviation-board', 'deviations')
  await barCheck('review-deviations-eval', '.deviation-board > .position-ranking', 'white')
  await toggleOff(dsw, 'deviations')

  // ---- Reduce (a Study copy, then a Reduce file), White, at the move with a similar position ----
  for (const route of ['#/reduce/white/cccc000000000001/practice', '#/reduce/white/cccc000000000001']) {
    const name = route.endsWith('practice') ? 'reduce-practice' : 'reduce'
    await page.goto(origin + '/tests/boardUi.html' + route)
    await page.waitFor(`!!document.querySelector('.review .review-main svg.board')`, name + ' board', 15000)
    await page.click(byText('.board-col .nav .segmented button', 'My moves'), 'My moves')
    await page.waitFor(`/Your move/i.test(document.querySelector('.branch .turn')?.innerText ?? '')`, 'your move')
    const similarSel = wide ? '.review-main > .reduce-left > .similar' : '.panel-col .branch .similar'
    await page.waitFor(`!!document.querySelector(${JSON.stringify(similarSel)})`, name + ' similar positions')
    const r = await at(name, { left: '.review-main > .reduce-left', similar: '.similar', nav: '.board-col > .nav', path: '.board-col > .pathbar', engine: '.panel-col > .engine-card', branch: '.panel-col > .branch', cand: '.panel-col .cand' })
    if (wide) sameBoard(name, r.board, ref)
    expect(await page.eval(`document.querySelectorAll('.similar').length`) === 1, name + ': similar positions shown twice')
    if (wide) {
      expect(r.similar.right <= r.board.left - 16, `${name}: similar positions not left of the board`)
      expect(r.left.top >= r.board.top - 2, `${name}: left column above the board`)
    }
    expect(r.nav && r.nav.top >= r.board.bottom && Math.abs(r.nav.width - r.board.width) <= 2, `${name}: navigation ${JSON.stringify(r.nav)} not below the board ${JSON.stringify(r.board)}`)
    rightOf(name, r, 'engine', 2)
    expect(r.branch && r.branch.top >= r.engine.bottom && r.branch.top - r.engine.bottom <= 20, `${name}: move cards not directly below the Evaluation`)
    // The count, buttons and progress show without scrolling; the settings may need a little.
    const navRows = await rects({ top: '.board-col > .nav > .nav-top', bottom: '.board-col > .nav > .nav-bottom' })
    facts[name + '-nav'] = { ...navRows, nav: r.nav }
    if (wide) expect(navRows.top.bottom <= H && navRows.bottom.bottom <= H, `${name}: count or Prev/Next below the window ${JSON.stringify(navRows)}`)
    const navText = await page.eval(`document.querySelector('.board-col > .nav').innerText`)
    expect(/Position\s*1\s*\/\s*1/.test(navText) && /viewed/.test(navText) && /All/.test(navText) && /My moves/.test(navText), name + ': navigation text ' + JSON.stringify(navText))
    expect(/Move scores/.test(await page.eval(`document.querySelector('.branch .engine-bar').innerText`)), name + ': move scores switch')
    // Interactions: a card's switch, Only this from a similar position, undo.
    const states = `[...document.querySelectorAll('.cand .cand-toggle')].map((b) => b.getAttribute('aria-checked')).join(',')`
    expect(await page.eval(states) === 'true,true', name + ': cards not both on')
    await page.click(`document.querySelector('.cand .cand-toggle')`, 'first card switch')
    await page.waitFor(`${states} === 'false,true'`, 'first card off')
    await page.click(byText('.top-actions button', 'Undo'), 'undo')
    await page.waitFor(`${states} === 'true,true'`, 'undone')
    await page.click(`document.querySelector('.similar button.btn')`, 'similar Only this')
    await page.waitFor(`${states} === 'false,true' && /Kept/.test(document.querySelector('.similar').innerText)`, 'kept only the similar move')
    await page.click(byText('.top-actions button', 'Undo'), 'undo similar')
    await page.waitFor(`${states} === 'true,true'`, 'similar undone')
    if (!touch) {
      const row = await page.center(`document.querySelector('.similar li')`, 'similar row')
      await page.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: row.x, y: row.y })
      await page.waitFor(`/^Position after/.test(document.querySelector('.board-col svg.board').getAttribute('aria-label'))`, 'similar preview on the board')
      await page.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 })
      await page.waitFor(`document.querySelector('.board-col svg.board').getAttribute('aria-label') === 'Current position'`, 'preview ends')
    }
    const esw = await toggleOn('.panel-col > .engine-card', name)
    await barCheck(name + '-eval', '.panel-col > .engine-card', 'white')
    sameBoard(name + ' eval on', (await rects({})).board, r.board)
    // Back to all positions: Prev/Next keep the board in place.
    await page.click(byText('.board-col .nav .segmented button', 'All'), 'All')
    await page.waitFor(`/Position\\s*\\d+\\s*\\/\\s*3/.test(document.querySelector('.board-col > .nav').innerText) && /Line by line/.test(document.querySelector('.board-col > .nav').innerText)`, 'three positions, with the order')
    await page.eval('window.scrollTo(0, 0)')
    await sleep(200)
    const before = (await rects({})).board
    await page.click(byText('.board-col .nav button', 'Next →'), 'next')
    await sleep(300)
    sameBoard(name + ' next', (await rects({})).board, before)
    await page.click(byText('.board-col .nav .segmented button', 'Line by line'), 'line by line')
    await page.waitFor(`document.querySelector('.board-col .nav [aria-label="Review order"] [aria-checked=true]')?.textContent === 'Line by line'`, 'order changed')
    await page.click(byText('.board-col .nav .segmented button', 'By depth'), 'by depth')
    await page.click(byText('.board-col .nav button', '← Prev'), 'prev')
    await sleep(200)
    expect(!!(await rects({ e: '.panel-col > .engine-card .engine-area[data-on]' })).e, name + ': Evaluation went off')
    // The sticky columns stay reachable when the page scrolls.
    await page.eval('window.scrollTo(0, document.documentElement.scrollHeight)')
    await sleep(300)
    const end = await rects({ nav: '.board-col > .nav', left: '.review-main > .reduce-left' })
    if (await page.eval(`getComputedStyle(document.querySelector('.board-col')).position === 'sticky'`))
      expect(end.nav.bottom <= H + 1 && end.nav.top >= -1, `${name}: navigation off screen after scrolling ${JSON.stringify(end.nav)}`)
    await toggleOff(esw, name)
  }
  // Reduce from Black's side.
  await page.goto(origin + '/tests/boardUi.html#/reduce/black/bbbb000000000001/practice')
  await page.waitFor(`!!document.querySelector('.review .review-main svg.board')`, 'black reduce board', 15000)
  const black = await at('reduce-black', { engine: '.panel-col > .engine-card', nav: '.board-col > .nav' })
  if (wide) sameBoard('reduce black', black.board, ref)
  rightOf('reduce-black', black, 'engine', 2)
  const bsw = await toggleOn('.panel-col > .engine-card', 'reduce black')
  await barCheck('reduce-black-eval', '.panel-col > .engine-card', 'black')
  await toggleOff(bsw, 'reduce black')

  facts.problems = page.problems
  facts.unexpected = await page.eval('window.__unexpected')
  facts.failures = failures
  writeFileSync(join(out, `boardui-${tag}.json`), JSON.stringify(facts, null, 1))
  check(!page.problems.length, 'page problems: ' + JSON.stringify(page.problems))
  check(!facts.unexpected?.length, 'unexpected requests: ' + JSON.stringify(facts.unexpected))
  check(!failures.length, failures.length + ' failed checks: ' + failures.join(' | '))
  await page.close()
}

let failed = 0
for (const name of names) {
  const started = Date.now()
  try {
    check(scenarios[name], 'no scenario ' + name)
    await scenarios[name]()
    results.push({ name, ok: true, ms: Date.now() - started })
    log(`PASS ${name} (${Date.now() - started} ms)`)
  } catch (error) {
    failed++
    results.push({ name, ok: false, error: String(error.message ?? error) })
    log(`FAIL ${name}: ${error.message ?? error}`)
    if (lastPage) {
      await lastPage.shot('FAIL-' + name).catch(() => {})
      const text = await lastPage.eval('location.hash + " | " + document.body.innerText.slice(0, 900)').catch((e) => String(e))
      log('page at failure:', JSON.stringify(text))
      log('problems:', JSON.stringify(lastPage.problems))
    }
  }
}
writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 1))
log(`${results.length - failed}/${results.length} scenarios passed`)
ws.close()
process.exit(failed ? 1 : 0)
