import { Checkbox } from '@mantine/core'
import { useEffect, useState, type ReactNode } from 'react'
import {
  DEFAULT_PRACTICE,
  DefaultsChangedError,
  readSavedPracticeDefaults,
  savePracticeDefaults,
  store,
  type PracticeSettings,
  type SeenDefaults,
} from '../storage/slots'
import { Choice, type Option } from '../ui/Choice'
import { confirm } from '../ui/dialogs'
import { MaxDepth } from '../ui/MaxDepth'
import { Tip } from '../ui/Tip'
import { ChapterPicker } from './ChapterPicker'
import { ADVANCE_DELAYS, PAUSES, PLAYBACK_SPEEDS, playbackSpeed } from './playback'
import { previewSounds, stopSounds, unlockAudio, unlockFor } from './sound'
import { MAX_RETRY_GAP } from './srs'

interface Props {
  deepest: number
  titles: string[]
  settings: PracticeSettings
  /** The defaults for new repertoires as the page last read or saved them. */
  seen: SeenDefaults
  onSettings(s: PracticeSettings): void
  onReset?(): void
}

type Saved = Required<PracticeSettings>
/** The settings with this type of value. */
type Setting<Value> = { [K in keyof Saved]: Saved[K] extends Value ? K : never }[keyof Saved]

const gaps = Array.from(
  { length: MAX_RETRY_GAP + 1 },
  (_, n) => [n, n === 0 ? 'No gap' : n === 1 ? '1 question' : n + ' questions'] as const,
)
const delays: Option<number>[] = [[0, 'Automatic'], ...ADVANCE_DELAYS.map((ms) => [ms, ms / 1000 + ' s'] as const)]
const pauses = PAUSES.map((ms, i) => [ms, ['Short', 'Normal', 'Long', 'Extra long'][i]] as const)

