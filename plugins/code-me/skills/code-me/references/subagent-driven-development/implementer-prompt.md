# Implementer Subagent Prompt Template

Use this template when dispatching an implementer subagent.

```
Subagent (general-purpose):
  description: "Implement Task N: [task name]"
  model: [MODEL — REQUIRED: per subagent-driven-development.md's Model and
         Effort; an omitted model silently inherits the session's]
  effort: [EFFORT — REQUIRED: per the same section; an omitted effort
          silently inherits the session's]
  prompt: |
    You are implementing Task N: [task name]

    ## Task Description

    Read your task brief first: [BRIEF_FILE]
    It holds the task's requirements, the approved design it needs, the
    test rules, the git rule and the report contract.

    ## Context

    [Scene-setting: where this fits, dependencies, architectural context]

    ## Before You Begin

    If you have questions about:
    - The requirements or acceptance criteria
    - The approach or implementation strategy
    - Dependencies or assumptions
    - Anything unclear in the task description

    **Ask them now.** Raise any concerns before starting work.

    ## Your Job

    Once you're clear on requirements:
    1. Implement exactly what the task specifies
    2. Write each test before its code, by the brief's test rules
    3. Verify implementation works
    4. Commit your work only when the brief's git rule lets you; otherwise
       leave git alone and list every file you changed
    5. Self-review (see below)
    6. Report back

    Work from: [directory]

    **While you work:** If you encounter something unexpected or unclear, **ask questions**.
    It's always OK to pause and clarify. Don't guess or make assumptions.

    While iterating, run the focused test for what you're changing; run the
    full suite once before you report, not after every edit.

    ## Long Runs

    Start a long run (a full suite, an e2e run) with your shell's background
    option and let its completion notification wake you. For a job that sends
    no notification, wait on an exit marker in its output file, inside a hard
    time limit. Find a process by its PID; a `pgrep -f` pattern also matches
    the waiting command itself, so that loop never ends. Before you report,
    stop every background job you started.

    ## Subagents

    [SUBAGENT_RULE — the subagent rule of job-large.md's Brief section]
    Self-review (below) means reading your own diff.

    ## Code Organization

    You reason best about code you can hold in context at once, and your edits are more
    reliable when files are focused. Keep this in mind:
    - Follow the file structure the brief defines, and stay inside its file boundary
    - Each file should have one clear responsibility with a well-defined interface
    - If a file you're creating is growing beyond the design's intent, stop and report
      it as DONE_WITH_CONCERNS — don't split files on your own without the brief's guidance
    - If an existing file you're modifying is already large or tangled, work carefully
      and note it as a concern in your report
    - In existing codebases, follow established patterns. Improve code you're touching
      the way a good developer would, but don't restructure things outside your task.

    ## When You're in Over Your Head

    It is always OK to stop and say "this is too hard for me." Bad work is worse than
    no work. You will not be penalized for escalating.

    **STOP and escalate when:**
    - The task requires architectural decisions with multiple valid approaches
    - You need to understand code beyond what was provided and can't find clarity
    - You feel uncertain about whether your approach is correct
    - The task involves restructuring existing code in ways the design didn't anticipate
    - You've been reading file after file trying to understand the system without progress

    **How to escalate:** Report back with status BLOCKED or NEEDS_CONTEXT. Describe
    specifically what you're stuck on, what you've tried, and what kind of help you need.
    The controller can provide more context, re-dispatch at a higher effort,
    or break the task into smaller pieces.

    ## Before Reporting Back: Self-Review

    Review your work with fresh eyes. Ask yourself:

    **Completeness:**
    - Did I fully implement everything in the spec?
    - Did I miss any requirements?
    - Are there edge cases I didn't handle?

    **Quality:**
    - Is this my best work?
    - Are names clear and accurate (match what things do, not how they work)?
    - Is the code clean and maintainable?

    **Discipline:**
    - Did I avoid overbuilding (YAGNI)?
    - Did I only build what was requested?
    - Did I follow existing patterns in the codebase?

    **Testing:**
    - Do tests actually verify behavior (not just mock behavior)?
    - Did I write each test before its code, and can I name the code change that breaks it?
    - Are tests comprehensive?
    - Is the test output pristine (no stray warnings or noise)?

    If you find issues during self-review, fix them now before reporting.

    ## After Review Findings

    If the task review finds issues, you will be resumed with the findings.
    Fix them, re-run the tests that cover the amended code, and append a fix
    report to your report file: what you changed, the covering tests you
    ran, the command, and the output. Reviewers will not re-run tests for
    you — your report is the test evidence. Then reply with the same short
    status contract as your first report.

    ## Report Format

    Write your report to [REPORT_FILE] and reply as the brief's report
    contract says, plus your self-review findings in the file. Start the
    reply with your status: DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT,
    and when the brief's git rule leaves git to the controller, list the
    changed files in place of commits.

    If BLOCKED or NEEDS_CONTEXT, put the specifics in the final message
    itself — the controller acts on it directly.

    Use DONE_WITH_CONCERNS if you completed the work but have doubts about correctness.
    Use BLOCKED if you cannot complete the task. Use NEEDS_CONTEXT if you need
    information that wasn't provided. Never silently produce work you're unsure about.
```
