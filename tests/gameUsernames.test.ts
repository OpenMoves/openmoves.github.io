import { afterEach, expect, it, vi } from 'vitest'
import { makeBackup, restoreBackup, summarizeBackup } from '../src/storage/backup'
import { memoryKV } from '../src/storage/kv'

function setup() {
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
    key: (i: number) => [...values.keys()][i] ?? null,
    get length() { return values.size },
  }
  vi.stubGlobal('localStorage', storage)
  return { values, storage }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('restores names independently after reload and removes just the cleared site', async () => {
  const { values } = setup()
  const { saveGameUsername, readGameUsername } = await import('../src/storage/gameUsernames')
  expect(readGameUsername('lichess')).toBe('')
  expect(saveGameUsername('lichess', '  Player-1 ')).toBe(true)
  expect(readGameUsername('chesscom')).toBe('')
  saveGameUsername('chesscom', 'Second_2')
  saveGameUsername('lichess', 'Edited')
  vi.resetModules()
  const reloaded = await import('../src/storage/gameUsernames')
  expect(reloaded.readGameUsername('lichess')).toBe('Edited')
  expect(reloaded.readGameUsername('chesscom')).toBe('Second_2')
  reloaded.saveGameUsername('chesscom', '')
  expect([...values.values()]).toEqual(['Edited'])
  reloaded.saveGameUsername('lichess', '   ')
  expect(values.size).toBe(0)
})

it('takes names along in a backup, while restoring an older backup leaves them alone', async () => {
  const { storage } = setup()
  const { saveGameUsername, readGameUsername } = await import('../src/storage/gameUsernames')
  const kv = memoryKV(true)
  saveGameUsername('lichess', 'LocalPlayer')
  const backup = await makeBackup(kv, storage)
  expect(backup.prefs).toEqual({ 'openmoves.checkGames.username.lichess': 'LocalPlayer' })
  saveGameUsername('lichess', 'NewPlayer')
  saveGameUsername('chesscom', 'Other_1')
  await restoreBackup(kv, storage, backup)
  expect(readGameUsername('lichess')).toBe('LocalPlayer')
  expect(readGameUsername('chesscom')).toBe('')

  // Version 2 files never held names: a restore keeps the ones saved here.
  saveGameUsername('lichess', 'NewPlayer')
  await restoreBackup(kv, storage, { ...backup, version: 2, prefs: { 'openup.engine.v1': '{"enabled":false}' } })
  expect(readGameUsername('lichess')).toBe('NewPlayer')
  expect(storage.getItem('openup.engine.v1')).toBe('{"enabled":false}')
})

it('retains edits and clears in this tab when storage rejects writes, then recovers', async () => {
  const { storage } = setup()
  const { saveGameUsername, readGameUsername } = await import('../src/storage/gameUsernames')
  saveGameUsername('chesscom', 'Before')
  const denied = () => { throw new Error('Blocked') }
  vi.stubGlobal('localStorage', { ...storage, setItem: denied, removeItem: denied })
  expect(saveGameUsername('chesscom', 'After')).toBe(false)
  expect(readGameUsername('chesscom')).toBe('After')
  expect(saveGameUsername('chesscom', '')).toBe(false)
  expect(readGameUsername('chesscom')).toBe('')
  vi.stubGlobal('localStorage', null)
  expect(readGameUsername('lichess')).toBe('')
  expect(saveGameUsername('lichess', 'Local')).toBe(false)
  expect(readGameUsername('lichess')).toBe('Local')
  vi.stubGlobal('localStorage', storage)
  expect(saveGameUsername('chesscom', 'Recovered')).toBe(true)
  expect(readGameUsername('chesscom')).toBe('Recovered')
})

