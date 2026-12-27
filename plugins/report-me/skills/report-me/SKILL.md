---
name: report-me
description: Use when about to report a bug, finding or feature request to a GitHub or GitLab project's issue tracker, as a new issue or as a comment on an existing one, including bugs or missing features in a third-party library, CLI, extension or tool.
allowed-tools: Skill
---

# Report me

A maintainer reads the report cold: they never saw our setup and they owe us nothing. A report that turns out to be our own mistake, or a copy of an existing one, costs their time and our credibility. So a report goes out only after three gates: the bug or the missing feature is **theirs**, no **near match** already covers it, and the user approved the exact text.

## Maintainer text

These rules hold for every text a maintainer reads: an issue, a comment, a pull request. Another skill that writes one may invoke this skill for this section alone. Then apply it to that text and go straight back to that skill: the scans and the steps below belong to a report.

- **Language:** the language the repo's issues and README use, whatever language the chat uses.
- **Prose skill.** The reader is a human maintainer, so the prose skill is a human one. **REQUIRED SUB-SKILL:** invoke `turkish-anti-ai-skill` for a Turkish repo, `no-ai-slop` for any other, through the Skill tool before drafting. `writing-for-agents` is for text that agents read and does not apply here.
- **The user's own words.** Where the project bans AI text, or a field asks for the author's own words, the user writes that text. Ask for it before you draft: what they were doing, what got in the way and what they want. Quote what they already said in the chat, and correct only spelling and grammar.
- **AI use:** follow the project's rule on disclosing it.
- **Private data.** Before saving, replace it with placeholders: home paths with the user's name, hostnames, tokens, emails, private repository and company names.

## Parallel scans

When the user names an existing issue, or one quick tracker search finds the exact same report, read that thread and the PRs linked to it first. The scans still run, because the tracker holds rival PRs and earlier answers, and the rules say what may be posted there. Only the template and the new-issue draft fall away.

Each of steps 1 to 3 has a **scan**: a part that only reads and needs no other step's result. A finding has three, and they run in the background from the start while you work on the rest of step 1.

| Scan | Reads | Reports |
|---|---|---|
| **Docs scan**, for a bug | Step 1: the docs for the behaviour | what they say about it, quoted, with links |
| **Surface scan**, for a feature request | Step 1: the project's whole surface | every close candidate, with where it lives and how to call it |
| **Tracker scan** | Step 2: every search, then every near match in full | each query with its hit count; each near match with its link, its state (close reason, locked) and the lines that match ours |
| **Rules scan** | Step 3: the templates, `CONTRIBUTING.md`, the issues and the README | every template and `config.yml` saved unchanged in the folder its brief names; the CONTRIBUTING rules; the language |

As soon as the finding and the repository are known, start one subagent per scan, all in one message, in the background where the harness can. A subagent does not see the chat, so its brief carries:

- the finding as far as it is known: what happens or what is missing, the exact error text, the component, our version and platform;
- `O/R` and its platform;
- its step's places to look and commands;
- what to report, from the table, with a link for every claim, and a scratchpad folder for the files it saves;
- its limit: it reads and reports, and posting and deciding stay with the main chat.

Meanwhile do the rest of step 1 yourself: the release and default branch check, then the minimal reproduction (bug) or a trial of each candidate the surface scan reports (feature request). Verdicts, the template choice, the prose skill and every stop stay with you.

- A scan's report is a lead, not evidence. Open the source yourself where the outcome rests on it: a near match whose verdict is not Related, and a doc line or an option that stops the report or changes its kind.
- The scans start before step 1 has settled the finding. A new error text or component name from step 1 gets one more tracker search from you. A bug that becomes a feature request starts the surface scan and gets a tracker search for the capability.
- When a step reaches a stop, stop the scans still running.
- Without subagents, do each scan yourself as its step says. Do the same for a scan that fails or hangs, after stopping it.

Step 4 starts when steps 1, 2 and 3 have each met their done-when.

## 1. Prove it is theirs

Treat the finding as ours until the evidence says otherwise. Our side means our code, config, usage, fork, local patches, cache, pinned version, wrappers and plugins, a platform the project does not support, or a search that missed what the project already offers.

Then check that the finding still stands in the project's newest code, first the release, then what came after it:

