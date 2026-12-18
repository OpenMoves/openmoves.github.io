// Runs a browser test page in an already started headless Chrome (throwaway profile)
// through the DevTools protocol. Usage (see README.md here):
//   node tests/drivers/cdp-run.mjs <cdpPort> <url> <label> <width> <height> <mobile 0|1> <screenshotDir>
// Every protocol call is time-bound, and the page gets DEADLINE_MS (default 300000) to set a
// title starting with PASS or FAIL; the exit code is 0 only for PASS. console.log/info lines from
// the page are streamed as they arrive; console errors, exceptions and error log entries are
// reported as problems; window.__metrics (if any) is printed with the result.
// Sets window.__driver before the page loads, then serves the page's requests for trusted input:
//   window.__snap = name      a screenshot <label>-<name>.png
//   window.__click = [x, y]   a trusted tap at viewport pixels: a mouse click, or a touch on a
//                             mobile viewport (board libraries such as chessground ignore untrusted events)
//   window.__key = 'Tab'      one trusted key press on whatever has focus
//   window.__keys = [...]     several, in order
// Keys: Tab, Shift+Tab, Enter, Space or ' ', Escape, ArrowUp, ArrowDown, ArrowLeft, ArrowRight.
// The driver clears each request when done. It merges the copies the pages were written against
// (cdp-run.mjs, and its trusted-key variants with window.__key or window.__keys).
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [port, url, label, width, height, mobile, shots] = process.argv.slice(2)
mkdirSync(shots, { recursive: true })

const target = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' }).then((r) => r.json())
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((resolve, reject) => {
  ws.onopen = resolve
  ws.onerror = reject
})
let id = 0
const waiting = new Map()
const problems = []
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data)
  if (msg.id && waiting.has(msg.id)) {
    const { resolve, reject } = waiting.get(msg.id)
    waiting.delete(msg.id)
    if (msg.error) reject(new Error(msg.error.message))
    else resolve(msg.result)
  } else if (msg.method === 'Runtime.exceptionThrown') {
    problems.push('exception: ' + (msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text))
  } else if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'assert'].includes(msg.params.type)) {
    problems.push('console.' + msg.params.type + ': ' + msg.params.args.map((a) => a.value ?? a.description).join(' '))
  } else if (msg.method === 'Runtime.consoleAPICalled' && ['log', 'info'].includes(msg.params.type)) {
    console.error(`[${label}] ` + msg.params.args.map((a) => a.value ?? a.description).join(' '))
  } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
    problems.push('log: ' + msg.params.entry.text + (msg.params.entry.url ? ' ' + msg.params.entry.url : ''))
  }
}
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const n = ++id
  const timer = setTimeout(() => {
    waiting.delete(n)
    reject(new Error(method + ' timed out'))
  }, 20_000)
  waiting.set(n, {
    resolve: (v) => { clearTimeout(timer); resolve(v) },
    reject: (e) => { clearTimeout(timer); reject(e) },
  })
  ws.send(JSON.stringify({ id: n, method, params }))
})
const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.value

await send('Runtime.enable')
await send('Log.enable')
await send('Page.enable')
await send('Emulation.setDeviceMetricsOverride', {
  width: Number(width), height: Number(height), deviceScaleFactor: mobile === '1' ? 2 : 1, mobile: mobile === '1',
})
if (mobile === '1') await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
await send('Emulation.setFocusEmulationEnabled', { enabled: true })
await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__driver = true' })
await send('Page.navigate', { url })

const shot = async (name) => {
  const { data } = await send('Page.captureScreenshot', { format: 'png' })
  const file = join(shots, `${label}-${name}.png`)
  writeFileSync(file, Buffer.from(data, 'base64'))
  return file
}

const KEYS = {
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  ' ': { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
}
let driverError = ''
/** One trusted key press; an unknown key fails the run rather than passing silently. */
async function press(name) {
  const shift = name.startsWith('Shift+')
  const spec = KEYS[shift ? name.slice(6) : name]
  if (!spec) {
    driverError ||= 'driver: unknown key ' + JSON.stringify(name)
    return
  }
  const { text, ...rest } = spec
  const modifiers = shift ? 8 : 0
  const codes = { nativeVirtualKeyCode: rest.windowsVirtualKeyCode }
  await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', modifiers, ...rest, ...codes, ...(text ? { text } : {}) })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers, ...rest, ...codes })
}

const deadline = Date.now() + Number(process.env.DEADLINE_MS || 300_000)
let title = ''
const files = []
while (Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 150))
  const state = await evaluate('JSON.stringify({ title: document.title, snap: window.__snap ?? null, click: window.__click ?? null, key: window.__key ?? null, keys: window.__keys ?? null })').catch(() => null)
  if (!state) continue
  const { title: t, snap, click, key, keys } = JSON.parse(state)
  title = t
  if (key || keys) {
    for (const name of key ? [key] : keys) await press(name)
    await evaluate(key ? 'window.__key = null' : 'window.__keys = null')
    continue
  }
  if (click) {
    const [x, y] = click
    if (mobile === '1') {
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    } else {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 })
    }
    await evaluate('window.__click = null')
    continue
  }
  if (snap) {
    await new Promise((resolve) => setTimeout(resolve, 250))
    files.push(await shot(snap))
    await evaluate('window.__snap = null')
    continue
  }
  if (/^(PASS|FAIL)/.test(title)) break
}
if (driverError) title = 'FAIL — ' + driverError
files.push(await shot('final').catch((e) => 'screenshot failed: ' + e.message))
const metrics = await evaluate('JSON.stringify(window.__metrics ?? null)').then(JSON.parse).catch(() => null)
console.log(JSON.stringify({ label, title, files, problems, metrics }, null, 1))
await send('Target.closeTarget', { targetId: target.id }).catch(() => {})
ws.close()
process.exit(/^PASS/.test(title) ? 0 : 1)
