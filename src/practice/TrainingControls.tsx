import { createContext, useContext, useEffect, useId, useState, type ReactNode } from 'react'
import {
  DEFAULT_PRACTICE,
  DefaultsChangedError,
  readSavedPracticeDefaults,
  savePracticeDefaults,
  store,
  type PracticeSettings,
  type SeenDefaults,
} from '../storage/slots'
import { PRACTICE_DEFAULTS_KEY } from '../storage/keys'
import { confirm } from '../ui/dialogs'
import { Tip } from '../ui/Tip'
import { ADVANCE_DELAYS, PAUSES, PLAYBACK_SPEEDS, playbackSpeed } from './playback'
import { previewSounds, stopSounds, unlockAudio } from './sound'
import { MAX_RETRY_GAP } from './srs'

interface Props {
  deepest: number
  titles: string[]
  settings: PracticeSettings
  onSettings(s: PracticeSettings): void
  onReset?(): void
}

type Option<T> = readonly [T, string]

function Choice<T extends string | number>({
  label,
  value,
  options,
  change,
  tip,
}: {
  label: string
  value: T
  options: readonly Option<T>[]
  change(v: T): void
  /** A short explanation behind a circled "!" next to the label. */
  tip?: ReactNode
}) {
  const id = useId()
  const name = <label htmlFor={id}>{label}</label>
  return (
    <div className="training-option">
      {tip ? <span className="training-label">{name}{tip}</span> : name}
      <select
        id={id}
        value={value}
        onChange={(e) => {
          const option = options[e.currentTarget.selectedIndex]
          if (option) change(option[0])
        }}
      >
        {options.map(([id, text]) => (
          <option key={id} value={id}>
            {text}
          </option>
        ))}
      </select>
    </div>
  )
}

function Toggle({ label, checked, change }: { label: string; checked: boolean; change(v: boolean): void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => change(e.target.checked)} />
      {label}
    </label>
  )
}

const gaps = Array.from(
  { length: MAX_RETRY_GAP + 1 },
  (_, n) => [n, n === 0 ? 'No gap' : n === 1 ? '1 question' : n + ' questions'] as const,
)
const delays: Option<number>[] = [[0, 'Automatic'], ...ADVANCE_DELAYS.map((ms) => [ms, ms / 1000 + ' s'] as const)]
const pauses = PAUSES.map((ms, i) => [ms, ['Short', 'Normal', 'Long', 'Extra long'][i]] as const)

