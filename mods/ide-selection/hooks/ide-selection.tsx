import { atom, memberOf, read, update } from "claude-code";
import type {
  EngineInterface,
  FsAncestorPart,
  HookStream,
  ProcessSpawnChunk,
  ProcessSpawnResult,
  PromptBox,
  PromptOrigin,
  Register,
  RenderSurface,
  SessionAppendInput,
} from "claude-code";

import { BRIDGE_SKIP_VALID_CHECK_FLAG, SELECTION_CHARACTER_LIMIT } from "../bridge/ide-selection-bridge-contract.mjs";
import type { IdeConnection, IdeMention, IdeSelection } from "../types";

type BridgeEvent =
  | { kind: "connected"; ideName: string }
  | { kind: "disconnected" }
  | ({ kind: "selection" } & IdeSelection)
  | ({ kind: "mention" } & IdeMention);

const BRIDGE_EVENT_KINDS: ReadonlySet<BridgeEvent["kind"]> = new Set(["connected", "disconnected", "selection", "mention"]);

type BridgeStream = HookStream<ProcessSpawnChunk, ProcessSpawnResult>;

const IDE_CONNECTION_REF = { plugin: "ide-selection", key: "connection" } as const;
const ideConnection = atom(IDE_CONNECTION_REF, null);
const selectionNote = atom({ plugin: "ide-selection", key: "selectionNote" } as const, null);
const hasSelectionNotes = atom({ plugin: "ide-selection", key: "hasSelectionNotes" } as const, false);
const instructionPaths = atom({ plugin: "ide-selection", key: "instructionPaths" } as const, []);

const PERSON_ORIGIN_KINDS: ReadonlySet<PromptOrigin["kind"]> = new Set(["composer", "sdk", "bridge"]);
const NATIVE_IDE_SURFACES: ReadonlySet<RenderSurface> = new Set(["terminal", "vscode"]);
const DETACHED_BRIDGE_STOP_MS = 10 * 60 * 1000;
const NESTED_INSTRUCTION_NAMES = ["CLAUDE.md", ".claude/CLAUDE.md", "CLAUDE.local.md"];
const ENV_TRUTHY_VALUES: ReadonlySet<string> = new Set(["1", "true", "yes", "on"]);
const ENV_FALSY_VALUES: ReadonlySet<string> = new Set(["0", "false", "no", "off"]);
const IDE_STATUS_TOAST_KEY = "ide-status";

let bridgeStream: BridgeStream | null = null;
let bridgeFolder: string | null = null;
let bridgeQueue: Promise<void> = Promise.resolve();
let pendingSelectionNote: { promptText: string; noteText: string } | null = null;
let hasSelectionNotesCache: boolean | null = null;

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

const instructionContextOf = (instructionPart: FsAncestorPart) =>
  `Contents of ${instructionPart.path}:\n\n${instructionPart.content}`;

const nestedInstructionsOf = async ($: EngineInterface, filePath: string) => {
  const knownInstructionPaths = new Set(await read($, instructionPaths));
  const instructionFiles = await $.session
    .root()
    .then((sessionRoot) => $.fs.ancestors({ names: NESTED_INSTRUCTION_NAMES, of: filePath, below: sessionRoot }))
    .catch(() => []);
  const instructionParts = instructionFiles.flatMap((instructionFile) => instructionFile.parts);
  return instructionParts.filter(
    (instructionPart, partIndex) =>
      !knownInstructionPaths.has(instructionPart.path) &&
      instructionParts.findIndex((otherPart) => otherPart.path === instructionPart.path) === partIndex,
  );
};

const rememberInstructionPaths = ($: EngineInterface, newInstructionPaths: readonly string[]) =>
  update($, instructionPaths, (knownInstructionPaths) => [...new Set([...knownInstructionPaths, ...newInstructionPaths])]);

const promptRowTextOf = (promptRow: SessionAppendInput["message"]) =>
  promptRow.content.find((contentBlock) => contentBlock.type === "text")?.text;

export const parseBridgeEvent = (bridgeLine: string): BridgeEvent | null => {
  try {
    const bridgeEvent = JSON.parse(bridgeLine);
    return BRIDGE_EVENT_KINDS.has(bridgeEvent?.kind) ? bridgeEvent : null;
  } catch {
    return null;
  }
};

const changeIdeConnection = async (
  $: EngineInterface,
  change: (connection: IdeConnection | null) => IdeConnection | null,
) => {
  for (;;) {
    const { value: connection = null, version: connectionVersion } = await $.state.get(IDE_CONNECTION_REF);
    const changedConnection = change(connection);
    if (changedConnection === connection) {
      return;
    }
    const { isSet } = await $.state.set(IDE_CONNECTION_REF, changedConnection, { ifVersion: connectionVersion });
    if (isSet) {
      return;
    }
  }
};

