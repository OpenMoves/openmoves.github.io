import { useRef, useState } from 'react'
import { describeBackup, makeBackup, parseBackup, restoreBackup } from '../storage/backup'
import { store } from '../storage/slots'
import { ask, confirm } from './dialogs'
import { downloadText } from './download'

function prefsStorage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/** Save everything to a file or restore a previous backup. */
export function BackupLinks() {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const kv = store()

  const backup = async () => {
    setError(null)
    try {
      const b = await makeBackup(kv, prefsStorage())
      if (!Object.keys(b.data).length) {
        await ask({
          title: 'No repertoires to back up',
          body: null,
          choices: [{ id: 'ok', label: 'OK', kind: 'primary' }],
        })
        return
      }
      downloadText(`openmoves-backup-${b.exportedAt.slice(0, 10)}.json`, JSON.stringify(b), 'application/json')
    } catch {
      setError('Couldn’t create a backup. Try again before leaving.')
    }
  }

  const restore = async (file: File) => {
    if (!kv.persistent) return
    setError(null)
    try {
      const b = parseBackup(await file.text())
      const items = describeBackup(b)
      const ok = await confirm({
        title: 'Restore this backup?',
        body: (
          <>
            <p>
              Saved {new Date(b.exportedAt).toLocaleString()}
              {items.length ? '' : ' · No repertoires'}
            </p>
            {items.length > 0 && (
              <ul className="ask-list">
                {items.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            )}
            <p>This backup will replace all repertoires, settings and progress in this browser.</p>
          </>
        ),
        ok: 'Restore',
        danger: true,
      })
      if (!ok) return
      await restoreBackup(kv, prefsStorage(), b)
      location.reload()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <span className="backup-links">
      <button className="link" onClick={() => void backup()} title="Download all repertoires, settings and progress">
        Create backup
      </button>
      {' · '}
      <button
        className="link"
        disabled={!kv.persistent}
        onClick={() => input.current?.click()}
        title={kv.persistent ? 'Restore an OpenMoves backup file' : 'Restore requires browser storage.'}
      >
        Restore backup
      </button>
      {error && (
        <span className="error" role="alert">
          {error}
        </span>
      )}
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        disabled={!kv.persistent}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void restore(file)
          e.target.value = ''
        }}
      />
    </span>
  )
}
