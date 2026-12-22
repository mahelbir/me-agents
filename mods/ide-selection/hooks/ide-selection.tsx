import { atom, memberOf, read, update } from "claude-code";
import type {
  EngineInterface,
  PromptBox,
  PromptOrigin,
  Register,
  RenderSurface,
  SessionAppendInput,
} from "claude-code";

import {
  BRIDGE_HOLD_MS,
  BRIDGE_STARTER_ENV,
  BRIDGE_TOKEN_HEADER,
  SELECTION_CHARACTER_LIMIT,
  bridgePollPathOf,
} from "../bridge/ide-selection-bridge-contract.mjs";
import type { IdeMention, IdeSelection, IdeUpdate, PendingSelection } from "../types";

type BridgeAddress = { url: string; socketPath: string | null; token: string };
type BridgeLink = { sessionFolder: string; isValidCheckSkipped: boolean; ideName: string | null; isStopped: boolean };
type SelectionNoteDraft = { promptText: string; commandName: string | null; noteText: string };

const pendingSelection = atom({ plugin: "ide-selection", key: "pendingSelection" } as const, null);
const usedSelectionId = atom({ plugin: "ide-selection", key: "usedSelectionId" } as const, null);
const selectionNote = atom({ plugin: "ide-selection", key: "selectionNote" } as const, null);

const PERSON_ORIGIN_KINDS: ReadonlySet<PromptOrigin["kind"]> = new Set(["composer", "sdk", "bridge"]);
const NATIVE_IDE_SURFACES: ReadonlySet<RenderSurface> = new Set(["terminal", "vscode"]);
const BRIDGE_POLL_GRACE_MS = 30 * 1000;
const BRIDGE_RETRY_MIN_DELAY_MS = 1000;
const BRIDGE_RETRY_MAX_DELAY_MS = 60 * 1000;
const ENV_TRUTHY_VALUES: ReadonlySet<string> = new Set(["1", "true", "yes", "on"]);
const ENV_FALSY_VALUES: ReadonlySet<string> = new Set(["0", "false", "no", "off"]);
const IDE_STATUS_TOAST_KEY = "ide-status";

let bridgeLink: BridgeLink | null = null;
let bridgeQueue: Promise<void> = Promise.resolve();
let selectionNoteDraft: SelectionNoteDraft | null = null;

export const fileNameOf = (filePath: string) => filePath.split(/[\\/]/).pop() || filePath;

const envFlagOf = (envValue: string | undefined) => envValue?.trim().toLowerCase() ?? "";

export const isEnvTruthy = (envValue: string | undefined) => ENV_TRUTHY_VALUES.has(envFlagOf(envValue));

export const isEnvDefinedFalsy = (envValue: string | undefined) => ENV_FALSY_VALUES.has(envFlagOf(envValue));

const selectionLinesOf = (selection: IdeSelection) => {
  const selectionLineCount = selection.lineEnd - selection.lineStart + 1;
  return `${selectionLineCount} ${selectionLineCount === 1 ? "line" : "lines"}`;
};

export const ideSelectionLabel = (selection: IdeSelection) =>
  selection.isEmpty
    ? `⧉ In ${fileNameOf(selection.filePath)}`
    : `⧉ ${selectionLinesOf(selection)} selected · ${fileNameOf(selection.filePath)}`;

export const ideSelectionNote = (selection: IdeSelection, ideName: string) =>
  `⧉ Selected ${selectionLinesOf(selection)} from ${selection.displayPath} in ${ideName}`;

export const ideSelectionContext = (selection: IdeSelection | null) => {
  if (!selection?.filePath) {
    return null;
  }
  if (selection.isEmpty) {
    return `The user opened the file ${selection.filePath} in the IDE. This may or may not be related to the current task.`;
  }
  const selectionText =
    selection.text.length > SELECTION_CHARACTER_LIMIT
      ? `${selection.text.slice(0, SELECTION_CHARACTER_LIMIT)}\n... (truncated)`
      : selection.text;
  return `The user selected the lines ${selection.lineStart} to ${selection.lineEnd} from ${selection.filePath}:\n${selectionText}\n\nThis may or may not be related to the current task.`;
};

