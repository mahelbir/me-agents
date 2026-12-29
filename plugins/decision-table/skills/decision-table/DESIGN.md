# decision-table design notes

Read this before you change the page (`assets/`) or the script (`scripts/decision-table.mjs`). Every choice below has a reason: a research finding, a platform limit, or a decision the user made on purpose. When you change one, keep its reason true or replace it with a better one, and update this file in the same change.

## Who the page is for

The reader has a very short attention span (ADHD). The page must help them gather focus fast, tire neither the eyes nor the mind, and pull them into reading each row. The skill is generic: any skill may call it with any content. Keep caller-specific wording, columns and rules out of the page and out of `SKILL.md`.

## Hard constraints

- **Plain HTML, CSS and JS.** No build step, no framework. The page runs from a `file://` URL in the OS temp folder, or in `~/.cache/decision-table` on Linux, because snap-packaged browsers on Ubuntu cannot read the host's `/tmp`.
- **Mouse only, no screen-reader markup.** The user works with the mouse and asked to drop keyboard shortcuts and all screen-reader markup (ARIA attributes, roles, live regions). Do not add them back. State that CSS needs lives in `data-*` attributes.
- **CDN is allowed, but the page must still work offline.** Today only the fonts come from a CDN, with a system-font fallback.
- **One Node script, built-ins only.** `scripts/decision-table.mjs` is the single source for Windows, macOS and Linux (the repo rule: scripts are Node ES modules). It uses Node's built-in modules and the OS's own tools, so there is nothing to install. It must keep working on macOS, Linux (X11/Wayland) and Windows, started from PowerShell or Git Bash.
- **No local server.** The page stays a `file://` page, so a table reopened from the browser history still loads after the watcher has stopped. The one exception is the agent's own server for its built-in browser (see [Contracts](#contracts-do-not-break-these)). Downloads clutter the browser history, the user rejected that. localStorage cannot be read by the harness. The handoff is the clipboard: Save copies JSON, and the script reads it with the OS's own clipboard tool.
- **The calling agent does as little as possible.** It writes one `table.json`, runs one `ask` command, and reads the answers from that command's output. `SKILL.md` holds only that path: the format, the command and how to read the answers. Page details live in this file, which only maintainers read. The user asked for this to save tokens and to keep the agent's attention on its task.
- **Save never locks.** The user can save any number of times. Each save is a full snapshot, and the latest save wins.
  The first save ends the background command. Only when the user reports another save does the agent run `wait <folder> 0`.
  This reads the clipboard once and exits. Copying something else before the check replaces the saved answers on the clipboard.

## Colour

| Token | Dark (default) | Light | Why |
|---|---|---|---|
| page | `#1b1d21` | `#fafaf7` | Off-black and off-white. Pure `#000`/`#fff` (21:1) glares and makes light text halate. |
| surface | `#24272c` | `#ffffff` | One step lighter than the page, so the card reads as one block. |
| ink | `#e3e1dc` | `#1f2328` | 12.9:1 on the dark page, which sits in the 11–13:1 band that reads clearly without glare. |
| ink-muted | `#9ea3ab` | `#59636e` | Labels and secondary text. Stays ≥4.5:1 so nothing becomes hard to read. |
| yes | `#5fb0f0` | `#1565c0` | Blue. |
| no | `#f0a05a` | `#b35900` | Orange. Blue/orange is colour-blind safe; red/green is not (~8% of men). Source: Okabe & Ito 2002, "Color Universal Design". |
| focus | `#f2cc60` | `#8a6100` | A yellow ring that no other state uses. |
| tone high / medium / low | `#ff7a8a` / `#e9c46a` / `#6cc4a1` | `#c4233f` / `#8a6500` / `#1e7f5c` | Level badges. These hues stay away from the blue and orange decision colours so the two meanings never mix. |

