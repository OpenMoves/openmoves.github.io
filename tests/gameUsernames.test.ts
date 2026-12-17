import { afterEach, expect, it, vi } from 'vitest'
import { makeBackup, restoreBackup } from '../src/storage/backup'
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
