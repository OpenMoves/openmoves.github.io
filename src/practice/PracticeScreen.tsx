// A Study repertoire, in two modes: Learn (the moves due, then new ones) and Practice (an unscored
// quiz on the same selection).

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { openPractice, saveStudyPosition, type PracticeDoc, type StudyPosition } from '../pages/actions'
import { navigate, useRoute } from '../router'
import type { Color } from '../pgn/types'
import type { Guard } from '../storage/generation'
import { sameStoredValue } from '../storage/kv'
import {
  progressResetTime, RepertoireChangedError, resetProgress, saveAnswers, saveSettings, saveSummary, slotKey,
  type PracticeSettings, type SavedAnswers, type SeenDefaults,
} from '../storage/slots'
import { confirm } from '../ui/dialogs'
import { Foldable } from '../ui/Foldable'
import { onDay, plural, sideName } from '../ui/format'
import { Segments } from '../ui/ModeSwitch'
import { NextButton } from '../ui/NextButton'
import { ProgressCounts } from '../ui/ProgressCounts'
import { Tip } from '../ui/Tip'
import { whenLeaving } from '../ui/whenLeaving'
import { buildDeck, atDepth, type Exercise, type LearnOrder } from './deck'
import { TrainingControls } from './TrainingControls'
import { PracticeQuiz } from './PracticeQuiz'
import { RandomLines } from './RandomLines'
import { SavedGames, useSavedGames } from './SavedGames'
import { buildLines } from './lines'
import { applyAnswers, countMoves, fromGames, summarize, type Answer, type Outcome, type Progress } from './srs'
import { Trainer } from './Trainer'
import { useKnownMoves } from './useKnownMoves'

// Set on a Practice history entry opened from Learn. It stays with that entry through
// Back/Forward and reload, so switching back to Learn returns to the entry it came from
// instead of stacking a second one. A pasted or shared Practice link has no mark.
const FROM_STUDY = 'openmoves:practiceFromStudy'

/** Runs writes one at a time, in order, whether or not the one before failed. */
function serial() {
  let tail: Promise<unknown> = Promise.resolve()
  return <T,>(write: () => Promise<T>): Promise<T> => {
    const run = tail.then(write)
    tail = run.catch(() => {})
    return run
  }
}

const ORDERS: readonly (readonly [LearnOrder, string])[] = [
  ['lines', 'Line by line'], ['common', 'Most common'], ['moves', 'Move by move'],
]

interface Props {
  guard: Guard
  color: Color
  doc: PracticeDoc
}

