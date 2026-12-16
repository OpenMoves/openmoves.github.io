import { getHeader } from './pgn/headers'
import type { Game } from './pgn/types'

export interface StudyLink {
  studyId: string
  chapterId?: string
}

/** Only extract IDs. Never forward pasted URLs, query strings or credentials. */
export function parseStudyLink(raw: string): StudyLink | null {
  const input = raw.trim()
  if (/^[a-zA-Z0-9]{8}$/.test(input)) return { studyId: input }
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : 'https://' + input)
  } catch {
    return null
  }
  if (!['lichess.org', 'www.lichess.org'].includes(url.hostname) || url.port || url.username || url.password)
    return null
  const match = /^\/(?:api\/)?study\/(?:embed\/)?([a-zA-Z0-9]{8})(?:\/([a-zA-Z0-9]{8}))?(?:\.pgn)?\/?$/.exec(
    url.pathname,
  )
  if (!match) return null
  return { studyId: match[1], chapterId: match[2] }
}

export async function fetchStudy(link: StudyLink, signal: AbortSignal): Promise<string> {
  const suffix = link.chapterId ? '/' + link.chapterId : ''
  const url = `https://lichess.org/api/study/${link.studyId}${suffix}.pgn?orientation=true&comments=true&variations=true`
  let response: Response
  try {
    response = await fetch(url, {
      signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/x-chess-pgn' },
    })
  } catch (err) {
    if (signal.aborted) throw err
    throw new Error('Can’t reach Lichess. Check your connection or upload the exported PGN.')
  }
  if (response.status === 429) throw new Error('Lichess is limiting requests. Try again in a minute.')
  if ([401, 403, 404].includes(response.status)) {
    throw new Error(
      'The study or chapter may be missing, private, or closed to downloads. Check the link or upload the PGN.',
    )
  }
  if (!response.ok) throw new Error('Lichess couldn’t export this study. Try again later or upload the PGN.')
  const text = await response.text()
  if (!text.trim() || text.trimStart().startsWith('<')) {
    throw new Error('Lichess returned no PGN. Check the study’s download settings.')
  }
  return text
}

export function studyFileName(link: StudyLink, game: Game): string {
  const tag = (name: string) => {
    const t = getHeader(game, name)?.trim()
    return t && t !== '?' ? t : ''
  }
  const study = tag('StudyName')
  const chapter = tag('ChapterName')
  const title = link.chapterId ? [study, chapter].filter(Boolean).join(' – ') || tag('Event') : study || tag('Event')
  return (title || `Lichess study ${link.studyId}`).replace(/[\\/]/g, '-') + '.pgn'
}
