import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { readPgnFile } from '../load'
import type { Color } from '../pgn/types'
import type { Repertoire } from '../repertoire'
import { readGameUsername, saveGameUsername } from '../storage/gameUsernames'
import { store, type PracticeSettings } from '../storage/slots'
import { Board } from '../ui/Board'
import { EngineArea, EvalFrame } from '../ui/Evaluation'
import { sideName } from '../ui/format'
import type { BookPart } from './DeviationReview'
import { checkGames, recheckDeviations, singleGame } from './gameCheck'
import { GameMode } from './GameQuiz'
import { GameResults, type GameBatch } from './GameResults'
import { historyInfo, historyKey, removeHistory, type HistoryAction, type HistoryInfo } from './gameHistory'
import { GameDateRange } from './GameDateRange'
import { findGameHistory, gameRange, providers, type GameDates, type GameQuery, type Provider } from './gameSources'
import { ComparisonMode, EncounterSettings, ReplyWindowSettings, useEncounterSetting, useReplyWindow } from './ReviewOptions'
import { gameLimit, loadPublicGames, type LoadProgress, type PublicSnapshot } from './publicGames'

interface Props {
  rep: Repertoire
  color: Color
  settings: PracticeSettings
  batch: GameBatch | null
  setBatch: Dispatch<SetStateAction<GameBatch | null>>
  practicing: boolean
  onPractice(): void
  /** The selected repertoires, each on its own, for adding a response to an opponent deviation.
   * Without them, the opponent-deviation mode isn't offered. */
  parts?: BookPart[]
  /** After a response was added to a repertoire. */
  onChanged?(): void
}

// Capture the form choice before the first snapshot replaces the setup UI.
function wantsQuiz(form?: HTMLFormElement | null) {
  return form?.querySelector<HTMLInputElement>('input[name="game-mode"]:checked')?.value === 'Quiz'
}

function interrupted(batch: GameBatch | null, message: string) {
  if (!batch?.loading || !batch.source) return batch
  return { ...batch, loading: undefined, source: { ...batch.source, partial: message } }
}

