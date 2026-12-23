import { expect, mock, test } from "claude-code/testing";

import { fileNameOf, ideSelectionContext, ideSelectionLabel, ideSelectionNote } from "../bridge/ide-selection-text.mjs";
import {
  ideMentionFillText,
  ideMentionText,
  isEnvDefinedFalsy,
  isEnvTruthy,
  isSameSelection,
  queuedPromptTimesOf,
} from "../hooks/ide-selection";
import type { IdeUpdate, PendingSelection } from "../types";

const SELECTION: PendingSelection = {
  selectionId: "link-1:1",
  ideName: "WebStorm",
  filePath: "/work/app/src/server.ts",
  displayPath: "src/server.ts",
  text: "const port = 3000;\napp.listen(port);",
  lineStart: 10,
  lineEnd: 11,
  isEmpty: false,
};

const OPEN_FILE: PendingSelection = { ...SELECTION, text: "", isEmpty: true };

type SeededIdeState = {
  pendingSelection: PendingSelection | null;
  usedSelectionId: string | null;
  selectionNotes: Record<string, string>;
  lastingKeys: string[];
  isTranscriptFull: boolean;
};

const seedIdeState = (on: any, pendingSelection: PendingSelection | null) => {
  const seededState: SeededIdeState = {
    pendingSelection,
    usedSelectionId: null,
    selectionNotes: {},
    lastingKeys: [],
    isTranscriptFull: false,
  };
  let stateVersion = 1;
  const isNoteMember = (e: any) => e.key === "selectionNote";
  on("state.get", (_$: any, e: any) => ({
    value: {
      value: isNoteMember(e) ? seededState.selectionNotes[e.id] : seededState[e.key as keyof SeededIdeState],
      version: stateVersion,
    },
  }));
  on("state.set", (_$: any, e: any) => {
    if (e.lasts === "transcript" && seededState.isTranscriptFull) {
      return { deny: "a plugin keeps at most 256 values in the transcript" };
    }
    if (isNoteMember(e)) {
      seededState.selectionNotes[e.id] = e.value;
    } else {
      seededState[e.key as keyof SeededIdeState] = e.value as never;
    }
    if (e.lasts === "transcript") {
      seededState.lastingKeys.push(e.key);
    }
    stateVersion += 1;
    return { value: { isSet: true, version: stateVersion } };
  });
  return seededState;
};

const mountBand = ($: any, surface: "desktop" | "terminal") =>
  $.ui.mount({ plugin: "ide-selection", surface, component: "AbovePrompt", props: { bodyColumns: 80 } as any });

const bandTextOf = async (band: any) => (await band.find({ type: "Text", text: /⧉|connected/ }))?.text;

test("ideSelectionContext: a selection names its file, its lines and its text", () => {
  expect(ideSelectionContext(SELECTION)).toBe(
    "The user selected the lines 10 to 11 from /work/app/src/server.ts:\nconst port = 3000;\napp.listen(port);\n\nThis may or may not be related to the current task.",
  );
});

test("ideSelectionContext: a cursor without a selection names the open file only", () => {
  expect(ideSelectionContext({ ...SELECTION, text: "", isEmpty: true })).toBe(
    "The user opened the file /work/app/src/server.ts in the IDE. This may or may not be related to the current task.",
  );
  expect(ideSelectionContext(null)).toBeNull();
  expect(ideSelectionContext({ ...SELECTION, filePath: "" })).toBeNull();
});

test("ideSelectionContext: past 2000 characters, the text is cut as the CLI cuts it", () => {
  const selectionText = "x".repeat(1990) + "\nsecond line past the limit";
  const selectionContext = ideSelectionContext({ ...SELECTION, text: selectionText, lineStart: 1, lineEnd: 2 }) ?? "";
  expect(selectionContext).toContain(`${selectionText.slice(0, 2000)}\n... (truncated)\n\nThis may`);
  expect(selectionContext).not.toContain("past the limit");
  expect(ideSelectionContext({ ...SELECTION, text: "y".repeat(2000) })).not.toContain("(truncated)");
});

test("isSameSelection: the same text and lines, or a cursor anywhere in the same file", () => {
  expect(isSameSelection(SELECTION, { ...SELECTION })).toBe(true);
  expect(isSameSelection(SELECTION, { ...SELECTION, lineEnd: 12 })).toBe(false);
  expect(isSameSelection(SELECTION, null)).toBe(false);
  expect(isSameSelection(null, null)).toBe(true);
  expect(isSameSelection({ ...OPEN_FILE, lineStart: 3, lineEnd: 3 }, { ...OPEN_FILE, lineStart: 40, lineEnd: 40 })).toBe(true);
  expect(isSameSelection(OPEN_FILE, { ...OPEN_FILE, filePath: "/work/app/src/client.ts" })).toBe(false);
});