- **Dark is the default because the user asked for it. The research favours light.** Dark text on a light background gives better acuity and proofreading (Piepenbrock et al. 2014, *Ergonomics*). Light text on a dark background in a dark room had the worst legibility (Dobres et al. 2017, *Applied Ergonomics*). So the page keeps a light-theme toggle, remembered across tables. Do not remove the toggle.
- **Colour is never the only signal** (WCAG 1.4.1). Decisions also carry an icon and a word. Tone badges also carry their text. The progress strip also differs by shape (see below).
- **Windows contrast themes** (`forced-colors: active`) replace every author colour, so a selected button loses its fill and looks like the others. There the tokens switch to system colours, with `Highlight`/`HighlightText` as the pair for a decision. The decision buttons, the Save button and the strip bars also need `forced-color-adjust: none`: without it the browser paints a page-coloured box behind the label, which hides the word, and drops the hatching of a No bar. Give anything filled that you add the same treatment.
- Claims about "calming colours" have no solid evidence. Do not choose colours on that basis.

## Type

- **Atkinson Hyperlegible Next** for text and **Atkinson Hyperlegible Mono** for code, both from Google Fonts with weights 400 and 600. The Braille Institute designed them to keep confusable glyphs apart (I l 1, 0 O). The latin and latin-ext subsets cover Turkish (ı İ ğ ş ç ö ü). Independent studies on the font are thin. The fallback is the system UI stack, so the page reads well offline too.
- Body text 18px (1.125rem), line height 1.6, letter spacing 0.01em. Text blocks stay at most 65ch wide (80ch at the very most). Labels are 15px. These follow WCAG 1.4.8 and survive the WCAG 1.4.12 spacing overrides.
- Do not add dyslexia fonts or "bionic reading". Studies found no benefit (Wery & Diliberto 2017; Kuster et al. 2018; Snell 2024, *Acta Psychologica*).
- Avoid all-caps labels. Use sentence case.

## Layout and flow

