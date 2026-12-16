# OpenUp

Practice your opening repertoire one decision at a time. Trim it to the variations you want to learn.

**Live:** https://smanahian.github.io/OpenUp/

OpenUp opens in **Practice**. It mixes positions from your PGN and schedules reviews for
each move you play. **Reduce** lets you switch off unwanted variations and download
a smaller PGN or send it straight to Practice.

Each tool keeps a **White** and a **Black** repertoire, remembered separately in your browser.
There is no login and no server. Files never leave your device.

## Practice

1. Add a PGN for White or Black, try a sample, or use the reduced repertoire for that side.
2. Pick chapters and a training depth. You can also start on a specific decision from
   **Browse moves**. Turn off **Show me a new move** to try new positions from memory.
3. For a new move, play your side from the starting position. The trainer plays the
   opponent's replies. Once you reach the new move, play it to finish the exercise.
   The trainer then picks another question from across your repertoire.
4. For reviews, the trainer plays the moves leading to your turn. If your last move
   leads into the review, play continues from there. Use **Skip replay** to jump to
   your turn or **Replay** to watch the moves you've already played.
5. Adjust **Playback speed** from 0.5× to 2× for both replies and replays.
   Under **Board sound**, choose **Standard** or **Soft**. **Preview** plays
   a move followed by a capture. Each side remembers its own settings.
   Turn off automatic advancement to pause after each result and read the PGN comments.
6. Change **Training depth** at any time. It limits the move number for your side.
   **All moves** brings the deeper positions back with their progress intact.

### How the trainer chooses a position

- Each distinct position and response has one review schedule, even when several
  variations reach it. If your PGN contains several responses in the same position,
  another book response gets a reminder without a penalty.
- Due moves come first. New moves start near the opening and alternate between
  variations at the same depth when possible. A new continuation follows a move
  you've already seen.
- Rehearsing earlier moves leaves their review dates unchanged. A hint or mistake
  while getting to a new move schedules a review of the specific move you missed.
  The session tally counts only the selected question.
- A hint or mistake resets the move for review after two other questions. A new move
  shown by the trainer comes back after three. If needed, the trainer mixes in weak
  moves you know or shortens the gap for a small repertoire.
- Successful recall when due extends the interval to 4 hours, 1 day, 3 days, 1 week,
  2 weeks, 30 days, 90 days and finally 180 days. Practicing early leaves the due date
  unchanged. **Keep practicing** prioritizes weaker moves.

| Control | Action |
| --- | --- |
| Drag or click | Move a piece. You can also drop the king on its rook to castle. |
| Right-click or right-drag | Draw a circle or arrow. |
| `H` | Highlight the piece, then show the move. |
| `R` | Replay the moves leading to this position or stop replay. |
| `Enter` or `→` | Advance after a correct move. |
| Speaker | Mute or enable board sounds. |

## Reduce

1. **Add a PGN** to the White or the Black slot: drop a file, paste text, or try a sample.
   Both kinds of file work: one game with variations (ChessBase, books) and a study with
   many chapters (Lichess). If a file looks like the other side's repertoire (a Lichess
   `Orientation` tag, or the choices are mostly the other side's), OpenUp asks which slot it
   belongs in.
2. **Walk through the branch points.** The board is shown from your side. Each branch point
   is marked **Your move** (you choose your repertoire move) or **Opponent's move** (you
   choose which replies to prepare for). The default order is **by depth**: every move-1
   choice first, then every move-2 choice, and so on (you can switch to line by line). Each
   candidate move shows how many lines and further branch points it holds, how deep it goes,
   its main continuation, its comments and which chapters it comes from. Hover a move to see
   it on the board.
   - **Similar positions.** At your own moves, OpenUp reminds you what you play in positions
     that look like this one, so you don't pick different moves in near-identical positions.
     A position counts if at most 4 squares differ, it is in another line (positions earlier
     or later on any route into this one are left out), and you have settled on one move
     there. Hover a reminder to see that position. Matching candidates get a "≈ Matches
     similar" badge, and one click keeps the same move here. The end-of-review summary lists
     any near-identical positions where your moves still differ.
3. **See Stockfish's score for every candidate.** Scores are from White's side (`+0.30`
   means White is better; `#3` is mate in 3). Once the analysis finishes, each move is
   graded against the best move in the position: green is best, amber is noticeably worse,
   red is much worse. If Stockfish's favourite move isn't in your file, it says so and draws
   it as a dotted blue arrow. The branch point on screen is analysed first and the next
   three in the background, so **Next** usually shows scores straight away. Depth 14, 18
   (the default) or 22, and an on/off switch, are in the Stockfish bar.
4. **Keep the result.** Download the reduced PGN (chapters kept as separate games or merged
   into one, with or without comments and annotation symbols), or send it straight to
   Practice with **Practice it** / **Practice these lines**.

Switching a move off removes everything after it. Branch points inside a removed line
disappear from the walkthrough, and they come back if you switch the move on again.

**Transpositions are handled by position, not by move order.** If two move orders reach
the same position (say 3.Nc3 … 5.Nf3 and 3.Nf3 … 5.Nc3 in the Slav), it is one branch point,
and your decision there applies to both. A position that any kept line reaches keeps its
whole continuation. If you keep only 3.Nf3, every main-line position your 3.Nf3 lines
transpose into stays in the walkthrough, and the download writes those moves after your
3.Nf3 line, even though the file had them under 3.Nc3. A continuation that is still written
under another kept line is not duplicated.

