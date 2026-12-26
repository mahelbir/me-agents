---
name: decision-table
description: Browser table for item-by-item sign-off. The user answers each row Yes or No, adds optional notes and saves, and you read the answers back. Use when a task or another skill needs the user to accept or reject a list of items, such as findings, proposals, questions with a suggested answer or plan steps, or when the user asks to approve or reject items in a table or in the browser.
allowed-tools: Skill
---

# Decision table

A page in the user's browser shows your rows one at a time, each with an optional note and the buttons **Yes**, **No**, **Unclear** and **Next**. Yes does what the row proposes, No leaves it out, and Unclear means the user did not understand the row. Save copies the answers to the clipboard and closes the tab, and the command hands the answers to you. Only Node.js and a browser are needed.

## When to ask in the chat instead

- Three or fewer questions are open, and none of them is an unclear row from an earlier table.
- You run on a different machine than the user's browser (SSH, cloud, container). There the page cannot open for the user, and the command cannot see the user's clipboard.

## Steps

1. **Write** the rows to a JSON file in your temp folder, in the format under [table.json](#tablejson). Name the file after the task, such as `review.json`. Put everything the answers depend on into the table, because the chat stays quiet while it is open.
2. **Ask once.** Run this command in the background and keep its task ID.
   Use completion notifications if available (in Claude Code, `run_in_background`).
   If you cannot track and stop the command, use `ask <file> 0` instead and ask the user to reply after Save.
   `<skill>` is this skill's base directory.

   ```
   node <skill>/scripts/decision-table.mjs ask <file>
   ```

   The command moves the file into a new folder, opens the page, prints `decision-table: opened <folder>` and waits up to 60 minutes for Save.
   Tell the user in one line, in their language, that the page is open and Save sends the answers.
   **Then keep the chat quiet** until the answers arrive or the wait runs out: the user is on the page and misses what you write in the chat. Work that does not depend on the answers can go on. Hold its progress, findings and new questions, and give them all in one message afterwards. When the user writes in the chat, answer as usual.
   If the user answers in chat instead, cancels or skips the table, stop its running command by task ID and confirm it exited.
   Skip all further checks for that table.
3. **Collect the first save.** Read the command's output and exit code.
   - `0` means the command received the answers and exited. Leave it stopped, even if some rows are pending or the calling task continues.
     Read the JSON after `decision-table: saved` as in [Reading the answers](#reading-the-answers).
   - `1` means the default browser did not open or no clipboard reader exists. Do what the message says. If it has you run `wait`, collect the save from that command the same way.
   - `2` means the command exited without a save. When the user says they saved, use the check below.
   - `3` means the command, file or argument was wrong. Fix it and run it again.

   Accept pasted answers only when their `tableId` equals the folder name.
4. **Read a reported save.** After `ask` exits, check the clipboard only when the user says they saved late or saved again.
   Run `wait <folder> 0` once in the foreground. The `0` makes the command exit after one read.
   Apply the new answers as above. On exit code `2`, ask the user to paste the answers or save again.
5. **Follow up** only on unclear, pending or new rows. If any of them is unclear, open a new table with all of these rows, however few they are. If none is unclear, ask in chat for three or fewer and open a new table for more.
   Leave no command from the previous table running when you follow up, resume the task or finish.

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
- An **unclear row** is one the user did not understand: `isUnclear: true` (the decision stays `pending`), or a `pending` row where `note` or `tableNote` says so in words. **Re-pitch** it in the follow-up table: rewrite the row so it starts with the missing context, then says what it asks in plain words (ASD-STE100), with the project's own terms (its `GLOSSARY.md`, if one exists). The chat gets one line saying the new table is open.
- An **undecided row** is a `pending` row where `note` or `tableNote` says the user understood it but cannot choose. Answer any question in the note first, then ask the row again with what settles it: your suggestion and its reason, and one sentence each on what Yes and No lead to. Take the suggestion from the common view (best practice, the recommended pattern, the standard of the tools in use), and look that up when you are not sure of it.
- `note` is the user's own word on that row and outranks the row's text. A Yes with a note means "do it, adjusted this way". A No's note says why, or what to do instead.
- A later save is a full snapshot. Read `tableNote` again and compare rows by id. Apply only changes to decisions, unclear flags or notes and name the affected rows to the user.

## Changing this skill

Before you edit the page or the scripts, read [DESIGN.md](DESIGN.md). It explains why the colours, fonts, layout and contracts are the way they are.
