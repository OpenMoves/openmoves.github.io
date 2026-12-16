import { useEffect, useId } from 'react'
import type { PracticeSettings } from '../storage/slots'
import { PLAYBACK_SPEEDS, playbackSpeed } from './playback'
import { previewSounds, stopSounds, unlockAudio } from './sound'

interface Props {
  deepest: number
  settings: PracticeSettings
  onSettings(s: PracticeSettings): void
}

/** Shared by the overview and the board. A null cap always means the full book. */
export function TrainingControls({ deepest, settings, onSettings }: Props) {
  const soundId = useId()
  const soundSet = settings.soundSet ?? 'classic'
  useEffect(() => stopSounds, [])
  const depth = Math.min(settings.maxMove ?? deepest, deepest)
  const presets = [...[3, 6, 10, 15].filter((n) => n < deepest), deepest]
  const set = (v: number) => onSettings({ ...settings, maxMove: v >= deepest ? null : v })
  return (
    <>
      <div className="depth">
        <label>
          <span className="depth-label">
            Training depth
            <strong>{depth === deepest ? 'All moves' : `Up to move ${depth}`}</strong>
          </span>
          <input
            aria-label="Maximum move number"
            aria-valuetext={depth === deepest ? 'All moves' : `Up to move ${depth}`}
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
              className={`chip${depth === n ? ' on' : ''}`}
              aria-pressed={depth === n}
              onClick={() => set(n)}
            >
              {n === deepest ? 'All moves' : n}
            </button>
          ))}
        </div>
      </div>
      <label className="training-option" title="Speed of opponent replies and move replays">
        Playback speed
        <select
          value={playbackSpeed(settings.playbackSpeed)}
          onChange={(e) => onSettings({ ...settings, playbackSpeed: Number(e.target.value) })}
        >
          {PLAYBACK_SPEEDS.map((speed) => (
            <option key={speed} value={speed}>
              {speed}×
            </option>
          ))}
        </select>
      </label>
      <div className="training-option">
        <label htmlFor={soundId}>Board sound</label>
        <button
          type="button"
          className="link sound-preview"
          title="Hear a move and a capture"
          onClick={() => void previewSounds(soundSet)}
        >
          <span aria-hidden="true">▶</span> Preview
        </button>
        <select
          id={soundId}
          value={soundSet}
          onChange={(e) => {
            const soundSet = e.target.value === 'soft' ? 'soft' : 'classic'
            stopSounds()
            if (settings.sound !== false) unlockAudio(soundSet)
            onSettings({ ...settings, soundSet })
          }}
        >
          <option value="classic">Standard</option>
          <option value="soft">Soft</option>
        </select>
      </div>
    </>
  )
}
