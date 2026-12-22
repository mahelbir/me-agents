import { json as readStreamJson } from "node:stream/consumers";

import { takeBridgeSelection } from "../bridge/ide-selection-bridge-client.mjs";
import { ideSelectionContext, ideSelectionSentNote } from "../bridge/ide-selection-text.mjs";

const promptAppName = process.argv[2];

const promptOutputs = {
  codex: (selection) => ({
    ...(selection.isEmpty ? {} : { systemMessage: ideSelectionSentNote(selection, selection.ideName) }),
    hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: ideSelectionContext(selection) },
  }),
  antigravity: (selection) => ({ additional_context: ideSelectionContext(selection) }),
};

const { cwd: sessionFolder, session_id: chatId, agent_id: subagentId } = await readStreamJson(process.stdin);
const selection = subagentId ? null : await takeBridgeSelection({ sessionFolder, chatId });
if (selection) {
  process.stdout.write(JSON.stringify(promptOutputs[promptAppName](selection)));
}
