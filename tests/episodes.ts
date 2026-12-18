// One deviation's window as a whole: your moves in it, and whether any of them was a mistake.
import { replyWindow, type MoveVerdict, type OpponentDeviation, type ReplyMove } from '../src/practice/opponentDeviations'

export interface EpisodeVerdict {
  replies: { reply: ReplyMove; verdict: MoveVerdict }[]
  status: 'mistake' | 'clean' | 'pending' | 'unscored' | 'none'
  /** Index of the first significant mistake in `replies`. */
  first: number
  /** Why fewer moves than the window were checked: the game ended, or a later deviation took over. */
  stop: 'window' | 'ended' | 'next'
}

export function episodeVerdict(deviation: OpponentDeviation, window: number, judge: (reply: ReplyMove) => MoveVerdict): EpisodeVerdict {
  const size = replyWindow(window)
  const replies = deviation.replies.slice(0, size).map((reply) => ({ reply, verdict: judge(reply) }))
  const first = replies.findIndex(({ verdict }) => verdict.mistake)
  const status = !replies.length ? 'none'
    : first >= 0 ? 'mistake'
    : replies.some(({ verdict }) => verdict.status === 'pending') ? 'pending'
    : replies.some(({ verdict }) => verdict.status === 'unavailable') ? 'unscored'
    : 'clean'
  const stop = replies.length >= size ? 'window' : deviation.cut === 'next' ? 'next' : 'ended'
  return { replies, status, first, stop }
}
