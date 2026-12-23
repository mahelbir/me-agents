export declare const BRIDGE_TOKEN_HEADER: string;
export declare const BRIDGE_STARTER_ENV: Record<string, string>;
export declare const BRIDGE_HOLD_MS: number;
export declare const BRIDGE_POLL_LIMIT_MS: number;
export declare const SELECTION_CHARACTER_LIMIT: number;
export declare const DRAFT_CHAT_ID: string;

export declare const bridgePollPathOf: (bridgePoll: {
  sessionFolder: string;
  ideCursor: string;
  isValidCheckSkipped: boolean;
}) => string;

export declare const bridgeSelectionPathOf: (bridgeChat: {
  sessionFolder: string;
  chatId: string;
  answerDeadline: number;
}) => string;

export declare const bridgeUsePathOf: (selectionUse: { chatId: string; selectionId: string }) => string;
