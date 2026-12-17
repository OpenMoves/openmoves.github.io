// A Study repertoire: its settings and progress, the sessions played from it,
// and Practice, a random quiz on the same selection.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PracticeDoc } from '../pages/actions'
import { navigate, useRoute } from '../router'
import type { Color } from '../pgn/types'
import type { Guard } from '../storage/generation'
import { sameStoredValue } from '../storage/kv'
import {
  progressResetTime, RepertoireChangedError, resetProgress, saveAnswers, saveSettings, saveSummary, slotKey,
  type PracticeSettings, type SavedAnswers, type SeenDefaults,
} from '../storage/slots'
import { AppHeader, Footer } from '../ui/Chrome'
import { confirm } from '../ui/dialogs'
import { plural, repertoireName, sideName, timeAgo } from '../ui/format'
import { LearnBar } from '../ui/SlotCard'
import { Warnings } from '../ui/Warnings'
import { buildDeck, atDepth, type Exercise } from './deck'
import { DefaultsSeen, StartOptions, TrainingControls } from './TrainingControls'
import { MoveList } from './MoveList'
import { PracticeQuiz } from './PracticeQuiz'
import { quizPositions } from './quiz'
import { StudyDialog, type StudyView } from './StudyDialog'
import { GameChecker } from './GameChecker'
import type { GameBatch } from './GameResults'
import { sessionChoices, type Session } from './session'
import { unlockAudio } from './sound'
import { buildLines } from './lines'
import { answer, applyAnswers, countMoves, summarize, type Answer, type Outcome, type Progress } from './srs'
import { Trainer } from './Trainer'

// Set on a Practice history entry opened from this overview. It stays with that entry through
// Back/Forward and reload, so ending Practice steps back to the overview entry it came from
// instead of stacking a second one. A pasted or shared Practice link has no mark.
const FROM_STUDY = 'openmoves:practiceFromStudy'

interface Props {
  guard: Guard
  color: Color
  doc: PracticeDoc
  onBack(): void
}

