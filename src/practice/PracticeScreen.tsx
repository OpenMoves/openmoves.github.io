// A practice file: its settings and progress, and the sessions played from it.

import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PracticeDoc } from '../pages/actions'
import { navigate, useRoute } from '../router'
import type { Color } from '../pgn/types'
import { resetProgress, saveProgress, saveSettings, store, type PracticeSettings } from '../storage/slots'
import { AppHeader, Footer } from '../ui/Chrome'
import { confirm } from '../ui/dialogs'
import { plural, repertoireName, sideName, timeAgo } from '../ui/format'
import { LearnBar } from '../ui/SlotCard'
import { Warnings } from '../ui/Warnings'
import { buildDeck, atDepth, type Exercise } from './deck'
import { StartOptions, TrainingControls } from './TrainingControls'
import { MoveList } from './MoveList'
import { StudyDialog, type StudyView } from './StudyDialog'
import { GameChecker } from './GameChecker'
import type { GameBatch } from './GameResults'
import { sessionChoices, type Session } from './session'
import { unlockAudio } from './sound'
import { buildLines } from './lines'
import { answer, countMoves, summarize, type Outcome, type Progress } from './srs'
import { Trainer } from './Trainer'

interface Props {
  color: Color
  doc: PracticeDoc
  onBack(): void
}

