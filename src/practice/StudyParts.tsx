// Pieces shared by Study's two modes, Learn and Practice: the header, the left column (the
// repertoire, its modes and the page's cards), and the board when there is nothing to ask.

import { Button } from '@mantine/core'
import type { MouseEvent, ReactNode } from 'react'
import type { EvalArea } from '../engine/evaluation'
import type { PracticeDoc } from '../pages/actions'
import { START_FEN, type Color } from '../pgn/types'
import type { Repertoire } from '../repertoire'
import { routeHref } from '../router'
import type { PracticeSettings } from '../storage/slots'
import { TrainingBoard } from '../board/TrainingBoard'
import { AppHeader } from '../ui/Chrome'
import { BoardPanel, EvalFrame } from '../ui/Evaluation'
import { repertoireName, sideName } from '../ui/format'
import { ModeSwitch } from '../ui/ModeSwitch'
import { openReplace } from '../ui/SlotCard'
import { Warnings } from '../ui/Warnings'
import { MovesCard, useExplore } from './ExploreLines'
import { playMove, stopSounds, unlockAudio } from './sound'

type Follow = (event: MouseEvent<HTMLAnchorElement>) => void

/** onNavigate: a running session's answers are saved before a link leaves it. */
export function StudyHeader({ doc, settings, onSettings, onNavigate }: {
  doc: PracticeDoc; settings: PracticeSettings; onSettings(settings: PracticeSettings): void; onNavigate?: Follow
}) {
  return (
    <AppHeader page="practice" onNavigate={onNavigate}>
      <a className="link small" href={routeHref({ page: 'reduce', ...doc.slot, editPractice: true })} onClick={onNavigate}>
        Reduce this repertoire
      </a>
      <div className="top-actions">
        <SoundToggle settings={settings} onSettings={onSettings} />
      </div>
    </AppHeader>
  )
}

export function StudySide({ doc, practice, onMode, children }: {
  doc: PracticeDoc; practice: boolean; onMode(practice: boolean): void; children?: ReactNode
}) {
  return (
    <div className="study-side">
      <header className="setup-head">
        <div className="setup-title">
          <h1 title={doc.fileName}>{repertoireName(doc.fileName)}</h1>
        </div>
        <ModeSwitch second="Practice" on={practice} onChange={onMode} />
      </header>
      <Warnings warnings={doc.warnings} onReplace={() => openReplace(doc.slot)} />
      {children}
    </div>
  )
}

/** The starting position, with what to do next beside it. With `rep` you can look around from there. */
export function StudyEnd({ area, color, settings, rep, later, children }: {
  area: EvalArea; color: Color; settings: PracticeSettings; rep?: Repertoire; later?: ReadonlySet<string>; children: ReactNode
}) {
  const chapter = settings.chapters?.[0] ?? 0
  const start = rep?.nodeOf.get(rep.games[chapter].root)!.pos
  const explore = useExplore({ rep: rep ?? null, chapter, start, steps: [], later, settings })
  const fen = rep ? explore.fen : START_FEN
  return (
    <>
      <section className="drill-board">
        <EvalFrame area={area} fen={fen} orientation={color}>
          <TrainingBoard fen={fen} color={color} settings={settings} last={explore.last} enabled={!!rep} playBoth
            onPlay={rep && explore.play} label={`${explore.title} · ${sideName(color)} at bottom`} />
        </EvalFrame>
        {explore.looking && (
          <>
            {explore.nav(<button className="link" onClick={explore.reset}>Back to learning</button>)}
            <div className="drill-path"><span>{explore.path}</span></div>
          </>
        )}
      </section>
      <BoardPanel area={area} fen={fen}>
        {explore.looking ? explore.card : (
          <section className="card drill-task quiz-end" aria-labelledby="quiz-end-title">{children}</section>
        )}
        {rep && <MovesCard>{explore.tree}</MovesCard>}
      </BoardPanel>
    </>
  )
}

/** Only the preference is saved. */
function SoundToggle({ settings, onSettings }: { settings: PracticeSettings; onSettings(settings: PracticeSettings): void }) {
  const sound = settings.sound !== false
  return (
    <Button
      variant="subtle" className="sound-toggle"
      aria-label="Board sounds"
      aria-pressed={sound}
      title={sound ? 'Mute board sounds' : 'Unmute board sounds'}
      onClick={() => {
        if (sound) stopSounds()
        else {
          unlockAudio(settings.soundSet)
          void playMove('e4', settings.soundSet, false, settings.volume)
        }
        onSettings({ ...settings, sound: !sound })
      }}
    >
      <svg
        viewBox="0 0 24 24"
        width="19"
        height="19"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 9h4l5-4v14l-5-4H3z" />
        <path d={sound ? 'M15.5 8.5a5 5 0 0 1 0 7M18.5 5a9.5 9.5 0 0 1 0 14' : 'M16 9l6 6m0-6-6 6'} />
      </svg>
      <span>{sound ? 'Sound on' : 'Sound off'}</span>
    </Button>
  )
}