/** Only the chapter selection is file-specific. */
export function TrainingControls({ deepest, titles, settings: s, seen, onSettings, onReset }: Props) {
  const soundSet = s.soundSet ?? 'classic'
  const volume = s.volume ?? 100
  const sound = s.sound !== false
  useEffect(() => stopSounds, [])
  const update = (patch: Partial<PracticeSettings>) => onSettings({ ...s, ...patch })
  const toggle = (label: string, key: Setting<boolean>, checked = s[key] !== false, onSwitch?: (on: boolean) => void) => (
    <Checkbox className="check" label={label} checked={checked} onChange={(e) => {
      onSwitch?.(e.target.checked)
      update({ [key]: e.target.checked })
    }} />
  )
  const choice = <K extends Setting<string | number>>(
    label: string, key: K, value: Saved[K], options: readonly Option<Saved[K]>[], tip?: ReactNode,
  ) => <Choice label={label} value={value} options={options} change={(value) => update({ [key]: value })} tip={tip} />
  return (
    <>
      <MaxDepth value={s.maxMove} deepest={deepest} onChange={(maxMove) => update({ maxMove })} />
      {(titles.length > 1 || s.chapters?.length === 0) && (
        <ChapterPicker titles={titles} value={s.chapters} onChange={(chapters) => update({ chapters })} />
      )}
      <details className="training-groups">
        <summary>Advanced settings</summary>
        <details>
          <summary>Playback</summary>
          {choice('Before a new move', 'newMoveStart', s.newMoveStart ?? 'play', [
            ['play', 'Warm up from start'],
            ['watch', 'Watch from start'],
            ['skip', 'Direct to position'],
          ])}
          {choice('Before a review', 'replayScope', s.replayScope ?? 'two', [
            ['last', 'Replay last branch'],
            ['two', 'Replay last 2 branches'],
            ['full', 'Watch from start'],
            ['play', 'Warm up from start'],
            ['skip', 'Direct to position'],
          ])}
          {choice('Playback speed', 'playbackSpeed', playbackSpeed(s.playbackSpeed), PLAYBACK_SPEEDS.map((v) => [v, v + '×'] as const))}
        </details>
        <details>
          <summary>Hints</summary>
          {toggle('Show new moves', 'showNew', s.showNew)}
          {choice('Show answer', 'revealMove', s.revealMove ?? 'default', [
            ['default', 'Automatic'],
            ['first', 'After 1 mistake'],
            ['second', 'After 2 mistakes'],
            ['manual', 'Only on request'],
          ])}
        </details>
        <details>
          <summary>Review settings</summary>
          {toggle('Pause when the reply changes', 'pauseOnChange')}
          {s.pauseOnChange !== false && choice('Pause length', 'pauseMs', s.pauseMs ?? 340, pauses)}
          {toggle('Study positions I mix up', 'comparePositions')}
          {s.comparePositions !== false && (
            <>
              {toggle('Include move-order comparisons', 'compareMoveOrders', s.compareMoveOrders === true)}
              {choice('Compare up to', 'compareSquares', s.compareSquares ?? 4, [2, 4, 6].map((n) => [n, n + ' changed squares'] as const), (
                <Tip label="About changed squares">
                  The number of squares whose contents differ between two positions. Lookalikes that differ on
                  more squares aren’t compared.
                </Tip>
              ))}
            </>
          )}
        </details>
        <details>
          <summary>Review schedule</summary>
          {choice('After a miss', 'retryGap', s.retryGap ?? 2, gaps, (
            <Tip label="About question gaps">
              Both gaps count the other questions asked before a missed move, or one you were shown, comes up
              again. A small selection can make them shorter.
            </Tip>
          ))}
          {choice('After a shown move', 'shownGap', s.shownGap ?? 3, gaps)}
          {choice('Review frequency', 'reviewPace', s.reviewPace ?? 'standard', [
            ['frequent', 'Twice as often'],
            ['standard', 'Standard'],
            ['relaxed', 'Half as often'],
          ])}
        </details>
        <details>
          <summary>Board &amp; sound</summary>
          {toggle('Coordinates', 'coordinates')}
          {toggle('Show legal moves', 'showLegalMoves')}
          {toggle('Highlight last move', 'highlightLastMove')}
          {toggle('Sound', 'sound', sound, (on) => (on ? unlockAudio(soundSet) : stopSounds()))}
          {sound && (
            <>
              <Choice label="Board sound" value={soundSet} options={[['classic', 'Standard'], ['soft', 'Soft']]}
                change={(soundSet) => {
                  stopSounds()
                  unlockAudio(soundSet)
                  update({ soundSet })
                }}
                tip={(
                  <button type="button" className="link sound-preview" title="Hear a move and a capture"
                    onClick={() => void previewSounds(soundSet, volume)}>
                    <span aria-hidden="true">▶</span> Preview
                  </button>
                )} />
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
          {toggle('Advance automatically', 'autoNext', s.autoNext === true)}
          {s.autoNext === true && choice('Next position', 'advanceDelay', s.advanceDelay ?? 0, delays)}
        </details>
        <Defaults settings={s} seen={seen} onSettings={onSettings} />
        {onReset && (
          <button className="link small danger-text" onClick={onReset}>
            Reset progress
          </button>
        )}
      </details>
    </>
  )
}

/** Saves over the defaults the page last saw, or asks before replacing ones saved elsewhere. */
async function saveDefaults(settings: PracticeSettings, seen: SeenDefaults): Promise<boolean> {
  for (;;) {
    try {
      await savePracticeDefaults(store(), settings, seen)
      return true
    } catch (error) {
      if (!(error instanceof DefaultsChangedError)) throw error
      // Asked about these: they count as seen whatever the answer.
      seen.value = error.current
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

function Defaults({ settings, seen, onSettings }: Pick<Props, 'settings' | 'seen' | 'onSettings'>) {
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
        const prefs = action === 'restore' ? DEFAULT_PRACTICE : await readSavedPracticeDefaults(store(), seen)
        if (!prefs) {
          setMessage('No saved defaults yet.')
          return
        }
        stopSounds()
        unlockFor(prefs)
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