export const isSameSelection = (selection: IdeSelection | null, otherSelection: IdeSelection | null) =>
  ideSelectionContext(selection) === ideSelectionContext(otherSelection);

export const ideMentionText = (mention: IdeMention) => {
  if (mention.lineStart === null || mention.lineEnd === null) {
    return `@${mention.filePath}`;
  }
  return mention.lineEnd === mention.lineStart
    ? `@${mention.filePath}#L${mention.lineStart}`
    : `@${mention.filePath}#L${mention.lineStart}-${mention.lineEnd}`;
};

export const ideMentionFillText = (mention: IdeMention, promptBox: PromptBox) => {
  const characterBeforeCursor = promptBox.text[promptBox.cursor - 1];
  const hasWordBeforeCursor = characterBeforeCursor !== undefined && !/\s/.test(characterBeforeCursor);
  return `${hasWordBeforeCursor ? " " : ""}${ideMentionText(mention)} `;
};

const isSelectionReadDenied = async ($: EngineInterface, selection: IdeSelection) => {
  const readCheck = await $.tool.check({ tool: "Read", input: { file_path: selection.filePath } }).catch(() => null);
  return readCheck?.decision === "deny";
};

const isIdeContextDisabled = async ($: EngineInterface) =>
  isEnvTruthy(await $.env.get("CLAUDE_CODE_DISABLE_ATTACHMENTS")) || isEnvTruthy(await $.env.get("CLAUDE_CODE_SIMPLE"));

const rememberUsedSelection = ($: EngineInterface, selectionId: string) =>
  update($, usedSelectionId, () => selectionId, { lasts: "transcript" }).catch(() =>
    update($, usedSelectionId, () => selectionId),
  );

const rememberSelectionNote = ($: EngineInterface, requestId: string, noteText: string) =>
  update($, memberOf(selectionNote, { requestId }), () => noteText, { lasts: "transcript" }).catch(() =>
    update($, memberOf(selectionNote, { requestId }), () => noteText),
  );

const isNotedRow = (promptRow: SessionAppendInput["message"], { promptText, commandName }: SelectionNoteDraft) => {
  const promptRowText = promptRow.content
    .flatMap((contentBlock) => (contentBlock.type === "text" ? [contentBlock.text] : []))
    .join("\n");
  return commandName === null
    ? promptRowText === promptText
    : promptRowText.includes(`<command-name>/${commandName}</command-name>`);
};

const usePendingSelection = async ($: EngineInterface, selection: PendingSelection | null) => {
  if (!selection) {
    return;
  }
  await rememberUsedSelection($, selection.selectionId);
  await update($, pendingSelection, (latestSelection) =>
    latestSelection?.selectionId === selection.selectionId ? null : latestSelection,
  );
};

const offerSelection = async ($: EngineInterface, selection: PendingSelection | null) => {
  if (selection && selection.selectionId === (await read($, usedSelectionId))) {
    return;
  }
  const isRedrawNeedless = isSameSelection(await read($, pendingSelection), selection) && (selection?.isEmpty ?? true);
  if (!isRedrawNeedless) {
    await update($, pendingSelection, () => selection);
  }
};

const insertMention = async ($: EngineInterface, mention: IdeMention) => {
  if (!(await $.session.surfaces()).includes("desktop")) {
    return;
  }
  const promptBox = await $.prompt.read();
  const mentionFill = await $.prompt.fill({ text: ideMentionFillText(mention, promptBox), mode: "insert" });
  if (!mentionFill.isFilled) {
    $.ui.log(`ide-selection mention not inserted: ${mentionFill.refusal ?? "refused"}`, { to: "debug" });
  }
};

const applyIdeUpdate = async ($: EngineInterface, followedLink: BridgeLink, ideUpdate: IdeUpdate) => {
  const { ideName, selection, mentions } = ideUpdate;
  const earlierIdeName = followedLink.ideName;
  followedLink.ideName = ideName;
  if (ideName !== null && earlierIdeName === null) {
    $.ui.toast(undefined, { place: "bar", key: IDE_STATUS_TOAST_KEY });
  } else if (ideName === null && earlierIdeName !== null) {
    $.ui.toast(`${earlierIdeName} disconnected`, { place: "bar", key: IDE_STATUS_TOAST_KEY });
  }
  if (selection !== undefined) {
    await offerSelection($, selection && ideName !== null ? { ...selection, ideName } : null);
  }
  for (const mention of mentions) {
    await insertMention($, mention);
  }
};