it('keeps extra account rows per site in order, without empty or malformed ones', async () => {
  const { values } = setup()
  const { readExtraAccounts, saveExtraAccount, extraAccount, parseExtraAccounts } = await import('../src/storage/gameUsernames')
  const key = 'openmoves.review.v1.accounts.lichess'
  expect(readExtraAccounts('lichess')).toEqual([null, null, null, null])
  expect(saveExtraAccount('lichess', 0, { username: ' B ', included: true })).toBe(true)
  expect(values.get(key)).toBe('[{"username":"B","included":true}]')
  // A row not filled in yet stays in this tab.
  saveExtraAccount('lichess', 1, { username: '', included: true })
  expect(extraAccount('lichess', 1)).toEqual({ username: '', included: true })
  expect(values.get(key)).toBe('[{"username":"B","included":true}]')
  saveExtraAccount('lichess', 1, { username: 'third', included: false })
  saveExtraAccount('chesscom', 0, { username: 'B', included: true })
  expect(values.get('openmoves.review.v1.accounts.chesscom')).toBe('[{"username":"B","included":true}]')
  // Editing B to C, then removing the first extra row: the rows after it move up after a reload.
  saveExtraAccount('lichess', 0, { username: 'C', included: true })
  saveExtraAccount('lichess', 0, null)
  expect(values.get(key)).toBe('[{"username":"third","included":false}]')
  vi.resetModules()
  const reloaded = await import('../src/storage/gameUsernames')
  expect(reloaded.readExtraAccounts('lichess')).toEqual([{ username: 'third', included: false }, null, null, null])
  reloaded.saveExtraAccount('lichess', 0, null)
  expect(values.has(key)).toBe(false)
  expect(values.get('openmoves.review.v1.accounts.chesscom')).toBe('[{"username":"B","included":true}]')

  expect(parseExtraAccounts('not json')).toEqual([])
  expect(parseExtraAccounts('{"username":"x","included":true}')).toEqual([])
  expect(parseExtraAccounts('[1,null,{"username":5,"included":true},{"username":" x ","included":true},{"username":"  ","included":true},{"username":"y"}]'))
    .toEqual([{ username: 'x', included: true }])
  const many = JSON.stringify(['a', 'b', 'c', 'd', 'e'].map((username) => ({ username, included: true })))
  expect(parseExtraAccounts(many).map((row) => row.username)).toEqual(['a', 'b', 'c', 'd'])
})

it('backs up and restores the extra rows and the Advanced switch along with the first names', async () => {
  const { storage, values } = setup()
  const { saveGameUsername, saveExtraAccount } = await import('../src/storage/gameUsernames')
  const { readInventory } = await import('../src/storage/inventory')
  const kv = memoryKV(true)
  saveGameUsername('lichess', 'A')
  saveExtraAccount('lichess', 0, { username: 'B', included: false })
  storage.setItem('openmoves.review.v1.several', 'on')
  const backup = await makeBackup(kv, storage)
  expect(backup.prefs).toEqual({
    'openmoves.checkGames.username.lichess': 'A',
    'openmoves.review.v1.accounts.lichess': '[{"username":"B","included":false}]',
    'openmoves.review.v1.several': 'on',
  })
  const inventory = await readInventory(kv, storage)
  expect(inventory.settings.review).toBe(2)
  expect(inventory.usernames).toEqual([{ provider: 'lichess', username: 'A' }, { provider: 'lichess', username: 'B' }])
  expect(summarizeBackup(backup).usernames).toEqual(['Lichess · A', 'Lichess · B'])
  saveExtraAccount('lichess', 0, { username: 'C', included: true })
  storage.removeItem('openmoves.review.v1.several')
  await restoreBackup(kv, storage, backup)
  expect(Object.fromEntries(values)).toEqual(backup.prefs)
  vi.resetModules()
  const reloaded = await import('../src/storage/gameUsernames')
  expect(reloaded.readExtraAccounts('lichess')[0]).toEqual({ username: 'B', included: false })
  expect(reloaded.readGameUsername('lichess')).toBe('A')
})

it('keeps extra rows in this tab when storage rejects writes', async () => {
  const { storage } = setup()
  const { readExtraAccounts, saveExtraAccount } = await import('../src/storage/gameUsernames')
  saveExtraAccount('chesscom', 0, { username: 'Before', included: true })
  vi.stubGlobal('localStorage', { ...storage, setItem: () => { throw new Error('Blocked') } })
  const report = vi.fn()
  expect(saveExtraAccount('chesscom', 0, { username: 'After', included: true }, report)).toBe(false)
  expect(report).toHaveBeenLastCalledWith(true)
  expect(readExtraAccounts('chesscom')[0]).toEqual({ username: 'After', included: true })
  vi.stubGlobal('localStorage', storage)
  expect(saveExtraAccount('chesscom', 0, { username: 'Recovered', included: true }, report)).toBe(true)
  expect(report).toHaveBeenLastCalledWith(false)
  expect(storage.getItem('openmoves.review.v1.accounts.chesscom')).toBe('[{"username":"Recovered","included":true}]')
})
