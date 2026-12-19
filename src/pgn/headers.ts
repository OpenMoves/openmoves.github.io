import type { Color, Game } from './types'

export function getHeader(game: Pick<Game, 'headers'>, name: string): string | undefined {
  const lower = name.toLowerCase()
  return game.headers.find(([k]) => k.toLowerCase() === lower)?.[1]
}

const meaningful = (v: string | undefined): v is string => !!v && v.trim() !== '' && v.trim() !== '?'

function fileStem(value: string): string {
  const clean = value
    .trim()
    .replace(/\.(pgn|txt)$/i, '')
    .replace(/\s+/g, ' ')
    .replace(/:\s+/g, ' – ')
    .replace(/[<>:"/\\|?*\p{Cc}]+/gu, '-')
  return Array.from(clean)
    .slice(0, 100)
    .join('')
    .replace(/^[. -]+|[. -]+$/g, '')
}

function titleTag(game: Game, tag: string): string {
  const value = getHeader(game, tag)?.trim() ?? ''
  if (/^(?:[?*.-]+|unknown|untitled|n\/a|live chess|(?:rated|casual) (?:\w+ )?game)$/i.test(value)) return ''
  if ((tag === 'White' || tag === 'Black') && value.toLowerCase() === tag.toLowerCase()) return ''
  return value
}

/** Only parsed moves go into the fallback, so a broken token cannot become the name. */
function firstMoves(game: Game): string {
  let pos = game.root
  const moves: string[] = []
  while (pos.children.length && moves.length < 6) {
    const [, side, , , , number] = pos.fen.split(' ')
    const prefix = side === 'w' ? number + '.' : moves.length === 0 ? number + '…' : ''
    pos = pos.children[0]
    moves.push(prefix + pos.san)
  }
  return moves.join(' ')
}

/** Called after parsing a usable paste. Keep the supplied PGN and its headers intact. */
export function pastedFileName(games: Game[], name = ''): string {
  const custom = fileStem(name)
  if (custom) return custom + '.pgn'
  const first = games.find((game) => game.root.children.length) ?? games[0]
  const study = titleTag(first, 'StudyName')
  const event = titleTag(first, 'Event')
  const prefix = games.length > 1 && /^(.+?):\s+/.exec(event)
  const title = prefix && games.every((g) => titleTag(g, 'Event').startsWith(prefix[0])) ? prefix[1] : event
  const opening = titleTag(first, 'Opening')
  const variation = titleTag(first, 'Variation')
  const white = titleTag(first, 'White')
  const black = titleTag(first, 'Black')
  const candidates = [
    study,
    title,
    opening && variation ? opening + ' – ' + variation : opening,
    titleTag(first, 'ChapterName'),
    white && black ? white + ' – ' + black : '',
  ]
  return (candidates.map(fileStem).find(Boolean) || firstMoves(first)) + '.pgn'
}

/**
 * A short name per game for the UI. Lichess study exports name chapters
 * "Study name: Chapter name" in the Event tag, so a prefix shared by every
 * game is dropped.
 */
export function chapterTitles(games: Game[]): string[] {
  const raw = games.map((g, i) => {
    const chapter = getHeader(g, 'ChapterName')
    if (meaningful(chapter)) return { text: chapter, fromEvent: false }
    const event = getHeader(g, 'Event')
    if (meaningful(event)) return { text: event, fromEvent: true }
    const white = getHeader(g, 'White')
    const black = getHeader(g, 'Black')
    if (meaningful(white) || meaningful(black)) return { text: `${white ?? '?'} – ${black ?? '?'}`, fromEvent: false }
    const opening = getHeader(g, 'Opening')
    if (meaningful(opening)) {
      const variation = getHeader(g, 'Variation')
      return { text: meaningful(variation) ? `${opening}: ${variation}` : opening, fromEvent: false }
    }
    return { text: `Chapter ${i + 1}`, fromEvent: false }
  })
  const fromEvent = raw.filter((r) => r.fromEvent)
  if (fromEvent.length > 1) {
    const prefix = /^(.+?):\s+/.exec(fromEvent[0].text)?.[0]
    if (prefix && fromEvent.every((r) => r.text.startsWith(prefix) && r.text.length > prefix.length)) {
      for (const r of fromEvent) r.text = r.text.slice(prefix.length)
    }
  }
  return raw.map((r) => r.text)
}

/** Lichess study exports carry the board orientation, which tells us whose repertoire it is. */
export function detectOrientation(games: Game[]): Color | null {
  for (const g of games) {
    const o = getHeader(g, 'Orientation')?.toLowerCase().trim()
    if (o === 'white') return 'w'
    if (o === 'black') return 'b'
  }
  return null
}