export function GameChecker({ rep, color, settings, batch, setBatch, practicing, onPractice, parts, onChanged }: Props) {
  const upload = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [query, setQuery] = useState<GameQuery>(() => batch?.source?.query ?? {
    provider: 'lichess', username: '', from: '', to: '',
  })
  // Undefined until lookup, null for manual dates when no bounds are available.
  const [history, setHistory] = useState<GameDates | null | undefined>(
    batch?.history,
  )
  // Opponent deviations load like First departure: a date range of up to 500 games.
  const [mode, setMode] = useState<'recent' | 'first' | 'opponent'>(
    batch?.opponent ? 'opponent' : (batch?.recent ?? true) ? 'recent' : 'first',
  )
  const recent = mode === 'recent'
  const opponent = mode === 'opponent' && !!parts
  const encounters = useEncounterSetting()
  const replies = useReplyWindow()
  const [finding, setFinding] = useState(false)
  const range = gameRange(query, history ?? undefined)
  const [manual, setManual] = useState(!!batch && !batch.source)
  const [notice, setNotice] = useState('')
  const [progress, setProgress] = useState<number | LoadProgress | null>(null)
  const busy = progress !== null
  const [error, setError] = useState('')
  const reading = useRef<AbortController | null>(null)
  const paste = useRef<HTMLTextAreaElement>(null)
  const username = useRef<HTMLInputElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (busy) cancel.current?.focus()
  }, [busy])
  useEffect(() => () => {
    if (!reading.current) return
    reading.current.abort()
    reading.current = null
    // Back to setup unmounts the checker. A subsequent Forward must not
    // present the most recent snapshot as a completed import.
    setBatch((current) => interrupted(current, 'Loading stopped when you left the review. Only processed games are shown.'))
  }, [setBatch])

  function change(next: GameQuery, pgn = false) {
    if (manual !== pgn || query.provider !== next.provider || query.username !== next.username) {
      reading.current?.abort()
      reading.current = null
      setFinding(false)
      setHistory(undefined)
      next = { ...next, from: '', to: '' }
    }
    setQuery(next)
    setManual(pgn)
    setError('')
    setNotice('')
  }

  async function findDates() {
    if (recent || busy || finding || !query.username.trim()) return
    if (!username.current?.reportValidity()) return
    const controller = new AbortController()
    reading.current = controller
    setFinding(true)
    setError('')
    setNotice('')
    try {
      const dates = await findGameHistory(query.provider, query.username, controller.signal)
      if (reading.current !== controller || controller.signal.aborted) return
      setHistory(dates)
      if (dates) setQuery({ ...query, ...dates })
      else setNotice('No public games found for this username.')
    } catch (err) {
      if (reading.current !== controller) return
      setHistory(history ?? null)
      if (controller.signal.aborted) setNotice('Date lookup cancelled.')
      else setError(err instanceof Error ? err.message : 'Couldn’t find public game dates.')
    } finally {
      if (reading.current === controller) {
        reading.current = null
        setFinding(false)
      }
    }
  }

  async function load(action: HistoryAction, saved?: GameQuery) {
    if (busy || finding || (!recent && !saved && (history === undefined || range.error))) return
    if (!username.current?.reportValidity()) return
    const controller = new AbortController()
    reading.current = controller
    setError('')
    setNotice('')
    const quiz = !opponent && wantsQuiz(username.current?.form)
    let stage = ''
    let showing = false
    // The player can switch positions, enter practice or open a game between
    // successive chunks. Only the data and the loading status belong to this request.
    function publish({ rows, ...source }: PublicSnapshot, loading?: string) {
      if (reading.current !== controller) return
      showing = true
      setBatch((current) => ({
        ...current, rows, source, recent, opponent, history, loading, quiz: current?.quiz ?? quiz,
        player: source.query.username, includeUnnamed: false, comparedWith: opponent ? rep : undefined,
      }))
    }
    try {
      const result = await loadPublicGames(
        saved ?? query, rep, color, controller.signal,
        (next) => {
          if (reading.current !== controller) return
          if (!showing) setProgress(next)
          else if (stage !== next.stage)
            setBatch((current) => current?.loading ? { ...current, loading: next.stage } : current)
          stage = next.stage
        },
        recent ? 'recent' : 'first',
        (snapshot) => publish(snapshot, stage),
        { kv: store(), action },
        encounters.limit,
        opponent,
      )
      if (reading.current !== controller) return
      if (result.received) publish(result)
      else if (result.cacheWarning) setNotice('No games found. ' + result.cacheWarning)
      else setNotice(recent
        ? 'No public games found for this account.'
        : 'No public games found for these dates. Check the username or choose another range.')
    } catch (err) {
      if (reading.current !== controller) return
      const failure = err instanceof Error ? err.message : 'Couldn’t load public games.'
      if (showing) setBatch((current) => interrupted(current, failure))
      else if (controller.signal.aborted) setNotice('Loading cancelled.')
      else setError(failure)
    } finally {
      if (reading.current === controller) {
        reading.current = null
        setProgress(null)
      }
    }
  }

  async function check(source: File | string) {
    const quiz = !opponent && wantsQuiz(paste.current?.form)
    const controller = new AbortController()
    reading.current = controller
    setProgress(0)
    setNotice('')
    setError('')
    try {
      const pgn = typeof source === 'string' ? source : await readPgnFile(source)
      controller.signal.throwIfAborted()
      const rows = await checkGames(pgn, rep, color, (fraction) => {
        controller.signal.throwIfAborted()
        setProgress(Math.floor(fraction * 100))
      }, recent, opponent)
      controller.signal.throwIfAborted()
      if (rows.length === 1) singleGame(rows) // Surface an invalid single game before opening results.
      setBatch({
        rows, recent, opponent, quiz, player: '', includeUnnamed: false,
        ...opponent && { comparedWith: rep, pgn },
      })
      setText('')
    } catch (err) {
      if (reading.current !== controller) return
      if (controller.signal.aborted) setNotice('PGN check cancelled.')
      else setError(err instanceof Error ? err.message : 'Could not read this game. Try pasting its PGN.')
    } finally {
      if (reading.current === controller) {
        reading.current = null
        setProgress(null)
      }
    }
  }

  // After a response is added from these results, compare the same games again with the
  // changed repertoire: nothing is downloaded and the PGN isn't needed again. The player,
  // the position on screen and the settings stay as they are.
  useEffect(() => {
    const against = batch?.comparedWith
    if (!batch?.opponent || batch.loading || !against || against === rep) return
    let current = true
    const pgn = batch.pgn
    const again = pgn !== undefined
      ? checkGames(pgn, rep, color, undefined, false, true)
      : Promise.resolve(recheckDeviations(batch.rows, rep, color))
    again.then((rows) => rows, () => null).then((rows) => {
      if (!current) return
      setBatch((latest) => !latest || latest.comparedWith !== against || latest.loading ? latest
        // Without the games, say the results are from before the change.
        : rows ? { ...latest, rows, comparedWith: rep } : { ...latest, comparedWith: undefined, pgn: undefined })
    })
    return () => {
      current = false
    }
  }, [batch, rep, color, setBatch])

  function reset() {
    setBatch(null)
    requestAnimationFrame(() => (manual ? paste : username).current?.focus())
  }

  if (batch) {
    return (
      <GameResults
        batch={batch}
        pgnSetting={manual && recent ? encounters : undefined}
        replySetting={parts && replies}
        parts={parts}
        onAdded={onChanged}
        rep={rep}
        color={color}
        settings={settings}
        practicing={practicing}
        onPractice={onPractice}
        onChange={(next) => setBatch((current) => {
          // A click rendered from an earlier snapshot cannot roll back new data.
          if (!current) return null
          const games = { rows: current.rows, comparedWith: current.comparedWith, pgn: current.pgn }
          if (!current.source) return { ...next, ...games }
          return { ...next, ...games, source: current.source, loading: current.loading }
        })}
        onCancel={() => reading.current?.abort()}
        onReset={reset}
      />
    )
  }

  return (
    <div className="game-layout">
      <div className="game-preview">
        <EvalFrame area="analysis" fen={rep.roots[0].fen} orientation={color}>
          <Board fen={rep.roots[0].fen} orientation={color} coordinates={settings.coordinates} label="Repertoire starting position" />
        </EvalFrame>
      </div>
      <form
        className="card study-panel game-input"
        onKeyDown={(e) => {
          if (manual || e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return
          e.preventDefault()
          if (e.target === username.current && !e.repeat) void findDates()
        }}
        onSubmit={(e) => {
          e.preventDefault()
          if (manual && !busy) void check(text)
        }}
      >
        <EngineArea area="analysis" fen={rep.roots[0].fen} place="top" />
        <div className="alt-sources import-choices" role="group" aria-label="Game source">
          {(['lichess', 'chesscom'] as const).map((provider) => (
            <button
              key={provider}
              type="button"
              className="btn"
              aria-pressed={!manual && query.provider === provider}
              disabled={busy}
              onClick={() => change(provider === query.provider ? query : { ...query, provider, username: '' })}
            >
              {providers[provider]}
            </button>
          ))}
          <button type="button" className="btn" aria-pressed={manual} disabled={busy} onClick={() => change(query, true)}>
            PGN
          </button>
        </div>
        <ComparisonMode recent={recent} opponent={opponent} disabled={busy || finding} onChange={next => {
          setMode(next ? 'recent' : 'first')
          setNotice('')
          setError('')
        }} onOpponent={parts && (() => {
          setMode('opponent')
          setNotice('')
          setError('')
        })} />
        {recent && <EncounterSettings {...encounters} disabled={busy} />}
        {opponent && <ReplyWindowSettings {...replies} disabled={busy} />}
        {manual ? (
          <>
            <p>
              Paste or upload a PGN with one or more games to check against your full <strong>{sideName(color)}</strong>{' '}
              repertoire. For multiple games, you’ll choose your player name. Games stay in this tab.
            </p>
            <label className="paste">
              Paste PGN
              <textarea
                ref={paste}
                rows={6}
                value={text}
                disabled={busy}
                spellCheck={false}
                autoComplete="off"
                placeholder="1. e4 e5 2. Nf3 Nc6 …"
                onChange={(e) => {
                  setText(e.target.value)
                  setNotice('')
                  setError('')
                }}
              />
            </label>
            <input
              ref={upload}
              type="file"
              hidden
              accept=".pgn,.txt,application/x-chess-pgn,application/vnd.chess-pgn,text/plain"
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) void check(file)
              }}
            />
            {error && (
              <p className="error" role="alert">
                Game not checked. {error}
              </p>
            )}
            {!opponent && <GameMode disabled={busy} />}
            <div className="alt-sources">
              <button className="btn primary" disabled={busy || !text.trim()}>
                Check PGN
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => upload.current?.click()}>
                Upload PGN
              </button>
              {typeof progress === 'number' && (
                <>
                  <button className="btn" type="button" ref={cancel} onClick={() => reading.current?.abort()}>
                    Cancel
                  </button>
                  <span role="status">Checking… {progress}%</span>
                </>
              )}
              {notice && <span role="status">{notice}</span>}
            </div>
          </>
        ) : (
          <>
            {!recent && (
              <p>
                Look up public games on {providers[query.provider]}. Your <strong>{sideName(color)}</strong> repertoire
                stays in this browser.
              </p>
            )}
            <div className={recent ? 'game-query' : 'game-query game-account'}>
              <GameUsername
                key={query.provider}
                provider={query.provider}
                inputRef={username}
                value={query.username}
                disabled={busy}
                onChange={(username) => change({ ...query, username })}
              />
              {recent ? null : finding ? (
                <button type="button" className="btn" onClick={() => reading.current?.abort()}>Cancel</button>
              ) : (
                <button
                  type="button"
                  className={history ? 'btn' : 'btn primary'}
                  disabled={busy || !query.username.trim()}
                  onClick={() => void findDates()}
                >
                  Find dates
                </button>
              )}
            </div>
            {!!query.username.trim() && !opponent && <GameMode disabled={busy} />}
            {finding && <p role="status">Finding first and last public games…</p>}
            {error && <p className="error" role="alert">{error}</p>}
            {notice && <p role="status">{notice}</p>}
            {recent && (
              <p className="muted">
                All available standard games as {sideName(color)}. No 500-game cutoff.
                {' '}{query.provider === 'lichess' ? 'Start' : 'End'} dates in UTC. Large histories may take a while.
                {query.provider === 'chesscom' && ' Recent games may take time to appear.'}
                {' '}Your repertoire stays in this browser.
              </p>
            )}
            {history !== undefined && !finding && !recent && (
              <>
                {history === null && <p className="muted">Dates unavailable. Retry or enter dates manually.</p>}
                <GameDateRange query={query} bounds={history} range={range} disabled={busy} onChange={change} />
                <p className="muted">
                  Checks up to {gameLimit} finished standard games as {sideName(color)}, newest first.
                  {query.provider === 'chesscom' && ' Recent games may take time to appear.'}
                </p>
              </>
            )}
            {progress && typeof progress === 'object' ? (
              <div className="alt-sources">
                <button ref={cancel} type="button" className="btn" onClick={() => reading.current?.abort()}>
                  Cancel
                </button>
                <span role="status">
                  {progress.stage}… {progress.received} processed · {progress.checked} checked
                </span>
              </div>
            ) : !finding && (
              <HistoryActions
                key={historyKey(query, color, recent)}
                color={color}
                query={query}
                recent={recent}
                hasDates={history !== undefined}
                invalid={recent ? !query.username.trim() : !!range.error}
                onLoad={load}
              />
            )}
          </>
        )}
      </form>
    </div>
  )
}