const startBridge = async ($: EngineInterface): Promise<BridgeAddress> => {
  const { version: engineVersion } = await $.session.version();
  const { CLAUDE_PLUGIN_DATA = "" } = await $.process.hookEnv();
  const starterRun = await $.process.run(
    ["node", `${$.plugin.root}/bridge/ide-selection-bridge-starter.mjs`, engineVersion],
    { env: { ...BRIDGE_STARTER_ENV, CLAUDE_PLUGIN_DATA } },
  );
  if (starterRun.exitCode !== 0) {
    throw new Error(starterRun.stderr);
  }
  return JSON.parse(starterRun.stdout);
};

const pollBridge = async (
  $: EngineInterface,
  bridgeAddress: BridgeAddress,
  followedLink: BridgeLink,
  ideCursor: string,
): Promise<IdeUpdate | null> => {
  const pollResponse = await $.http.fetch(`${bridgeAddress.url}${bridgePollPathOf({ ...followedLink, ideCursor })}`, {
    headers: { [BRIDGE_TOKEN_HEADER]: bridgeAddress.token },
    timeoutMs: BRIDGE_HOLD_MS + BRIDGE_POLL_GRACE_MS,
    ...(bridgeAddress.socketPath ? { socketPath: bridgeAddress.socketPath } : {}),
  });
  if (!pollResponse.ok) {
    throw new Error(`the bridge answered ${pollResponse.status}`);
  }
  return pollResponse.text ? JSON.parse(pollResponse.text) : null;
};

const waitFor = ($: EngineInterface, waitMs: number) =>
  new Promise<void>((resolve) => {
    $.clock.after(waitMs, () => resolve());
  });

const followBridge = async ($: EngineInterface, followedLink: BridgeLink) => {
  let bridgeAddress: BridgeAddress | null = null;
  let ideCursor = "";
  let retryDelayMs = BRIDGE_RETRY_MIN_DELAY_MS;
  while (!followedLink.isStopped) {
    try {
      bridgeAddress ??= await startBridge($);
      const ideUpdate = await pollBridge($, bridgeAddress, followedLink, ideCursor);
      retryDelayMs = BRIDGE_RETRY_MIN_DELAY_MS;
      if (ideUpdate && !followedLink.isStopped) {
        ideCursor = ideUpdate.ideCursor;
        await applyIdeUpdate($, followedLink, ideUpdate);
      }
    } catch (bridgeError) {
      bridgeAddress = null;
      $.ui.log(`ide-selection bridge lost: ${String(bridgeError)}`, { to: "debug" });
      await waitFor($, retryDelayMs);
      retryDelayMs = Math.min(retryDelayMs * 2, BRIDGE_RETRY_MAX_DELAY_MS);
    }
  }
};

const stopBridgeLink = () => {
  if (bridgeLink) {
    bridgeLink.isStopped = true;
    bridgeLink = null;
  }
};

const syncBridge = async ($: EngineInterface) => {
  const sessionSurfaces = await $.session.surfaces();
  const isAutoConnectOff = isEnvDefinedFalsy(await $.env.get("CLAUDE_CODE_AUTO_CONNECT_IDE"));
  const isBridgeWanted =
    !isAutoConnectOff &&
    (bridgeLink !== null || sessionSurfaces.includes("desktop")) &&
    !sessionSurfaces.some((surface) => NATIVE_IDE_SURFACES.has(surface));
  const sessionFolder = await $.session.root();
  if (bridgeLink && (!isBridgeWanted || bridgeLink.sessionFolder !== sessionFolder)) {
    stopBridgeLink();
    await update($, pendingSelection, () => null);
  }
  if (!isBridgeWanted || bridgeLink) {
    return;
  }
  const isValidCheckSkipped = isEnvTruthy(await $.env.get("CLAUDE_CODE_IDE_SKIP_VALID_CHECK"));
  bridgeLink = { sessionFolder, isValidCheckSkipped, ideName: null, isStopped: false };
  void followBridge($, bridgeLink).catch((followError) =>
    $.ui.log(`ide-selection bridge left: ${String(followError)}`, { to: "debug" }),
  );
};