- **Title only.** The reader skips introductory text under the title. Keep the header compact so the first row starts higher on the page.
- **One row at a time is the default** (a card), with a toggle to the full table. Fewer things on screen means less to filter out (W3C COGA, Objective 5 "Help users focus").
- **Card order follows reading order.** The heading comes first: the row id with the tone badges (so the weight is seen first), then "Row n of m" with a small Previous button. Next come the columns as labelled fields, then the note field. Last is one button row: Yes, No, Unclear, and Next at the right end. The user chose this order.
- **Fixed buttons.** Yes, No, Unclear and Next are the same in every table, and callers cannot rename them. Yes always does what the row proposes, so its meaning never changes between tables or rows. A recommendation badge, such as a reviewer's "not needed", is advice and never flips what Yes does. The user decided this to protect focus: there is one rule to remember, and the answer is written on the button. Callers phrase each row so that Yes accepts it. A question row follows the grill-me format: one yes/no question worded so Yes accepts the suggestion, and a last line that names the suggested button in bold ("Suggested: **Yes**"). The user tried three other shapes and rejected all: a bare question hid which answer was suggested, a separate answer column made it unclear what Yes and No did, and a bold phrase inside the question did not read as a suggestion.
- **The note comes before the buttons** because a choice auto-advances. Typing a note and then deciding is the natural order.
- **Unclear** keeps the row `pending` and sets `isUnclear`. A note that says the same in words on an unanswered row counts as Unclear too (the user's request); the agent reads it, and the page does not detect it. The agent rewrites the row with the missing context first (the user's `wait-what` habit) and asks again in a new table, not in the chat, so attention stays in one place. Unclear rows show a dashed edge and a question-mark icon.
- **No neutral button.** Next already leaves a row open, so a neutral answer would add a choice without a new meaning. An undecided user says so in the note. The agent then asks again with a suggestion from the common view and what each side leads to (the user's request), because the same question asked the same way leaves the user just as undecided. Whether the choice can be undone later stays out (the user found it unnecessary).
- **Auto-advance:** 600 ms after Yes, No or Unclear, the card moves to the next open row. The colour fade takes the first 150 ms, so the full colour stays for about 450 ms. At 300 ms the reader could miss it, doubt the click and click again.
- **A second click never changes an answer by accident.** Within those 600 ms a repeat click on the same button is ignored, in the card and in the full table, because it would undo the answer. A click on another button still corrects it. After an auto-advance the new card's decision buttons stay disabled and dimmed for 400 ms, because a late second click would answer a row nobody has read yet. The dimming shows why a click there does nothing. A row the user opens with Next, Previous or the strip has no lock.
- **Follow-up decisions go to a new table** with only the open rows. Decided rows are never shown again (the user asked for this). Three or fewer questions go to the chat instead (the user set this limit). Unclear rows are the exception: they go to a new table whatever their number (the user decided this), and the other open rows go with them, so attention stays in one place. AnyCap's human-interaction skill gives the same advice: a table for a few yes/no questions is more weight than help.
- **The chat stays quiet while a table is open.** The page knows nothing of the chat, and the user missed what the agent wrote there while answering. So the agent holds its messages and gives them in one message after Save, or when the wait runs out. The user chose this over a message strip on the page and a system notification: both interrupt the reader in the middle of a decision, the strip needs new page code, and a notification works differently in each app.
- **No pre-set decisions.** Every row starts open. Pre-selected approval trains people to approve without reading (rubber-stamping). This is named as a dark pattern in human-in-the-loop design guidance.
- **Note on all rows.** One field below the rows takes a note about the whole table. Matt Pocock's to-questionnaire skill closes every questionnaire with the same catch-all ("Anything else?"), because the most useful answer is often one nobody asked for. Its label shares the word "Note" with "Note on this row", so the two read as one pair: one for a row, one for the table (the user's request).
- **Remote sessions are out of scope.** When the agent runs on another machine (SSH, cloud, container), the page and the clipboard are on the user's machine, so `SKILL.md` sends those cases to the chat.
- **No rows:** the card gets an orange left edge, and the No button fills orange. The card text is not struck through, because the user found the orange signal enough. In the full table, the text of a No row is struck through, because there the strike is the main signal (the user's first request).
- **Progress strip:** one clickable segment per row, with the current row taller and outlined. Each state has its own shape as well as its own colour: pending is hollow, yes is solid, no is hatched, unclear is dashed. The click target is 24px tall (WCAG 2.5.8), while the visible bar stays thin. The strip works as both the progress bar and the navigation. People speed up as they near a visible goal (goal-gradient effect, Kivetz, Urminsky & Zheng 2006).
- **Save button:** filled while there is something to save, outlined once the latest state is saved. The status line says "Unsaved changes" or "Saved at hh:mm". The button never locks, never hides and never disables (except when `table.json` is broken).
- **Save closes the tab.** The user does not want finished tables left open. After a successful copy the page calls `window.close()`. Browsers allow this for a tab whose history holds only this page (the HTML "script-closable" rule), which is true when `ask` opens it. The URL stays in the browser history, and reopening it (Ctrl/Cmd+Shift+T or the history list) brings the answers back from localStorage. If the browser refuses, the tab stays open with "Saved at hh:mm". A failed copy never closes the tab.
- **Copy fallback:** if the clipboard write fails, a dialog shows the JSON to copy by hand.

## Interaction

- **Motion:** only 150 ms colour and opacity transitions, and none under `prefers-reduced-motion` (WCAG 2.3.3). No slides, bounces or moving toasts.
- **Icons:** three inline SVG paths (check, cross, question mark). They look the same in every font and need no library.
- **Labels:** the page's own labels are English and fixed. There is no translation layer: the user chose a small page over translated labels. All content comes from the caller in the user's language, and `language` sets `lang` so spell checking in the notes uses the right language.

## Persistence

- Every click and keystroke is written to localStorage under `decision-table:<tableId>`, together with the current row. Moving between cards also writes it, with a `visitedAt` time, so a reload returns to the same card even before any decision. Only rows the user changed are stored, plus the whole-table note. Entries older than 30 days are pruned on load.
- A `storage` listener reloads the state when another tab of the same table changes it, so two tabs do not overwrite each other.
- `ask` removes table folders older than 7 days, because `~/.cache` and the Windows temp folder are not cleaned on their own.
- There is no command that lists old tables. The `ask` output keeps the folder path in the agent's context, and the user chose fewer commands.
- Theme and view live under `decision-table-preferences`. This key has no colon, so pruning never removes it.

## Contracts: do not break these

- `tableId` is the table folder's name. The page reads it from `table.js`, and the watcher reads it from the folder argument. The page's own URL is no source for it: an agent may serve the folder as the root of a local address, and a save with a wrong `tableId` is ignored without a word.
- Save writes `JSON.stringify(decisionSave, null, 2)`. The script parses the clipboard as JSON and reads `tableId` and `savedAt` from it. Rename either field in the page and the script together.
- The agent writes `table.json`. `ask` moves it into the table folder and wraps it into `table.js` as `window.decisionTable = …;`, next to `window.decisionTableId`. The page loads `table.js` as a classic script, because `fetch` and module scripts do not work from `file://`.
- The decision values are `yes`, `no` and `pending`, the same words as the buttons, in the page, the CSS and `decisions.json` alike.
- The shape of `decisions.json`, the saved JSON that `ask` and `wait` print after their `decision-table: saved` line, and the exit codes (0 saved, 1 cannot watch or cannot open, 2 timeout, 3 wrong command or argument) are the public interface. `SKILL.md` documents them.
- `open <table-dir>` opens an existing table's page again and does not wait. `SKILL.md` leaves it out, because the user reopens a closed table from the browser history.
- On Windows the printed folder and `decisions.json` paths use forward slashes, so an agent in Git Bash can pass them back unquoted.
- The watcher accepts only clipboard text that parses as a whole JSON object with this table's `tableId` and a `savedAt` later than the one in `decisions.json`. An older save brought back by a clipboard-history tool, or a partial copy, is ignored. ISO timestamps compare correctly as plain strings.
- **Script fixes found in testing.** Do not undo these:
  - On macOS, `pbpaste` runs with a UTF-8 locale. Without it, the dotless i (`U+0131` `ı`) arrives as MacRoman bytes.
  - On Windows, one PowerShell process reads the clipboard every 2 seconds for the whole wait and sends each read to Node as base64. Base64 keeps Turkish letters intact whatever the console code page is, and the watcher does not start a new PowerShell for every read. `Get-Clipboard` sits in `try`/`catch`, because a busy clipboard throws.
  - On Linux, a clipboard read stops after 5 seconds, because `xclip` and `wl-paste` can hang.
  - The table file is copied and deleted when a rename fails across file systems (`EXDEV`). On Linux the table folder is under `~/.cache`, and the agent's temp folder is often a separate `tmpfs`.
  - The browser starts detached. On Linux this matches `setsid`. On Windows, Node ends its non-detached child processes when it exits, so a browser started by `ask <file> 0` would close with it.
  - `open` starts the default web browser, which is the `https` handler, and never the `.html` file association. That association can be a text editor (on macOS it opened in CotEditor):
    - macOS asks NSWorkspace through `osascript -l JavaScript`.
    - Windows reads the `https` ProgId from the registry with `reg query`, then the browser's path from that ProgId's open command:
      - `UserChoiceLatest` comes before `UserChoice`. Newer Windows 11 builds follow the first and can leave an old browser in the second. PowerToys reads them in the same order.
      - A Microsoft Store browser such as Firefox has its path in `WindowsApps` without quotes, although the path has spaces (Mozilla bug 1789491). So an unquoted path runs to the end of `.exe`, never to the first space.
      - `reg.exe` garbles letters such as `ç` or `ğ` in a user folder. A path under `AppData\Local` takes that part from `%LOCALAPPDATA%`.
    - Linux tries `wslview`, `sensible-browser`, `x-www-browser`, then `xdg-open`. `xdg-open` does follow the `.html` association, and it stays because some distributions have none of the other three.
  - When the default browser does not open, the agent's built-in browser is the fallback (the user's choice), and the user opening the page by hand comes after it. `ask` exits with 1, because the exit is what wakes an agent that runs it in the background. The error message carries the whole procedure, so `SKILL.md` stays short for the runs that never need it. Claude's built-in browser shows a `file://` page without its scripts, so the table stays empty there; over `http://127.0.0.1` it works, Save and closing the tab included.
  - The script runs only when Node starts it directly, so the tests can import its functions. The check compares real paths, because the installed skill is reached through a symlink.

## Before you finish a change

Run `node --test` on `tests/`, then run the loop end to end:

1. Write a `table.json` with Turkish text, a `tones` column and backticks.
2. Run `ask` in the background.
3. Click Yes, No and Unclear, add a note, and save. Check that the tab closes, `ask` exits with the answers and no watcher remains.
4. Reopen the tab from history, change a note and save again. Confirm that the agent leaves the clipboard alone until you report the new save.
   Then check that `wait <folder> 0` updates `decisions.json` with the latest save and preserves Turkish letters.
   Repeat the check without another save and confirm it exits with code 2.
5. Check both themes, a contrast theme (emulate `forced-colors: active`), the card and table views, and a narrow window.

Restore the user's clipboard afterwards.