export function PracticeScreen({ color, doc, onBack, guard }: Props) {
  const { kv } = guard
  const { rep } = doc
  const { games: checking, drill, quiz } = useRoute()
  const fromSetup = useRef(!checking)
  const wasQuiz = useRef(false)
  const wasChecking = useRef(false)
  const [batch, setBatch] = useState<GameBatch | null>(null)
  const [settings, setSettings] = useState<PracticeSettings>(doc.settings)
  const [progress, setProgress] = useState<Progress>(doc.progress)
  const [running, setRunning] = useState<{ session: Session; id: number } | null>(null)
  const [study, setStudy] = useState<StudyView | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  /** Settings another tab's change made impossible to save here. Retrying can't help. */
  const [conflict, setConflict] = useState('')
  /** Progress was reset in another tab since this page read it. */
  const [resetElsewhere, setResetElsewhere] = useState('')
  const [notice, setNotice] = useState<string>()
  // The defaults for new repertoires as this page last read or saved them.
  const [defaultsSeen] = useState<SeenDefaults>(() => ({ value: doc.defaults }))
  // Changing depth only filters the existing deck. No parsing or rebuilding paths mid-session.
  const all = useMemo(() => {
    const lines = buildLines(rep, { color, maxMove: null, chapters: settings.chapters })
    return buildDeck(lines, settings.chapters)
  }, [rep, color, settings.chapters])
  const deck = useMemo(() => atDepth(all, settings.maxMove), [all, settings.maxMove])
  const deepest = useMemo(() => all.reduce((n, item) => Math.max(n, item.move.moveNo), 1), [all])
  const quizCount = useMemo(() => quizPositions(deck).length, [deck])

  const start = (session: Session) => {
    setNotice(undefined)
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
    setNotice(undefined)
    setStudy(null)
    if (checking) window.scrollTo(0, 0)
    else if (wasChecking.current) {
      requestAnimationFrame(() => document.getElementById('review-games')?.focus())
    }
    wasChecking.current = !!checking
  }, [checking])

  // Practice has its own address, so Back returns to this overview.
  useLayoutEffect(() => {
    if (quiz) {
      setRunning(null)
      setNotice(undefined)
      setStudy(null)
      window.scrollTo(0, 0)
    } else if (wasQuiz.current) {
      requestAnimationFrame(() => document.getElementById('start-practice')?.focus())
    }
    wasQuiz.current = !!quiz
  }, [quiz])
  const openQuiz = () => {
    navigate({ page: 'practice', ...doc.slot, quiz: true })
    window.history.replaceState({ ...(window.history.state ?? {}), [FROM_STUDY]: true }, '')
  }

  // The move list and expanded settings can be several screens below the board.
  useLayoutEffect(() => {
    window.scrollTo(0, 0)
  }, [running])

  // A write may still be in flight even when the debounce queue is empty.
  const settingsWrite = useRef<Promise<boolean> | null>(null)
  const progressWrite = useRef<Promise<boolean> | null>(null)
  const track = useCallback((write: Promise<void>) => write.then(() => true, (error: unknown) => {
    if (error instanceof RepertoireChangedError) setConflict(error.message)
    else setSaveFailed(true)
    return false
  }), [])
  // What this page last read or saved. A save writes only the fields changed since then,
  // over what is stored now, so it never puts back a chapter list or setting that another tab
  // changed (such as a response added in Review). Saves from this page run one at a time.
  const settingsBase = useRef(doc.settings)
  const settingsQueue = useRef<Promise<unknown>>(Promise.resolve())
  const writeSettings = useCallback((next: PracticeSettings) => {
    const run = settingsQueue.current.then(async () => {
      await saveSettings(kv, doc.slot, next, { base: settingsBase.current, hash: doc.hash, chapters: doc.rep.games.length })
      settingsBase.current = next
    })
    settingsQueue.current = run.catch(() => {})
    return run.then(() => true, (error: unknown) => {
      if (error instanceof RepertoireChangedError) setConflict(error.message)
      else setSaveFailed(true)
      return false
    })
  }, [doc, kv])
  useEffect(() => {
    if (settings !== doc.settings) settingsWrite.current = writeSettings(settings)
  }, [doc, settings, writeSettings])

  // Answers (and the counts on the start page) are saved shortly after each answer, and
  // whatever is still waiting when the page is hidden or left. Only the answers given here
  // are saved, on top of what is stored then: answers saved by another tab stay, and a reset
  // made there isn't undone. A remount can receive an older document. Opening it must never
  // write that snapshot back over answers, settings or newer library counts.
  // A refreshed memo can allocate a new deck for exactly the same selection.
  // Only a user change to depth/chapters warrants replacing a saved summary.
  const selectionEdited = useRef(false)
  const changeSettings = (next: PracticeSettings) => {
    if (next.maxMove !== settings.maxMove || next.chapters !== settings.chapters) selectionEdited.current = true
    setNotice(undefined)
    setSettings(next)
  }
  const pending = useRef<{ progress: Progress; deck: Exercise[] } | null>(null)
  /** Answers given here and not saved yet, oldest first. */
  const answers = useRef<Answer[]>([])
  /** The progress as this page last read or saved it, and the last reset it knows of. */
  const stored = useRef(doc.progress)
  const knownReset = useRef(progressResetTime(doc.settings))
  // Progress writes from this page, including a reset, run one at a time and in order.
  const progressQueue = useRef<Promise<unknown>>(Promise.resolve())
  const enqueue = useCallback(<T,>(write: () => Promise<T>) => {
    const run = progressQueue.current.then(write)
    progressQueue.current = run.catch(() => {})
    return run
  }, [])

  /** After a save: show what other tabs saved or cleared, with the answers given here since. */
  const adopt = useCallback((saved: SavedAnswers, before: Progress, batch: Answer[]) => {
    const resetThere = saved.resetAt > knownReset.current
    const expected = applyAnswers(before, batch, knownReset.current).progress
    if (resetThere || !sameStoredValue(saved.progress, expected)) {
      setProgress(applyAnswers(saved.progress, answers.current, saved.resetAt).progress)
    }
    if (resetThere) {
      knownReset.current = saved.resetAt
      setResetElsewhere(
        'Progress was reset in another tab.' +
          (saved.dropped ? ` ${plural(saved.dropped, 'answer')} given here before that ${saved.dropped === 1 ? 'was' : 'were'} cleared too.` : ''),
      )
    }
  }, [])

  const flush = useCallback(() => {
    const p = pending.current
    if (!p) return
    pending.current = null
    const batch = answers.current.splice(0)
    const deck = { hash: doc.hash, deck: p.deck }
    progressWrite.current = track(enqueue(async () => {
      if (batch.length) {
        const before = stored.current
        let saved: SavedAnswers
        try {
          saved = await saveAnswers(kv, doc.slot, batch, deck)
        } catch (error) {
          // Kept for the next save or a retry, before anything answered since.
          answers.current.unshift(...batch)
          throw error
        }
        stored.current = saved.progress
        adopt(saved, before, batch)
      } else if (selectionEdited.current) {
        await saveSummary(kv, doc.slot, deck)
      } else {
        // A new import may not have a library count yet.
        const cached = await kv.get<{ moves?: unknown }>(slotKey('practice', doc.slot, 'summary'))
        if (!Array.isArray(cached?.moves)) await saveSummary(kv, doc.slot, deck)
      }
    }))
  }, [adopt, doc, enqueue, kv, track])

  async function saveBeforeLeaving() {
    flush()
    if (saveFailed) {
      // Retry just the failed write, using the latest values.
      if (await settingsWrite.current === false) settingsWrite.current = writeSettings(settings)
      if (await progressWrite.current === false) {
        pending.current = { progress, deck }
        flush()
      }
    }
    const writes = await Promise.all([progressWrite.current, settingsWrite.current])
    if (writes.includes(false) || !(await guard.check())) return false
    setSaveFailed(false)
    return true
  }

  useEffect(() => {
    pending.current = { progress, deck }
    const t = setTimeout(() => flush(), 400)
    return () => clearTimeout(t)
  }, [progress, deck, flush])
  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && flush()
    document.addEventListener('visibilitychange', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      flush()
    }
  }, [flush])

  const record = (card: string, outcome: Outcome, confusedWith?: string) => {
    const at = Date.now()
    answers.current.push({ card, outcome, at, confusedWith, reviewPace: settings.reviewPace })
    setProgress((p) => ({ ...p, [card]: answer(p[card], outcome, at, confusedWith, settings) }))
  }

  const reset = async () => {
    const ok = await confirm({
      title: 'Reset Study progress?',
      body: (
        <p>
          This clears the review history for <strong>{doc.fileName}</strong>.
        </p>
      ),
      ok: 'Reset',
      danger: true,
    })
    if (!ok) return
    // Don't let a delayed save put the old progress back after a reset. Answers not saved
    // yet were given before it, so it clears them too. Saves already under way finish first.
    const queued = pending.current
    pending.current = null
    const unsaved = answers.current.splice(0)
    try {
      await enqueue(async () => {
        knownReset.current = await resetProgress(kv, doc.slot)
        stored.current = {}
      })
      setResetElsewhere('')
      setNotice(undefined)
      setProgress({})
    } catch (error) {
      answers.current.unshift(...unsaved)
      pending.current ??= queued
      if (error instanceof RepertoireChangedError) setConflict(error.message)
      else setSaveFailed(true)
    }
  }

  if (quiz) {
    return (
      <PracticeQuiz
        key={`${settings.maxMove}|${settings.chapters?.join(',') ?? 'all'}`}
        color={color}
        doc={doc}
        deck={deck}
        settings={settings}
        saveFailed={saveFailed}
        onSettings={changeSettings}
        onExit={() => {
          if ((window.history.state as Record<string, unknown> | null)?.[FROM_STUDY]) window.history.back()
          else navigate({ page: 'practice', ...doc.slot }, { replace: true })
        }}
      />
    )
  }
  if (running) {
    return (
      <DefaultsSeen.Provider value={defaultsSeen}>
      <Trainer
        color={color}
        doc={doc}
        deck={deck}
        deepest={deepest}
        saveFailed={saveFailed}
        progressNotice={resetElsewhere || conflict}
        onSettings={changeSettings}
        progress={progress}
        settings={settings}
        key={running.id}
        session={running.session}
        onAnswer={record}
        onSave={saveBeforeLeaving}
        onExit={message => {
          // Returning to setup keeps this document and its pending writes alive.
          flush()
          setNotice(message)
          setRunning(null)
        }}
      />
      </DefaultsSeen.Provider>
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
              {drill ? '← Back to results' : '← Back to Study'}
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
    <DefaultsSeen.Provider value={defaultsSeen}>
      <Setup
        color={color}
        doc={doc}
        settings={settings}
        onSettings={changeSettings}
        notice={notice}
        onRetrySave={saveBeforeLeaving}
        deck={deck}
        deepest={deepest}
        saveFailed={saveFailed}
        conflict={conflict}
        resetElsewhere={resetElsewhere}
        progress={progress}
        onStart={start}
        quizCount={quizCount}
        onPractice={openQuiz}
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
    </DefaultsSeen.Provider>
  )
}