export function PracticeScreen({ color, doc: opened, guard }: Props) {
  const { kv } = guard
  /** Read again after the moves of a position are reduced here. */
  const [doc, setDoc] = useState(opened)
  const { rep } = doc
  const { quiz } = useRoute()
  const wasQuiz = useRef(false)
  const yourGames = useRef<HTMLDetailsElement>(null)
  const [settings, setSettings] = useState<PracticeSettings>(doc.settings)
  const [progress, setProgress] = useState<Progress>(doc.progress)
  const [saveFailed, setSaveFailed] = useState(false)
  /** Settings another tab's change made impossible to save here. Retrying can't help. */
  const [conflict, setConflict] = useState('')
  /** Progress was reset in another tab since this page read it. */
  const [resetElsewhere, setResetElsewhere] = useState('')
  /** Starts Learn over, after a reset. */
  const [started, setStarted] = useState(0)
  // The defaults for new repertoires as this page last read or saved them.
  const [defaultsSeen] = useState<SeenDefaults>(() => ({ value: doc.defaults }))
  const games = useSavedGames()
  const { known, met: counted, reading: countingGames } = useKnownMoves(doc, color, games)
  const order = settings.learnOrder ?? 'lines'
  const met = order === 'common' ? counted : undefined
  // Without games there is nothing to count: the lines come in the order of the file.
  const noGames = order === 'common' && !games.reading && !games.sources.length
  useEffect(() => {
    if (noGames && yourGames.current) yourGames.current.open = true
  }, [noGames])
  // Changing depth only filters the existing deck. No parsing or rebuilding paths along the way.
  const all = useMemo(() => {
    const lines = buildLines(rep, { color, maxMove: null, chapters: settings.chapters, met })
    return buildDeck(lines, settings.chapters, order, met)
  }, [rep, color, settings.chapters, order, met])
  const deck = useMemo(() => atDepth(all, settings.maxMove), [all, settings.maxMove])
  const deepest = useMemo(() => all.reduce((n, item) => Math.max(n, item.move.moveNo), 1), [all])

  // Practice has its own address, so Back returns to Learn.
  useLayoutEffect(() => {
    // The move list and expanded settings can be several screens below the board.
    window.scrollTo(0, 0)
    if (!quiz && wasQuiz.current) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.study-side .game-mode input:checked')?.focus())
    }
    wasQuiz.current = !!quiz
  }, [quiz])
  const openQuiz = () => {
    navigate({ page: 'practice', ...doc.slot, quiz: true })
    window.history.replaceState({ ...(window.history.state ?? {}), [FROM_STUDY]: true }, '')
  }

  const noChapters = settings.chapters?.length === 0

  // A write may still be in flight even when the debounce queue is empty.
  const settingsWrite = useRef<Promise<boolean> | null>(null)
  const progressWrite = useRef<Promise<boolean> | null>(null)
  /** Another tab changed the repertoire, or the browser refused the save. */
  const failed = useCallback((error: unknown) => {
    if (error instanceof RepertoireChangedError) setConflict(error.message)
    else setSaveFailed(true)
  }, [])
  const track = useCallback((write: Promise<void>) => write.then(() => true, (error: unknown) => {
    failed(error)
    return false
  }), [failed])
  // What this page last read or saved. A save writes only the fields changed since then,
  // over what is stored now, so it never puts back a chapter list or setting that another tab
  // changed (such as a response added in Review). Saves from this page run one at a time.
  const settingsBase = useRef(doc.settings)
  const [queueSettings] = useState(serial)
  const writeSettings = useCallback((next: PracticeSettings) => track(queueSettings(async () => {
    await saveSettings(kv, doc.slot, next, { base: settingsBase.current, hash: doc.hash, chapters: doc.rep.games.length })
    settingsBase.current = next
  })), [doc, kv, track, queueSettings])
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
    setSettings(next)
  }
  const pending = useRef<{ progress: Progress; deck: Exercise[] } | null>(null)
  /** Answers given here and not saved yet, oldest first. */
  const answers = useRef<Answer[]>([])
  /** The progress as this page last read or saved it, and the last reset it knows of. */
  const stored = useRef(doc.progress)
  const knownReset = useRef(progressResetTime(doc.settings))
  // Progress writes from this page, including a reset, run one at a time and in order.
  const [enqueue] = useState(serial)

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
      } else {
        // A new import may not have a library count yet.
        const cached = selectionEdited.current ? null : await kv.get<{ moves?: unknown }>(slotKey('practice', doc.slot, 'summary'))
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

  /** Saves the moves kept at one position, and goes on with the repertoire as it is then. */
  async function reducePosition(at: StudyPosition) {
    if (!(await saveBeforeLeaving())) throw new Error('Couldn’t save progress or settings. Nothing was reduced.')
    await saveStudyPosition(at)
    const next = await openPractice(doc.slot)
    if (!next || 'error' in next) throw new Error('Saved. Reload to study the moves you kept.')
    // Without a whole chapter, the ones after it are numbered differently.
    settingsBase.current = next.settings
    setSettings(next.settings)
    setDoc(next)
  }

  useEffect(() => {
    pending.current = { progress, deck }
    const t = setTimeout(() => flush(), 400)
    return () => clearTimeout(t)
  }, [progress, deck, flush])
  useEffect(() => whenLeaving(flush), [flush])

  const give = (given: Pick<Answer, 'card' | 'outcome' | 'confusedWith'>[]) => {
    const at = Date.now()
    const batch = given.map((a): Answer => ({ ...a, at, reviewPace: settings.reviewPace }))
    answers.current.push(...batch)
    setProgress((p) => applyAnswers(p, batch).progress)
  }
  const record = (card: string, outcome: Outcome, confusedWith?: string) => give([{ card, outcome, confusedWith }])

  // New moves that you already play in your games skip learning.
  const played = useMemo(() => known ? deck.flatMap(({ key }) => !progress[key] && known.has(key) ? [key] : []) : [],
    [known, deck, progress])
  const learnFromGames = settings.learnFromGames !== false
  const learnPlayed = useEffectEvent(() => give(played.map((card) => ({ card, outcome: 'known' }))))
  useEffect(() => {
    if (learnFromGames && played.length) learnPlayed()
  }, [learnFromGames, played])
  const switchFromGames = (on: boolean) => {
    changeSettings({ ...settings, learnFromGames: on })
    if (!on) give(Object.keys(progress).filter((card) => fromGames(progress[card])).map((card) => ({ card, outcome: 'forget' })))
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
      setProgress({})
      setStarted(started + 1)
    } catch (error) {
      answers.current.unshift(...unsaved)
      pending.current ??= queued
      failed(error)
    }
  }

  if (quiz) {
    const Quiz = settings.quiz === 'lines' ? RandomLines : PracticeQuiz
    return (
      <Quiz
        key={`${settings.maxMove}|${settings.chapters?.join(',') ?? 'all'}`}
        color={color}
        doc={doc}
        deck={deck}
        settings={settings}
        saveFailed={saveFailed}
        ways={<Segments wide label="What to practice" value={settings.quiz ?? 'positions'}
          options={[['positions', 'Random positions'], ['lines', 'Random lines']]}
          onChange={(quiz) => changeSettings({ ...settings, quiz })} />}
        onSettings={changeSettings}
        onReduce={reducePosition}
        onExit={() => {
          if ((window.history.state as Record<string, unknown> | null)?.[FROM_STUDY]) window.history.back()
          else navigate({ page: 'practice', ...doc.slot }, { replace: true })
        }}
      />
    )
  }
  const now = Date.now()
  const counts = countMoves(summarize(deck, progress, now), now)
  const learned = deck.filter(({ key }) => fromGames(progress[key])).length
  const hold = order === 'common' && countingGames
  const ways = (
    <>
      <Tip label="Order of new moves">
        <strong>Line by line</strong>: one line to its end, then from memory, then the next line.{' '}
        <strong>Most common</strong>: the same, but the lines you meet most in your games come first.{' '}
        <strong>Move by move</strong>: your next move against every reply, then one move deeper.
      </Tip>
      <Segments wide label="Order of new moves" value={order} options={ORDERS}
        onChange={(learnOrder) => changeSettings({ ...settings, learnOrder })} />
      {noGames && <p className="small muted">Add your account in Your games to start with the lines you meet most.</p>}
    </>
  )
  const cards = (
    <>
      <section className="card drill-stats">
        <h2>Progress</h2>
        <ProgressCounts live={!counts.due && !counts.fresh} parts={[
          { n: counts.due, label: 'due', tone: 'due' },
          { n: counts.fresh, label: 'new' },
          { n: counts.learned, label: 'up to date', tone: 'learned' },
        ]} />
        {(learned > 0 || (!learnFromGames && played.length > 0)) && (
          <p className="small muted" role="status">
            {learned ? `${plural(learned, 'move')} learned from your games` : `${plural(played.length, 'move')} you already play`}
            {' · '}
            <button className="link" onClick={() => switchFromGames(!learned)}>{learned ? 'Undo' : 'Mark as learned'}</button>
          </p>
        )}
        {saveFailed && (
          <p className="warn" role="alert">
            Couldn’t save progress or settings. <button className="link" onClick={() => void saveBeforeLeaving()}>Retry</button>
          </p>
        )}
        {(resetElsewhere || conflict) && <p className="warn" role="status">{resetElsewhere || conflict}</p>}
      </section>
      <Foldable className="card live-settings" title="Study settings">
        <div className="drill-settings">
          <TrainingControls
            settings={settings}
            onSettings={changeSettings}
            deepest={deepest}
            titles={rep.titles}
            seen={defaultsSeen}
            onReset={Object.keys(progress).length ? reset : undefined}
          />
        </div>
      </Foldable>
      <details className="card live-settings your-games" ref={yourGames}>
        <summary>Your games</summary>
        <p className="small muted">
          Moves you often play count as learned.{' '}
          <Tip label="Which moves count as learned">
            New moves you played in at least 70% of your last 10 encounters with the position, and at least twice.
            Encounters where you played a move from another repertoire are left out. They come back for review in
            about a month.
          </Tip>
        </p>
        <SavedGames state={games} />
      </details>
    </>
  )
  const done = counts.total > 0
  return (
    <Trainer
      key={started}
      color={color}
      doc={doc}
      deck={deck}
      onSettings={changeSettings}
      progress={progress}
      settings={settings}
      hold={hold}
      onAnswer={record}
      onSave={saveBeforeLeaving}
      onReduce={reducePosition}
      onPractice={() => {
        flush()
        openQuiz()
      }}
      ways={ways}
      end={hold && counts.fresh ? (
        <p role="status">Reading your games…</p>
      ) : (
        <>
          <h2 id="quiz-end-title" tabIndex={-1} ref={focusHeading}>{done ? 'All done for now' : 'No moves to study'}</h2>
          <p role="status">
            {done ? Number.isFinite(counts.nextDue) && `Next review ${onDay(counts.nextDue)}.`
              : noChapters ? 'Pick at least one chapter in Study settings.'
              : `No moves for ${sideName(color)} at this depth.`}
          </p>
          {done && (
            <div className="row-actions session-actions">
              <NextButton title="Practice" variant="filled" onClick={openQuiz}>Practice →</NextButton>
            </div>
          )}
        </>
      )}
    >
      {cards}
    </Trainer>
  )
}

function focusHeading(node: HTMLElement | null) {
  // A reattached heading must not take focus from the current result or move input.
  if (document.activeElement === document.body) node?.focus({ preventScroll: true })
}
