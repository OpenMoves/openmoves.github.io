import { useEffect, useMemo, useRef, useState } from 'react'
import { readPgnFile as readFileText } from '../load'
import { store } from '../storage/slots'
import { confirm } from '../ui/dialogs'
import { plural } from '../ui/format'
import { addPgnFile, pgnFileGames, readPgnFiles, removePgnFile, savePgnFile, type PgnGames, type SavedPgn } from './pgnFiles'
import type { ReviewSource } from './reviewGames'

type Read = PgnGames | Error

/** The uploaded PGN files, and the review sources of the checked ones that name you. */
export function usePgnFiles() {
  const [files, setFiles] = useState<SavedPgn[] | null>(null)
  const [read, setRead] = useState(new Map<string, Read>())
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const requested = useRef(new Set<string>())

  useEffect(() => {
    readPgnFiles(store()).then(setFiles, () => {
      setFiles([])
      setError('Couldn’t read the uploaded PGNs.')
    })
  }, [])

  // A file's games are read the first time it is checked.
  useEffect(() => {
    for (const { id, included } of files ?? []) {
      if (!included || requested.current.has(id)) continue
      requested.current.add(id)
      pgnFileGames(store(), id).then((games) => games, (err: Error) => err)
        .then((games) => setRead((all) => new Map(all).set(id, games)))
    }
  }, [files])

  const list = useMemo(() => (files ?? []).map((file) => {
    const games = read.get(file.id)
    const player = file.player || (games instanceof Error ? '' : games?.owner ?? '')
    return { file, games, player }
  }), [files, read])

  const sources = useMemo(() => list.flatMap(({ file, games, player }): ReviewSource[] =>
    file.included && games && !(games instanceof Error) && player ? [{
      account: { provider: 'pgn', username: player, id: file.id, name: file.name },
      games: games.games, start: 0, end: Infinity,
    }] : []), [list])

  async function upload(chosen: File[]) {
    setError('')
    setUploading(true)
    for (const file of chosen) {
      try {
        const saved = await addPgnFile(store(), file.name, await readFileText(file))
        setFiles((all) => [...all ?? [], saved])
      } catch (err) {
        setError(file.name + ': ' + (err instanceof Error ? err.message : 'Couldn’t read this file.'))
        break
      }
    }
    setUploading(false)
  }

  function change(file: SavedPgn, patch: Partial<Pick<SavedPgn, 'included' | 'player'>>) {
    const next = { ...file, ...patch }
    setFiles((all) => all?.map((f) => f.id === file.id ? next : f) ?? all)
    savePgnFile(store(), next).catch((err: Error) => setError(err.message))
  }

  async function remove(file: SavedPgn) {
    if (!await confirm({
      title: 'Delete this PGN?',
      body: <p>Delete {file.name} and its {plural(file.games, 'game')} from this browser? Repertoires and progress stay intact.</p>,
      ok: 'Delete',
      danger: true,
    })) return
    try {
      await removePgnFile(store(), file.id)
      setFiles((all) => all?.filter((f) => f.id !== file.id) ?? all)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t delete this PGN.')
    }
  }

  return { list, sources, uploading, error, upload, change, remove }
}

type PgnState = ReturnType<typeof usePgnFiles>

/** A card for each uploaded file, then the Upload PGN button. */
export function PgnFiles({ state }: { state: PgnState }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      {state.list.map(({ file, games, player }) => (
        <section key={file.id} className="card account-card pgn-card" aria-label={'PGN ' + file.name}>
          <div className="game-summary">
            <label className="check">
              <input type="checkbox" checked={file.included} onChange={(e) => state.change(file, { included: e.target.checked })} />
              <span className="pgn-name">{file.name} <span className="small muted">{plural(file.games, 'game')}</span></span>
            </label>
            <button type="button" className="btn small account-remove" aria-label={'Delete ' + file.name}
              onClick={() => void state.remove(file)}>
              Delete
            </button>
          </div>
          {file.included && (games instanceof Error ? <span role="alert" className="small error">{games.message}</span>
            : !games ? <span role="status" className="small">Reading games…</span>
            : !games.owner && (
              <label className="game-player">
                Your name in these games
                <select value={player} onChange={(e) => state.change(file, { player: e.target.value })}>
                  <option value="">Choose</option>
                  {games.names.map((name) => <option key={name}>{name}</option>)}
                </select>
              </label>
            ))}
        </section>
      ))}
      <button type="button" className="btn pgn-upload" disabled={state.uploading} onClick={() => input.current?.click()}>
        {state.uploading ? 'Reading PGN…' : 'Upload PGN'}
      </button>
      <input ref={input} type="file" hidden multiple
        accept=".pgn,.txt,application/x-chess-pgn,application/vnd.chess-pgn,text/plain"
        onChange={(e) => {
          const chosen = [...e.target.files ?? []]
          e.target.value = ''
          if (chosen.length) void state.upload(chosen)
        }} />
      {state.error && <p role="alert" className="error">{state.error}</p>}
    </>
  )
}
