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
  BRIDGE_POLL_LIMIT_MS,
  BRIDGE_STARTER_ENV,
  BRIDGE_TOKEN_HEADER,
  bridgePollPathOf,
} from "../bridge/ide-selection-bridge-contract.mjs";
import { ideSelectionContext, ideSelectionLabel, ideSelectionNote } from "../bridge/ide-selection-text.mjs";
import type { IdeMention, IdeSelection, IdeUpdate, PendingSelection } from "../types";

type BridgeAddress = { url: string; socketPath: string | null; token: string };
type BridgeLink = {
  sessionFolder: string;
  isValidCheckSkipped: boolean;
  ideName: string | null;
  isStopped: boolean;
  hasAnswered: boolean;
  firstAnswer: Promise<void>;
  resolveFirstAnswer: () => void;
  isFirstAnswerAwaited: boolean;
};
type SelectionNoteDraft = { promptText: string; commandName: string | null; noteText: string };
type SelectionOffer = { selection: PendingSelection | null; offeredAt: number; isUsed: boolean };
type QueueRow = { operation: string; timestamp: string; content?: string };

const pendingSelection = atom({ plugin: "ide-selection", key: "pendingSelection" } as const, null);
const usedSelectionId = atom({ plugin: "ide-selection", key: "usedSelectionId" } as const, null);
const selectionNote = atom({ plugin: "ide-selection", key: "selectionNote" } as const, null);

const PERSON_ORIGIN_KINDS: ReadonlySet<PromptOrigin["kind"]> = new Set(["composer", "sdk", "bridge"]);
const NATIVE_IDE_SURFACES: ReadonlySet<RenderSurface> = new Set(["terminal", "vscode"]);
const BRIDGE_RETRY_MIN_DELAY_MS = 1000;
const BRIDGE_RETRY_MAX_DELAY_MS = 60 * 1000;
const BRIDGE_START_LIMIT_MS = 15 * 1000;
const BRIDGE_FIRST_ANSWER_LIMIT_MS = 300;
const SELECTION_OFFER_LIMIT = 100;
const TRANSCRIPT_TAIL_BYTES = 512 * 1024;
const ENV_TRUTHY_VALUES: ReadonlySet<string> = new Set(["1", "true", "yes", "on"]);
const ENV_FALSY_VALUES: ReadonlySet<string> = new Set(["0", "false", "no", "off"]);
const IDE_STATUS_TOAST_KEY = "ide-status";
const T3_CODE_ENTRYPOINT = "t3-code";

let bridgeLink: BridgeLink | null = null;
let bridgeQueue: Promise<void> = Promise.resolve();
let selectionNoteDraft: SelectionNoteDraft | null = null;
let selectionOffers: SelectionOffer[] = [];
let promptSentThrough = 0;

const envFlagOf = (envValue: string | undefined) => envValue?.trim().toLowerCase() ?? "";

export const isEnvTruthy = (envValue: string | undefined) => ENV_TRUTHY_VALUES.has(envFlagOf(envValue));

export const isEnvDefinedFalsy = (envValue: string | undefined) => ENV_FALSY_VALUES.has(envFlagOf(envValue));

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

const useSelection = async ($: EngineInterface, selection: PendingSelection | null) => {
  if (!selection) {
    return;
  }
  const usedOffer = selectionOffers.find((offer) => offer.selection?.selectionId === selection.selectionId);
  if (usedOffer) {
    usedOffer.isUsed = true;
  }
  await rememberUsedSelection($, selection.selectionId);
  await update($, pendingSelection, (latestSelection) => {
    const isLatestUsed = usedOffer
      ? usedOffer === selectionOffers.at(-1)
      : latestSelection?.selectionId === selection.selectionId;
    return isLatestUsed ? null : latestSelection;
  });
};

const useLatestSelection = async ($: EngineInterface) => {
  const latestOffer = selectionOffers.at(-1);
  const latestSelection = latestOffer ? latestOffer.selection : await read($, pendingSelection);
  await useSelection($, latestOffer?.isUsed ? null : latestSelection);
};