const queueBridgeSync = ($: EngineInterface) => {
  bridgeQueue = bridgeQueue
    .then(() => syncBridge($))
    .catch((syncError) => $.ui.log(`ide-selection bridge sync failed: ${String(syncError)}`, { to: "debug" }));
  return bridgeQueue;
};

export const register: Register = (on) => {
  on("session.start", async ($, e, next) => {
    const sessionStart = await next(e);
    void queueBridgeSync($);
    return sessionStart;
  });

  on("session.attach", { surface: "desktop" }, async ($, e, next) => {
    const sessionAttach = await next(e);
    void queueBridgeSync($);
    return sessionAttach;
  });

  on("classic.CwdChanged", async ($, e, next) => {
    const cwdChange = await next(e);
    void queueBridgeSync($);
    return cwdChange;
  });

  on("prompt.submit", async ($, e, next) => {
    const isPersonPrompt = !e.isMeta && PERSON_ORIGIN_KINDS.has(e.origin.kind);
    const selection = isPersonPrompt ? await read($, pendingSelection) : null;
    const selectionContext = ideSelectionContext(selection);
    if (!selection || !selectionContext) {
      return next(e);
    }
    await usePendingSelection($, selection);
    if ((await isIdeContextDisabled($)) || (await isSelectionReadDenied($, selection))) {
      return next(e);
    }
    selectionNoteDraft = selection.isEmpty
      ? null
      : {
          promptText: e.text,
          commandName: e.command?.name ?? null,
          noteText: ideSelectionNote(selection, selection.ideName),
        };
    const promptSubmit = await next({ ...e, context: [...(e.context ?? []), selectionContext] });
    if (promptSubmit.drop) {
      selectionNoteDraft = null;
    }
    return promptSubmit;
  });

  on("classic.SessionStart", async ($, e, next) => {
    const sessionStart = await next(e);
    if (e.source === "clear" && bridgeLink) {
      stopBridgeLink();
      void queueBridgeSync($);
    }
    return sessionStart;
  });

  on("session.append", { door: ["prompt", "command"] }, async ($, e, next) => {
    const sessionAppend = await next(e);
    const noteDraft = selectionNoteDraft;
    const isNotedPromptRow =
      noteDraft !== null &&
      !e.agentId &&
      !sessionAppend.deny &&
      e.message.type === "user" &&
      !e.message.isMeta &&
      isNotedRow(e.message, noteDraft);
    if (noteDraft && isNotedPromptRow) {
      selectionNoteDraft = null;
      await rememberSelectionNote($, e.uuid, noteDraft.noteText);
    }
    return sessionAppend;
  });

  on("command.run", async ($, e, next) => {
    const commandRun = await next(e);
    const isLocalCommandOutput = commandRun.text !== undefined && PERSON_ORIGIN_KINDS.has(e.origin.kind);
    if (isLocalCommandOutput) {
      await usePendingSelection($, await read($, pendingSelection));
    }
    return commandRun;
  });

  on("ui.render", { component: "UserMessage" }, async ($, e, next) => {
    if (e.surface !== "desktop") {
      return next(e);
    }
    const noteText = await read($, memberOf(selectionNote, e));
    const userMessageRow = await next(e);
    if (!noteText) {
      return userMessageRow;
    }
    const { Box, Text } = $.ui.resolve(e);
    return (
      <Box flexDirection="column">
        {userMessageRow}
        <Text dimColor>⎿ {noteText}</Text>
      </Box>
    );
  });

  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    if (e.surface !== "desktop" || e.props.hasSurvey) {
      return next(e);
    }
    const selection = await read($, pendingSelection);
    if (!selection) {
      return next(e);
    }
    const { Box, Button, Text } = $.ui.resolve(e);
    return (
      <Box flexDirection="row" gap={1}>
        <Text dimColor>{ideSelectionLabel(selection)}</Text>
        <Button
          key="dismiss-selection"
          label="×"
          role="dismiss"
          plain
          dimColor
          onPress={() => usePendingSelection($, selection)}
        />
      </Box>
    );
  });
};