test("fileNameOf: the last part of a POSIX or a Windows path", () => {
  expect(fileNameOf("/work/app/src/server.ts")).toBe("server.ts");
  expect(fileNameOf("C:\\work\\app\\src\\server.ts")).toBe("server.ts");
  expect(ideSelectionLabel({ ...SELECTION, filePath: "C:\\work\\app\\src\\server.ts" })).toBe("⧉ 2 lines selected · server.ts");
});

test("isEnvTruthy and isEnvDefinedFalsy read a flag as the CLI does", () => {
  for (const envValue of ["1", "true", "TRUE", " yes ", "on"]) {
    expect(isEnvTruthy(envValue)).toBe(true);
  }
  for (const envValue of [undefined, "", "0", "false", "2"]) {
    expect(isEnvTruthy(envValue)).toBe(false);
  }
  for (const envValue of ["0", "false", "No", " off "]) {
    expect(isEnvDefinedFalsy(envValue)).toBe(true);
  }
  for (const envValue of [undefined, "", "1", "maybe"]) {
    expect(isEnvDefinedFalsy(envValue)).toBe(false);
  }
});

test("ideSelectionLabel: the lines selected and the file's name, or the open file's name", () => {
  expect(ideSelectionLabel(SELECTION)).toBe("⧉ 2 lines selected · server.ts");
  expect(ideSelectionLabel({ ...SELECTION, lineEnd: 10 })).toBe("⧉ 1 line selected · server.ts");
  expect(ideSelectionLabel({ ...SELECTION, isEmpty: true })).toBe("⧉ In server.ts");
});

test("ideSelectionNote: the line under a sent prompt names the lines, the path and the IDE", () => {
  expect(ideSelectionNote(SELECTION, "WebStorm")).toBe("⧉ Selected 2 lines from src/server.ts in WebStorm");
});

test("ideMentionText: the CLI's @path#L form, one line, a range, or the file alone", () => {
  expect(ideMentionText({ filePath: "src/server.ts", lineStart: 10, lineEnd: 20 })).toBe("@src/server.ts#L10-20");
  expect(ideMentionText({ filePath: "src/server.ts", lineStart: 7, lineEnd: 7 })).toBe("@src/server.ts#L7");
  expect(ideMentionText({ filePath: "src/server.ts", lineStart: null, lineEnd: null })).toBe("@src/server.ts");
  expect(ideMentionText({ filePath: "src/server.ts", lineStart: 7, lineEnd: null })).toBe("@src/server.ts");
});

test("ideMentionFillText: a space before the mention when the character before the cursor is not one", () => {
  const mention = { filePath: "src/server.ts", lineStart: 7, lineEnd: 7 };
  expect(ideMentionFillText(mention, { text: "look at", cursor: 7 })).toBe(" @src/server.ts#L7 ");
  expect(ideMentionFillText(mention, { text: "look at ", cursor: 8 })).toBe("@src/server.ts#L7 ");
  expect(ideMentionFillText(mention, { text: "look\nat", cursor: 5 })).toBe("@src/server.ts#L7 ");
  expect(ideMentionFillText(mention, { text: "look at", cursor: 0 })).toBe("@src/server.ts#L7 ");
  expect(ideMentionFillText(mention, { text: "", cursor: 0 })).toBe("@src/server.ts#L7 ");
});

const { ideName: _selectionIdeName, ...OFFERED_SELECTION } = SELECTION;
const CHAT_STARTED_AT = Date.parse("2026-12-23T10:00:00.000Z");

const queueRowOf = (operation: string, secondsIntoChat: number, content?: string) => ({
  type: "queue-operation",
  operation,
  timestamp: new Date(CHAT_STARTED_AT + secondsIntoChat * 1000).toISOString(),
  ...(content === undefined ? {} : { content }),
});

const ideUpdateOf = (ideUpdate: Partial<IdeUpdate>): IdeUpdate => ({
  ideCursor: "link-1:1",
  ideName: "WebStorm",
  mentions: [],
  ...ideUpdate,
});