export function PracticeScreen({ color, doc, onBack }: Props) {
  const { rep } = doc
  const { games: checking, drill } = useRoute()
  const fromSetup = useRef(!checking)
  const wasChecking = useRef(false)
  const [batch, setBatch] = useState<GameBatch | null>(null)
  const [settings, setSettings] = useState<PracticeSettings>(doc.settings)
  const [progress, setProgress] = useState<Progress>(doc.progress)
  const [running, setRunning] = useState<{ session: Session; id: number } | null>(null)
  const [study, setStudy] = useState<StudyView | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  // Changing depth only filters the existing deck. No parsing or rebuilding paths mid-session.
  const all = useMemo(() => {
    const lines = buildLines(rep, { color, maxMove: null, chapters: settings.chapters })
    return buildDeck(lines, settings.chapters)
  }, [rep, color, settings.chapters])
  const deck = useMemo(() => atDepth(all, settings.maxMove), [all, settings.maxMove])
  const deepest = useMemo(() => all.reduce((n, item) => Math.max(n, item.move.moveNo), 1), [all])

  const start = (session: Session) => {
    setStudy(null)
    if (settings.sound !== false) unlockAudio(settings.soundSet)
    setRunning((prev) => ({ session, id: (prev?.id ?? 0) + 1 }))
  }

  // Only the view goes into browser history. Keep the batch in this slot's
  // memory so Back/Forward never has to reconstruct a query or reload games.
  useLayoutEffect(() => {
    if (drill && !batch?.canResume) navigate({ page: 'practice', ...doc.slot, games: true }, { replace: true })
  }, [drill, batch, doc.slot])
  useLayoutEffect(() => {
    setRunning(null)
    setStudy(null)
    if (checking) window.scrollTo(0, 0)
    else if (wasChecking.current) {
      requestAnimationFrame(() => document.getElementById('review-games')?.focus())
    }
    wasChecking.current = !!checking
  }, [checking])

  // The move list and expanded settings can be several screens below the board.
  useLayoutEffect(() => {
    window.scrollTo(0, 0)
  }, [running])

  useEffect(() => {
    void saveSettings(store(), doc.slot, settings).catch(() => setSaveFailed(true))
  }, [doc.slot, settings])

  // Progress (and the counts on the start page) are saved shortly after each answer, and
  // whatever is still waiting when the page is hidden or left.
  const pending = useRef<{ progress: Progress; deck: Exercise[] } | null>(null)
  const flush = useEffectEvent(() => {
    const p = pending.current
    if (!p) return
    pending.current = null
    void saveProgress(store(), doc.slot, p.progress, summarize(p.deck, p.progress, Date.now())).catch(() =>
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

  const record = (card: string, outcome: Outcome, confusedWith?: string) =>
    setProgress((p) => ({ ...p, [card]: answer(p[card], outcome, Date.now(), confusedWith, settings) }))

  const reset = async () => {
    const ok = await confirm({
      title: 'Reset practice progress?',
      body: (
        <p>
          This clears the review history for <strong>{doc.fileName}</strong>.
        </p>
      ),
      ok: 'Reset',
      danger: true,
    })
    if (!ok) return
    // Don't let a delayed save put the old progress back after a reset.
    const queued = pending.current
    pending.current = null
    try {
      await resetProgress(store(), doc.slot)
      setProgress({})
    } catch {
      pending.current ??= queued
      setSaveFailed(true)
    }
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
        key={running.id}
        session={running.session}
        onContinue={start}
        onAnswer={record}
        onExit={() => setRunning(null)}
      />
    )
  }
  if (checking) {
    return (
      <div className="start">
        <AppHeader page="practice" />
        <main className="start-main game-page">
          <header className="setup-head">
            <div className="setup-title">
              <h1 tabIndex={-1} ref={focusHeading}>Review deviations</h1>
              <span className="muted">{!drill && repertoireName(doc.fileName) + ' · '}{sideName(color)}</span>
            </div>
            <button
              className="btn ghost"
              onClick={() => {
                if (drill || fromSetup.current) window.history.back()
                else navigate({ page: 'practice', ...doc.slot }, { replace: true })
              }}
            >
              {drill ? '← Back to results' : '← Back to practice'}
            </button>
          </header>
          <GameChecker
            rep={rep}
            color={color}
            settings={settings}
            batch={batch}
            setBatch={setBatch}
            practicing={!!drill}
            onPractice={() => {
              if (!batch) return
              setBatch((current) => current && { ...current, canResume: true })
              navigate({ page: 'practice', ...doc.slot, games: true, drill: true })
            }}
          />
        </main>
        <Footer />
      </div>
    )
  }
  return (
    <>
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
        onStudy={setStudy}
        onBack={onBack}
        onReset={reset}
      />
      {study && (
        <StudyDialog
          view={study}
          rep={rep}
          color={color}
          settings={settings}
          onClose={() => setStudy(null)}
        />
      )}
    </>
  )
}

function focusHeading(node: HTMLHeadingElement | null) {
  // A reattached heading must not take focus from the current result or move input.
  if (document.activeElement === document.body) node?.focus({ preventScroll: true })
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
  onStart(session: Session): void
  onStudy(view: StudyView): void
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
  onStudy,
  onBack,
  onReset,
}: SetupProps) {
  const { rep } = doc
  const now = Date.now()
  const counts = countMoves(summarize(deck, progress, now), now)
  const choices = sessionChoices(deck, progress, now)
  const touched = Object.keys(progress).length > 0

  return (
    <div className="start practice-setup">
      <AppHeader page="practice" />
      <main className="start-main">
        <section className="setup-head">
          <svg className="slot-king" viewBox="0 0 40 40" width="44" height="44" aria-hidden="true">
            <use href={`#op-${color}k`} />
          </svg>
          <div className="setup-title">
            <h1 title={doc.fileName}>{repertoireName(doc.fileName)}</h1>
            <span className="muted">
              {sideName(color)} · {plural(counts.total, 'move')}
            </span>
          </div>
          <div className="setup-actions">
            <button className="btn ghost" onClick={onBack}>
              ← All repertoires
            </button>
            <button className="btn" onClick={() => navigate({ page: 'reduce', ...doc.slot, editPractice: true })}>
              Reduce this repertoire
            </button>
            <button className="btn" id="review-games" onClick={() => navigate({ page: 'games', ...doc.slot })}>
              Review deviations
            </button>
          </div>
        </section>
        <Warnings warnings={doc.warnings} />
        {saveFailed && <p className="warn">Couldn’t save your progress. Check your browser’s storage settings.</p>}

        <div className="setup-grid">
          <section className="card setup-card">
            <h2>Progress</h2>
            <div className="counts" aria-live="polite">
              <Count n={counts.due} label="due" tone="due" />
              <Count n={counts.fresh} label="new" />
              <Count n={counts.learned} label="up to date" tone="learned" />
            </div>
            <LearnBar counts={counts} />
            {!counts.due && !counts.fresh && counts.total > 0 && (
              <p className="muted small">
                {Number.isFinite(counts.nextDue) ? `Next review ${timeAgo(counts.nextDue)}.` : 'No reviews due.'}
              </p>
            )}
            <StartOptions settings={settings} onSettings={onSettings} />
            <div className="row-actions session-actions">
              {choices.map(({ session, label }, i) => (
                <button className={i ? 'btn' : 'btn primary big'} key={session.mode} onClick={() => onStart(session)}>
                  {label} →
                </button>
              ))}
            </div>
            {counts.total === 0 && (
              <p className="warn">
                {settings.chapters?.length === 0
                  ? 'Pick at least one chapter.'
                  : `No moves for ${sideName(color)} at this depth.`}
              </p>
            )}
          </section>

          <section className="card setup-card">
            <h2>Settings</h2>
            <TrainingControls
              deepest={deepest}
              titles={rep.titles}
              settings={settings}
              onSettings={onSettings}
              onReset={touched ? onReset : undefined}
            />
          </section>
        </div>

        <MoveList deck={deck} progress={progress} rep={rep} onStudy={onStudy} onStart={onStart} />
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
