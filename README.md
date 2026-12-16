# OpenUp

Practice your opening repertoire one decision at a time. Trim it to the variations you want to learn.

**Live:** https://smanahian.github.io/OpenUp/

OpenUp opens in **Practice**. It mixes positions from your PGN and schedules reviews for
each move you play. **Reduce** lets you switch off unwanted variations and download
a smaller PGN or send it straight to Practice.

Both tools let you save multiple repertoires for White and Black. Each repertoire has
its own settings, progress and link in this browser. OpenUp needs no account.

## Add a repertoire

In Practice, **Browse openings** lists selected public Lichess studies for White and
Black. Search by opening name, moves (e.g. `1.e4 c5`) or author. Click the author's name
to view the source on Lichess. **Import** adds a new repertoire for the side shown.
Select chapters and depth before you start practicing.

The list is searched locally. **Search all Lichess studies** opens a wider search on
Lichess in a new tab. Copy a study link back to OpenUp to import it.

Choose your side in Practice or Reduce. If you already have a file there, click
**+ Add repertoire**. Drop a PGN, paste text, try a sample or choose **Lichess study**.
Use **Rename** to give the new entry a name you’ll recognize.

For Lichess, paste a public study link or its eight-character ID. A chapter link imports
the whole study by default. Select **Only this chapter** to import just the linked chapter.
OpenUp downloads a copy through the [Lichess study export API](https://lichess.org/api#tag/Studies/operation/studyAllChaptersPgn).
Edits on Lichess won’t change that copy automatically. Use **Replace** to import an update.
For a private study, upload the exported PGN if you have access to it. OpenUp never sends
your PGN files or practice history to Lichess.

## Practice

1. Open any repertoire, including a PGN with several moves for your side in one position.
   To use a saved reduction, select the repertoire and choose **Use reduced copy**.
2. Pick chapters and a training depth. You can also start on a specific decision from
   **Browse moves**. Turn off **Show new moves** to try new positions from memory.
3. By default, play your side from the start to reach each new move. The trainer plays the
   opponent's replies. Once you reach the new move, play it to finish the exercise.
   The trainer then picks another question from across your repertoire.
4. For reviews, playback normally starts before the last two positions where the opponent
   had a choice. If the last answer leads into this review, play continues from there.
   **Replay** always shows the whole line. **Skip replay** jumps to your turn.

### Practice settings

Change settings before or during a session. Each repertoire remembers its own choices.

- **Max depth** and **Chapters** limit the positions you practice. Hidden moves keep
  their progress. **Playback speed** adjusts both replies and replays from 0.5× to 2×.
- **New moves & hints** lets you play the lead-in, watch it or jump to the position.
  Choose when to reveal an answer after a mistake. **Automatic** shows it after one
  mistake on a new move and two on a review or warm-up.
- **Review settings** offers the same three ways to reach a position, plus replays
  from the last one or two opponent branches. Changes to the starting point take
  effect on the next question. Choose how long to pause when the opponent changes
  replies, or turn the pause off.
- **Practice positions I mix up** pairs a missed move with a familiar position where
  your answer would have worked. By default, both answers must be legal on both
  boards. **Include move-order comparisons** also allows pairs where one answer
  has already been played in the other line. Choose a limit of 2, 4 or 6 differing
  squares. After both answers, compare the boards and press **Next** when you're ready.
- **Review schedule** sets separate gaps of 0–10 questions for misses and shown moves.
  You can halve or double future review intervals. Existing due dates stay the same.
- **Board & sound** controls coordinates, legal destinations, last-move highlights,
  volume and the **Standard** or **Soft** sounds. **Preview** plays a move and a capture.
- **Timing** sets the delay before the next question. Turn off **Advance automatically**
  to read PGN comments at your own pace.
- **Defaults** saves your choices for new repertoires. You can also apply those choices
  or restore the original settings for the open repertoire. Both keep the current
  chapter selection and progress.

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
- By default, a hint or mistake resets the move for review after two other questions. A new move
  shown by the trainer comes back after three. If needed, the trainer mixes in weak
  moves you know or shortens the gap for a small repertoire.
- At standard frequency, successful recall extends the interval to 4 hours, 1 day, 3 days, 1 week,
  2 weeks, 30 days, 90 days and finally 180 days. Practicing early leaves the due date
  unchanged. **Extra practice** prioritizes weaker moves.

| Control | Action |
| --- | --- |
| Drag or click | Move a piece. You can also drop the king on its rook to castle. |
| Right-click or right-drag | Draw a circle or arrow. |
| `H` | Highlight the piece, then show the move. |
| `R` | Replay the moves leading to this position or stop replay. |
| `Enter` or `→` | Advance after a correct move. |
| Speaker | Mute or enable board sounds. |

## Reduce

1. **Add a repertoire** for White or Black. OpenUp accepts a game with variations or a study
   with many chapters. If the orientation or the move choices suggest the other side, OpenUp
   asks which side you want to play.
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
     there. Hover a reminder to see that position. The **≈ Same move** badge marks
     matching moves. Choose **Only this** to keep just that move. The end-of-review summary lists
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
   Practice with **Practice these lines**. When you send the same
   repertoire again, you can update its latest practice copy or start a new one.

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

OpenUp saves each repertoire in this browser’s IndexedDB. **Remove** deletes only that
entry and its progress. Replacing a file with different content in Reduce starts its review
over. In Practice, moves that are in both files keep their progress.

Browser storage belongs to one web address and one browser. **Create backup** in the footer downloads all repertoires, progress and preferences as one JSON file. **Restore backup** replaces the current library with the saved one. Earlier backups and links
to the original White and Black files still work.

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
  lichess.ts            study links and PGN downloads
  router.ts             pages in the URL hash (#/practice/white/<id>, #/reduce/black/<id>)
  storage/keys.ts       repertoire IDs, storage keys and legacy key handling
  storage/kv.ts         small key-value store on IndexedDB (in memory if unavailable)
  storage/slots.ts      repertoire library, progress, settings, migration from older versions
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
  pages/                start pages, opening and managing repertoires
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
  No code changes are needed. Saved data stays with the old address, so use **Create backup**
  there and **Restore backup** on the new one.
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