const answerBridge = (on: any, ideUpdates: (IdeUpdate | Promise<IdeUpdate> | "unreachable")[]) => {
  const bridge = {
    clock: mock.clock(on, { now: CHAT_STARTED_AT }),
    isStarterHung: false,
    surfaces: ["desktop"] as string[],
    starterRuns: [] as any[],
    pollRequests: [] as { sessionFolder: string | null; ideCursor: string | null; token: string; socketPath: string }[],
    toasts: [] as (string | undefined)[],
  };
  on("session.start", (_$: any, e: any) => ({ cwd: e.cwd }));
  on("session.attach", (_$: any, e: any) => ({ clientId: e.clientId }));
  on("session.detach", (_$: any, e: any) => ({ clientId: e.clientId }));
  on("classic.SessionStart", () => ({}));
  on("session.surfaces", () => ({ value: bridge.surfaces }));
  on("session.root", () => ({ value: "/work/app" }));
  on("session.version", () => ({ value: { version: "2.1.0" } }));
  on("ui.toast", (_$: any, e: any) => {
    bridge.toasts.push(e.text);
    return { value: undefined };
  });
  on("process.spawn", async function* (_$: any, e: any, next: any) {
    bridge.starterRuns.push(e);
    if (bridge.isStarterHung) {
      await new Promise((resolve) => next.signal.addEventListener("abort", resolve));
      return { value: { code: null, signal: "SIGTERM" } };
    }
    const bridgeAddress = { processId: 7, url: "http://ide-selection", socketPath: "/data/bridge.sock", token: "secret" };
    yield { stream: "stdout", text: JSON.stringify(bridgeAddress) };
    return { value: { code: 0, signal: null } };
  });
  on("http.fetch", async (_$: any, e: any) => {
    const pollUrl = new URL(e.url);
    bridge.pollRequests.push({
      sessionFolder: pollUrl.searchParams.get("folder"),
      ideCursor: pollUrl.searchParams.get("cursor"),
      token: e.init.headers["x-ide-selection-token"],
      socketPath: e.init.socketPath,
    });
    const ideUpdate = await ideUpdates.shift();
    if (ideUpdate === "unreachable") {
      return { deny: "the bridge is gone" };
    }
    return ideUpdate
      ? { value: { status: 200, ok: true, headers: {}, text: JSON.stringify(ideUpdate) } }
      : new Promise(() => {});
  });
  return bridge;
};

const startDesktopSession = async ($: any, bridge: ReturnType<typeof answerBridge>) => {
  await $.session.start({ cwd: "/work/app", surface: "desktop", isInteractive: true });
  await bridge.clock.settle();
};

test("a new chat asks the bridge for its folder's IDE and shows what was selected before it", async ($, on) => {
  const seededState = seedIdeState(on, null);
  mock.env(on, {});
  const bridge = answerBridge(on, [ideUpdateOf({ selection: OFFERED_SELECTION })]);

  await startDesktopSession($, bridge);

  expect(bridge.starterRuns).toHaveLength(1);
  expect(bridge.starterRuns[0].env).toEqual({ NODE_USE_SYSTEM_CA: "0" });
  expect(bridge.pollRequests).toEqual([
    { sessionFolder: "/work/app", ideCursor: "", token: "secret", socketPath: "/data/bridge.sock" },
    { sessionFolder: "/work/app", ideCursor: "link-1:1", token: "secret", socketPath: "/data/bridge.sock" },
  ]);
  expect(seededState.pendingSelection).toEqual(SELECTION);
  const band = await mountBand($, "desktop");
  expect(await bandTextOf(band)).toBe("⧉ 2 lines selected · server.ts");
  await band.unmount();
});

test("a session no desktop app shows starts no bridge", async ($, on) => {
  seedIdeState(on, null);
  mock.env(on, {});
  const bridge = answerBridge(on, []);
  bridge.surfaces = ["terminal"];

  await startDesktopSession($, bridge);

  expect(bridge.starterRuns).toEqual([]);
});

test("a T3 Code session, which shows no surface, still hears its IDE", async ($, on) => {
  const seededState = seedIdeState(on, null);
  mock.env(on, { CLAUDE_CODE_ENTRYPOINT: "t3-code" });
  const bridge = answerBridge(on, [ideUpdateOf({ selection: OFFERED_SELECTION })]);
  bridge.surfaces = [];

  await startDesktopSession($, bridge);

  expect(bridge.starterRuns).toHaveLength(1);
  expect(seededState.pendingSelection).toEqual(SELECTION);
});

