export const BRIDGE_TOKEN_HEADER = "x-ide-selection-token";
export const BRIDGE_STARTER_ENV = { NODE_USE_SYSTEM_CA: "0" };
export const BRIDGE_HOLD_MS = 4 * 60 * 1000;
export const BRIDGE_POLL_LIMIT_MS = BRIDGE_HOLD_MS + 30 * 1000;
export const SELECTION_CHARACTER_LIMIT = 2000;
export const DRAFT_CHAT_ID = "";

export const bridgePollPathOf = ({ sessionFolder, ideCursor, isValidCheckSkipped }) =>
  `/ide?${new URLSearchParams({ folder: sessionFolder, cursor: ideCursor, skipValidCheck: isValidCheckSkipped ? "1" : "0" })}`;

export const bridgeSelectionPathOf = ({ sessionFolder, chatId, answerDeadline }) =>
  `/selection?${new URLSearchParams({ folder: sessionFolder, chat: chatId, deadline: answerDeadline })}`;

export const bridgeUsePathOf = ({ chatId, selectionId }) => `/use?${new URLSearchParams({ chat: chatId, selection: selectionId })}`;