- **Latest release**, with its changelog since our version. A fix or feature already shipped means the answer is an upgrade, not a report.
- **Default branch.** Read the commits after that release that touch the area, and the code as it is there now. A fix or feature that is merged but not released means the answer is to wait for the next release: tell the user which commit brings it and stop. An area that was rewritten since the release means the finding has to show there too.

**Bug.**

- Read the docs for the behaviour. Behaviour the docs describe is not a bug: go on as a feature request, and say so at the approval gate.
- Build a **minimal reproduction**: the smallest input that shows the fault through the project's own public API, CLI or UI on its latest release, with our layer removed. Work in the session scratchpad.
- A security vulnerability goes through the project's `SECURITY.md` or private advisory route, never a public issue: stop and tell the user which route to take.

Done when: the minimal reproduction shows the fault with only the project's code on its latest release, and nothing on the default branch fixes it; or the fault is ours, and you stop and tell the user what to fix on our side. When a full reproduction is out of reach (a paid service, hardware, a crash seen once), list what you verified and what you could not, and carry that list to step 5.

**Feature request.** The feature may already exist under another name. Search the project's whole surface for the concept and its synonyms: the docs, config options and their defaults, `--help` of every relevant command, the public API and its types, the source, and the plugins or extensions the project lists. Try each close candidate before ruling it out.

Done when: no existing option, flag, API, plugin or documented workaround does what we need, in the latest release or on the default branch, and each close candidate has one line on why it falls short; or one does, and you show the user how to use it and stop.

## 2. Search for a near match

Search the tracker at least twice with different words: the exact error message, the symptom or the capability as a user would say it, the component name. Include closed issues, pull/merge requests and, where the project has them, Discussions: a merged fix or an open PR changes what to send, and many ideas are only ever talked about in a discussion.

| Platform | Where | Command, all states |
|---|---|---|
| GitHub | Issues and PRs | `gh search issues <word> <word> --repo O/R --include-prs --limit 30` |
| GitHub | Discussions | `gh discussion list -R O/R --state all --search "<words>" --limit 30 --json id,number,title,url,closed` |
| GitLab | Issues and MRs | `glab issue list -R O/R --all --search "<words>"` and `glab mr list -R O/R --all --search "<words>"` |

- In `gh search issues`, pass the words without quotes around them: `gh` turns a quoted group into an exact phrase, which hides nearly every match. Quote only an exact error text.
- A result has to hold every word, so search with one or two distinctive words. No hits from three or more words says nothing.
- In a small tracker or a short list of Discussions, read all the titles instead of searching.

Read every near match and give it one verdict. A stop from step 1 comes before any verdict here.

- **Duplicate, open**: propose a vote, and draft a comment (step 4) when we have something the thread lacks.
- **Duplicate, closed as completed**: check whether the fix or feature is in the release we run. Older release: the answer is an upgrade, no report. Latest release and still broken or missing: a new issue that links it (a regression, for a bug).
- **Duplicate, locked**: a new issue that links it.
- **Closed as not planned**: tell the user and stop.
- **Answered**: a reply, in this thread or a related one, shows an existing way to do it. Show the user how and stop. When that way falls short for our case and the maintainers asked for reasons to do more, tell the user both, and offer to post their case as a comment.
- **Related**: link it in the new issue with one line on how ours differs.

Done when: every search ran and every near match has a verdict.

## 3. Read the project's rules