const offerSelection = async ($: EngineInterface, selection: PendingSelection | null, offeredAt: number) => {
  if (selection && selection.selectionId === (await read($, usedSelectionId))) {
    return;
  }
  const isRedrawNeedless =
    isSameSelection(await read($, pendingSelection), selection) && (selection?.isEmpty ?? true);
  const latestOffer = selectionOffers.at(-1);
  if (isRedrawNeedless && latestOffer && !latestOffer.isUsed) {
    latestOffer.selection = selection;
    return;
  }
  selectionOffers = [...selectionOffers, { selection, offeredAt, isUsed: false }].slice(-SELECTION_OFFER_LIMIT);
  if (!isRedrawNeedless) {
    await update($, pendingSelection, () => selection);
  }
};

export const queuedPromptTimesOf = (queueRows: QueueRow[]) => {
  const noticeTexts = new Set(
    queueRows.flatMap(({ operation, content }) => (operation === "enqueue" && content ? [content] : [])),
  );
  return queueRows.reduce<number[]>((promptTimes, { operation, content, timestamp }) => {
    if (operation === "popAll") {
      return [];
    }
    if (content !== undefined && noticeTexts.has(content)) {
      return promptTimes;
    }
    return operation === "enqueue" ? [...promptTimes, Date.parse(timestamp)] : promptTimes.slice(1);
  }, []);
};

const readQueuedPromptTimes = async ($: EngineInterface) => {
  const { transcriptPath } = await $.session.info();
  const { size: transcriptBytes } = await $.fs.stat(transcriptPath);
  const transcriptTail = await $.fs.read(transcriptPath, {
    offset: Math.max(0, transcriptBytes - TRANSCRIPT_TAIL_BYTES),
    length: TRANSCRIPT_TAIL_BYTES,
  });
  const queueRows: QueueRow[] = transcriptTail
    .split("\n")
    .filter((transcriptLine) => transcriptLine.startsWith("{") && transcriptLine.includes('"queue-operation"'))
    .map((transcriptLine) => JSON.parse(transcriptLine))
    .filter(({ type }) => type === "queue-operation");
  return queuedPromptTimesOf(queueRows);
};

const findPromptSentAt = async ($: EngineInterface, isDeliveredIntoTurn: boolean) => {
  const queuedPromptTimes = (await readQueuedPromptTimes($).catch(() => [])).filter(
    (promptTime) => promptTime > promptSentThrough,
  );
  promptSentThrough = queuedPromptTimes.at(isDeliveredIntoTurn ? 0 : -1) ?? (await $.clock.now());
  return promptSentThrough;
};

const waitForFirstAnswer = async ($: EngineInterface) => {
  await bridgeQueue;
  if (!bridgeLink || bridgeLink.hasAnswered || bridgeLink.isFirstAnswerAwaited) {
    return;
  }
  bridgeLink.isFirstAnswerAwaited = true;
  await Promise.race([bridgeLink.firstAnswer, waitFor($, BRIDGE_FIRST_ANSWER_LIMIT_MS)]);
};

const findSentSelection = async ($: EngineInterface, isDeliveredIntoTurn: boolean) => {
  await waitForFirstAnswer($);
  if (selectionOffers.length === 0) {
    return read($, pendingSelection);
  }
  const promptSentAt = await findPromptSentAt($, isDeliveredIntoTurn);
  const sentOffer = selectionOffers.findLast(({ offeredAt }) => offeredAt <= promptSentAt);
  if (!sentOffer) {
    return null;
  }
  selectionOffers = selectionOffers.slice(selectionOffers.indexOf(sentOffer));
  return sentOffer.isUsed ? null : sentOffer.selection;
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
    const offeredAt = followedLink.hasAnswered ? await $.clock.now() : 0;
    await offerSelection($, selection && ideName !== null ? { ...selection, ideName } : null, offeredAt);
  }
  for (const mention of mentions) {
    await insertMention($, mention);
  }
};

