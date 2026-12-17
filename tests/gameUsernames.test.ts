import { afterEach, expect, it, vi } from 'vitest'
import { makeBackup, restoreBackup } from '../src/storage/backup'
import { memoryKV } from '../src/storage/kv'

function setup() {
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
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

it('keeps names out of backups and leaves them alone during a restore', async () => {
  const { storage } = setup()
  const { saveGameUsername, readGameUsername } = await import('../src/storage/gameUsernames')
  const kv = memoryKV(true)
  saveGameUsername('lichess', 'LocalPlayer')
  const backup = await makeBackup(kv, storage)
  expect(backup.prefs).toEqual({})
  saveGameUsername('lichess', 'NewPlayer')
  await restoreBackup(kv, storage, backup)
  expect(readGameUsername('lichess')).toBe('NewPlayer')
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