function GameUsername({ provider, inputRef, value, disabled, onChange }: {
  provider: Provider
  inputRef: RefObject<HTMLInputElement | null>
  value: string
  disabled: boolean
  onChange(value: string): void
}) {
  const [unsaved, setUnsaved] = useState(false)

  // This field mounts per site. A search reopened from results keeps its own query.
  useLayoutEffect(() => {
    if (value) return
    const name = readGameUsername(provider)
    if (name) onChange(name)
  }, [])

  function editUsername(name: string) {
    // Keep malformed drafts (for example, a pasted PGN) out of browser storage.
    if (!name || !inputRef.current?.validity.patternMismatch) {
      void saveGameUsername(provider, name, setUnsaved)
    }
    onChange(name)
  }

  return (
    <div className="game-username">
      <label htmlFor="game-username">Username</label>
      <input
        id="game-username"
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => editUsername(e.target.value)}
        disabled={disabled}
        pattern="\s*[a-zA-Z0-9_\-]+\s*"
        title="Use letters, numbers, underscores or hyphens."
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        required
      />
      {value && !disabled && (
        <button
          type="button"
          className="link small"
          aria-label="Clear username"
          title="Forget this username in this browser"
          onClick={() => {
            editUsername('')
            inputRef.current?.focus()
          }}
        >
          Clear
        </button>
      )}
      {unsaved && (
        <span className="muted small" role="status">
          {value.trim() ? 'Only remembered until you reload.' : 'Couldn’t clear the saved name. It may return on reload.'}
        </span>
      )}
    </div>
  )
}