/** Shared by setup and the live session. Only the chapter selection is file-specific. */
export function TrainingControls({ deepest, titles, settings: s, onSettings, onReset }: Props) {
  const soundId = useId()
  const soundSet = s.soundSet ?? 'classic'
  const volume = s.volume ?? 100
  const sound = s.sound !== false
  useEffect(() => stopSounds, [])
  const depth = Math.min(s.maxMove ?? deepest, deepest)
  const presets = [...[3, 6, 10, 15].filter((n) => n < deepest), deepest]
  const update = (patch: Partial<PracticeSettings>) => onSettings({ ...s, ...patch })
  const set = (v: number) => update({ maxMove: v >= deepest ? null : v })
  const toggleChapter = (i: number) => {
    const current = s.chapters ?? titles.map((_, j) => j)
    const chapters = current.includes(i) ? current.filter((c) => c !== i) : [...current, i].sort((a, b) => a - b)
    update({ chapters: chapters.length === titles.length ? null : chapters })
  }
  return (
    <>
      <div className="depth">
        <label>
          <span className="depth-label">
            Max depth
            <strong>Move {depth}</strong>
          </span>
          <input
            aria-label="Maximum move number"
            aria-valuetext={depth === deepest ? 'All moves' : 'Up to move ' + depth}
            type="range"
            min={1}
            max={deepest}
            value={depth}
            disabled={deepest === 1}
            onChange={(e) => set(Number(e.target.value))}
          />
        </label>
        <div className="depth-presets">
          {presets.map((n) => (
            <button
              key={n}
              className={'chip' + (depth === n ? ' on' : '')}
              aria-pressed={depth === n}
              onClick={() => set(n)}
            >
              {n === deepest ? 'All moves' : n}
            </button>
          ))}
        </div>
      </div>
      {(titles.length > 1 || s.chapters?.length === 0) && (
        <details className="chapters">
          <summary>
            Chapters ·{' '}
            <strong>{s.chapters ? s.chapters.length + ' of ' + titles.length : 'all ' + titles.length}</strong>
          </summary>
          <div className="chapter-list">
            <div className="chapter-bulk">
              <button className="link" onClick={() => update({ chapters: null })}>
                All
              </button>
              <button className="link" onClick={() => update({ chapters: [] })}>
                None
              </button>
            </div>
            {titles.map((t, i) => (
              <label key={i}>
                <input
                  type="checkbox"
                  checked={!s.chapters || s.chapters.includes(i)}
                  onChange={() => toggleChapter(i)}
                />
                <span>{t}</span>
              </label>
            ))}
          </div>
        </details>
      )}
      <details className="training-groups">
        <summary>Advanced settings</summary>
        <details>
          <summary>Playback</summary>
          <Choice
            label="Before a new move"
            value={s.newMoveStart ?? 'play'}
            options={[
              ['play', 'Warm up from start'],
              ['watch', 'Watch from start'],
              ['skip', 'Direct to position'],
            ]}
            change={(newMoveStart) => update({ newMoveStart })}
          />
          <Choice
            label="Before a review"
            value={s.replayScope ?? 'two'}
            options={[
              ['last', 'Replay last branch'],
              ['two', 'Replay last 2 branches'],
              ['full', 'Watch from start'],
              ['play', 'Warm up from start'],
              ['skip', 'Direct to position'],
            ]}
            change={(replayScope) => update({ replayScope })}
          />
          <Choice
            label="Playback speed"
            value={playbackSpeed(s.playbackSpeed)}
            options={PLAYBACK_SPEEDS.map((v) => [v, v + '×'] as const)}
            change={(playbackSpeed) => update({ playbackSpeed })}
          />
        </details>
        <details>
          <summary>Hints</summary>
          <Toggle label="Show new moves" checked={s.showNew} change={(showNew) => update({ showNew })} />
          <Choice
            label="Show answer"
            value={s.revealMove ?? 'default'}
            options={[
              ['default', 'Automatic'],
              ['first', 'After 1 mistake'],
              ['second', 'After 2 mistakes'],
              ['manual', 'Only on request'],
            ]}
            change={(revealMove) => update({ revealMove })}
          />
        </details>
        <details>
          <summary>Review settings</summary>
          <Toggle
            label="Pause when the reply changes"
            checked={s.pauseOnChange !== false}
            change={(pauseOnChange) => update({ pauseOnChange })}
          />
          {s.pauseOnChange !== false && (
            <Choice
              label="Pause length"
              value={s.pauseMs ?? 340}
              options={pauses}
              change={(pauseMs) => update({ pauseMs })}
            />
          )}
          <Toggle
            label="Study positions I mix up"
            checked={s.comparePositions !== false}
            change={(comparePositions) => update({ comparePositions })}
          />
          {s.comparePositions !== false && (
            <>
              <Toggle
                label="Include move-order comparisons"
                checked={s.compareMoveOrders === true}
                change={(compareMoveOrders) => update({ compareMoveOrders })}
              />
              <Choice
                label="Compare up to"
                value={s.compareSquares ?? 4}
                options={[
                  [2, '2 changed squares'],
                  [4, '4 changed squares'],
                  [6, '6 changed squares'],
                ]}
                change={(compareSquares) => update({ compareSquares })}
                tip={
                  <Tip label="About changed squares">
                    The number of squares whose contents differ between two positions. Lookalikes that differ on
                    more squares aren’t compared.
                  </Tip>
                }
              />
            </>
          )}
        </details>
        <details>
          <summary>Review schedule</summary>
          <Choice
            label="After a miss"
            value={s.retryGap ?? 2}
            options={gaps}
            change={(retryGap) => update({ retryGap })}
            tip={
              <Tip label="About question gaps">
                Both gaps count the other questions asked before a missed move, or one you were shown, comes up
                again. A small selection can make them shorter.
              </Tip>
            }
          />
          <Choice
            label="After a shown move"
            value={s.shownGap ?? 3}
            options={gaps}
            change={(shownGap) => update({ shownGap })}
          />
          <Choice
            label="Review frequency"
            value={s.reviewPace ?? 'standard'}
            options={[
              ['frequent', 'Twice as often'],
              ['standard', 'Standard'],
              ['relaxed', 'Half as often'],
            ]}
            change={(reviewPace) => update({ reviewPace })}
          />
        </details>
        <details>
          <summary>Board &amp; sound</summary>
          <Toggle
            label="Coordinates"
            checked={s.coordinates !== false}
            change={(coordinates) => update({ coordinates })}
          />
          <Toggle
            label="Show legal moves"
            checked={s.showLegalMoves !== false}
            change={(showLegalMoves) => update({ showLegalMoves })}
          />
          <Toggle
            label="Highlight last move"
            checked={s.highlightLastMove !== false}
            change={(highlightLastMove) => update({ highlightLastMove })}
          />
          <Toggle
            label="Sound"
            checked={sound}
            change={(enabled) => {
              if (enabled) unlockAudio(soundSet)
              else stopSounds()
              update({ sound: enabled })
            }}
          />
          {sound && (
            <>
              <div className="training-option">
                <label htmlFor={soundId}>Board sound</label>
                <button
                  type="button"
                  className="link sound-preview"
                  title="Hear a move and a capture"
                  onClick={() => void previewSounds(soundSet, volume)}
                >
                  <span aria-hidden="true">▶</span> Preview
                </button>
                <select
                  id={soundId}
                  value={soundSet}
                  onChange={(e) => {
                    const soundSet = e.target.value === 'soft' ? 'soft' : 'classic'
                    stopSounds()
                    unlockAudio(soundSet)
                    update({ soundSet })
                  }}
                >
                  <option value="classic">Standard</option>
                  <option value="soft">Soft</option>
                </select>
              </div>
              <label className="training-option volume-control">
                Volume
                <input
                  type="range"
                  aria-label="Volume"
                  aria-valuetext={volume + '%'}
                  min={5}
                  max={100}
                  step={5}
                  value={volume}
                  onChange={(e) => update({ volume: Number(e.target.value) })}
                />
                <span>{volume}%</span>
              </label>
            </>
          )}
        </details>
        <details>
          <summary>Timing</summary>
          <p className="muted small">For Next, press →, ↓, Space or Enter.</p>
          <Toggle
            label="Advance automatically"
            checked={s.autoNext === true}
            change={(autoNext) => update({ autoNext })}
          />
          {s.autoNext === true && (
            <Choice
              label="Next position"
              value={s.advanceDelay ?? 0}
              options={delays}
              change={(advanceDelay) => update({ advanceDelay })}
            />
          )}
        </details>
        <Defaults settings={s} onSettings={onSettings} />
        {onReset && (
          <button className="link small danger-text" onClick={onReset}>
            Reset progress
          </button>
        )}
      </details>
    </>
  )
}

