# OpenMoves

Study and practice your opening repertoire one decision at a time. Trim it to the variations you want to learn.

[OpenMoves](https://openmoves.github.io/) · [Source on GitHub](https://github.com/OpenMoves/openmoves.github.io)

OpenMoves opens in **Study**. It mixes positions from your PGN and schedules reviews for
each move you play. **Practice** quizzes you on random positions from the same selection
without changing that schedule. **Review mistakes** shows where your games departed from your
current repertoire. **Reduce** lets you switch off variations and download a smaller
PGN or send it straight to Study.

Study and Reduce let you save multiple repertoires for White and Black. Each repertoire has
its own settings, progress and link in this browser. OpenMoves needs no account.

## Next shortcuts

Press **→**, **↓**, **Space** or **Enter** (Return) to activate the enabled
**Next** button in Study, Practice, Review mistakes, Explore lines or Reduce. In a
paired review the first press opens the comparison and the next continues.
In game review, Next changes the position even while you explore a reply.
The ranked list keeps its arrow keys, Home and End. Space and Enter still
activate focused controls, and typing in a move field keeps its normal keys.
Move focus out of the field to use the shortcuts.

## Add a repertoire

Choose White or Black in Study or Reduce. To add another repertoire on that side, click
**+ Add repertoire**. Scroll the list of public Lichess openings for that side or search by name,
moves (e.g. `1.e4 c5`) or author. In Study, **Browse openings** searches both sides.
Click the author’s name to view the source on Lichess. **Import** adds a new repertoire
for the side shown in the current tool.

The list is searched locally. **Search Lichess** opens a wider search in a new tab.
Copy a study link back to OpenMoves to import it.

You can also **Upload PGN**, use a **Lichess link**, **Paste PGN**, drop a file on the
side you want or try a sample.
For pasted PGNs, enter a name or let OpenMoves use the PGN headers or first moves.
If an invalid move cuts a line short, **Partial PGN import** shows where it stopped.
You can study the valid moves or use **Replace** to import a corrected copy.

For Lichess, paste a public study link or its eight-character ID. A chapter link imports
the whole study by default. Select **Only this chapter** to import just the linked chapter.
OpenMoves downloads a copy through the [Lichess study export API](https://lichess.org/api#tag/Studies/operation/studyAllChaptersPgn).
Edits on Lichess won’t change that copy automatically. Use **Replace** to import an update.
For a private study, upload the exported PGN if you have access to it. OpenMoves never sends
your PGN files or Study progress to Lichess.

## Study

1. Open any repertoire, including a PGN with several moves for your side in one position.
   To use a saved reduction, select the repertoire and choose **Use reduced copy**.
2. Pick chapters and a training depth. **Review** covers up to 10 due moves once each.
   **Review complete** lets you finish or choose another round.
   **Learn** continues through the new moves in your selection, with one retry for
   each shown or missed move. When the drill runs out of moves, you return to setup.
   **End session** stops early. To switch tools, use the tabs above the board.
   OpenMoves waits for your answers to save before you leave. **Keep studying**
   returns to the current position. Leaving ends the session.
3. By default, play your side from the start to reach each new move. The trainer plays the
   opponent's replies. Once you reach the new move, play it to finish the exercise.
   The trainer then picks another question from across your repertoire.
4. For reviews, playback normally starts before the last two positions where the opponent
   had a choice. If the last answer leads into this review, play continues from there.
   **Replay** always shows the whole line. **Skip replay** jumps to your turn.

For a single question, open **Browse moves** and select a move. Choose **Direct** to jump
to the position or **Warm-up** to play your earlier moves first. **Use settings** follows
your saved preferences. These shortcuts leave your preferences unchanged.

**Explore lines** shows both sides of a chapter. Use the arrow keys to step through
the moves, select a variation, or jump to the next PGN comment. **View** beside a
move opens its source line. During Study, the trainer shows chapter names and
source notes after you answer.

## Practice

**Practice** is a random quiz on a Study repertoire. Choose **Practice** on its card or on the
Study overview. It uses the max depth and chapters selected in Study and asks each position
where you have a move once per round, in random order. The moves that led there are shown
under the board. The prepared move stays hidden until you play or choose **Show answer**.

- Play on the board or type a move and press Enter. Any enabled move in your repertoire for
  that position counts, including moves from chapters outside the selection.
- A wrong move shows **Incorrect**. Choose **Try again** to keep looking, **Show answer** to
  see the prepared move with an arrow, or **Next** to move on.
- The tally counts your first try at each position. When a round ends, retry the positions
  you missed or start a new round in a different order.
- Practice is unscored and never changes Study progress or review dates. Study's
  **Advance automatically**, board and sound settings apply.
- While Practice is open, its own **Practice** tab next to **Study** is highlighted.
  **End practice** returns to the Study overview, and browser Back to the page you opened
  Practice from. Reloading starts a new round.

## Review mistakes

To review opening deviations, pick White or Black and check the
repertoires you want to use. At each position, a move in **any** selected
repertoire counts as prepared, including moves reached by transposition.
**Review deviations** on a Study card or inside Study starts with just
that repertoire selected.

Enter a public username for Lichess, Chess.com or both. Select **Load all games**
for each account. OpenMoves keeps separate local copies by site and username.
Check one or both sites to include their games. Expand the dates on each site
to set its own UTC window. Both endpoints include the whole selected minute.
Drag either handle or use arrow keys to change the dates.

You can review positions while games load. Lichess games arrive in a stream and
Chess.com returns one month at a time. Counts and ranks can change during a load.
An interrupted first load can leave unsaved partial results in this tab. If an
update fails or is cancelled, the previous saved games stay available.

Changing sides, sources, windows, repertoires or comparison mode runs the
comparison again using saved games. Neither mode has a 500-game cutoff here.
**Last few encounters** combines encounters across the selected sites. Switch to
**First departure** for one result per game. Both compare with your prep today.
OpenMoves cannot tell what you had prepared in the past and does no engine evaluation.

- **Learn** shows your game moves and prepared replies. Select a move to explore its line.
- **Quiz** hides the moves. Play on the board or type your move. Any enabled
  repertoire reply counts. A miss shows the prepared replies and lets you
  retry. A correct answer advances after three seconds. On the last position
  you can restart or switch to Learn. Quiz is unscored and never changes your
  review schedule.

Select the skipped count for details. Switch to Learn to change filters during a quiz.

#### Update games

Reopening **Review mistakes** and changing filters use only local data. Select **Load all games**
or **Update games** for each account. A capped search, a missing color or an older
save with unverified coverage can require a one-time download of older games.
The comparison uses the selected window. Full-history windows expand automatically.

- Lichess updates overlap the last scan and deduplicate by game ID. For games
  still in progress, OpenMoves remembers only the IDs and sides. It checks them
  again on update, even if they started long ago. Unresolved games are flagged
  and excluded from comparisons.
- Chess.com updates check the index, new months, the latest saved month and
  recently closed months that may still be cached. Games use their end times.
- Cancelled or failed updates keep the previous save. If an older game was
  published late or corrected, **Manage saved games → Recheck all history**
  requests all public games again. The provider may still omit unavailable games.

Clearing a username leaves its cache on this device. To delete that account’s
games, use **Manage saved games**. Backups made in **Your data** include saved
games and usernames. Pasted and uploaded game PGNs stay in the current tab.

#### PGN or custom search

Choose **PGN or custom search** to check a PGN or search one provider directly
against the selected repertoires. **Open saved games** uses the matching local copy.
Under **Manage saved games**, **Reload from scratch** can pick up older corrections
or late finishes such as long correspondence games. A custom date search is saved
separately for each side and replaces only the previous search for that side.

#### First departure

For a custom date search, choose a site, enter a username and select **Find dates**.
The browser finds the first and last public games across both colors and all
variants. Edit **From** or **To**, or drag either handle. The dates are inclusive.
With a handle focused, use the arrow keys for one day at a time or **Home** and
**End** to reach its limits. If dates are unavailable, retry or enter them manually.

The custom **Load games** search checks up to 500 finished standard games on your repertoire's
side, newest first. A different move order may rejoin the repertoire. The
checker continues from that shared position. Each game contributes at most
one departure to the ranking. **All checked games** also lists opponent replies,
line endings and matches.

#### Last few encounters

Open **Advanced settings → Encounters per position** in the filters to choose
how many recent turns to check (1–20, default 5). This browser remembers your
choice. Changing it recalculates saved results locally. You can also adjust it
on a PGN result, or set it before starting a custom public scan.

In **Review mistakes**, this uses each site's selected date window. A custom public scan uses
the entire available history on that side. Neither has a 500-game cutoff.

An encounter is a turn you actually played where your repertoire has at least
one move. Both prepared moves and departures count, including repeat visits in
one game and positions reached by transposition. Each position uses the number
of turns you selected, or all available turns if there are fewer. A position
appears when at least one of those turns departed from your current prep.
With the default of five, five newer prepared turns clear it. A rare position
can still show games from years ago.

Positions are ranked by the number of departures in those encounters. The
ranking shows the last departure date. Select a position for the dates, moves,
and individual encounters in reverse chronological order.

#### Opponent deviations

**Opponent deviations** in **Review mistakes** lists games where your opponent left
your selected repertoires at a position where you still had a reply prepared. It works
with your saved Lichess and Chess.com games, a **custom search** (date range, up to 500
games, like **First departure**) and a pasted or uploaded **PGN**. Your opponent's move
itself is never judged. A different move order into a prepared position is a
transposition, not a deviation. Once you leave your repertoire yourself, nothing later
in that game counts; such games, and games where your prepared line had already ended,
are counted separately under **How this is counted**.

A game can have more than one deviation, for example when it returns to your
repertoire and your opponent leaves it again, but a position counts once per game.
Games are grouped by the position after your opponent's move, so the same position
reached by different move orders is one entry. Each entry shows how many games reached
it, the move orders, your replies and every source game. Games with a recognized
Lichess or Chess.com id (saved games, custom searches, or a PGN `Site`/`Link` header)
link to the game; the link is rebuilt from the id, never copied from the file.

**Mistake check → Your moves after the deviation** sets how many of your own moves
(not your opponent's) are checked: 1–10, default 3. The check runs through the whole
window, including moves played after the game returns to your repertoire, until the
window is full or the game ends. If your opponent deviates again within the window,
your later moves belong to the newer deviation, so no move is counted twice.

Stockfish scores each of your moves against its best move in the same position, from
your side, at the depth you choose. A move that scores more than one pawn (100
centipawns) worse is a mistake, comparing full scores with no cap, so +12 to +10 is a
two-pawn loss. A forced mate is never given a pawn value: mate for you ranks above any
score and mate against you below any score. Missing a forced mate or allowing one is a
mistake, shown without a pawn loss; a slower mate, or being mated anyway, is not. A move
counts only after both searches for its position finish at the chosen depth; until then
it shows **Not scored**.

The position on screen is scored automatically while Stockfish is on. **Score all**
scores up to 40 more positions at a time and can be stopped. **Turn off Stockfish**
stops all analysis; it is the same setting as in Reduce. On a phone, and on a tablet
with the filter column, the board comes first, followed by the summary, the position's
games and the list of positions; on wider screens the summary and the position's games
sit beside the board.

**Add a response to your repertoire** adds one of your replies, Stockfish's move or a
move you type after your opponent's move, to a repertoire you choose. Nothing changes
until you confirm. OpenMoves appends a new chapter named "Added in Review · …" with
the route to that position; existing chapters, progress, settings and the file name
stay as they are. If Study uses selected chapters, the new chapter is added to them.
For a reduced copy, the move is also added to its full source with your Reduce switches
kept. A response already in the repertoire is reported instead of added again, and a
line through a position you switched off in Reduce is left to Reduce. The write checks,
in the same database transaction, that the repertoire, its settings and Reduce data are
exactly as they were when you confirmed: if another tab saved any of them in the
meantime, or restored or deleted data, nothing is written and you can try again. The
games on screen are then compared again with the changed repertoire: saved games, a
custom search (from the moves already downloaded, without downloading again) and a PGN
(kept in the tab). The player you chose and your place in the list stay; when the
position you were on no longer has a deviation, the next one in the list takes its place.

Every other change to a repertoire is guarded the same way against another open tab:
Study settings and chapter choices, Reduce switches, renaming, removing, replacing a
file and updating a Study copy from Reduce. Each is written over what is stored at that
moment, keeping changes the other tab saved (its chapters, switches, settings or added
responses), or refused with a message when that isn't possible, for example a chapter
choice for a file that changed in the meantime. Updating a Study copy from Reduce names
any responses added in Review that the update would remove, and suggests a new copy
instead. A tab of an older OpenMoves version that is still open stops saving after this
version changes a repertoire, its progress, the defaults for new repertoires or saved
games, and asks to be reloaded, instead of saving over it.

Study progress is shared the same way. Each tab saves only the answers given in it, on
top of what is stored, so answers from two tabs are both kept. **Reset progress** clears
the answers saved until then from every tab, including answers another tab gave before
the reset and saves later; answers given after it count. A tab with Study open then
says that progress was reset in another tab. **Save for new repertoires** asks before
replacing defaults that another tab saved after the page opened. A load or update of
saved games that finds the same games saved by another tab in the meantime saves nothing
and says so; the account card then shows the newer saved games, and **Update games**
saves both. **Remove saved games** still removes whatever is saved.

#### Public games and PGNs

- [Lichess](https://lichess.org/api#tag/Games/operation/apiGamesUser) uses UTC
  **start** times. Date lookup requests only the oldest and newest finished
  games without moves. Custom scans stream games for the selected color.
- [Chess.com](https://www.chess.com/news/view/published-data-api) uses UTC
  **end** times. Date lookup checks the first and last months, trying up to six
  archives if some are empty. The initial full scan reads every indexed month in turn.
  Recent games may take time to appear.

During a custom full scan, the browser keeps up to the selected number of
encounters per position, plus identifiers for duplicate checks. Tied game timestamps use
provider order, newest first. You can select positions and play while games load.
Counts and ranks change as games arrive. A position that drops out of the
ranking stays open for you to finish, marked unranked. Cancellation or a failed
request leaves completed comparisons marked partial. **Skipped games**
explains exclusions. Public game move text is limited to 256,000 characters.
Full Lichess exports skip individual records over 1,048,576 characters. Other
API responses have a 32 MiB limit each, including each Chess.com month.

**PGN** lets you paste or upload one game or a multi-game file. A single game opens directly for the
repertoire's side. For a history, choose your player name. OpenMoves matches full names
regardless of case and checks only games you played on that side. Games with neither
player named require separate confirmation. **Skipped games** lists the original game
numbers and reasons, including incomplete headers and invalid moves.

OpenMoves checks the played moves against the full repertoire, including chapters and
depths hidden from Study. It ignores analysis variations. Browser Back and
Forward keep the board and selection while the repertoire is open. After a
reload, reopen your saved public games or supply the PGN again.

For recent encounters, PGNs use UTCDate and UTCTime when available, otherwise
the game date and available time. For tied or incomplete times on one day,
choose the file order for that day. If dates are missing, specify the order of
the whole file. Unknown dates stay marked as unknown.

The board shows the position before your move. Blue arrows show the moves you
played and green arrows show prepared replies. Select a ranked position, use
**Prev** and **Next**, or use the arrow keys, Home or End. On phones, swipe the
ranking sideways. Select a prepared move to explore its source line. Opening a
matching game shows the actual move order and keeps that game selected until
you switch positions.

Public imports skip duplicate game IDs. PGNs with recognizable Lichess or Chess.com
game links in the Site or Link header also skip duplicates. Without a reliable
game ID each PGN entry counts separately.

Play directly on the board or type a move and press Enter. **Practice this
position** hides the answers and keeps the ranking available. Any prepared
move counts. After you play, choose a saved reply or play either side on the
board to follow the line. **Back one move** lets you try another branch.
**Play again** returns to the original position. OpenMoves waits while a line
has replies, when you play during loading or when inspecting a specific game.
Otherwise your Study timing settings apply. **Return to results**
or browser Back restores the details for your current selection. All moves
here are unscored and leave review dates unchanged.

### Study settings

Change settings on the overview or expand **Study settings** during a session.
Each repertoire remembers its own choices. **Reset progress** is under **Advanced settings**
on the overview.

- **Max depth** and **Chapters** limit the positions you study and practice. Hidden moves keep
  their progress. **Playback speed** adjusts both replies and replays from 0.5× to 2×.
- **Before a new move** and **Before a review** let you warm up, watch a replay or
  go directly to the position. Reviews can also replay the last one or two opponent
  branches. Changes apply to the next question.

Under **Advanced settings** you can adjust the following.

- **Hints** lets you turn off **Show new moves** to try them from memory. **Automatic**
  reveals the answer after one mistake on a new move and two on a review or warm-up.
- **Review settings** lets you adjust or disable the pause when an opponent changes replies.
- **Study positions I mix up** pairs a missed move with a familiar position where
  your answer would have worked. By default, both answers must be legal on both
  boards. **Include move-order comparisons** also allows pairs where one answer
  has already been played in the other line. Choose a limit of 2, 4 or 6 differing
  squares. If the other move is outside the round, you can still compare the boards
  after answering. Press **Next** when you're ready.
- **Review schedule** sets separate gaps of 0–10 questions for misses and shown moves during learning.
  You can halve or double future review intervals. Existing due dates stay the same.
- **Board & sound** controls coordinates, legal destinations, last-move highlights,
  volume and the **Standard** or **Soft** sounds. **Preview** plays a move and a capture.
- **Timing** waits for **Next** by default. Turn on **Advance automatically** for hands-free
  sessions. Automatic timing waits for Next on PGN notes. A chosen delay also applies
  to notes. Pressing Next manually cancels the pending advance.
- **Defaults** saves your choices for new repertoires. You can also apply those choices
  or restore the original settings for the open repertoire. Both keep the current
  chapter selection and progress.

### How the trainer chooses a position

- Each distinct position and response has one review schedule, even when several
  variations reach it. If your PGN contains several responses in the same position,
  another book response gets a reminder without a penalty.
- Reviews prioritize missed and demonstrated moves. New moves start near the opening and alternate between
  variations at the same depth when possible. A new continuation follows a move
  you've already seen.
- Rehearsing earlier moves leaves their review dates unchanged. A hint or mistake
  while getting to a new move schedules a review of the specific move you missed.
  The session tally counts target attempts and shows warm-up misses separately.
- During learning, a hint or mistake normally brings the move back after two other questions.
  A demonstrated move comes back after three. With fewer questions left, the gap shortens.
  Further misses stay due for a future review.
- At standard frequency, successful recall extends the interval to 4 hours, 1 day, 3 days, 1 week,
  2 weeks, 30 days, 90 days and finally 180 days. Studying early leaves the due date
  unchanged. **Extra review** covers up to 10 weaker moves when no reviews or new moves remain.

| Control | Action |
| --- | --- |
| Drag or click | Move a piece. You can also drop the king on its rook to castle. |
| Right-click or right-drag | Draw a circle or arrow. |
| `H` | Highlight the piece, then show the move. |
| `R` | Replay the moves leading to this position or stop replay. |
| `Enter` or `→` | Advance after a correct move. |
| Speaker | Mute or enable board sounds. |

## Reduce

1. **Add a repertoire** for White or Black. OpenMoves accepts a game with variations or a study
   with many chapters. If the orientation or the move choices suggest the other side, OpenMoves
   asks which side you want to play.
2. **Walk through the branch points.** New reviews start on **My moves**. Choose **All**
   or **Opponent’s moves** to review replies. Resuming a review restores its filter.
   The board is shown from your side. Each branch point
   is marked **Your move** (you choose your repertoire move) or **Opponent's move** (you
   choose which replies to prepare for). The default order is **by depth**: every move-1
   choice first, then every move-2 choice, and so on (you can switch to line by line). Each
   candidate move shows how many lines and further branch points it holds, how deep it goes,
   its main continuation, its comments and which chapters it comes from. Hover a move to see
   it on the board.
   - **Similar positions.** At your own moves, OpenMoves reminds you what you play in positions
     that look like this one, so you don't pick different moves in near-identical positions.
     A position counts if at most 4 squares differ, it is in another line (positions earlier
     or later on any route into this one are left out), and you have settled on one move
     there. Hover a reminder to see that position. The **≈ Same move** badge marks
     matching moves. Choose **Only this** to keep just that move. The end-of-review summary lists
     any near-identical positions where your moves still differ.
3. **See Stockfish's score for every candidate.** Scores are from White's side (`+0.30`
   means White is better; `#3` is mate in 3). Once the analysis finishes, each move is
   graded against the best move in the position: green is best, amber is noticeably worse,
   red is much worse. Once every displayed move has a score at the selected depth,
   **Only this** highlights the highest-rated choices for the side to move, including ties.
   If Stockfish's favourite move isn't in your file, it says so and draws
   it as a dotted blue arrow. The branch point on screen is analysed first and the next
   three in the background, so **Next** usually shows scores straight away. Depth 14, 18
   (the default) or 22, and an on/off switch, are in the Stockfish bar.
4. **Add to my repertoire** saves the enabled lines to Study. This also works for
   a single line. From a standalone Reduce file you can update its latest Study copy
   or add a separate one. **Download PGN** exports the enabled lines, with options for
   chapters, comments and annotations.

To change a Study repertoire, choose **Reduce** on its card or **Reduce this repertoire**
in Study. Select **Add to my repertoire** to apply your changes to that same repertoire.
OpenMoves keeps the original PGN, switches and review history in this browser and in backups.
Switch a move back on and save to study it again. Older copies can recover disabled lines
when their linked Reduce file still matches. Otherwise only the saved moves are available.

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
| `←` | previous branch point |
| `→`, `↓`, Space or Enter | next branch point |
| `1`–`9` | switch a candidate move on or off |
| `Shift` + `1`–`9` | keep only that move |
| `A` | keep all moves here |
| `N` | next branch point you haven't reviewed |
| `U` or `Ctrl/⌘+Z` | undo |

## Saved data

OpenMoves saves each repertoire in this browser’s IndexedDB. Open **⋯** to rename, replace
or remove a repertoire. **Remove** deletes only that
entry and its progress. Replacing a file with different content in Reduce starts its review
over. In Study, moves that are in both files keep their progress.

**Your data**, the small link after the tools, lists what OpenMoves has saved in this
browser: repertoires with their progress, settings and Reduce reviews, saved games,
usernames and preferences.

- **Create backup** downloads all of it as one JSON file.
- **Restore backup** shows what a file contains, then replaces everything OpenMoves saved
  in this browser with it, so back up any work at the destination first. Older backup
  files have no saved games or usernames: they replace repertoires, progress and settings
  and keep the saved games and usernames already here.
- **Delete all data** removes everything OpenMoves saved in this browser, after a warning
  that offers a backup and a typed confirmation. Downloaded backups and other websites’
  data are not affected.

Close tabs running older versions before restoring or deleting data. Updated tabs check the
saved generation before changing data, even if they missed a notification. Reload any tab
that reports a change. Other builds can still write without this check.

Current backups include the last-encounter count, review filters and per-repertoire timing
settings. The four Next shortcuts are fixed and have no separate preference. Your data is
available beside the tools during Study and Practice. Leaving a Study session ends it after a save check.

**Moving from OpenUp?** Browsers keep data separate for each hostname and browser profile.
While you can still open the old site in the original profile, use **Create backup** there.
Then use **Restore backup** in **Your data** on [OpenMoves](https://openmoves.github.io/).
Existing backup files work too. Repertoire IDs and the part of each link starting with `#`
stay the same.

If browser storage is unavailable, a **Temporary session** warning appears. Create a backup
before reloading or closing the tab. Restoring requires working browser storage.

## Development

Use Node 24 or newer for Chessground.

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # parser, writer, repertoire, practice, storage and engine-protocol tests (Vitest)
npm run build      # type-check, then build the static site into dist/
npm run preview    # serve dist/ locally
```

On the development server, open `/tests/browser.html` to run the isolated storage,
Your data, keyboard, layout, game history and single-line transfer checks. The test page uses
temporary memory and synthetic responses for both game providers.

```
src/
  pgn/parse.ts          tokenizer + parser (move tree with variations, comments, NAGs)
  pgn/write.ts          PGN writer (80-column export format)
  repertoire.ts         merged review tree, positions, branch points, stats, chapter survival
  export.ts             builds the downloadable PGN (separate chapters or merged)
  doc.ts                parse cache, file checks, whose repertoire a file looks like
  lichess.ts            study links and PGN downloads
  router.ts             pages in the URL hash (Study #/practice/white/<id>, Practice …/<id>/quiz, #/reduce/black/<id>)
  storage/keys.ts       repertoire IDs, storage keys and legacy key handling
  storage/kv.ts         small key-value store on IndexedDB (in memory if unavailable)
  storage/slots.ts      repertoire library, progress, settings, migration from older versions
  storage/registry.ts   every IndexedDB and localStorage key OpenMoves owns
  storage/generation.ts stops other tabs from saving over a restore or delete
  storage/backup.ts     backup files: create, check and restore everything OpenMoves saves
  storage/inventory.ts  what is saved, for Your data and the delete warning
  storage/reset.ts      deletes everything OpenMoves saved in this browser
  practice/lines.ts     routes through selected chapters, including transpositions
  practice/gameSources.ts  public Lichess streams and Chess.com archives
  practice/gameHistory.ts  local public-game copies and storage limits
  practice/publicGames.ts  date and player filtering, duplicate handling and progress
  practice/gameCheck.ts    comparison of played moves with the repertoire
  practice/departures.ts   recurring first departures by position and move
  practice/deck.ts      unique move exercises and depth filtering
  practice/playback.ts  turns for new moves, review playback and timing
  practice/srs.ts       spaced repetition and choosing the next position
  practice/quiz.ts      random Practice rounds and accepted answers
  practice/sound.ts     playback and caching of board sounds
  practice/*.tsx        overview, move browser, training controls, trainer and Practice quiz
  board/TrainingBoard.tsx  Chessground integration and promotion picker
  engine/uci.ts         UCI conversation with Stockfish in a Web Worker
  engine/analysis.ts    what to analyse and when, results cache, React hook
  engine/score.ts       score formatting and move grading
  pages/                start pages, opening and managing repertoires, Your data
  ui/                   board, review screen, dialogs and other components
scripts/copy-engine.mjs  copies the engine from node_modules to public/engine/
scripts/render-board-sounds.mjs  generates the local move and capture clips
tests/
```

`npm run dev` and `npm run build` first copy the engine files into `public/engine/`
(git-ignored), named after the installed `stockfish` package version.

## Hosting

`npm run build` produces a static site in `dist/`. The Pages site for
[`OpenMoves/openmoves.github.io`](https://github.com/OpenMoves/openmoves.github.io) runs
at the domain root, `https://openmoves.github.io/`. Vite's relative base (`./`) and hash
routes such as `https://openmoves.github.io/#/practice` need no repository prefix or
server rewrites. The same build also works under a subpath.

- **GitHub Pages** — Choose **GitHub Actions** under **Settings → Pages → Build and
  deployment → Source**. The [workflow](.github/workflows/deploy.yml) tests, builds and
  publishes the site on pushes to `main`.
- **Moving to your own domain** — For example, to use `openmoves.example.com`, add a DNS
  `CNAME` record for `openmoves` pointing to `openmoves.github.io`, then enter the domain under
  **Settings → Pages → Custom domain** and turn on **Enforce HTTPS** once it is offered.
  No code changes are needed. Saved data stays with the old address, so use **Create backup**
  in **Your data** there and **Restore backup** on the new one.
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
  code in the footer. OpenMoves only exchanges UCI text messages with the engine running in a
  separate Web Worker. Keep the license file and links if you publish the site.
- Chess pieces by Colin M.L. Burnett ([Cburnett](https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces/Standard)),
  licensed [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/), as packaged in
  [cm-chessboard](https://github.com/shaack/cm-chessboard). Keep this attribution (it is also
  in the site footer) if you publish the site.
