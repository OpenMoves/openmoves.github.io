// A practice file: its settings and progress, and the sessions played from it.

import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type { PracticeDoc } from '../pages/actions'
import type { Color } from '../pgn/types'
import { resetProgress, saveProgress, saveSettings, store, type PracticeSettings } from '../storage/slots'
import { AppHeader, Footer } from '../ui/Chrome'
import { confirm } from '../ui/dialogs'
import { plural, sideName, timeAgo } from '../ui/format'
import { LearnBar } from '../ui/SlotCard'
import { Warnings } from '../ui/Warnings'
import { buildDeck, atDepth, type Exercise } from './deck'
import { TrainingControls } from './TrainingControls'
import { MoveList } from './MoveList'
import { unlockAudio } from './sound'
import { buildLines } from './lines'
import { answer, countMoves, pickNext, summarize, type Outcome, type Progress } from './srs'
import { Trainer } from './Trainer'

interface Props {
  color: Color
  doc: PracticeDoc
  onBack(): void
}

export function PracticeScreen({ color, doc, onBack }: Props) {
  const { rep } = doc
  const [settings, setSettings] = useState<PracticeSettings>(doc.settings)
  const [progress, setProgress] = useState<Progress>(doc.progress)
  const [running, setRunning] = useState<Exercise | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  // Changing depth only filters the existing deck. No parsing or rebuilding paths mid-session.
  const all = useMemo(() => {
    const lines = buildLines(rep, { color, maxMove: null, chapters: settings.chapters })
    return buildDeck(lines, settings.chapters)
  }, [rep, color, settings.chapters])
  const deck = useMemo(() => atDepth(all, settings.maxMove), [all, settings.maxMove])
  const deepest = useMemo(() => all.reduce((n, item) => Math.max(n, item.move.moveNo), 1), [all])

  const start = (item: Exercise) => {
    if (settings.sound !== false) unlockAudio(settings.soundSet)
    setRunning(item)
  }

  useEffect(() => {
    void saveSettings(store(), color, settings).catch(() => setSaveFailed(true))
  }, [color, settings])

  // Progress (and the counts on the start page) are saved shortly after each answer, and
  // whatever is still waiting when the page is hidden or left.
  const pending = useRef<{ progress: Progress; deck: Exercise[] } | null>(null)
  const flush = useEffectEvent(() => {
    const p = pending.current
    if (!p) return
    pending.current = null
    void saveProgress(store(), color, p.progress, summarize(p.deck, p.progress, Date.now())).catch(() =>
      setSaveFailed(true),
    )
  })
  useEffect(() => {
    pending.current = { progress, deck }
    const t = setTimeout(() => flush(), 400)
    return () => clearTimeout(t)
  }, [progress, deck])
  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && flush()
    document.addEventListener('visibilitychange', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      flush()
    }
  }, [])

  const record = (card: string, outcome: Outcome) =>
    setProgress((p) => ({ ...p, [card]: answer(p[card], outcome, Date.now()) }))

  const reset = async () => {
    const ok = await confirm({
      title: 'Reset your practice progress?',
      body: <p>Every move in your {sideName(color)} practice file will be new again.</p>,
      ok: 'Reset',
      danger: true,
    })
    if (!ok) return
    pending.current = null
    await resetProgress(store(), color)
    setProgress({})
  }

  if (running) {
    return (
      <Trainer
        color={color}
        doc={doc}
        deck={deck}
        deepest={deepest}
        saveFailed={saveFailed}
        onSettings={setSettings}
        progress={progress}
        settings={settings}
        first={running}
        onAnswer={record}
        onExit={() => setRunning(null)}
      />
    )
  }
  return (
    <Setup
      color={color}
      doc={doc}
      settings={settings}
      onSettings={setSettings}
      deck={deck}
      deepest={deepest}
      saveFailed={saveFailed}
      progress={progress}
      onStart={start}
      onBack={onBack}
      onReset={reset}
    />
  )
}

interface SetupProps {
  color: Color
  doc: PracticeDoc
  settings: PracticeSettings
  onSettings(s: PracticeSettings): void
  deck: Exercise[]
  deepest: number
  saveFailed: boolean
  progress: Progress
  onStart(p: Exercise): void
  onBack(): void
  onReset(): void
}

