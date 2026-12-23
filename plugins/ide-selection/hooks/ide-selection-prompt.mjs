import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { json as readStreamJson } from "node:stream/consumers";

import { takeBridgeSelection } from "../bridge/ide-selection-bridge-client.mjs";
import { ideSelectionContext, ideSelectionSentNote } from "../bridge/ide-selection-text.mjs";

const promptAppName = process.argv[2];
const CODEX_SCRIPT_SOURCE = "exec";

const promptOutputs = {
  codex: (selection) => ({
    ...(selection.isEmpty ? {} : { systemMessage: ideSelectionSentNote(selection, selection.ideName) }),
    hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: ideSelectionContext(selection) },
  }),
  antigravity: (selection) => ({ additional_context: ideSelectionContext(selection) }),
};

const readChatSource = async (transcriptPath) => {
  try {
    for await (const transcriptLine of createInterface({ input: createReadStream(transcriptPath) })) {
      return JSON.parse(transcriptLine).payload.source;
    }
  } catch {
    return null;
  }
};

const {
  cwd: sessionFolder,
  session_id: chatId,
  agent_id: subagentId,
  transcript_path: transcriptPath,
} = await readStreamJson(process.stdin);
const isPersonChat = !subagentId && (await readChatSource(transcriptPath)) !== CODEX_SCRIPT_SOURCE;
const selection = isPersonChat ? await takeBridgeSelection({ sessionFolder, chatId }) : null;
if (selection) {
  process.stdout.write(JSON.stringify(promptOutputs[promptAppName](selection)));
}