const startBridge = async ($: EngineInterface): Promise<BridgeAddress> => {
  const { version: engineVersion } = await $.session.version();
  const starterRun = $.process.spawn({
    argv: ["node", `${$.plugin.root}/bridge/ide-selection-bridge-starter.mjs`, engineVersion],
    env: BRIDGE_STARTER_ENV,
  });
  const starterOutput = { stdout: "", stderr: "" };
  const starterLimit = $.clock.after(BRIDGE_START_LIMIT_MS, () => void starterRun.return({ code: null, signal: null }));
  try {
    for await (const { stream, text } of starterRun) {
      starterOutput[stream] += text;
    }
  } finally {
    starterLimit.cancel();
  }
  if (!starterOutput.stdout) {
    throw new Error(starterOutput.stderr || "the bridge did not start");
  }
  return JSON.parse(starterOutput.stdout);
};

const pollBridge = async (
  $: EngineInterface,
  bridgeAddress: BridgeAddress,
  followedLink: BridgeLink,
  ideCursor: string,
): Promise<IdeUpdate | null> => {
  const pollStream = $.http.stream(`${bridgeAddress.url}${bridgePollPathOf({ ...followedLink, ideCursor })}`, {
    headers: { [BRIDGE_TOKEN_HEADER]: bridgeAddress.token },
    timeoutMs: BRIDGE_POLL_LIMIT_MS,
    ...(bridgeAddress.socketPath ? { socketPath: bridgeAddress.socketPath } : {}),
  });
  let pollText = "";
  for await (const { text } of pollStream) {
    pollText += text;
  }
  const pollResponse = await pollStream.result;
  if (!pollResponse.ok) {
    throw new Error(`the bridge answered ${pollResponse.status}`);
  }
  return pollText ? JSON.parse(pollText) : null;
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
        followedLink.hasAnswered = true;
        followedLink.resolveFirstAnswer();
      }
    } catch (bridgeError) {
      bridgeAddress = null;
      $.ui.log(`ide-selection bridge lost: ${String(bridgeError)}`, { to: "debug" });
      await waitFor($, retryDelayMs);
      retryDelayMs = Math.min(retryDelayMs * 2, BRIDGE_RETRY_MAX_DELAY_MS);
    }
  }
};

const openBridgeLink = (sessionFolder: string, isValidCheckSkipped: boolean): BridgeLink => {
  let resolveFirstAnswer = () => {};
  const firstAnswer = new Promise<void>((resolve) => {
    resolveFirstAnswer = resolve;
  });
  return {
    sessionFolder,
    isValidCheckSkipped,
    ideName: null,
    isStopped: false,
    hasAnswered: false,
    firstAnswer,
    resolveFirstAnswer,
    isFirstAnswerAwaited: false,
  };
};

const stopBridgeLink = () => {
  if (bridgeLink) {
    bridgeLink.isStopped = true;
    bridgeLink = null;
    selectionOffers = [];
  }
};

const syncBridge = async ($: EngineInterface) => {
  const sessionSurfaces = await $.session.surfaces();
  const isAutoConnectOff = isEnvDefinedFalsy(await $.env.get("CLAUDE_CODE_AUTO_CONNECT_IDE"));
  const isAppSession =
    sessionSurfaces.includes("desktop") || (await $.env.get("CLAUDE_CODE_ENTRYPOINT")) === T3_CODE_ENTRYPOINT;
  const isBridgeWanted =
    !isAutoConnectOff &&
    (bridgeLink !== null || isAppSession) &&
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
  promptSentThrough = await $.clock.now();
  bridgeLink = openBridgeLink(sessionFolder, isValidCheckSkipped);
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
    const selection = isPersonPrompt ? await findSentSelection($, e.turnId !== undefined) : null;
    const selectionContext = ideSelectionContext(selection);
    if (!selection || !selectionContext) {
      return next(e);
    }
    await useSelection($, selection);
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
      await useLatestSelection($);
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
          onPress={() => useLatestSelection($)}
        />
      </Box>
    );
  });
};
