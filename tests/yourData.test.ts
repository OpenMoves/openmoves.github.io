// Your data: complete backups, restoring old and damaged files, deleting everything, and
// keeping other tabs or unfinished work from writing old data back. Synthetic data only.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { hashText } from '../src/doc'
import { historyEntries, historyInfo, historyKey, readHistory, type HistoryGame } from '../src/practice/gameHistory'
import { validateQuery, type GameQuery } from '../src/practice/gameSources'
import { addPgnFile, pgnFileKey } from '../src/practice/pgnFiles'
import { parseRoute, routeHref } from '../src/router'
import {
  describeBackup,
  BACKUP_VERSION,
  backupIsEmpty,
  backupParts,
  checkBackup,
  makeBackup,
  parseBackup,
  restoreBackup,
  summarizeBackup,
  type Backup,
} from '../src/storage/backup'
import { activateGuard, assertWritable, guardStorage, type Guard } from '../src/storage/generation'
import { readInventory } from '../src/storage/inventory'
import { newSlot, slotKey } from '../src/storage/keys'
import { memoryKV, StaleDataError, type KV } from '../src/storage/kv'
import {
  entryCategory,
  GENERATION_KEY,
  LEGACY_KEYS,
  LEGACY_STATE_KEY,
  LEGACY_TEXT_KEY,
  localCategory,
  ownedLocalItems,
  SCORES_KEY,
  type LocalStore,
} from '../src/storage/registry'
import { deleteAllData } from '../src/storage/reset'
import {
  listSlots,
  readPracticeDefaults,
  readProgress,
  readReduceState,
  readSettings,
  readText,
  saveFile,
  savePracticeDefaults,
  saveProgress,
  saveReduceState,
  saveSettings,
  type ReduceState,
} from '../src/storage/slots'

const PGN = '1. e4 c5 (1... e5 2. Nf3) 2. Nf3 d6 *'
const REDUCED = '1. e4 c5 2. Nf3 d6 *'

/** localStorage stand-in that can refuse chosen writes. */
function fakeLocal(items: Record<string, string> = {}) {
  const map = new Map(Object.entries(items))
  const fail = { set: (_key: string) => false, remove: (_key: string) => false }
  const store: LocalStore & { map: Map<string, string>; fail: typeof fail } = {
    map,
    fail,
    getItem: (key) => map.get(key) ?? null,
    setItem(key, value) {
      if (fail.set(key)) throw new DOMException('Quota exceeded', 'QuotaExceededError')
      map.set(key, value)
    },
    removeItem(key) {
      if (fail.remove(key)) throw new DOMException('Blocked', 'SecurityError')
      map.delete(key)
    },
    key: (i) => [...map.keys()][i] ?? null,
    get length() {
      return map.size
    },
  }
  return store
}

const unrelated = { 'other-app.session': 'keep me', theme: 'dark' }

function reviewState(hash: string): ReduceState {
  return {
    format: 2,
    hash,
    nodeCount: 8,
    filter: 'all',
    order: 'depth',
    currentId: 1,
    atEnd: false,
    disabled: [3],
    reviewed: [0, 1],
    savedAt: 1000,
    summary: { reviewed: 2, branches: 2, lines: 1, originalLines: 2 },
  }
}

const lichess: GameQuery = { provider: 'lichess', username: 'Wren', from: '', to: '' }
const chesscom: GameQuery = { provider: 'chesscom', username: 'Robin_2', from: '', to: '' }

function record(id: string, month?: string): HistoryGame {
  return { id, time: Date.parse('2024-02-29T14:00:00Z'), white: 'Wren', black: 'Robin_2', error: '', pgn: '1. e4 c5 *', ...(month ? { month } : {}) }
}

function gameEntries(query: GameQuery, color: 'w' | 'b', games: HistoryGame[]) {
  const info = { query, savedAt: 1_700_000_000_000, count: games.length, limited: false }
  return historyEntries(historyKey(query, color, true), info, games)
}

/** Every kind of data OpenMoves keeps, plus things that aren't ours. */
async function populate(kv: KV, ls: ReturnType<typeof fakeLocal>) {
  const najdorf = newSlot('w')
  const reduced = newSlot('w')
  const reduce = newSlot('w')
  await saveFile(kv, 'practice', najdorf, 'Najdorf.pgn', PGN)
  await saveSettings(kv, najdorf, { maxMove: 8, chapters: [0], showNew: false, volume: 0.4 })
  await saveProgress(kv, najdorf, { k1: { stage: 3, due: 9, right: 3, wrong: 1, last: 2 } }, { savedAt: 2, moves: [9] })
  await saveFile(kv, 'practice', 'b', 'Caro-Kann.pgn', '1. e4 c6 *')
  await saveFile(kv, 'reduce', reduce, 'Sicilian.pgn', PGN)
  await saveReduceState(kv, reduce, reviewState(hashText(PGN)))
  await saveFile(kv, 'practice', reduced, 'Sicilian-reduced.pgn', REDUCED, '0123456789abcdef', {
    original: { text: PGN, chapters: [0] },
    state: reviewState(hashText(PGN)),
  })
  await savePracticeDefaults(kv, { maxMove: 12, chapters: null, showNew: true, autoNext: false })
  await addPgnFile(kv, 'Club games.pgn', '[White "Wren"]\n[Black "Pat"]\n\n1. e4 e5 *\n\n[White "Kim"]\n[Black "Wren"]\n\n1. d4 d5 *')
  await kv.put({
    ...gameEntries(lichess, 'w', [record('abcd1234')]),
    ...gameEntries(lichess, 'b', []),
    ...gameEntries(chesscom, 'w', [record('1001', '2024/02'), record('1002', '2024/02')]),
    // Left without its name by an earlier version: still ours, invisible in the library.
    [slotKey('practice', { color: 'b', id: '0123456789abcdef' }, 'progress')]: { k9: { stage: 1, due: 1, right: 0, wrong: 1, last: 1 } },
  })
  for (const [key, value] of Object.entries({
    'openup.prefs.v1': '{"order":"line"}',
    'openup.engine.v1': '{"enabled":false,"depth":22}',
    [LEGACY_TEXT_KEY]: '1. d4 d5 *',
    [LEGACY_STATE_KEY]: '{"broken":true}',
    'openmoves.checkGames.username.lichess': 'Wren',
    'openmoves.checkGames.username.chesscom': 'Robin_2',
    'openmoves.review.v1.side': 'b',
    'openmoves.review.v1.books.w': `${najdorf.id},${reduced.id}`,
    'openmoves.review.v1.dates.lichess.wren': '{"dates":{"from":"2024-01-01","to":"2024-02-01"},"times":{"from":"00:00","to":"23:59"}}',
    ...unrelated,
  })) {
    ls.setItem(key, value)
  }
  return { najdorf, reduced, reduce }
}