function HistoryActions({ query, color, recent, hasDates, invalid, onLoad }: {
  query: GameQuery
  color: Color
  recent: boolean
  hasDates: boolean
  invalid: boolean
  onLoad(action: HistoryAction, saved?: GameQuery): void
}) {
  const kv = store()
  const key = historyKey(query, color, recent)
  const [info, setInfo] = useState<HistoryInfo>()
  const [warning, setWarning] = useState('')
  useEffect(() => {
    if (!key || !kv.persistent) return
    let active = true
    historyInfo(kv, key, color, recent).then(
      (saved) => { if (active) setInfo(saved) },
      () => { if (active) setWarning('Couldn’t read saved games.') },
    )
    return () => { active = false }
  }, [kv, key, color, recent])

  async function remove() {
    try {
      await removeHistory(kv, key)
      setInfo(undefined)
      setWarning('')
    } catch {
      setWarning('Couldn’t remove saved games.')
    }
  }

  const matches = info && (recent || !hasDates || (query.from === info.query.from && query.to === info.query.to))
  const previous = !recent && !hasDates ? info?.query : undefined
  const canLoad = recent || hasDates || !!previous
  if (!canLoad && !warning) return null
  return (
    <>
      {warning && <p className="warn" role="alert">{warning}</p>}
      {matches ? (
        <p role="status">
          {info.count} processed · Saved {new Date(info.savedAt).toLocaleString()}
          {!recent && <><br />{info.query.from} – {info.query.to} (UTC){info.limited && ' · 500-game limit'}</>}
        </p>
      ) : canLoad && (
        <p className="muted">{kv.persistent ? 'Games are saved in this browser.' : 'Temporary storage. Games won’t be saved.'}</p>
      )}
      {canLoad && (
        <div className="alt-sources">
          {matches && (
            <button type="button" className="btn primary" onClick={() => onLoad('saved', previous)}>
              Open saved games
            </button>
          )}
          <button
            type="button"
            className={matches ? 'btn' : 'btn primary'}
            disabled={invalid && !previous}
            onClick={() => onLoad('update', previous)}
          >
            {matches ? 'Update games' : recent ? 'Load all games' : 'Load games'}
          </button>
        </div>
      )}
      {(matches || warning) && (
        <details>
          <summary>Manage saved games</summary>
          <p className="muted">Reload from scratch to include older corrections or late finishes.
            {' '}Removing this copy leaves your repertoire and progress intact.</p>
          <div className="alt-sources">
            {canLoad && (
              <button type="button" className="btn" disabled={invalid && !previous} onClick={() => onLoad('refresh', previous)}>
                Reload from scratch
              </button>
            )}
            <button type="button" className="btn" onClick={remove}>Remove saved games</button>
          </div>
        </details>
      )}
    </>
  )
}
