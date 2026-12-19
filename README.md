# OpenMoves

Study and practice your opening repertoire one decision at a time. Trim it to the variations you want to learn.

[OpenMoves](https://openmoves.github.io/) · [Source on GitHub](https://github.com/OpenMoves/openmoves.github.io)

OpenMoves runs entirely in your browser and needs no account. Save several repertoires for
White and Black. Each has its own settings, progress and link.

## Tools

- **Study** teaches your moves and brings each one back for review. **Learn** asks the moves due
  first, then new ones, and a missed move again until you get it right. New moves come **Line by
  line** (a line to its end, then from memory, then the next), **Most common** (the same, but the
  lines you meet most in your games first) or **Move by move** (an answer to every reply, then one
  move deeper). A move you remember comes back after 1, 3, 7, 14, 30, 90, then 180 days. The
  trainer plays the opponent's replies. **Moves** lists each chapter's variations and comments,
  without the moves you are still to be asked. Once you have answered you can play on from
  the position, or try moves of your own.
  Where you have several moves prepared, **Reduce other moves** chooses which to keep without
  leaving the question.
  **Your games** uses the same games as Review mistakes: a new move you played in at
  least 70% of your last 10 encounters with the position, and at least twice, counts as
  learned and comes back in about a month. Encounters where you played a move from another
  repertoire are left out.
  Switch Study from **Learn** to **Practice** for **Random positions** from the same selection, or
  **Random lines**: whole lines until your first mistake. Practice is unscored and never changes
  Study progress.
- **Review mistakes** compares your Lichess or Chess.com games, and any PGN files you upload,
  with your current repertoire, in your latest encounters with each position (default 10).
  An uploaded PGN stays in this browser as its own card: check it to include its games, or
  delete it. **Learn** shows each position with your moves, and **Quiz** asks for your move.
  Loading gets an account's whole history, and the dates only choose which games count. Each visit
  gets the new games by itself, and goes on with a load that was cut off.
  - **My deviations** ranks positions by how often you left your prep.
  - **Opponent deviations** ranks positions where you made a mistake after an opponent left your
    prep. Stockfish checks your next moves (1–10, default 2) and flags a mistake when a move
    loses more than a pawn or misses or allows a forced mate.
  - **Add a response to your repertoire** appends a new chapter after you confirm.
- **Reduce** walks through every branch point, by depth or line by line. Play the moves you want
  to keep on the board, or use the switches beside them: the first move you play turns the others
  off, and each one after it is kept too. Kept moves get a green arrow. The others are blue, and
  the better Stockfish scores a move, the darker its arrow. **Similar positions** reminds you
  what you play in near-identical positions. **Max depth** ends every line after a move number. Transpositions are handled by position, not move
  order.
  **Add to my repertoire** saves the result to Study (**Save to my repertoire** once it's there), and **Download PGN** exports it.

Every board has an **Evaluation** switch. It shows Stockfish's score, its best lines and an
evaluation bar, and in Reduce a score for each move. It starts on in Reduce and off everywhere
else. **Depth** sets how deep Stockfish searches, on every board: 14, 18, 22 or unlimited.

## Add a repertoire

Choose White or Black in Study or Reduce, then **+ Add repertoire**. You can:

- import a public Lichess opening from the built-in list, searched by name, moves or author;
- paste a Lichess study link (whole study or one chapter);
- upload, paste or drop a PGN;
- try a sample.

Reduce lists your Study repertoires too. Its changes to one stay in Reduce, marked (Unsaved), until
you save them to Study. Repertoires that are only in Reduce are marked (Not in Study). A partial import shows where an invalid move stopped it, and **Replace** imports a corrected copy. OpenMoves downloads Lichess studies
through the [study export API](https://lichess.org/api#tag/Studies/operation/studyAllChaptersPgn).
It never sends your PGNs or progress anywhere.

## Keyboard

| Key | Action |
| --- | --- |
| `←` `→` | One move back or forward in the line on the board |
| `↑` `↓`, `Home` `End` | Start or end of that line |
| Space, Enter, `N` | The green button: Next position, Try again after a mistake, Save, Practice |
| `P` | Previous position (Reduce, Review) |
| `H` / `R` | Hint / replay (Study) |
| `1`–`9`, `Shift`+`1`–`9`, `A` | Toggle a move, keep only it, keep all (Reduce) |
| `Shift`+`N`, `U` or `Ctrl/⌘+Z` | Next unreviewed, undo (Reduce) |

## Saved data

Everything is saved in this browser's IndexedDB, separately for each site address and browser
profile. **Your data** (beside the tools) can:

- **Create backup**: download everything as one JSON file;
- **Restore backup**: replace everything with a backup;
- **Delete all data**.

Open tabs never save over each other's changes, a restore or a delete. Moving from OpenUp or
to a new domain? Create a backup on the old address and restore it on the new one. If
storage is unavailable, a **Temporary session** warning appears: back up before closing the
tab.

## Development

Requires Node 24 or newer.

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # Vitest unit tests
npm run build      # type-check, then build the static site into dist/
npm run preview    # serve dist/ locally
```

On the dev server, `/tests/*.html` pages run browser checks with synthetic data, for example
`/tests/browser.html`. `npm run dev` and `npm run build` copy the Stockfish files into
`public/engine/` (git-ignored).

## Hosting

`npm run build` makes a static site in `dist/`. It needs no server rewrites, and works at a
domain root or under a subpath, because it uses a relative base (`./`) and hash routes.

- **GitHub Pages:** the [workflow](.github/workflows/deploy.yml) tests, builds and publishes
  on each push to `main`. This needs **Settings → Pages → Source: GitHub Actions**. The site
  is `https://openmoves.github.io/`.
- **Custom domain:** add a DNS `CNAME` record pointing to `openmoves.github.io`. Enter it
  under **Settings → Pages → Custom domain**, then enable **Enforce HTTPS**.
- **Elsewhere:** build with `npm run build` and serve `dist/`.

## Credits

- [Chessground](https://github.com/lichess-org/chessground) by the Lichess team (GPL). The
  combined work must be distributed under the GPL, with source access for site users.
- [Stockfish](https://github.com/official-stockfish/Stockfish) via
  [stockfish.js](https://github.com/nmrugg/stockfish.js)
  ([GPL-3.0](https://www.gnu.org/licenses/gpl-3.0.html)). The engine is served unmodified
  with `engine/COPYING.txt` and source links in the footer. It runs in a Web Worker and talks
  to OpenMoves over UCI.
- Pieces by Colin M.L. Burnett ([Cburnett](https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces/Standard)),
  [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/), as packaged in
  Chessground.
- Move validation by [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause).
- The **Standard** and **Soft** sounds are original, synthesized and informed by
  [chess-sounds-gen](https://github.com/chessvault-app/chess-sounds-gen)'s measurements. To
  regenerate them, run `node scripts/render-board-sounds.mjs`.

Keep these licenses, attributions and source links when you publish the site.