/** The defaults for new repertoires as the practice page last read or saved them. */
export const DefaultsSeen = createContext<SeenDefaults | null>(null)

/** Saves over the defaults the page last saw, or asks before replacing ones saved elsewhere. */
async function saveDefaults(settings: PracticeSettings, seen: SeenDefaults | null): Promise<boolean> {
  const own = seen ?? { value: await store().get(PRACTICE_DEFAULTS_KEY) }
  for (;;) {
    try {
      await savePracticeDefaults(store(), settings, own)
      return true
    } catch (error) {
      if (!(error instanceof DefaultsChangedError)) throw error
      // Asked about these: they count as seen whatever the answer.
      own.value = error.current
      const replace = await confirm({
        title: 'Replace the defaults saved in another tab?',
        body: (
          <p>
            Settings for new repertoires were saved in another tab after this page opened. Replace them with
            the settings shown here?
          </p>
        ),
        ok: 'Replace',
      })
      if (!replace) return false
    }
  }
}

function Defaults({ settings, onSettings }: Pick<Props, 'settings' | 'onSettings'>) {
  const seen = useContext(DefaultsSeen)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const apply = async (action: 'save' | 'load' | 'restore') => {
    setBusy(true)
    try {
      if (action === 'save') {
        if (!(await saveDefaults(settings, seen))) {
          setMessage('Defaults unchanged: the ones from the other tab stay.')
          return
        }
        setMessage(store().persistent ? 'Saved for new repertoires.' : 'Saved until you close this page.')
      } else {
        const prefs = action === 'restore' ? DEFAULT_PRACTICE : await readSavedPracticeDefaults(store(), seen ?? undefined)
        if (!prefs) {
          setMessage('No saved defaults yet.')
          return
        }
        stopSounds()
        if (prefs.sound !== false) unlockAudio(prefs.soundSet)
        onSettings({ ...prefs, chapters: settings.chapters })
        setMessage(action === 'restore' ? 'Original settings restored.' : 'Defaults applied.')
      }
    } catch {
      setMessage('Couldn’t access saved settings.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <details onToggle={() => setMessage('')}>
      <summary>Defaults</summary>
      <div className="preference-actions">
        <button className="link" disabled={busy} onClick={() => void apply('save')}>
          Save for new repertoires
        </button>
        <button className="link" disabled={busy} onClick={() => void apply('load')}>
          Apply my defaults
        </button>
        <button className="link" disabled={busy} onClick={() => void apply('restore')}>
          Restore original settings
        </button>
        {message && (
          <span className="muted" role="status">
            {message}
          </span>
        )}
      </div>
    </details>
  )
}