const clearIdeConnection = ($: EngineInterface) => changeIdeConnection($, () => null);

const dropPendingSelection = ($: EngineInterface) =>
  changeIdeConnection($, (connection) =>
    connection?.pendingSelection ? { ...connection, pendingSelection: null } : connection,
  );

const markSelectionNotes = async ($: EngineInterface) => {
  if (hasSelectionNotesCache !== true) {
    hasSelectionNotesCache = true;
    await update($, hasSelectionNotes, () => true);
  }
};

const applyBridgeEvent = async ($: EngineInterface, bridgeEvent: BridgeEvent, bridgeId: string) => {
  if (bridgeEvent.kind === "connected") {
    $.ui.toast(undefined, { place: "bar", key: IDE_STATUS_TOAST_KEY });
    await changeIdeConnection($, () => ({ ideName: bridgeEvent.ideName, bridgeId, pendingSelection: null }));
  } else if (bridgeEvent.kind === "disconnected") {
    const connection = await read($, ideConnection);
    await clearIdeConnection($);
    if (connection) {
      $.ui.toast(`${connection.ideName} disconnected`, { place: "bar", key: IDE_STATUS_TOAST_KEY });
    }
  } else if (bridgeEvent.kind === "mention") {
    const promptBox = await $.prompt.read();
    const mentionFill = await $.prompt.fill({ text: ideMentionFillText(bridgeEvent, promptBox), mode: "insert" });
    if (!mentionFill.isFilled) {
      $.ui.log(`ide-selection mention not inserted: ${mentionFill.refusal ?? "refused"}`, { to: "debug" });
    }
  } else {
    const selection = bridgeEvent.filePath
      ? {
          filePath: bridgeEvent.filePath,
          displayPath: bridgeEvent.displayPath,
          text: bridgeEvent.text,
          lineStart: bridgeEvent.lineStart,
          lineEnd: bridgeEvent.lineEnd,
          isEmpty: bridgeEvent.isEmpty,
        }
      : null;
    await changeIdeConnection($, (connection) =>
      connection && !isSameSelection(connection.pendingSelection ?? null, selection)
        ? { ...connection, pendingSelection: selection }
        : connection,
    );
  }
};

const readBridge = async ($: EngineInterface, stream: BridgeStream, bridgeId: string) => {
  let bridgeOutput = "";
  try {
    for await (const bridgeChunk of stream) {
      if (bridgeChunk.stream === "stderr") {
        $.ui.log(`ide-selection bridge: ${bridgeChunk.text}`, { to: "debug" });
        continue;
      }
      bridgeOutput += bridgeChunk.text;
      if (!bridgeChunk.text.includes("\n")) {
        continue;
      }
      const bridgeLines = bridgeOutput.split("\n");
      bridgeOutput = bridgeLines.pop() ?? "";
      for (const bridgeEvent of bridgeLines.map(parseBridgeEvent)) {
        if (bridgeEvent) {
          await applyBridgeEvent($, bridgeEvent, bridgeId);
        }
      }
    }
  } catch (bridgeError) {
    $.ui.log(`ide-selection bridge stopped: ${String(bridgeError)}`, { to: "debug" });
  } finally {
    if (bridgeStream === stream) {
      bridgeStream = null;
      bridgeFolder = null;
    }
    await changeIdeConnection($, (connection) => (connection?.bridgeId === bridgeId ? null : connection));
  }
};

