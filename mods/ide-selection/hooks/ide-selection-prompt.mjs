import { json as readStreamJson } from "node:stream/consumers";

import {
  BRIDGE_STARTER_PATH,
  findBridgeAddressPath,
  readBridgeAddress,
  requestBridge,
  spawnInBackground,
} from "../bridge/ide-selection-bridge-client.mjs";
import { bridgeSelectionPathOf } from "../bridge/ide-selection-bridge-contract.mjs";
import { ideSelectionContext, ideSelectionSentNote } from "../bridge/ide-selection-text.mjs";

const BRIDGE_ANSWER_LIMIT_MS = 1000;
const promptAppName = process.argv[2];

const promptOutputs = {
  codex: (selection) => ({
    ...(selection.isEmpty ? {} : { systemMessage: ideSelectionSentNote(selection, selection.ideName) }),
    hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: ideSelectionContext(selection) },
  }),
  antigravity: (selection) => ({ additional_context: ideSelectionContext(selection) }),
};

const takeSelection = async ({ cwd: sessionFolder, session_id: chatId }) => {
  const bridgeAddress = await readBridgeAddress(await findBridgeAddressPath());
  const selectionPath = bridgeSelectionPathOf({ sessionFolder, chatId, answerDeadline: Date.now() + BRIDGE_ANSWER_LIMIT_MS });
  try {
    return await requestBridge(bridgeAddress, selectionPath, BRIDGE_ANSWER_LIMIT_MS);
  } catch {
    spawnInBackground(BRIDGE_STARTER_PATH);
    return null;
  }
};

const promptInput = await readStreamJson(process.stdin);
const selection = promptInput.agent_id ? null : await takeSelection(promptInput);
if (selection) {
  process.stdout.write(JSON.stringify(promptOutputs[promptAppName](selection)));
}
