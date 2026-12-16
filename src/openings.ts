import { Chess } from 'chess.js'
import type { Color } from './pgn/types'

export interface OpeningStudy {
  id: string
  color: Color
  name: string
  moves: string
  author: string
  chapters: number
  aliases: string
}

// A small index of public studies. The PGN stays on Lichess until a player imports it.
// Moves are a representative route to the opening, in SAN from the initial position.
function study(
  id: string,
  color: Color,
  name: string,
  moves: string,
  author: string,
  chapters: number,
  aliases = '',
): OpeningStudy {
  return { id, color, name, moves, author, chapters, aliases }
}

export const OPENINGS: OpeningStudy[] = [
  study('bq7ZtuEF', 'w', 'Italian Game', 'e4 e5 Nf3 Nc6 Bc4', 'MarshallG_Chess', 19, 'Giuoco Piano'),
  study('PDVt7Kbh', 'b', 'Caro-Kann Defense', 'e4 c6 d4 d5', 'Mr_Penings', 38, 'Caro Kann Advance Exchange Panov'),
  study('KjivNw7F', 'w', 'London System', 'd4 d5 Bf4', 'FunnyAnimatorJimTV', 16),
  study('z691tE7v', 'b', 'Sicilian Defense', 'e4 c5', 'francesco_super', 18, 'Open Sicilian'),
  study('Trmr5pwd', 'w', 'Ruy López', 'e4 e5 Nf3 Nc6 Bb5', 'loloriv', 18, 'Spanish Opening Spanish Game'),
  study(
    'A1odpWyJ',
    'b',
    'Sicilian Najdorf',
    'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6',
    'Mr_Penings',
    38,
    'Sicilian Defense',
  ),
  study('0JLBn266', 'w', 'Queen’s Gambit', 'd4 d5 c4', 'bhaluu', 9, 'Queens Gambit Declined Accepted Slav QGD QGA'),
  study('bRjHTkai', 'b', 'Queen’s Gambit Declined', 'd4 d5 c4 e6', 'SuperChessBud', 9, 'QGD'),
  study('TSdht61E', 'b', 'French Defense', 'e4 e6 d4 d5', 'saravanan_smc', 16),
  study('w5Hr18ZW', 'w', 'Scotch Game', 'e4 e5 Nf3 Nc6 d4', 'fuxia', 7),
  study('gzj623hW', 'b', 'Scandinavian Defense', 'e4 d5', 'purple_royal', 7, 'Center Counter Centre Counter'),
  study('x75NW8ek', 'w', 'Catalan Opening', 'd4 Nf6 c4 e6 Nf3 d5 g3', 'Craze', 13),
  study('sJVldGJL', 'b', 'King’s Indian Defense', 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6', 'Mr_Penings', 50, 'KID'),
  study('U0BKLxRN', 'w', 'English Opening', 'c4', 'SiddSai', 22),
  study('ZWHbJIPd', 'b', 'Nimzo-Indian & Bogo-Indian', 'd4 Nf6 c4 e6 Nc3 Bb4', 'Mr_Penings', 54, 'Indian Defense'),
  study('xIlJj2fw', 'w', 'Jobava London', 'd4 d5 Nc3 Nf6 Bf4', 'A_Dragon_Riding_King', 25, 'Rapport Jobava System'),
  study(
    '0mpwpnR4',
    'b',
    'Sicilian Dragon',
    'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6',
    'TheOddish1sOut',
    12,
    'Sicilian Defense',
  ),
  study('ePMOV5k4', 'w', 'Vienna Game', 'e4 e5 Nc3', 'anomality', 35),
  study('bwxrCLPG', 'b', 'Grünfeld Defense', 'd4 Nf6 c4 g6 Nc3 d5', 'SirDillyMoves', 9, 'Gruenfeld'),
  study('rNdNfv1W', 'w', 'King’s Gambit', 'e4 e5 f4', 'Donaldsen', 14),
  study('OnPMlzHT', 'b', 'Petrov Defense', 'e4 e5 Nf3 Nf6', 'LeninPerez', 8, 'Petroff Russian Game'),
  study('RhSUdLIZ', 'w', 'Trompowsky Attack', 'd4 Nf6 Bg5', 'mAtteoYOsef07', 9),
  study('j2taPeNF', 'b', 'Dutch Defense', 'd4 f5', 'TejasJoshi10', 7),
  study('nMqOUH6l', 'w', 'Queen’s Gambit Accepted', 'd4 d5 c4 dxc4', 'Professionellster', 20, 'QGA'),
  study('1D1HCJEb', 'b', 'Sicilian Kan', 'e4 c5 Nf3 e6 d4 cxd4 Nxd4 a6', 'Mr_Penings', 33, 'Sicilian Defense Paulsen'),
  study('CdsYYQ29', 'w', 'Danish Gambit', 'e4 e5 d4 exd4 c3', 'heyucatchthis', 6),
  study('qqrGJLsx', 'b', 'Modern Defense', 'e4 g6 d4 Bg7', 'nohandlebars', 15, 'Robatsch'),
  study('zXGzTPpO', 'w', 'Nimzo-Larsen Attack', 'b3', 'francesco_super', 7, 'Larsen Opening'),
  study('whCVdUeM', 'b', 'Stafford Gambit', 'e4 e5 Nf3 Nf6 Nxe5 Nc6', 'EricRosen', 10, 'Petrov Petroff traps'),
  study('Se4v5P7u', 'w', 'Bird’s Opening', 'f4', 'Aurghnost', 24),
  study('L1jb6bbg', 'w', 'King’s Pawn Repertoire', 'e4', 'Green_Frog96', 22, '1.e4 repertoire'),
  study(
    'p2QFQ9M7',
    'b',
    'Open Games',
    'e4 e5',
    'CarsonLando',
    13,
    'Double Kings Pawn beginner repertoire Italian Scotch Berlin',
  ),
  study('z1O7hjQe', 'w', 'Réti Opening', 'Nf3 d5 c4', 'WinningKarma', 25),
  study('FwXo3Qhq', 'b', 'Pirc Defense', 'e4 d6 d4 Nf6 Nc3 g6', 'AlmightyRafa', 10),
  study('SDOWN6tk', 'w', 'Smith-Morra Gambit', 'e4 c5 d4 cxd4 c3', 'ScrapingTheBarrel', 8, 'Sicilian Defense'),
  study('hYYK0frh', 'b', 'Slav Defense', 'd4 d5 c4 c6', 'LeninPerez', 9, 'Queens Gambit'),
  study('fYAfXG6J', 'w', 'Alapin Sicilian', 'e4 c5 c3', 'peafoe', 8, 'Sicilian Defense'),
  study('Dd7fRRwh', 'b', 'Alekhine Defense', 'e4 Nf6', 'j2rdan', 23, 'Alekhines Defense'),
  study('c1kIQNNF', 'w', 'Evans Gambit', 'e4 e5 Nf3 Nc6 Bc4 Bc5 b4', 'professormonte', 8, 'Italian Game'),
  study('XrQZOclp', 'b', 'Budapest Gambit', 'd4 Nf6 c4 e5', 'KingWiki', 23),
  study('xbNM05RB', 'w', 'Grand Prix Attack', 'e4 c5 Nc3 d6 f4', 'siddharth_08', 8, 'Sicilian Defense'),
  study('dJQzdsfb', 'b', 'Modern Scandinavian', 'e4 d5 exd5 Nf6', 'Chess16723', 26, 'Scandinavian Defense'),
  study('OsahOEoV', 'w', 'Ponziani Opening', 'e4 e5 Nf3 Nc6 c3', 'Water_Flame', 10),
  study(
    'nIdHazwi',
    'w',
    'Ruy López for Beginners',
    'e4 e5 Nf3 Nc6 Bb5',
    'LeninPerez',
    7,
    'Spanish Opening Spanish Game',
  ),
  study('Pg7swJlZ', 'b', 'Anti-London System', 'd4 Nf6 Bf4 c5', 'idontcareman88', 9),
  study('ugeMLkq1', 'w', 'King’s Indian Attack', 'Nf3 d5 g3 e6 Bg2 c5 O-O', 'TanPhong2018', 6, 'KIA'),
]

function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}|['’]/gu, '')
    .replace(/\d+\s*(?:\.+|…)/g, ' ')
    .replace(/defence/g, 'defense')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function searchOpenings(query: string, color?: Color) {
  const text = normalize(query).replace(/\s+openings?$/, '')
  const terms = text.split(' ')
  const compact = terms.join('')
  const moveSequence = terms.every((t) => /^[kqrbn]?x?[a-h][1-8]$/.test(t))
  const matches = OPENINGS.filter((s) => {
    if (color && s.color !== color) return false
    if (!text) return true
    if (moveSequence) return (' ' + s.moves.toLowerCase() + ' ').includes(' ' + text + ' ')
    const words = normalize([s.name, s.aliases, s.author, s.moves].join(' ')).split(' ')
    return (
      terms.every((t) => words.some((word) => word.startsWith(t))) ||
      [s.name, s.moves, s.author].some((field) => normalize(field).replaceAll(' ', '').startsWith(compact))
    )
  })
  if (!text) return matches
  // An exact opening or move order comes before related variations.
  const rank = (study: OpeningStudy) => {
    const name = normalize(study.name)
    if (name === text || normalize(study.moves) === text || normalize(study.aliases) === text) return 0
    if (name.startsWith(text) || study.moves.toLowerCase().startsWith(text)) return 1
    if (name.includes(text)) return 2
    return 3
  }
  return matches.sort((a, b) => rank(a) - rank(b))
}

export function openingPreview(moves: string) {
  const chess = new Chess()
  const notation = moves
    .split(' ')
    .map((san, i) => {
      chess.move(san, { strict: true })
      return i % 2 ? san : i / 2 + 1 + '.' + san
    })
    .join(' ')
  return { fen: chess.fen(), notation }
}