async function snapshot(kv: KV, ls: LocalStore) {
  const entries = Object.fromEntries((await kv.entries()).filter(([key]) => key !== GENERATION_KEY))
  return { entries, prefs: Object.fromEntries(ownedLocalItems(ls)) }
}

const fileText = (b: Backup) => backupParts(b).join('')

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

// ---- the audit -------------------------------------------------------------------------

describe('what OpenMoves saves', () => {
  it('classifies every key the application writes, in both stores', async () => {
    const ls = fakeLocal()
    vi.stubGlobal('localStorage', ls)
    const kv = memoryKV(true)
    await populate(kv, fakeLocal())
    for (const provider of ['lichess', 'chesscom'] as const) {
      for (const color of ['w', 'b'] as const) {
        for (const recent of [true, false]) {
          const key = historyKey({ ...lichess, provider }, color, recent)
          expect(entryCategory(key)).toBe('games')
          expect(entryCategory(key + '/games')).toBe('games')
        }
      }
    }
    for (const key of await kv.keys()) expect(entryCategory(key), key).not.toBe('unknown')

    // The real writers, against a recording localStorage.
    const { savePrefs } = await import('../src/prefs')
    const { saveGameUsername } = await import('../src/storage/gameUsernames')
    const { remember, rememberWindow } = await import('../src/storage/reviewPrefs')
    const { analysis } = await import('../src/engine/analysis')
    savePrefs({ order: 'line' })
    analysis.setDepth(22)
    saveGameUsername('lichess', 'Wren')
    saveGameUsername('chesscom', 'Robin_2')
    remember('comparison', 'opponent')
    remember('encounters', '9')
    remember('replyWindow', '5')
    for (const key of ['lichess', 'chesscom', 'books.w', 'books.b', 'side', 'dismissed']) remember(key, 'test')
    rememberWindow(
      { provider: 'lichess', username: 'Wren' },
      { from: '2020-01-01', to: '2024-12-31' },
      { dates: { from: '2021-01-01', to: '2024-12-31' }, times: { from: '00:00', to: '23:59' } },
    )
    expect(ls.map.size).toBe(14)
    for (const key of ls.map.keys()) {
      expect(localCategory(key), key).not.toBeNull()
    }
    expect([...LEGACY_KEYS].sort()).toEqual([LEGACY_STATE_KEY, LEGACY_TEXT_KEY].sort())
    expect(localCategory('other-app.session')).toBeNull()
  })

  it('finds browser storage only in the modules the registry describes', () => {
    const sources = import.meta.glob('../src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
    const uses = (pattern: RegExp) =>
      Object.entries(sources)
        .filter(([, text]) => pattern.test(text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')))
        .map(([path]) => path.replace('../src/', ''))
        .sort()
    expect(Object.keys(sources).length).toBeGreaterThan(50)
    // A new store means a new category in registry.ts, backups and deletion.
    expect(uses(/\blocalStorage\b|\b(read|write)Local\(/)).toEqual([
      'engine/analysis.ts',
      'prefs.ts',
      'storage/gameUsernames.ts',
      'storage/generation.ts',
      'storage/registry.ts',
      'storage/reviewPrefs.ts',
    ])
    expect(uses(/\bindexedDB\b/)).toEqual(['storage/kv.ts'])
    expect(uses(/\bsessionStorage\b|\bcaches\.|document\.cookie|serviceWorker|getDirectory\(|openDatabase\(/)).toEqual([])
  })
})

// ---- complete backups ------------------------------------------------------------------

describe('backup and restore', () => {
  it('backs up every category, deletes all of it, then restores an exact copy', async () => {
    const kv = memoryKV(true)
    const ls = fakeLocal()
    const { najdorf, reduced, reduce } = await populate(kv, ls)
    await kv.put({ 'future/feature': { from: 'a newer version' } })
    const before = await snapshot(kv, ls)

    const backup = await makeBackup(kv, ls, new Date('2026-12-17T10:00:00Z'))
    expect(backup.version).toBe(BACKUP_VERSION)
    expect(Object.keys(backup.prefs)).not.toContain('theme')
    expect(Object.keys(backup.prefs)).not.toContain('other-app.session')
    expect(backup.data[GENERATION_KEY]).toBeUndefined()
    const parsed = parseBackup(fileText(backup))
    expect(parsed.scope).toBe('all')
    expect(backup.data['future/feature']).toBeUndefined()
    expect(parsed.skipped).toEqual([])
    expect(summarizeBackup(parsed)).toEqual({
      games: ['Chess.com · robin_2', 'Lichess · wren'],
      pgns: ['Club games.pgn'],
      usernames: ['Chess.com · Robin_2', 'Lichess · Wren'],
      settings: true,
    })

    const report = await deleteAllData(kv, ls)
    expect(report).toEqual({
      entries: Object.keys(before.entries).length - 1,
      prefs: Object.keys(before.prefs).length,
      remainingEntries: [],
      remainingPrefs: [],
      verified: true,
    })
    expect(await snapshot(kv, ls)).toEqual({ entries: { 'future/feature': before.entries['future/feature'] }, prefs: {} })
    expect(Object.fromEntries(ls.map)).toEqual(unrelated)
    expect((await readInventory(kv, ls)).total).toBe(0)

    await restoreBackup(kv, ls, parsed)
    const after = await snapshot(kv, ls)
    expect(after).toEqual(before)
    expect(Object.fromEntries(ls.map)).toMatchObject(unrelated)

    // The application reads it all back.
    expect((await listSlots(kv, 'practice')).map((s) => s.meta.fileName).sort()).toEqual([
      'Caro-Kann.pgn',
      'Najdorf.pgn',
      'Sicilian-reduced.pgn',
    ])
    expect((await readProgress(kv, najdorf)).k1.stage).toBe(3)
    expect((await readSettings(kv, najdorf)).volume).toBe(0.4)
    expect(await readText(kv, 'practice', reduced)).toBe(REDUCED)
    expect((await readReduceState(kv, reduce))?.disabled).toEqual([3])
    expect((await readPracticeDefaults(kv)).maxMove).toBe(12)
    const lichessKey = historyKey(lichess, 'w', true)
    expect((await historyInfo(kv, lichessKey, 'w', true))?.count).toBe(1)
    const saved = await readHistory({ kv, action: 'saved' }, validateQuery(chesscom, true), 'w')
    expect(saved?.games.map((g) => g.id)).toEqual(['1001', '1002'])
  })

  it('writes the file in pieces that make the same JSON, whatever the text', async () => {
    const kv = memoryKV(true)
    const ls = fakeLocal({ 'openmoves.review.v1.side': 'w' })
    const odd = 'Quotes " and \\ backslashes,\nnew lines, emoji ♞ and   separators'
    await saveFile(kv, 'practice', 'w', odd, `{${odd}} 1. e4 *`)
    const backup = await makeBackup(kv, ls)
    expect(JSON.parse(fileText(backup))).toEqual(backup)
    expect(JSON.parse(fileText({ ...backup, data: {}, prefs: {} }))).toEqual({ ...backup, data: {}, prefs: {} })
  })

  it('has nothing to back up in an empty browser, apart from other sites’ keys', async () => {
    const backup = await makeBackup(memoryKV(true), fakeLocal(unrelated))
    expect(backupIsEmpty(backup)).toBe(true)
    expect(() => checkBackup(backup)).toThrow('contains no OpenMoves data')
  })

  // The Your data page disables Create backup when its inventory counts nothing: every kind of
  // entry a backup includes must count there too.
  it.each([
    ['nothing', {}, {}, true],
    ['other sites’ keys', {}, unrelated, true],
    ['only the generation', { [GENERATION_KEY]: 'abc' }, {}, true],
    ['an unknown OpenMoves key', {}, { 'openmoves.something.new': '1' }, true],
    ['a repertoire', { 'practice/white/meta': { fileName: 'A.pgn', hash: 'h', size: 1, savedAt: 1 } }, {}, false],
    ['a part left without its name', { 'practice/white/progress': {} }, {}, false],
    ['a Reduce review', { 'reduce/black/state': { disabled: [] } }, {}, false],
    ['Study defaults', { 'practice/defaults': { coordinates: false } }, {}, false],
    ['saved games', { [historyKey(lichess, 'w', true)]: { query: lichess, count: 0 } }, {}, false],
    ['the move order', {}, { 'openup.prefs.v1': '{}' }, false],
    ['Stockfish settings', {}, { 'openup.engine.v1': '{"depth":18}' }, false],
    ['a username', {}, { 'openmoves.checkGames.username.lichess': 'Synth' }, false],
    ['a Review choice', {}, { 'openmoves.review.v1.encounters': '7' }, false],
    ['a review from the first version', {}, { 'openup.session.v1': '{}' }, false],
    ['Stockfish’s saved scores', { [SCORES_KEY]: { engine: 'test', positions: {} } }, {}, true],
  ] as const)('counts %s alike for Create backup and the backup itself', async (_, data, local, empty) => {
    const kv = memoryKV(true)
    if (Object.keys(data).length) await kv.put({ ...data })
    const ls = fakeLocal({ ...local })
    expect((await readInventory(kv, ls)).total === 0).toBe(empty)
    expect(backupIsEmpty(await makeBackup(kv, ls))).toBe(empty)
  })
})

// ---- older, partial and damaged files --------------------------------------------------

describe('older and partial backups', () => {
  it.each([1, 2])('restores a version %i file without touching saved games, usernames or Games choices', async (version) => {
    const kv = memoryKV(true)
    const ls = fakeLocal()
    await populate(kv, ls)
    const old = {
      app: 'OpenUp',
      kind: 'backup',
      version,
      exportedAt: '2025-06-01T00:00:00.000Z',
      data: {
        'practice/white/meta': { fileName: 'Old.pgn', hash: hashText(PGN), size: PGN.length, savedAt: 1 },
        'practice/white/text': PGN,
      },
      prefs: { 'openup.engine.v1': '{"enabled":true}' },
    }
    const parsed = parseBackup(JSON.stringify(old))
    expect(parsed.scope).toBe('repertoires')
    const before = await snapshot(kv, ls)
    await restoreBackup(kv, ls, parsed)
    const after = await snapshot(kv, ls)

    // Repertoires and their defaults are replaced…
    expect((await listSlots(kv, 'practice')).map((s) => s.meta.fileName)).toEqual(['Old.pgn'])
    expect(await listSlots(kv, 'reduce')).toEqual([])
    expect(after.entries['practice/defaults']).toBeUndefined()
    // …the two old preferences follow the file…
    expect(after.prefs['openup.engine.v1']).toBe('{"enabled":true}')
    expect(after.prefs['openup.prefs.v1']).toBeUndefined()
    // …and everything newer stays.
    for (const [key, value] of Object.entries(before.entries)) {
      if (entryCategory(key) === 'games') expect(after.entries[key]).toEqual(value)
    }
    for (const key of Object.keys(before.prefs)) {
      if (!['openup.engine.v1', 'openup.prefs.v1'].includes(key)) expect(after.prefs[key]).toBe(before.prefs[key])
    }
  })

  it('treats a new backup as complete: what it lacks is removed', async () => {
    const kv = memoryKV(true)
    const ls = fakeLocal()
    await populate(kv, ls)
    const partial = {
      app: 'OpenUp',
      kind: 'backup',
      version: 3,
      exportedAt: '2026-12-01T00:00:00.000Z',
      data: { 'practice/black/text': '1. e4 e5 *', 'practice/black/meta': { fileName: 'Open.pgn', hash: 'x', size: 10, savedAt: 5 } },
      prefs: { 'openmoves.checkGames.username.lichess': 'Kestrel' },
    }
    await restoreBackup(kv, ls, parseBackup(JSON.stringify(partial)))
    const inventory = await readInventory(kv, ls)
    expect(inventory.repertoires.map((r) => r.name)).toEqual(['Open.pgn'])
    expect(inventory.games).toEqual([])
    expect(inventory.usernames).toEqual([{ provider: 'lichess', username: 'Kestrel' }])
    expect(inventory.settings).toEqual({ defaults: false, order: false, engine: false, review: 0 })
    expect(inventory.legacy).toBe(false)
    expect(Object.fromEntries(ls.map)).toMatchObject(unrelated)
  })

  it('leaves out damaged items, says which, and never writes another site’s keys', async () => {
    const kv = memoryKV(true)
    const ls = fakeLocal()
    const id = '00000000000000aa'
    const file = {
      app: 'OpenUp',
      kind: 'backup',
      version: 3,
      exportedAt: 'not a date',
      data: {
        [`practice/white/${id}/meta`]: { fileName: 'Good.pgn', hash: 'h', size: 3, savedAt: 1 },
        [`practice/white/${id}/text`]: PGN,
        [`practice/white/${id}/progress`]: ['not', 'a', 'map'],
        'practice/black/text': 42,
        'practice/white/nothex/meta': { fileName: 'Bad id' },
        [historyKey(lichess, 'w', true)]: { query: { ...lichess, username: 'SomeoneElse' }, count: 1 },
        [pgnFileKey('00000000000000bb')]: { name: 'Club.pgn', games: 0, player: '', included: true, savedAt: 1 },
        [pgnFileKey('00000000000000bb') + '/text']: '  ',
        [GENERATION_KEY]: 'from-another-browser',
        'reduce/white/state': null,
      },
      prefs: {
        'openmoves.review.v1.side': 'b',
        'openmoves.review.v1.comparison': 7,
        'other-app.session': 'overwrite?',
      },
    }
    const parsed = parseBackup(JSON.stringify(file))
    expect(parsed.skipped).toEqual([
      'Study White: damaged progress',
      'Study Black: damaged PGN',
      'Unrecognized item: practice/white/nothex/meta',
      'Damaged saved games: Lichess · wren',
      'Damaged PGN file',
      'Damaged PGN file',
      'Unrecognized preference: openmoves.review.v1.comparison',
      'Unrecognized preference: other-app.session',
    ])
    ls.setItem('other-app.session', 'keep me')
    await restoreBackup(kv, ls, parsed)
    expect(Object.keys((await snapshot(kv, ls)).entries).sort()).toEqual([`practice/white/${id}/meta`, `practice/white/${id}/text`])
    expect(ls.map.get('other-app.session')).toBe('keep me')
    expect(ls.map.get('openmoves.review.v1.side')).toBe('b')
    expect(await kv.get(GENERATION_KEY)).not.toBe('from-another-browser')
  })

  it('lists repertoires by the name shown elsewhere before restoring', () => {
    const parsed = parseBackup(JSON.stringify({
      app: 'OpenMoves',
      kind: 'backup',
      version: 3,
      exportedAt: '2026-12-17T00:00:00.000Z',
      data: {
        'practice/white/meta': { fileName: 'sample-1e4-white.pgn', hash: 'h', size: 1, savedAt: 1 },
        'practice/white/text': '1. e4 *',
        'reduce/black/meta': { fileName: 'Najdorf notes.pgn', hash: 'h', size: 1, savedAt: 1 },
        'reduce/black/text': '1. e4 c5 *',
        'practice/black/meta': { fileName: '', hash: 'h', size: 1, savedAt: 1 },
        'practice/black/text': '1. d4 *',
      },
      prefs: {},
    }))
    expect(describeBackup(parsed)).toEqual(['Reduce, Black: Najdorf notes', 'Study, White: 1.e4', 'Study, Black: Untitled repertoire'])
  })

  it('names new backups OpenMoves and restores a backup whatever app name it carries', async () => {
    const from = memoryKV(true)
    const ls = fakeLocal()
    await populate(from, ls)
    const made = await makeBackup(from, ls)
    expect(made.app).toBe('OpenMoves')
    for (const app of ['OpenMoves', 'OpenUp', 'Another name', '']) {
      const parsed = parseBackup(JSON.stringify({ ...made, app }))
      expect(parsed.app).toBe(app)
      expect(parsed.scope).toBe('all')
      expect(parsed.skipped).toEqual([])
      const kv = memoryKV(true)
      const to = fakeLocal()
      await restoreBackup(kv, to, parsed)
      expect(await snapshot(kv, to)).toEqual(await snapshot(from, ls))
    }
  })

  it.each([
    ['not JSON', '{"app":"OpenUp",', /not an OpenMoves backup/],
    ['no app name', '{"kind":"backup","version":3,"data":{"practice/white/text":"x"},"prefs":{}}', /not an OpenMoves backup/],
    ['an app name that isn’t text', '{"app":7,"kind":"backup","version":3,"data":{"practice/white/text":"x"},"prefs":{}}', /not an OpenMoves backup/],
    ['another kind', '{"app":"OpenUp","kind":"export","version":3,"data":{},"prefs":{}}', /not an OpenMoves backup/],
    ['data as a list', '{"app":"OpenUp","kind":"backup","version":3,"data":[],"prefs":{}}', /not an OpenMoves backup/],
    ['no data', '{"app":"OpenUp","kind":"backup","version":2}', /not an OpenMoves backup/],
    ['version 0', '{"app":"OpenUp","kind":"backup","version":0,"data":{"practice/white/text":"x"}}', /not an OpenMoves backup/],
    ['version 2.5', '{"app":"OpenUp","kind":"backup","version":2.5,"data":{"practice/white/text":"x"}}', /not an OpenMoves backup/],
    ['version as text', '{"app":"OpenUp","kind":"backup","version":"3","data":{"practice/white/text":"x"}}', /not an OpenMoves backup/],
    ['a newer version', '{"app":"OpenUp","kind":"backup","version":4,"data":{},"prefs":{}}', /newer version of OpenMoves/],
    ['version 3 without preferences', '{"app":"OpenUp","kind":"backup","version":3,"data":{"practice/white/text":"x"}}', /not an OpenMoves backup/],
    ['nothing usable', '{"app":"OpenUp","kind":"backup","version":3,"data":{"practice/white/text":5},"prefs":{}}', /damaged/],
    ['bad settings', '{"app":"OpenUp","kind":"backup","version":3,"prefs":{},"data":{"practice/white/settings":{"chapters":42}}}', /damaged/],
    ['bad scheduling record', '{"app":"OpenUp","kind":"backup","version":3,"prefs":{},"data":{"practice/white/progress":{"card":null}}}', /damaged/],
    ['bad game record', '{"app":"OpenUp","kind":"backup","version":3,"prefs":{},"data":{"game-history/v1/lichess/abc/w/games":{"query":{"provider":"lichess","username":"abc"},"count":1,"savedAt":1,"games":[null]}}}', /damaged/],
    ['an empty backup', '{"app":"OpenUp","kind":"backup","version":2,"data":{},"prefs":{}}', /no OpenMoves data/],
  ])('refuses %s and changes nothing', async (_name, text, message) => {
    const kv = memoryKV(true)
    const ls = fakeLocal()
    await populate(kv, ls)
    const before = await snapshot(kv, ls)
    expect(() => parseBackup(text)).toThrow(message)
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch {
      raw = text
    }
    await expect(restoreBackup(kv, ls, raw as Backup)).rejects.toThrow(message)
    expect(await snapshot(kv, ls)).toEqual(before)
  })
})

// ---- failures --------------------------------------------------------------------------

describe('failures', () => {
  function failingPut(kv: KV): KV {
    return { ...kv, put: async () => Promise.reject(new DOMException('Disk full', 'QuotaExceededError')) }
  }

  it('changes nothing when the database refuses the restore, putting preferences back', async () => {
    const kv = memoryKV(true)
    const ls = fakeLocal()
    await populate(kv, ls)
    const backup = parseBackup(fileText(await makeBackup(kv, ls)))
    ls.setItem('openmoves.review.v1.side', 'w')
    ls.setItem('openmoves.extra', 'present before the restore')
    const before = await snapshot(kv, ls)
    await expect(restoreBackup(failingPut(kv), ls, backup)).rejects.toThrow('Nothing was changed')
    expect(await snapshot(kv, ls)).toEqual(before)
  })

  it('changes nothing when a preference can’t be written', async () => {
    const kv = memoryKV(true)
    const ls = fakeLocal()
    await populate(kv, ls)
    const backup = parseBackup(fileText(await makeBackup(kv, ls)))
    await deleteAllData(kv, ls)
    await saveFile(kv, 'reduce', 'b', 'Current.pgn', PGN)
    ls.setItem('openup.engine.v1', 'current')
    const before = await snapshot(kv, ls)
    ls.fail.set = (key) => key === LEGACY_TEXT_KEY
    await expect(restoreBackup(kv, ls, backup)).rejects.toThrow('Couldn’t update preferences in this browser. Nothing was changed.')
    ls.fail.set = () => false
    expect(await snapshot(kv, ls)).toEqual(before)
  })

  it('says so when preferences can’t be put back either', async () => {
    const kv = memoryKV(true)
    const ls = fakeLocal({ 'openup.engine.v1': 'current' })
    const backup = parseBackup(fileText(await makeBackup(kv, fakeLocal({ 'openup.engine.v1': 'from backup' }))))
    let writes = 0
    ls.fail.set = () => ++writes > 1
    // Fail at commit, after the local side of the transaction ran.
    const abort: KV = { ...kv, async put(_, options) { options?.local?.(); throw new Error('abort') } }
    await expect(restoreBackup(abort, ls, backup)).rejects.toThrow('some preferences may have changed')
  })

  it('deletes nothing when the database refuses, and doesn’t tell other tabs', async () => {
    const kv = memoryKV(true)
    const ls = fakeLocal()
    await populate(kv, ls)
    const before = await snapshot(kv, ls)
    const told = vi.fn()
    await expect(deleteAllData(failingPut(kv), ls, told)).rejects.toThrow('Disk full')
    expect(told).not.toHaveBeenCalled()
    expect(await snapshot(kv, ls)).toEqual(before)
  })

  it('rolls back a refused local delete and detects late writes from an older app', async () => {
    const kv = memoryKV(true)
    const ls = fakeLocal()
    await populate(kv, ls)
    ls.fail.remove = (key) => key === 'openmoves.review.v1.side'
    const told = vi.fn()
    const before = await snapshot(kv, ls)
    await expect(deleteAllData(kv, ls, told)).rejects.toThrow('Nothing was changed')
    expect(await snapshot(kv, ls)).toEqual(before)
    expect(told).not.toHaveBeenCalled()

    // An old build in another tab writes while the preferences are removed.
    const kv2 = memoryKV(true)
    await populate(kv2, fakeLocal())
    const racing: KV = {
      ...kv2,
      async put(entries, options) {
        await kv2.put(entries, options)
        await kv2.put({ 'practice/white/text': 'written meanwhile' })
      },
    }
    const raced = await deleteAllData(racing, fakeLocal())
    expect(raced.remainingEntries).toEqual(['practice/white/text'])
    const unreadable: KV = { ...kv2, keys: vi.fn(kv2.keys).mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('Gone')) }
    expect((await deleteAllData(unreadable, null)).verified).toBe(false)
  })

  it('needs browser storage to restore, but deletes temporary data too', async () => {
    const temporary = memoryKV(false)
    const ls = fakeLocal()
    await populate(temporary, ls)
    const backup = await makeBackup(temporary, ls)
    await expect(restoreBackup(temporary, ls, backup)).rejects.toThrow('Restore requires browser storage')
    const shared = [...ls.map]
    expect((await deleteAllData(temporary, ls)).remainingEntries).toEqual([])
    expect(await temporary.keys()).toEqual([])
    expect([...ls.map]).toEqual(shared)
  })
})

// ---- deleting --------------------------------------------------------------------------

describe('deleting all data', () => {
  it('succeeds in an empty browser and leaves other data alone', async () => {
    const kv = memoryKV(true)
    const ls = fakeLocal(unrelated)
    expect((await readInventory(kv, ls)).total).toBe(0)
    expect(await deleteAllData(kv, ls)).toEqual({ entries: 0, prefs: 0, remainingEntries: [], remainingPrefs: [], verified: true })
    expect(Object.fromEntries(ls.map)).toEqual(unrelated)
  })

  it('works without localStorage', async () => {
    const kv = memoryKV(true)
    await populate(kv, fakeLocal())
    const report = await deleteAllData(kv, null)
    expect(report.prefs).toBe(0)
    expect(await kv.keys()).toEqual([])
  })

  it('lists what is saved, by kind, without other sites’ keys', async () => {
    const kv = memoryKV(true)
    const ls = fakeLocal()
    await populate(kv, ls)
    const inventory = await readInventory(kv, ls)
    expect(inventory.repertoires).toEqual([
      { tool: 'practice', color: 'w', name: 'Najdorf.pgn' },
      { tool: 'practice', color: 'w', name: 'Sicilian-reduced.pgn' },
      { tool: 'practice', color: 'b', name: 'Caro-Kann.pgn' },
      { tool: 'reduce', color: 'w', name: 'Sicilian.pgn' },
    ])
    expect(inventory.games).toEqual([
      { provider: 'chesscom', username: 'robin_2', games: 2 },
      { provider: 'lichess', username: 'wren', games: 1 },
    ])
    expect(inventory.pgns).toEqual([{ name: 'Club games.pgn', games: 2 }])
    expect(inventory.usernames).toEqual([
      { provider: 'chesscom', username: 'Robin_2' },
      { provider: 'lichess', username: 'Wren' },
    ])
    expect(inventory.settings).toEqual({ defaults: true, order: true, engine: true, review: 3 })
    expect(inventory.legacy).toBe(true)
    expect(inventory.other).toBe(1)
    expect(inventory.total).toBe((await kv.keys()).length - 1 + 10)
  })

  it('deletes Stockfish’s saved scores too, but never backs them up or restores over them', async () => {
    const kv = memoryKV(true)
    const ls = fakeLocal()
    await populate(kv, ls)
    const scores = { engine: 'test', positions: {} }
    await kv.put({ [SCORES_KEY]: scores })
    expect(entryCategory(SCORES_KEY)).toBe('cache')
    const inventory = await readInventory(kv, ls)
    expect(inventory.scores).toBe(true)

    const backup = await makeBackup(kv, ls)
    expect(backup.data[SCORES_KEY]).toBeUndefined()
    // They don't depend on your repertoires: a restore leaves them.
    await restoreBackup(kv, ls, parseBackup(fileText(backup)))
    expect(await kv.get(SCORES_KEY)).toEqual(scores)

    const report = await deleteAllData(kv, ls)
    expect(report.remainingEntries).toEqual([])
    expect(await kv.keys()).toEqual([])
    expect(await readInventory(kv, ls)).toMatchObject({ scores: false, total: 0 })

    // Scores alone are nothing to back up, but still something to delete.
    await kv.put({ [SCORES_KEY]: scores })
    expect(await readInventory(kv, null)).toMatchObject({ scores: true, total: 0 })
    expect(await deleteAllData(kv, null)).toMatchObject({ entries: 1, remainingEntries: [] })
  })

  it('shows an unknown game count for a game list left without its index', async () => {
    const kv = memoryKV(true)
    await kv.put({ 'game-history/v1/lichess/owl/w/games': { games: [] }, 'game-history/v1/lichess/kite/range-b': { count: 'x' } })
    expect((await readInventory(kv, null)).games).toEqual([
      { provider: 'lichess', username: 'kite', games: null },
      { provider: 'lichess', username: 'owl', games: null },
    ])
  })
})

// ---- other tabs and unfinished work ----------------------------------------------------

describe('other tabs and unfinished work', () => {
  let channel = 0
  const guards: Guard[] = []
  async function tab(raw: KV, options: { channel?: string; listen?: boolean } = {}) {
    const guard = await guardStorage(raw, { channel: `openmoves-test-${channel}`, ...options })
    guards.push(guard)
    return guard
  }
  afterEach(() => {
    for (const guard of guards.splice(0)) guard.close()
    channel++
  })

  it('stops a tab that was open during a delete from writing old data back', async () => {
    const raw = memoryKV(true)
    const ls = fakeLocal()
    const here = await tab(raw)
    const other = await tab(raw)
    const { najdorf } = await populate(here.kv, ls)
    const progress = await readProgress(other.kv, najdorf)

    await deleteAllData(raw, ls, () => here.announce('deleted'))
    await vi.waitFor(() => expect(other.stale()).toEqual({ reason: 'deleted', here: false }))
    expect(here.stale()).toEqual({ reason: 'deleted', here: true })

    // The other tab's next answer would have rewritten the whole history.
    await expect(saveProgress(other.kv, najdorf, { ...progress, k2: progress.k1 }, { savedAt: 3, moves: [] })).rejects.toThrow(StaleDataError)
    await expect(saveFile(here.kv, 'practice', 'w', 'After.pgn', PGN)).rejects.toThrow(StaleDataError)
    activateGuard(other)
    expect(() => assertWritable()).toThrow(StaleDataError)
    expect(await raw.keys()).toEqual([])
  })

  it('saves Stockfish’s scores without a new revision or a message to other tabs', async () => {
    const raw = memoryKV(true)
    const here = await tab(raw)
    const heard: unknown[] = []
    const listener = new BroadcastChannel(`openmoves-test-${channel}`)
    ;(listener as BroadcastChannel & { unref?: () => void }).unref?.()
    listener.onmessage = (event) => heard.push(event.data)
    try {
      const revision = await raw.get(GENERATION_KEY)
      await here.kv.put({ [SCORES_KEY]: { engine: 'test', positions: {} } })
      expect(await raw.get(GENERATION_KEY)).toBe(revision)
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(heard).toEqual([])
      // Saving data is announced; the scores before it were not.
      await saveFile(here.kv, 'practice', 'w', 'After.pgn', PGN)
      expect(await raw.get(GENERATION_KEY)).not.toBe(revision)
      await vi.waitFor(() => expect(heard).toHaveLength(1))
      expect(heard).toEqual([{ app: 'openmoves', reason: 'edited' }])
    } finally {
      listener.close()
    }
  })

  it('refuses a write that was in flight while another tab restored a backup', async () => {
    const raw = memoryKV(true)
    const ls = fakeLocal()
    const here = await tab(raw, { listen: false })
    const other = await tab(raw, { listen: false })
    const { najdorf } = await populate(here.kv, ls)
    const backup = parseBackup(fileText(await makeBackup(here.kv, ls)))
    await saveProgress(here.kv, najdorf, {}, { savedAt: 9, moves: [] })

    let resume!: () => void
    const paused = new Promise<void>((resolve) => (resume = resolve))
    const inFlight = (async () => {
      const progress = await readProgress(other.kv, najdorf)
      await paused
      await saveProgress(other.kv, najdorf, { ...progress, late: progress.k1 }, { savedAt: 10, moves: [] })
    })()
    await restoreBackup(raw, ls, backup)
    resume()
    await expect(inFlight).rejects.toThrow(StaleDataError)
    expect(other.stale()).toEqual({ reason: 'changed', here: false })
    expect((await readProgress(raw, najdorf)).k1.stage).toBe(3)
  })

  it('cannot roll back old preferences over another tab’s successful deletion', async () => {
    const raw = memoryKV(true)
    const ls = fakeLocal({ 'openmoves.review.v1.encounters': '19' })
    const here = await tab(raw, { listen: false })
    const other = await tab(raw, { listen: false })
    const backup = await makeBackup(here.kv, fakeLocal({ 'openmoves.review.v1.encounters': '2' }))
    const abort: KV = {
      ...here.changes,
      async put(entries, options) {
        if (!options?.replace) return here.changes.put(entries, options)
        options.local?.()
        expect(ls.getItem('openmoves.review.v1.encounters')).toBe('2')
        // The commit aborted, and another deletion was queued ahead of the repair.
        await deleteAllData(other.changes, ls)
        throw new Error('late abort')
      },
    }
    await expect(restoreBackup(abort, ls, backup)).rejects.toThrow(StaleDataError)
    expect(ls.getItem('openmoves.review.v1.encounters')).toBeNull()
    expect(await raw.keys()).toEqual([])
  })

  it.each(['restore', 'delete'])('blocks queued preferences and stale destructive actions after %s without messages', async operation => {
    const raw = memoryKV(true)
    const here = await tab(raw, { listen: false })
    let resume!: () => void
    const gate = new Promise<void>(resolve => { resume = resolve })
    const delayed: KV = { ...raw, async put(entries, options) {
      if (options?.local) await gate
      return raw.put(entries, options)
    } }
    const other = await tab(delayed, { listen: false })
    const ls = fakeLocal()
    const name = 'openmoves.review.v1.encounters'
    ls.setItem(name, '3')
    const backup = await makeBackup(here.kv, ls)
    const queued = other.kv.put({}, { local: () => ls.setItem(name, '12') })
    if (operation === 'delete') await deleteAllData(here.changes, ls)
    else await restoreBackup(here.changes, ls, backup)
    expect(other.stale()).toBeNull()
    resume()
    await expect(queued).rejects.toThrow(StaleDataError)
    await expect(deleteAllData(other.changes, ls)).rejects.toThrow(StaleDataError)
    await expect(restoreBackup(other.changes, ls, backup)).rejects.toThrow(StaleDataError)
    expect(ls.getItem(name)).toBe(operation === 'delete' ? null : '3')
  })

  it('says data was deleted when that message comes after a check noticed a change', async () => {
    const raw = memoryKV(true)
    const ls = fakeLocal()
    const here = await tab(raw)
    const other = await tab(raw)
    await populate(here.kv, ls)
    let tell!: () => void
    await deleteAllData(raw, ls, () => (tell = () => here.announce('deleted')))
    // The other tab's storage check runs before the message arrives.
    expect(await other.check()).toBe(false)
    expect(other.stale()).toEqual({ reason: 'changed', here: false })
    tell()
    await vi.waitFor(() => expect(other.stale()).toEqual({ reason: 'deleted', here: false }))
  })

  it('keeps the first reason for anything but a later deletion', async () => {
    const raw = memoryKV(true)
    const [a, b, c] = [await tab(raw), await tab(raw), await tab(raw)]
    await restoreBackup(raw, null, { ...(await makeBackup(raw, null)), data: { 'practice/white/text': PGN } })
    expect(await c.check()).toBe(false)
    a.announce('restored')
    await vi.waitFor(() => expect(b.stale()).toEqual({ reason: 'restored', here: false }))
    await new Promise((resolve) => setTimeout(resolve, 20))
    // A restore after a plain change keeps "changed"; a later deletion doesn't relabel a restore.
    expect(c.stale()).toEqual({ reason: 'changed', here: false })
    a.announce('deleted')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(b.stale()).toEqual({ reason: 'restored', here: false })
    expect(a.stale()).toEqual({ reason: 'deleted', here: true })
  })

  it('notices a change on becoming visible, without any message', async () => {
    const raw = memoryKV(true)
    const other = await tab(raw, { listen: false })
    expect(await other.check()).toBe(true)
    await restoreBackup(raw, null, { ...(await makeBackup(raw, null)), data: { 'practice/white/text': PGN } })
    expect(await other.check()).toBe(false)
    expect(other.stale()?.reason).toBe('changed')
  })

  it('lets tabs opened after a delete work, while older ones stay stopped', async () => {
    const raw = memoryKV(true)
    const older = await tab(raw)
    await saveFile(older.kv, 'practice', 'w', 'Before.pgn', PGN)
    await deleteAllData(raw, null)
    const [newer, alsoNewer] = await Promise.all([tab(raw), tab(raw)])
    await saveFile(newer.kv, 'practice', 'w', 'Fresh.pgn', PGN)
    await saveFile(alsoNewer.kv, 'practice', 'b', 'Fresh too.pgn', PGN)
    await expect(saveFile(older.kv, 'practice', 'w', 'Old.pgn', PGN)).rejects.toThrow(StaleDataError)
    expect((await listSlots(raw, 'practice')).map((s) => s.meta.fileName).sort()).toEqual(['Fresh too.pgn', 'Fresh.pgn'])
    expect(await newer.kv.keys()).not.toContain(GENERATION_KEY)
    await expect(newer.kv.put({ [GENERATION_KEY]: 'mine' })).rejects.toThrow('Only restore and delete')
  })

  it('keeps temporary sessions to themselves', async () => {
    const shared = await tab(memoryKV(true))
    const temporary = await tab(memoryKV(false))
    temporary.announce('deleted')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(shared.stale()).toBeNull()
    expect(temporary.stale()).toEqual({ reason: 'deleted', here: true })
  })
})

describe('the Your data page', () => {
  it('has its own address', () => {
    expect(parseRoute('#/data')).toEqual({ page: 'data', color: null })
    expect(parseRoute('#/data/')).toEqual({ page: 'data', color: null })
    expect(routeHref({ page: 'data', color: null })).toBe('#/data')
  })
})