- Templates. GitHub: `.github/ISSUE_TEMPLATE/` (`.yml` forms and `.md`), `.github/ISSUE_TEMPLATE.md`, `ISSUE_TEMPLATE.md`, `docs/ISSUE_TEMPLATE.md`, and the owner's `.github` repository, which holds org-wide defaults. GitLab: `.gitlab/issue_templates/`. Pick the one that fits the finding (bug, regression, feature). `ISSUE_TEMPLATE/config.yml` may disable blank issues or send questions to Discussions or a forum: follow it.
- `CONTRIBUTING.md`: title format, required details, issue language, AI-use disclosure policy.
- The issues and the README: the language, which picks the prose skill ([Maintainer text](#maintainer-text)).

Read remote files through `gh api` / `glab api`, or a shallow clone in the scratchpad when there are several.

Done when: the template (or its absence), the routing rules, the CONTRIBUTING rules and the writing language are known.

## 4. Write the draft

Every draft follows [Maintainer text](#maintainer-text).

With a template, follow it field by field. A YAML form is posted as a plain body, so rebuild what GitHub renders for a form submission: each field as `### <label>` followed by its value, `_No response_` for an empty optional field, checkboxes as `- [X] <label>`. Tick only boxes that are true. Maintainers and their bots read this shape.

Without a template, keep it short and exact:

- Bug title: the observed symptom, not the suspected cause, so it stays true if the diagnosis is wrong.
- Bug body: what happens; the minimal reproduction (exact commands, code, input); expected against actual; the environment (project version, OS, runtime) taken from evidence; links to related issues. A cause you found goes in as a possible cause with `file:line`.
- Feature title: the capability we need.
- Feature body: the use case (what we are trying to do, and why); what we tried, with each close candidate from step 1 and why it falls short; the behaviour we propose; links to related issues.

A vote needs no draft: a reaction counts the user in without a notification to everyone on the thread. A comment on a duplicate earns that notification with a use case or a fact the thread does not have yet. It is one or two plain sentences: we hit the same problem (or need the same feature), and our use case. For example: "I'd like this too. I use both apps on the same Mac, and I get confused about which one is which." A bug comment adds one line with our version and OS. Anything more goes in only when the thread lacks it and it helps the maintainer fix the problem, such as a shorter reproduction or a workaround. What we checked and ruled out goes to the user at step 5.

Save to the session scratchpad (or a new folder in the system temp directory): `<repo>-issue.md` with `# <title>` as line 1, a blank line, then the body; or `<repo>-issue-<number>-comment.md` with the body only. Screenshots and logs that help go beside it as files.

Done when: the draft file exists, every template field is filled, and every rule of Maintainer text was applied to it.

## 5. Approval gate

For each draft and revision, choose one way to share the file.

- If the user can open the file inside the app, **only link to it in chat**.
  Let the user click the link. Never launch an external editor in this case.
- Only if the app cannot open the file, give its path and open it externally.
  Use `open -e <file>` on macOS or `notepad <file>` on Windows to avoid starting
  a heavy IDE for a Markdown file. On Linux, use `xdg-open <file>`.

Keep the approval request brief. Include the following details.

- the target: a new issue on `O/R`, or a vote or a comment on #N with its link;
- why the bug or the missing feature is theirs, and what you could not verify;
- the near matches and their verdicts;
- the draft link or path and a note that they can edit the file directly.

Then end the turn and wait. Approval is an explicit yes in chat for this draft.
For any other reply, revise the file and repeat this step.

Done when: the user said yes to the current file.

## 6. Send

Read the file again first: the user may have edited it. Send its content unchanged. For a new issue, split it: line 1 without `# ` is the title; the text from line 3 goes to a separate body file.

These commands run the same on macOS, Linux and Windows (bash, zsh, Git Bash, PowerShell) because every body travels as a file. Only the title goes on the command line: quote it for the shell in use.

| Action | GitHub | GitLab |
|---|---|---|
| New issue | `gh issue create -R O/R -t "<title>" -F <body file>` | `glab issue create -R O/R -t "<title>" --description-file <body file> --yes` |
| Vote | `gh api repos/O/R/issues/<N>/reactions -f content=+1` | `glab api projects/<O%2FR>/issues/<N>/award_emoji -X POST -f name=thumbsup` |
| Comment | `gh issue comment <N> -R O/R -F <file>` | `glab api projects/<O%2FR>/issues/<N>/notes -X POST -F body=@<file>` |
| Vote on a discussion | `gh api graphql -f id=<id from the search> -f query='mutation($id:ID!){addUpvote(input:{subjectId:$id}){subject{upvoteCount}}}'` | none |
| Comment on a discussion | `gh discussion comment <N> -R O/R -F <file>` | none |
| Attach a file | add `--attach <file>` | add `--attach <file>` (experimental) |

Once the URL is confirmed, delete every file this report created in the scratchpad or temp folder: the draft, the body file, attachments, reproductions, clones and the templates a scan saved. The report now lives on the tracker. When the output is missing or unclear, keep the files and search the tracker for the exact title before any retry, so the report never goes out twice.

Done when: the command printed the issue or comment URL (or the vote counts on the thread), you gave the link to the user, and the report's temp files are gone.