test("another app's session without a surface starts no bridge", async ($, on) => {
  seedIdeState(on, null);
  mock.env(on, { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" });
  const bridge = answerBridge(on, []);
  bridge.surfaces = [];

  await startDesktopSession($, bridge);

  expect(bridge.starterRuns).toEqual([]);
});

test("a selection this chat already used is not offered again, also after its process restarts", async ($, on) => {
  const seededState = seedIdeState(on, null);
  seededState.usedSelectionId = "link-1:1";
  mock.env(on, {});
  const bridge = answerBridge(on, [ideUpdateOf({ selection: OFFERED_SELECTION })]);

  await startDesktopSession($, bridge);

  expect(seededState.pendingSelection).toBeNull();
});

test("the same lines selected anew are offered again", async ($, on) => {
  const seededState = seedIdeState(on, null);
  seededState.usedSelectionId = "link-1:1";
  mock.env(on, {});
  const bridge = answerBridge(on, [
    ideUpdateOf({ selection: OFFERED_SELECTION }),
    ideUpdateOf({ ideCursor: "link-1:2", selection: { ...OFFERED_SELECTION, selectionId: "link-1:2" } }),
  ]);

  await startDesktopSession($, bridge);

  expect(seededState.pendingSelection).toEqual({ ...SELECTION, selectionId: "link-1:2" });
});

test("while the desktop app shows another chat, this one keeps hearing its IDE", async ($, on) => {
  const seededState = seedIdeState(on, null);
  mock.env(on, {});
  const bridge = answerBridge(on, [ideUpdateOf({ selection: null })]);
  await startDesktopSession($, bridge);
  bridge.surfaces = [];
  await $.session.detach({ surface: "desktop", clientId: "window", reason: "detach" } as any);
  await bridge.clock.advance(60 * 60 * 1000);
  bridge.surfaces = ["desktop"];
  await $.session.attach({ surface: "desktop", clientId: "window" } as any);
  await bridge.clock.settle();

  expect(bridge.starterRuns).toHaveLength(1);
  expect(bridge.pollRequests).toHaveLength(2);
  expect(seededState.pendingSelection).toBeNull();
});

test("after a /clear, the chat asks the bridge from the start again", async ($, on) => {
  seedIdeState(on, null);
  mock.env(on, {});
  const bridge = answerBridge(on, [ideUpdateOf({ selection: null })]);
  await startDesktopSession($, bridge);

  await $.classic.SessionStart({ source: "clear" } as any);
  await bridge.clock.settle();

  expect(bridge.pollRequests.map((pollRequest) => pollRequest.ideCursor)).toEqual(["", "link-1:1", ""]);
});

test("when the IDE closes, the selection goes and a line says so", async ($, on) => {
  const seededState = seedIdeState(on, null);
  mock.env(on, {});
  const bridge = answerBridge(on, [
    ideUpdateOf({ selection: OFFERED_SELECTION }),
    ideUpdateOf({ ideCursor: "none:0", ideName: null, selection: null }),
  ]);

  await startDesktopSession($, bridge);

  expect(seededState.pendingSelection).toBeNull();
  expect(bridge.toasts.at(-1)).toBe("WebStorm disconnected");
});

test("a bridge that goes away is started again, and the selection stays", async ($, on) => {
  const seededState = seedIdeState(on, null);
  mock.env(on, {});
  const bridge = answerBridge(on, [ideUpdateOf({ selection: OFFERED_SELECTION }), "unreachable"]);
  await startDesktopSession($, bridge);
  expect(bridge.starterRuns).toHaveLength(1);

  await bridge.clock.advance(1000);

  expect(bridge.starterRuns).toHaveLength(2);
  expect(seededState.pendingSelection).toEqual(SELECTION);
});

test("a bridge starter that hangs is given up and started again", async ($, on) => {
  seedIdeState(on, null);
  mock.env(on, {});
  const bridge = answerBridge(on, []);
  bridge.isStarterHung = true;
  await startDesktopSession($, bridge);
  expect(bridge.starterRuns).toHaveLength(1);

  await bridge.clock.advance(15 * 1000);
  await bridge.clock.advance(1000);

  expect(bridge.starterRuns).toHaveLength(2);
});

test("queuedPromptTimesOf: the prompts still waiting, notices left out", () => {
  const promptTimes = (...secondsIntoChat: number[]) => secondsIntoChat.map((seconds) => CHAT_STARTED_AT + seconds * 1000);
  expect(queuedPromptTimesOf([])).toEqual([]);
  expect(queuedPromptTimesOf([queueRowOf("enqueue", 1), queueRowOf("dequeue", 1), queueRowOf("enqueue", 2), queueRowOf("enqueue", 3)])).toEqual(
    promptTimes(2, 3),
  );
  expect(
    queuedPromptTimesOf([
      queueRowOf("enqueue", 1),
      queueRowOf("enqueue", 2, "an agent finished"),
      queueRowOf("remove", 3, "an agent finished"),
    ]),
  ).toEqual(promptTimes(1));
  expect(queuedPromptTimesOf([queueRowOf("enqueue", 1), queueRowOf("remove", 2, "the prompt's text")])).toEqual([]);
  expect(queuedPromptTimesOf([queueRowOf("enqueue", 1), queueRowOf("popAll", 2), queueRowOf("enqueue", 3)])).toEqual(promptTimes(3));
});

test("the band names the pending selection in the desktop app and stays out of the terminal", async ($, on) => {
  seedIdeState(on, SELECTION);

  const desktopBand = await mountBand($, "desktop");
  expect(await bandTextOf(desktopBand)).toBe("⧉ 2 lines selected · server.ts");
  await desktopBand.unmount();

  const terminalBand = await mountBand($, "terminal");
  expect(await bandTextOf(terminalBand)).toBeUndefined();
  await terminalBand.unmount();
});

test("the band stays empty with nothing pending, as the CLI's prompt does", async ($, on) => {
  seedIdeState(on, null);

  const emptyBand = await mountBand($, "desktop");
  expect(await bandTextOf(emptyBand)).toBeUndefined();
  await emptyBand.unmount();
});

test("the band's × drops the pending selection", async ($, on) => {
  const seededState = seedIdeState(on, SELECTION);

  const band = await mountBand($, "desktop");
  await band.press({ key: "dismiss-selection" });
  await band.unmount();

  expect(seededState.pendingSelection).toBeNull();
  expect(seededState.usedSelectionId).toBe("link-1:1");
  const dismissedBand = await mountBand($, "desktop");
  expect(await bandTextOf(dismissedBand)).toBeUndefined();
  await dismissedBand.unmount();
});

const captureSubmittedPrompts = (on: any, envValues: Record<string, string> = {}) => {
  on("env.get", (_$: any, e: any) => ({ value: envValues[e.name] }));
  const submittedPrompts: any[] = [];
  on("prompt.submit", (_$: any, e: any) => {
    submittedPrompts.push(e);
    return { text: e.text, context: e.context };
  });
  mock.session(on);
  return { submittedPrompts };
};

const appendPromptRow = ($: any, text: string | string[], rowId: string, door: "prompt" | "command" = "prompt") =>
  $.session.append({
    message: { type: "user", role: "user", content: [text].flat().map((blockText) => ({ type: "text", text: blockText })) },
    door,
    origin: COMPOSER_ORIGIN,
    uuid: rowId,
  });

const submitTypedPrompt = async ($: any, text: string, rowId: string) => {
  await $.prompt.submit({ text, wait: false, origin: COMPOSER_ORIGIN });
  await appendPromptRow($, text, rowId);
};

test("the note goes under the row of the prompt that took the selection, not an earlier queued one", async ($, on) => {
  const seededState = seedIdeState(on, SELECTION);
  captureSubmittedPrompts(on);

  await $.prompt.submit({ text: "with the selection", wait: false, origin: COMPOSER_ORIGIN });
  await appendPromptRow($, "an earlier queued prompt", "row-queued");
  await appendPromptRow($, "with the selection", "row-noted");

  expect(seededState.selectionNotes).toEqual({ "row-noted": "⧉ Selected 2 lines from src/server.ts in WebStorm" });
  expect(seededState.lastingKeys).toContain("selectionNote");
});

test("once the transcript keeps no more values, a selection still goes once and gets its note", async ($, on) => {
  const seededState = seedIdeState(on, SELECTION);
  seededState.isTranscriptFull = true;
  const { submittedPrompts } = captureSubmittedPrompts(on);

  await submitTypedPrompt($, "hello", "row-1");
  await submitTypedPrompt($, "and again", "row-2");

  expect(submittedPrompts.map((prompt) => prompt.context ?? [])).toEqual([[ideSelectionContext(SELECTION)], []]);
  expect(seededState.selectionNotes).toEqual({ "row-1": "⧉ Selected 2 lines from src/server.ts in WebStorm" });
});

test("a skill or prompt command gets the note under its own row", async ($, on) => {
  const seededState = seedIdeState(on, SELECTION);
  captureSubmittedPrompts(on);
  const commandRowText =
    "<command-message>echo</command-message>\n<command-name>/echo</command-name>\n<command-args>there</command-args>";

  await $.prompt.submit({
    text: "/echo there",
    wait: false,
    origin: COMPOSER_ORIGIN,
    command: { name: "echo", args: "there" },
  });
  await appendPromptRow($, commandRowText, "row-command", "command");

  expect(seededState.selectionNotes).toEqual({ "row-command": "⧉ Selected 2 lines from src/server.ts in WebStorm" });
});

test("a prompt of several text blocks gets the note", async ($, on) => {
  const seededState = seedIdeState(on, SELECTION);
  captureSubmittedPrompts(on);

  await $.prompt.submit({ text: "part one\npart two", wait: false, origin: COMPOSER_ORIGIN });
  await appendPromptRow($, ["part one", "part two"], "row-blocks");

  expect(seededState.selectionNotes).toEqual({ "row-blocks": "⧉ Selected 2 lines from src/server.ts in WebStorm" });
});

const mountUserMessage = ($: any, surface: "desktop" | "terminal", requestId: string) =>
  $.ui.mount({
    plugin: "ide-selection",
    surface,
    component: "UserMessage",
    requestId,
    props: { text: "hello", origin: { kind: "composer" }, isExpanded: true } as any,
  });

const selectionNoteOf = async (userMessage: any) => (await userMessage.find({ type: "Text", text: /Selected/ }))?.text;

const COMPOSER_ORIGIN = { kind: "composer" } as const;

const LATER_SELECTION = { ...OFFERED_SELECTION, selectionId: "link-1:2", text: "const later = true;", lineStart: 40, lineEnd: 40 };

const answerTranscript = (on: any, queueRows: ReturnType<typeof queueRowOf>[]) => {
  const transcriptText = () => queueRows.map((queueRow) => `${JSON.stringify(queueRow)}\n`).join("");
  on("session.info", () => ({ value: { transcriptPath: "/chats/chat-1.jsonl" } }));
  on("fs.stat", () => ({ value: { size: transcriptText().length, mtimeMs: 0, isFile: true, isDirectory: false } }));
  on("fs.read", () => ({ value: transcriptText() }));
};

const startSelectingTwice = async ($: any, on: any, queueRows: ReturnType<typeof queueRowOf>[]) => {
  seedIdeState(on, null);
  const { submittedPrompts } = captureSubmittedPrompts(on);
  answerTranscript(on, queueRows);
  let selectLater = (_ideUpdate: IdeUpdate) => {};
  const laterUpdate = new Promise<IdeUpdate>((resolve) => {
    selectLater = resolve;
  });
  const bridge = answerBridge(on, [ideUpdateOf({ selection: OFFERED_SELECTION }), laterUpdate]);
  await startDesktopSession($, bridge);
  await bridge.clock.advance(20 * 1000);
  selectLater(ideUpdateOf({ ideCursor: "link-1:2", selection: LATER_SELECTION }));
  await bridge.clock.settle();
  await bridge.clock.advance(10 * 1000);
  return submittedPrompts;
};

const contextsOf = (submittedPrompts: any[]) => submittedPrompts.map((prompt) => prompt.context ?? []);

test("a prompt that waited while Claude worked gets what was selected when it was sent", async ($, on) => {
  const queueRows = [queueRowOf("enqueue", 10), queueRowOf("enqueue", 25)];
  const submittedPrompts = await startSelectingTwice($, on, queueRows);

  await $.prompt.submit({ text: "about the first", wait: false, turnId: "turn-1", origin: COMPOSER_ORIGIN });
  await $.prompt.submit({ text: "about the second", wait: false, turnId: "turn-1", origin: COMPOSER_ORIGIN });

  expect(contextsOf(submittedPrompts)).toEqual([[ideSelectionContext(SELECTION)], [ideSelectionContext(LATER_SELECTION as any)]]);
});

test("waiting prompts sent as one get what was selected at the last of them", async ($, on) => {
  const submittedPrompts = await startSelectingTwice($, on, [queueRowOf("enqueue", 10), queueRowOf("enqueue", 25)]);

  await $.prompt.submit({ text: "about the first\n\nabout the second", wait: false, origin: COMPOSER_ORIGIN });

  expect(contextsOf(submittedPrompts)).toEqual([[ideSelectionContext(LATER_SELECTION as any)]]);
});

test("a prompt that did not wait gets the latest selection, and one with an unreadable transcript too", async ($, on) => {
  const queueRows = [queueRowOf("enqueue", 10), queueRowOf("dequeue", 10)];
  const submittedPrompts = await startSelectingTwice($, on, queueRows);

  await $.prompt.submit({ text: "about the second", wait: false, origin: COMPOSER_ORIGIN });

  expect(contextsOf(submittedPrompts)).toEqual([[ideSelectionContext(LATER_SELECTION as any)]]);
});

test("a selection made after a waiting prompt was sent stays for the next one", async ($, on) => {
  const queueRows = [queueRowOf("enqueue", 10)];
  const submittedPrompts = await startSelectingTwice($, on, queueRows);

  await $.prompt.submit({ text: "about the first", wait: false, turnId: "turn-1", origin: COMPOSER_ORIGIN });
  queueRows.push(queueRowOf("remove", 30, "about the first"));
  await $.prompt.submit({ text: "about the second", wait: false, origin: COMPOSER_ORIGIN });
  await $.prompt.submit({ text: "about nothing", wait: false, origin: COMPOSER_ORIGIN });

  expect(contextsOf(submittedPrompts)).toEqual([
    [ideSelectionContext(SELECTION)],
    [ideSelectionContext(LATER_SELECTION as any)],
    [],
  ]);
});

test("a new chat's first prompt waits a moment for the IDE's answer, later ones don't", async ($, on) => {
  seedIdeState(on, null);
  const { submittedPrompts } = captureSubmittedPrompts(on);
  let answerFirst = (_ideUpdate: IdeUpdate) => {};
  const bridge = answerBridge(on, [
    new Promise<IdeUpdate>((resolve) => {
      answerFirst = resolve;
    }),
  ]);
  await startDesktopSession($, bridge);

  const firstSubmit = $.prompt.submit({ text: "hello", wait: false, origin: COMPOSER_ORIGIN });
  await bridge.clock.settle();
  expect(submittedPrompts).toHaveLength(0);
  answerFirst(ideUpdateOf({ selection: OFFERED_SELECTION }));
  await firstSubmit;

  expect(contextsOf(submittedPrompts)).toEqual([[ideSelectionContext(SELECTION)]]);
});

test("a bridge that does not answer holds only the first prompt, for 300 ms", async ($, on) => {
  seedIdeState(on, null);
  const { submittedPrompts } = captureSubmittedPrompts(on);
  const bridge = answerBridge(on, []);
  bridge.isStarterHung = true;
  await startDesktopSession($, bridge);

  const firstSubmit = $.prompt.submit({ text: "hello", wait: false, origin: COMPOSER_ORIGIN });
  await bridge.clock.advance(299);
  expect(submittedPrompts).toHaveLength(0);
  await bridge.clock.advance(1);
  await firstSubmit;
  await $.prompt.submit({ text: "and again", wait: false, origin: COMPOSER_ORIGIN });

  expect(contextsOf(submittedPrompts)).toEqual([[], []]);
});

test("the next prompt the person types gets the selection once, its text unchanged", async ($, on) => {
  const seededState = seedIdeState(on, SELECTION);
  const { submittedPrompts } = captureSubmittedPrompts(on);

  await submitTypedPrompt($, "hello", "row-1");
  await submitTypedPrompt($, "and again", "row-2");

  expect(submittedPrompts.map((prompt) => prompt.text)).toEqual(["hello", "and again"]);
  expect(submittedPrompts.map((prompt) => prompt.context ?? [])).toEqual([[ideSelectionContext(SELECTION)], []]);
  expect(seededState.selectionNotes).toEqual({ "row-1": "⧉ Selected 2 lines from src/server.ts in WebStorm" });
  expect(seededState.pendingSelection).toBeNull();
});

test("the desktop draws the note under the message that took the selection, and only there", async ($, on) => {
  seedIdeState(on, SELECTION);
  captureSubmittedPrompts(on);

  await submitTypedPrompt($, "hello", "row-1");
  await submitTypedPrompt($, "and again", "row-2");

  const notedMessage = await mountUserMessage($, "desktop", "row-1");
  expect(await selectionNoteOf(notedMessage)).toBe("⎿ ⧉ Selected 2 lines from src/server.ts in WebStorm");
  await notedMessage.unmount();

  const plainMessage = await mountUserMessage($, "desktop", "row-2");
  expect(await selectionNoteOf(plainMessage)).toBeUndefined();
  await plainMessage.unmount();

  const terminalMessage = await mountUserMessage($, "terminal", "row-1");
  expect(await selectionNoteOf(terminalMessage)).toBeUndefined();
  await terminalMessage.unmount();
});

test("an open file goes once too, with no line under the prompt", async ($, on) => {
  const seededState = seedIdeState(on, OPEN_FILE);
  const { submittedPrompts } = captureSubmittedPrompts(on);

  await submitTypedPrompt($, "hello", "row-1");

  expect(submittedPrompts[0].context).toEqual([ideSelectionContext(OPEN_FILE)]);
  expect(seededState.selectionNotes).toEqual({});
});

test("an open file goes once however the cursor moved in it before the prompt, also after a restart", async ($, on) => {
  const seededState = seedIdeState(on, null);
  const { submittedPrompts } = captureSubmittedPrompts(on);
  const { ideName: _openFileIdeName, ...offeredOpenFile } = OPEN_FILE;
  const bridge = answerBridge(on, [
    ideUpdateOf({ selection: offeredOpenFile }),
    ideUpdateOf({ ideCursor: "link-1:2", selection: { ...offeredOpenFile, selectionId: "link-1:2" } }),
  ]);
  await startDesktopSession($, bridge);

  await submitTypedPrompt($, "hello", "row-1");

  expect(submittedPrompts[0].context).toEqual([ideSelectionContext(OPEN_FILE)]);
  expect(seededState.usedSelectionId).toBe("link-1:2");
});

test("with attachments turned off, a prompt gets no selection and uses it up, as in the CLI", async ($, on) => {
  const seededState = seedIdeState(on, SELECTION);
  const envValues: Record<string, string> = { CLAUDE_CODE_DISABLE_ATTACHMENTS: "1" };
  const { submittedPrompts } = captureSubmittedPrompts(on, envValues);

  await submitTypedPrompt($, "hello", "row-1");
  expect(seededState.pendingSelection).toBeNull();
  seededState.pendingSelection = SELECTION;
  delete envValues.CLAUDE_CODE_DISABLE_ATTACHMENTS;
  envValues.CLAUDE_CODE_SIMPLE = "true";
  await submitTypedPrompt($, "again", "row-2");

  expect(submittedPrompts.map((prompt) => prompt.context ?? [])).toEqual([[], []]);
  expect(seededState.selectionNotes).toEqual({});
  expect(seededState.pendingSelection).toBeNull();
});

test("a selection in a file Claude may not read goes nowhere and is used up, as in the CLI", async ($, on) => {
  const seededState = seedIdeState(on, SELECTION);
  const { submittedPrompts } = captureSubmittedPrompts(on);
  const checkedReads: unknown[] = [];
  on("tool.check", { tool: "Read" }, (_$: any, e: any) => {
    checkedReads.push(e.input);
    return { decision: "deny", reason: "Read(src/server.ts) is denied" };
  });

  await submitTypedPrompt($, "hello", "row-1");

  expect(checkedReads).toEqual([{ file_path: SELECTION.filePath }]);
  expect(submittedPrompts[0].context ?? []).toEqual([]);
  expect(seededState.selectionNotes).toEqual({});
  expect(seededState.pendingSelection).toBeNull();
});

test("a selection in a file Claude may read, or may be asked about, still goes", async ($, on) => {
  seedIdeState(on, SELECTION);
  const { submittedPrompts } = captureSubmittedPrompts(on);
  on("tool.check", { tool: "Read" }, () => ({ decision: "ask" }));

  await submitTypedPrompt($, "hello", "row-1");

  expect(submittedPrompts[0].context).toEqual([ideSelectionContext(SELECTION)]);
});

test("a skill or prompt command gets the selection, as the CLI's skill turn does", async ($, on) => {
  seedIdeState(on, SELECTION);
  const { submittedPrompts } = captureSubmittedPrompts(on);

  await $.prompt.submit({ text: "/echo", wait: false, origin: COMPOSER_ORIGIN, command: { name: "echo", args: "" } });

  expect(submittedPrompts[0].context).toEqual([ideSelectionContext(SELECTION)]);
});

test("a local command uses the selection up, one that prints nothing keeps it", async ($, on) => {
  const seededState = seedIdeState(on, SELECTION);
  on("command.run", (_$: any, e: any) => (e.command === "cost" ? { text: "Total cost: $0.01" } : {}));

  await $.command.run({ command: "echo", args: "", origin: COMPOSER_ORIGIN } as any);
  expect(seededState.pendingSelection).toEqual(SELECTION);

  await $.command.run({ command: "cost", args: "", origin: { kind: "plugin", name: "other" } } as any);
  expect(seededState.pendingSelection).toEqual(SELECTION);

  await $.command.run({ command: "cost", args: "", origin: COMPOSER_ORIGIN } as any);
  expect(seededState.pendingSelection).toBeNull();
});

test("a prompt gets nothing from a plugin or with nothing pending", async ($, on) => {
  const seededState = seedIdeState(on, SELECTION);
  const { submittedPrompts } = captureSubmittedPrompts(on);

  await $.prompt.submit({ text: "from a plugin", wait: false, origin: { kind: "plugin", name: "other" } as any });
  seededState.pendingSelection = null;
  await $.prompt.submit({ text: "nothing pending", wait: false, origin: COMPOSER_ORIGIN });

  expect(submittedPrompts.map((prompt) => prompt.context ?? [])).toEqual([[], []]);
});