| Key | Action |
| --- | --- |
| `←` `→` | previous / next branch point |
| `1`–`9` | switch a candidate move on or off |
| `Shift` + `1`–`9` | keep only that move |
| `A` | keep all moves here |
| `N` | next branch point you haven't reviewed |
| `U` or `Ctrl/⌘+Z` | undo |

## Saved data

Everything is stored in your browser (IndexedDB), per side and per tool, until you remove
it with **Remove** on its slot. Replacing a file in Reduce starts its review over; in
Practice, moves that are in both files keep their progress.

Browser storage belongs to one web address and one browser. **Back up your data** (in the
footer) downloads everything as one JSON file, and **Restore a backup** loads it back:
use it to move to another browser, or when the site moves to a new address. The single
review that versions before the White/Black slots kept in localStorage is moved into the
slot of its side automatically.

## Development

Use Node 24 or newer for Chessground.

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # parser, writer, repertoire, practice, storage and engine-protocol tests (Vitest)
npm run build      # type-check, then build the static site into dist/
npm run preview    # serve dist/ locally
```

```
src/
  pgn/parse.ts          tokenizer + parser (move tree with variations, comments, NAGs)
  pgn/write.ts          PGN writer (80-column export format)
  repertoire.ts         merged review tree, positions, branch points, stats, chapter survival
  export.ts             builds the downloadable PGN (separate chapters or merged)
  doc.ts                parse cache, file checks, whose repertoire a file looks like
  router.ts             pages in the URL hash (#/reduce/white, #/practice/black)
  storage/kv.ts         small key-value store on IndexedDB (in memory if unavailable)
  storage/slots.ts      the White/Black slots of both tools, migration from older versions
  storage/backup.ts     backup and restore of everything saved
  practice/lines.ts     routes through selected chapters, including transpositions
  practice/deck.ts      unique move exercises and depth filtering
  practice/playback.ts  turns for new moves, review playback and timing
  practice/srs.ts       spaced repetition and choosing the next position
  practice/sound.ts     playback and caching of board sounds
  practice/*.tsx        overview, move browser, training controls and trainer
  board/TrainingBoard.tsx  Chessground integration and promotion picker
  engine/uci.ts         UCI conversation with Stockfish in a Web Worker
  engine/analysis.ts    what to analyse and when, results cache, React hook
  engine/score.ts       score formatting and move grading
  pages/                start pages, opening and filling slots
  ui/                   board, review screen, dialogs and other components
scripts/copy-engine.mjs  copies the engine from node_modules to public/engine/
scripts/render-board-sounds.mjs  generates the local move and capture clips
tests/
```

`npm run dev` and `npm run build` first copy the engine files into `public/engine/`
(git-ignored), named after the installed `stockfish` package version.

## Hosting

`npm run build` produces a fully static site in `dist/`. Asset paths are relative and the
pages live in the URL hash, so the same build works at a domain root, under a sub-path, or
from a folder, and no server rewrites are needed.

- **GitHub Pages:** push to `main`. The included workflow (`.github/workflows/deploy.yml`)
  tests, builds and publishes the site. One-time setup: **Settings → Pages → Build and
  deployment → Source: GitHub Actions**. The site appears at `https://<user>.github.io/<repo>/`.
- **Moving to your own domain** (for example `openup.example.com`): add a DNS `CNAME`
  record for `openup` pointing to `<user>.github.io`, then enter the domain under
  **Settings → Pages → Custom domain** and turn on **Enforce HTTPS** once it is offered.
  No code changes are needed. Saved data stays with the old address, so use **Back up your
  data** there and **Restore a backup** on the new one.
- **Netlify / Vercel / Cloudflare Pages:** import the repository. The build command is
  `npm run build` and the output directory is `dist`.
- **Anywhere else:** upload the contents of `dist/`.

## Credits

- The trainer uses [Chessground](https://github.com/lichess-org/chessground) by the
  Lichess team with the project's existing piece set.
  Before publishing, review [Chessground's GPL distribution terms](https://github.com/lichess-org/chessground#license).
  The library requires GPL distribution of the combined work and source access for site users.
- **Standard** and **Soft** are original, synthesized wooden impacts. The timing and
  tonal balance were informed by the acoustic measurements published by
  [chess-sounds-gen](https://github.com/chessvault-app/chess-sounds-gen).
  Run `node scripts/render-board-sounds.mjs` to regenerate the WAV files without any samples.
- Move validation by [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause).
- Analysis by [Stockfish](https://github.com/official-stockfish/Stockfish) via
  [stockfish.js](https://github.com/nmrugg/stockfish.js), licensed
  [GPL-3.0](https://www.gnu.org/licenses/gpl-3.0.html). The site serves the engine files
  unmodified, together with their license (`engine/COPYING.txt`) and links to the source
  code in the footer. OpenUp only exchanges UCI text messages with the engine running in a
  separate Web Worker. Keep the license file and links if you publish the site.
- Chess pieces by Colin M.L. Burnett ([Cburnett](https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces/Standard)),
  licensed [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/), as packaged in
  [cm-chessboard](https://github.com/shaack/cm-chessboard). Keep this attribution (it is also
  in the site footer) if you publish the site.
