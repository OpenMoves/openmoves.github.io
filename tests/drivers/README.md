# Browser test drivers

The `tests/*.html` pages run the real app on synthetic data in a browser and set the page title to
`PASS …` or `FAIL …`. Some need trusted input (clicks, taps, keys) or screenshots from outside the
page; these DevTools-protocol drivers provide it. Use a throwaway browser profile, never your own.
They need Node 22 or later (built-in `WebSocket`) and no packages. The pages don't clear storage
first, so give each run a fresh profile or origin.

1. Start the dev server: `npm run dev -- --host 127.0.0.1 --port 5180` (any free port; `predev`
   copies the engine to `public/engine`, which `engine.html` and `engineLinesReal.html` need).
2. Start Chrome or Chromium headless with its own profile and a debugging port, for example:
   `chrome --headless=new --user-data-dir="$(mktemp -d)" --remote-debugging-port=9333 about:blank`
3. Run a page, or the Review scenarios:

```sh
# Any page: exit code 0 only for PASS. Width, height, mobile 0|1, screenshot folder.
node tests/drivers/cdp-run.mjs 9333 http://127.0.0.1:5180/tests/browser.html browser 1280 900 0 /tmp/shots
node tests/drivers/cdp-run.mjs 9333 http://127.0.0.1:5180/tests/browser.html browser-phone 390 844 1 /tmp/shots

# tests/reviewApp.html and tests/boardUi.html are driven step by step, by scenario name.
node tests/drivers/review-drive.mjs 9333 http://127.0.0.1:5180 /tmp/review baseline mobile dismiss keptscores nostorage quizkeys reduceguard boardui
```

`cdp-run.mjs` serves `window.__snap`, `__click`, `__key` and `__keys` (see its header) and gives a
page `DEADLINE_MS` (default 300000) to finish. Pages: boardUi and reviewApp (review-drive.mjs);
browser, chesscomTabs, deviations, engine, engineLinesReal, loadState, pieceScale, progressTabs,
race, reduceLanding, reviewFocus, studyReview, tabs (cdp-run.mjs).