function Setup({
  color,
  doc,
  settings,
  onSettings,
  deck,
  deepest,
  saveFailed,
  progress,
  onStart,
  onBack,
  onReset,
}: SetupProps) {
  const { rep } = doc
  const chapters = rep.games.length
  const now = Date.now()
  const counts = countMoves(summarize(deck, progress, now), now)
  const first = pickNext(deck, progress, now)
  const touched = Object.keys(progress).length > 0

  const start = () => {
    const p = pickNext(deck, progress, Date.now(), [], true)
    if (p) onStart(p)
  }
  const label = !first
    ? 'Practice anyway'
    : counts.due
      ? 'Review moves'
      : counts.learned
        ? 'Continue learning'
        : 'Start learning'

  const toggleChapter = (i: number) => {
    const current = settings.chapters ?? rep.games.map((_, j) => j)
    const nextSet = current.includes(i) ? current.filter((c) => c !== i) : [...current, i].sort((a, b) => a - b)
    onSettings({ ...settings, chapters: nextSet.length === chapters ? null : nextSet })
  }

  return (
    <div className="start practice-setup">
      <AppHeader page="practice" />
      <main className="start-main">
        <section className="setup-head">
          <svg className="slot-king" viewBox="0 0 40 40" width="44" height="44" aria-hidden="true">
            <use href={`#op-${color}k`} />
          </svg>
          <div className="setup-title">
            <h1>Practice {sideName(color)}</h1>
            <span className="muted">{doc.fileName}</span>
          </div>
          <button className="btn ghost" onClick={onBack}>
            ← All practice files
          </button>
        </section>
        <Warnings warnings={doc.warnings} />
        {saveFailed && <p className="warn">Could not save your practice data in this browser.</p>}

        <div className="setup-grid">
          <section className="card setup-card">
            <h2>Your progress</h2>
            <div className="counts" aria-live="polite">
              <Count n={counts.due} label="due" tone="due" />
              <Count n={counts.fresh} label="new" />
              <Count n={counts.learned} label="learned" tone="learned" />
              <span className="muted">of {plural(counts.total, 'move')}</span>
            </div>
            <LearnBar counts={counts} />
            {first && (
              <p className="muted small">
                Play your side of the opening to reach each new move. On reviews, the trainer replays the opening
                for you. Missed moves come back after a few other positions.
              </p>
            )}
            {!first && counts.total > 0 && (
              <p className="muted small">
                Nothing is due{Number.isFinite(counts.nextDue) ? `; the next review is ${timeAgo(counts.nextDue)}` : ''}
                .
              </p>
            )}
            <button className="btn primary big" onClick={start} disabled={!deck.length}>
              {label} →
            </button>
            {counts.total === 0 && (
              <p className="warn">
                {settings.chapters?.length === 0
                  ? 'Pick at least one chapter.'
                  : `There are no ${sideName(color)} moves to practice in this file at this depth.`}
              </p>
            )}
          </section>

          <section className="card setup-card">
            <h2>What to practice</h2>
            <TrainingControls deepest={deepest} settings={settings} onSettings={onSettings} />

            {chapters > 1 && (
              <details className="chapters">
                <summary>
                  Chapters:{' '}
                  <strong>
                    {settings.chapters ? `${settings.chapters.length} of ${chapters}` : `all ${chapters}`}
                  </strong>
                </summary>
                <div className="chapter-list">
                  <div className="chapter-bulk">
                    <button className="link" onClick={() => onSettings({ ...settings, chapters: null })}>
                      All
                    </button>
                    <button className="link" onClick={() => onSettings({ ...settings, chapters: [] })}>
                      None
                    </button>
                  </div>
                  {rep.titles.map((t, i) => (
                    <label key={i}>
                      <input
                        type="checkbox"
                        checked={!settings.chapters || settings.chapters.includes(i)}
                        onChange={() => toggleChapter(i)}
                      />
                      <span>{t}</span>
                    </label>
                  ))}
                </div>
              </details>
            )}

            <label className="check">
              <input
                type="checkbox"
                checked={settings.showNew}
                onChange={(e) => onSettings({ ...settings, showNew: e.target.checked })}
              />
              <span>
                Show me a new move before asking for it
                <span className="muted small"> (turn off to try from memory)</span>
              </span>
            </label>
          </section>
        </div>

        <MoveList deck={deck} progress={progress} titles={chapters > 1 ? rep.titles : null} onPick={onStart} />

        {touched && (
          <p className="muted small reset-row">
            <button className="link danger-text" onClick={onReset}>
              Reset progress for this file
            </button>
          </p>
        )}
      </main>
      <Footer />
    </div>
  )
}

function Count({ n, label, tone }: { n: number; label: string; tone?: 'due' | 'learned' }) {
  return (
    <span className={`count${tone ? ` ${tone}` : ''}`}>
      <strong>{n.toLocaleString()}</strong> {label}
    </span>
  )
}