function focusHeading(node: HTMLElement | null) {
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
  conflict: string
  resetElsewhere: string
  progress: Progress
  notice?: string
  quizCount: number
  onRetrySave(): Promise<boolean>
  onStart(session: Session): void
  onPractice(): void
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
  conflict,
  resetElsewhere,
  progress,
  notice,
  onRetrySave,
  onStart,
  quizCount,
  onPractice,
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
        {notice && <p role="status" tabIndex={-1} ref={focusHeading}>{notice}</p>}
        {saveFailed && (
          <p className="warn" role="alert">
            Couldn’t save progress or settings. <button className="link" onClick={() => void onRetrySave()}>Retry</button>
          </p>
        )}
        {conflict && <p className="warn" role="alert">{conflict}</p>}
        {resetElsewhere && <p className="warn" role="status">{resetElsewhere}</p>}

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

          <section className="card setup-card practice-card" aria-labelledby="practice-title">
            <h2 id="practice-title">Practice</h2>
            <p className="muted">
              Random positions from this selection. Play your move; any move in your repertoire counts. Unscored, so
              your Study schedule doesn’t change.
            </p>
            {quizCount ? (
              <div className="row-actions practice-actions">
                <button className="btn" id="start-practice" onClick={onPractice}>
                  Practice {plural(quizCount, 'position')} →
                </button>
              </div>
            ) : (
              <p className="muted small">No positions to practice in this selection.</p>
            )}
          </section>

          <section className="card setup-card settings-card">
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
