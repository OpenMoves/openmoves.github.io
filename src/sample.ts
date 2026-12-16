// Two small repertoires to try the tool with: one game with variations (White) and a
// study-style file with several chapters (Black).

const WHITE_E4 = `[Event "Sample: 1.e4 repertoire for White"]
[Site "?"]
[Date "????.??.??"]
[Round "?"]
[White "?"]
[Black "?"]
[Result "*"]
[Orientation "white"]

1. e4 e5 {The Open Game.} (1... c5 {The Sicilian Defence.} 2. Nf3 (2. Nc3
{The Closed Sicilian.} 2... Nc6 3. g3 g6 4. Bg2 Bg7 5. d3 d6) 2... d6 (2... Nc6
3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 e5 6. Ndb5 d6) (2... e6 3. d4 cxd4 4. Nxd4 a6 5.
Bd3) 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 {The Najdorf.} 6. Be3 {The English
Attack.} (6. Bg5 e6 7. f4) 6... e5 7. Nb3 Be6 8. f3) (1... e6 {The French
Defence.} 2. d4 d5 3. Nc3 (3. e5 {The Advance Variation.} 3... c5 4. c3 Nc6 5.
Nf3) 3... Nf6 (3... Bb4 {The Winawer.} 4. e5 c5 5. a3 Bxc3+ 6. bxc3) 4. Bg5) (1...
c6 {The Caro-Kann Defence.} 2. d4 d5 3. e5 (3. Nc3 dxe4 4. Nxe4 Bf5 5. Ng3 Bg6)
3... Bf5 4. Nf3 e6 5. Be2) 2. Nf3 Nc6 (2... Nf6 {Petrov's Defence.} 3. Nxe5 d6 4.
Nf3 Nxe4 5. d4) (2... d6 {Philidor's Defence.} 3. d4 exd4 (3... Nf6 4. Nc3 Nbd7
5. Bc4) 4. Nxd4 Nf6 5. Nc3) 3. Bc4 {The Italian Game.} (3. Bb5 {The Ruy Lopez.}
3... a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3) (3. d4 {The
Scotch Game.} 3... exd4 4. Nxd4 Nf6 5. Nxc6 bxc6 6. e5) 3... Bc5 (3... Nf6 {The
Two Knights Defence.} 4. d3 (4. Ng5 d5 5. exd5 Na5 6. Bb5+ c6) 4... Be7 5. O-O
O-O 6. Re1) 4. c3 Nf6 5. d3 d6 (5... a6 6. O-O d6 7. a4) 6. O-O a6 7. a4 O-O 8.
Re1 *
`

const BLACK_CARO = `[Event "Sample Caro-Kann: Advance"]
[Site "?"]
[Result "*"]
[Orientation "black"]

{The Advance Variation.} 1. e4 c6 2. d4 d5 3. e5 Bf5 4. Nf3 (4. Nc3 e6 5. g4
Bg6 6. Nge2 c5) (4. h4 h5 5. c4 e6 6. Nc3 Ne7) 4... e6 5. Be2 c5 {Striking at
the centre straight away.} (5... Nd7 6. O-O Ne7) 6. Be3 Nd7 *

[Event "Sample Caro-Kann: Classical"]
[Site "?"]
[Result "*"]
[Orientation "black"]

1. e4 c6 2. d4 d5 3. Nc3 (3. Nd2 dxe4 4. Nxe4 Bf5) 3... dxe4 4. Nxe4 Bf5 (4...
Nd7 {The Karpov Variation.} 5. Ng5 Ngf6 6. Bd3 e6 7. N1f3 Bd6) 5. Ng3 Bg6 6. h4
h6 7. Nf3 Nd7 8. h5 Bh7 9. Bd3 Bxd3 10. Qxd3 e6 *

[Event "Sample Caro-Kann: Exchange and Panov"]
[Site "?"]
[Result "*"]
[Orientation "black"]

1. e4 c6 2. d4 d5 3. exd5 cxd5 4. Bd3 (4. c4 {The Panov Attack.} 4... Nf6 5.
Nc3 e6 (5... Nc6 6. Nf3 Bg4) 6. Nf3 Be7) 4... Nc6 5. c3 Nf6 6. Bf4 Bg4 7. Qb3
Qd7 *

[Event "Sample Caro-Kann: Two Knights"]
[Site "?"]
[Result "*"]
[Orientation "black"]

1. e4 c6 2. Nc3 d5 3. Nf3 Bg4 (3... dxe4 4. Nxe4 Nf6) 4. h3 Bxf3 5. Qxf3 e6 6.
d4 Nf6 7. Bd3 dxe4 8. Nxe4 Qxd4 9. c3 Qd8 *
`

export interface Sample {
  id: string
  label: string
  fileName: string
  pgn: string
}

export const SAMPLES: Sample[] = [
  { id: 'white-e4', label: '1.e4', fileName: 'sample-1e4-white.pgn', pgn: WHITE_E4 },
  { id: 'black-caro', label: 'Caro-Kann', fileName: 'sample-caro-kann-black.pgn', pgn: BLACK_CARO },
]

export const SAMPLE_PGN = WHITE_E4 + '\n' + BLACK_CARO
