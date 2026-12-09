# Handling a Report That Isn't DONE

Part of subagent-driven-development.

**DONE_WITH_CONCERNS:** The implementer completed the work but flagged doubts. Read the concerns and the report's Open points section before proceeding, and decide each item in the same fix round. If the concerns are about correctness or scope, address them before review. If they're observations (e.g., "this file is getting large"), note them and proceed to review.

**NEEDS_CONTEXT:** The implementer needs information that wasn't provided. Provide the missing context and re-dispatch.

**BLOCKED:** The implementer cannot complete the task. Assess the blocker:
1. If it's a context problem, provide more context and re-dispatch with the same model
2. If the task requires more reasoning, re-dispatch one step up per subagent-driven-development.md's Model Selection
3. If the task is too large, break it into smaller pieces
4. If the design itself is wrong, decide the correction, ledger it as a `Decision:` line, and re-dispatch with the decision carried in the dispatch

**Never** ignore an escalation or force the same model to retry without changes. If the implementer said it's stuck, something needs to change.
