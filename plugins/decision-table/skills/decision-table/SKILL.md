---
name: decision-table
description: Browser table for item-by-item sign-off. The user answers each row Yes or No, adds optional notes and saves, and you read the answers back. Use when a task or another skill needs the user to accept or reject a list of items, such as findings, proposals, questions with a suggested answer or plan steps, or when the user asks to approve or reject items in a table or in the browser.
allowed-tools: Skill
---

# Decision table

A page in the user's browser shows your rows one at a time, each with an optional note and the buttons **Yes**, **No**, **Unclear** and **Next**. Yes does what the row proposes, No leaves it out, and Unclear means the user did not understand the row. Save copies the answers to the clipboard and closes the tab, and the command hands the answers to you. Only Node.js and a browser are needed.

## When to ask in the chat instead

- Three or fewer questions are open.
- You run on a different machine than the user's browser (SSH, cloud, container). There the page cannot open for the user, and the command cannot see the user's clipboard.

## Steps

1. **Write** the rows to a JSON file in your temp folder, in the format under [table.json](#tablejson). Name the file after the task, such as `review.json`.
2. **Ask.** Run this as a background command that notifies you when it exits (Claude Code: `run_in_background`, description `decision-table: waiting for Save`). `<skill>` is this skill's base directory.

   ```
   node <skill>/scripts/decision-table.mjs ask <file>
   ```

   The command moves the file into a new table folder, opens the page, prints `decision-table: opened <folder>` and waits up to 60 minutes for Save. Tell the user in one line, in their language, that the page is open and Save sends the answers. Without background commands, run `ask <file> 0`, which opens the page and returns at once; ask the user to press Save and reply, then run `wait <folder> 0`.
3. **Read** the exit code:
   - `0`: the answers follow the `decision-table: saved` line as JSON. Act on them as in [Reading the answers](#reading-the-answers).
   - `1`: the page did not open, or no clipboard reader exists. Pass the message on to the user. Accept pasted answers only when their `tableId` equals the folder name.
   - `2`: no save came in time. When the user says they saved, run `wait <folder> 0`.
   - `3`: wrong command, file or argument. Fix it and run it again.
4. **Re-arm.** Right after each read, run `wait <folder>` in the background, so a later save still reaches you. The user reopens a closed table from the browser history.
5. **Follow up in a new table** for rows that still need an answer: rows marked unclear, pending rows, new items. Leave answered rows out. Stop the old table's watcher first. If three or fewer questions are left, ask them in the chat.
6. **Keep watching until the calling task ends,** even when the work goes on without the table, such as in the chat: the user may still press Save, and that save is acted on like any other. Then run `wait <folder> 0`, act on any save it returns, and stop the watcher.

## table.json

```json
{
  "title": "Server maintenance plan",
  "description": "Findings from last night's backup check.",
  "language": "en",
  "columns": [
    { "id": "priority", "label": "Priority", "tones": { "High": "high", "Medium": "medium", "Low": "low" } },
    { "id": "detail", "label": "Situation" },
    { "id": "proposal", "label": "Proposal" }
  ],
  "rows": [
    { "id": "1", "cells": { "priority": "High", "detail": "The last 3 nightly backups did not run.", "proposal": "Run `backup.sh` every night at 02:00." } },
    { "id": "2", "cells": { "priority": "Low", "detail": "The 2023 logs take 40 GB.", "proposal": "Archive the 2023 logs." } }
  ]
}
```

- `title` and `rows` are required. `description` is optional context shown under the title.
- `language` is the content's language code. It sets spell checking in the notes.
- `columns` set the order and labels. A plain string is both id and label. `tones` maps exact cell values to `high`, `medium` or `low`, shown as red, yellow or green badges next to the row id.
- `rows[].id` is short and unique, such as `1` or `A3`. `cells` holds text by column id. `backticks` show as code, and `**double asterisks**` show as bold.

## Writing rows

The reader has a short attention span and decides on the first words they read. These rules come from readability and cognitive-accessibility research (W3C COGA, WCAG 1.4.8):

- **Yes does what the row proposes.** Write each row as one proposal in action words ("Archive the 2023 logs."), so Yes accepts it and No leaves it. A tone or recommendation column is advice: Yes still does what the row proposes.
- **A question names the suggested button.** Word the yes/no question so Yes accepts your suggestion, as grill-me does. End the cell with a new line: a lead word in the user's language, then the button name in bold exactly as the page shows it, **Yes** or **No**: "Archive the 2023 logs after 30 days?\nSuggested: **Yes**".
- **One decision per row.** Merge near-duplicates. Leave out items that need no decision.
- **Each row stands alone.** Its cells describe its own item. What the buttons do is already written on the buttons.
- **Only what the decision needs.** File paths, line numbers, ids and timestamps stay out unless they change the decision. You still hold them for acting on the answers.
- **2 to 4 columns in reading order:** what sets the weight (with `tones`), the detail the user needs, and last the proposal that Yes accepts.
- **Front-load.** The first sentence of each cell carries the point. Keep a cell to one or two short sentences, about 25 words.
- **Effect first, in plain words.** Say what changes or what is at stake, then the reason.
- **Order by weight.** Most important rows first. Rows that depend on each other go in the order they must be answered.
- Write the content in the user's language, and mark code with backticks.

## Reading the answers

```json
{
  "tableId": "review-20261203-143205-1234",
  "savedAt": "2026-12-03T11:32:05.000Z",
  "decisionCounts": { "yes": 1, "no": 1, "unclear": 1, "pending": 0 },
  "tableNote": "Do the backups before anything else.",
  "rows": [
    { "id": "1", "decision": "yes", "isUnclear": false, "note": "Make it 03:00." },
    { "id": "2", "decision": "no", "isUnclear": false, "note": "The audit needs these logs." },
    { "id": "3", "decision": "pending", "isUnclear": true, "note": "" }
  ]
}
```

- `tableNote` is the user's word on the whole table. Read it first: it can change how every row is handled.
- `yes`: do it. `no`: leave it out. `pending`: the user did not answer. Follow the calling skill's rule for it, else ask.
- `isUnclear: true` (the decision stays `pending`): the user did not understand the row. **Re-pitch** it in the follow-up table: rewrite the row so it starts with the missing context, then says what it asks in plain words (ASD-STE100), with the project's own terms (its `GLOSSARY.md`, if one exists). The chat gets one line saying the new table is open.
- `note` is the user's own word on that row and outranks the row's text. A Yes with a note means "do it, adjusted this way". A No's note says why, or what to do instead.
- A later save is a full snapshot. Compare it with the previous read by row id, act only on rows whose decision or note changed, and name those rows to the user.

## Changing this skill

Before you edit the page or the scripts, read [DESIGN.md](DESIGN.md). It explains why the colours, fonts, layout and contracts are the way they are.