const syncBridge = async ($: EngineInterface) => {
  const sessionSurfaces = await $.session.surfaces();
  const isAutoConnectOff = isEnvDefinedFalsy(await $.env.get("CLAUDE_CODE_AUTO_CONNECT_IDE"));
  const isBridgeWanted =
    !isAutoConnectOff &&
    sessionSurfaces.includes("desktop") &&
    !sessionSurfaces.some((surface) => NATIVE_IDE_SURFACES.has(surface));
  const sessionFolder = await $.session.root();
  if (bridgeStream && (!isBridgeWanted || bridgeFolder !== sessionFolder)) {
    const stoppedStream = bridgeStream;
    bridgeStream = null;
    bridgeFolder = null;
    void stoppedStream.return({ code: null, signal: null });
    await clearIdeConnection($);
  }
  if (!isBridgeWanted || bridgeStream) {
    return;
  }
  const { version: engineVersion } = await $.session.version();
  const isValidCheckSkipped = isEnvTruthy(await $.env.get("CLAUDE_CODE_IDE_SKIP_VALID_CHECK"));
  const bridgeId = crypto.randomUUID();
  await clearIdeConnection($);
  bridgeFolder = sessionFolder;
  bridgeStream = $.process.spawn({
    argv: [
      "node",
      `${$.plugin.root}/bridge/ide-selection-bridge.mjs`,
      sessionFolder,
      engineVersion,
      ...(isValidCheckSkipped ? [BRIDGE_SKIP_VALID_CHECK_FLAG] : []),
    ],
  });
  void readBridge($, bridgeStream, bridgeId);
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
    const storedHasSelectionNotes = await read($, hasSelectionNotes);
    hasSelectionNotesCache = hasSelectionNotesCache === true || storedHasSelectionNotes;
    return sessionStart;
  });

  on("session.attach", { surface: "desktop" }, async ($, e, next) => {
    const sessionAttach = await next(e);
    void queueBridgeSync($);
    return sessionAttach;
  });

  on("session.detach", { surface: "desktop" }, async ($, e, next) => {
    const sessionDetach = await next(e);
    if (e.reason === "detach") {
      $.clock.after(DETACHED_BRIDGE_STOP_MS, () => queueBridgeSync($));
    }
    return sessionDetach;
  });

  on("classic.CwdChanged", async ($, e, next) => {
    const cwdChange = await next(e);
    void queueBridgeSync($);
    return cwdChange;
  });

  on("prompt.submit", async ($, e, next) => {
    const isPersonPrompt = !e.isMeta && PERSON_ORIGIN_KINDS.has(e.origin.kind);
    const connection = isPersonPrompt ? await read($, ideConnection) : null;
    const selection = connection?.pendingSelection ?? null;
    const selectionContext = ideSelectionContext(selection);
    if (!connection || !selection || !selectionContext) {
      return next(e);
    }
    await dropPendingSelection($);
    if ((await isIdeContextDisabled($)) || (await isSelectionReadDenied($, selection))) {
      return next(e);
    }
    const instructionParts = selection.isEmpty ? await nestedInstructionsOf($, selection.filePath) : [];
    if (!selection.isEmpty) {
      await markSelectionNotes($);
    }
    pendingSelectionNote = selection.isEmpty
      ? null
      : { promptText: e.text, noteText: ideSelectionNote(selection, connection.ideName) };
    const promptSubmit = await next({
      ...e,
      context: [...(e.context ?? []), selectionContext, ...instructionParts.map(instructionContextOf)],
    });
    if (promptSubmit.drop) {
      pendingSelectionNote = null;
    } else if (instructionParts.length > 0) {
      await rememberInstructionPaths($, instructionParts.map((instructionPart) => instructionPart.path));
    }
    return promptSubmit;
  });

  on("classic.InstructionsLoaded", async ($, e, next) => {
    const instructionsLoaded = await next(e);
    await rememberInstructionPaths($, [e.file_path]);
    return instructionsLoaded;
  });

  on("classic.PostCompact", async ($, e, next) => {
    const postCompact = await next(e);
    await update($, instructionPaths, () => []);
    return postCompact;
  });

  on("classic.SessionStart", async ($, e, next) => {
    const sessionStart = await next(e);
    if (e.source === "clear") {
      await update($, instructionPaths, () => []);
    }
    return sessionStart;
  });

  on("session.append", { door: "prompt" }, async ($, e, next) => {
    const sessionAppend = await next(e);
    const selectionNoteDraft = pendingSelectionNote;
    const isNotedPromptRow =
      selectionNoteDraft !== null &&
      !e.agentId &&
      !sessionAppend.deny &&
      e.message.type === "user" &&
      !e.message.isMeta &&
      promptRowTextOf(e.message) === selectionNoteDraft.promptText;
    if (selectionNoteDraft && isNotedPromptRow) {
      pendingSelectionNote = null;
      await update($, memberOf(selectionNote, { requestId: e.uuid }), () => selectionNoteDraft.noteText);
    }
    return sessionAppend;
  });

  on("command.run", async ($, e, next) => {
    const commandRun = await next(e);
    const isLocalCommandOutput = commandRun.text !== undefined && PERSON_ORIGIN_KINDS.has(e.origin.kind);
    if (isLocalCommandOutput) {
      await dropPendingSelection($);
    }
    return commandRun;
  });

  on("ui.render", { component: "UserMessage" }, async ($, e, next) => {
    if (e.surface !== "desktop" || hasSelectionNotesCache === false) {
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
    const selection = (await read($, ideConnection))?.pendingSelection;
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
          onPress={() => dropPendingSelection($)}
        />
      </Box>
    );
  });
};
