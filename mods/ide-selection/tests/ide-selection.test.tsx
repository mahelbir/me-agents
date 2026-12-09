import { expect, mock, test } from "claude-code/testing";

import {
  fileNameOf,
  ideMentionFillText,
  ideMentionText,
  ideSelectionContext,
  ideSelectionLabel,
  ideSelectionNote,
  isEnvDefinedFalsy,
  isEnvTruthy,
  isSameSelection,
  parseBridgeEvent,
} from "../hooks/ide-selection";
import type { IdeConnection, IdeSelection } from "../types";

const SELECTION: IdeSelection = {
  filePath: "/work/app/src/server.ts",
  displayPath: "src/server.ts",
  text: "const port = 3000;\napp.listen(port);",
  lineStart: 10,
  lineEnd: 11,
  isEmpty: false,
};

const OPEN_FILE: IdeSelection = { ...SELECTION, text: "", isEmpty: true };

const CONNECTION: IdeConnection = { ideName: "WebStorm", bridgeId: "bridge-1", pendingSelection: SELECTION };

const connectionWith = (pendingSelection: IdeSelection | null): IdeConnection => ({ ...CONNECTION, pendingSelection });

type SeededIdeState = {
  connection: IdeConnection | null;
  hasSelectionNotes: boolean;
  instructionPaths: string[];
  selectionNotes: Record<string, string>;
  selectionNoteReads: number;
};

const seedIdeState = (on: any, connection: IdeConnection | null) => {
  const seededState: SeededIdeState = {
    connection,
    hasSelectionNotes: false,
    instructionPaths: [],
    selectionNotes: {},
    selectionNoteReads: 0,
  };
  let stateVersion = 1;
  const isNoteMember = (e: any) => e.key === "selectionNote";
  on("state.get", (_$: any, e: any) => {
    if (isNoteMember(e)) {
      seededState.selectionNoteReads += 1;
    }
    return {
      value: {
        value: isNoteMember(e) ? seededState.selectionNotes[e.id] : seededState[e.key as keyof SeededIdeState],
        version: stateVersion,
      },
    };
  });
  on("state.set", (_$: any, e: any) => {
    if (isNoteMember(e)) {
      seededState.selectionNotes[e.id] = e.value;
    } else {
      seededState[e.key as keyof SeededIdeState] = e.value as never;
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

test("parseBridgeEvent: known events pass, anything else is dropped", () => {
  expect(parseBridgeEvent('{"kind":"disconnected"}')).toEqual({ kind: "disconnected" });
  expect(parseBridgeEvent('{"kind":"mention","filePath":"a.ts","lineStart":1,"lineEnd":2}')?.kind).toBe("mention");
  expect(parseBridgeEvent('{"kind":"other"}')).toBeNull();
  expect(parseBridgeEvent("not json")).toBeNull();
});

test("the band names the pending selection in the desktop app and stays out of the terminal", async ($, on) => {
  seedIdeState(on, CONNECTION);

  const desktopBand = await mountBand($, "desktop");
  expect(await bandTextOf(desktopBand)).toBe("⧉ 2 lines selected · server.ts");
  await desktopBand.unmount();

  const terminalBand = await mountBand($, "terminal");
  expect(await bandTextOf(terminalBand)).toBeUndefined();
  await terminalBand.unmount();
});

test("the band stays empty with nothing pending or without a connection, as the CLI's prompt does", async ($, on) => {
  const seededState = seedIdeState(on, connectionWith(null));

  const connectedBand = await mountBand($, "desktop");
  expect(await bandTextOf(connectedBand)).toBeUndefined();
  await connectedBand.unmount();

  seededState.connection = null;
  const closedBand = await mountBand($, "desktop");
  expect(await bandTextOf(closedBand)).toBeUndefined();
  await closedBand.unmount();
});

test("the band's × drops the pending selection", async ($, on) => {
  const seededState = seedIdeState(on, CONNECTION);

  const band = await mountBand($, "desktop");
  await band.press({ key: "dismiss-selection" });
  await band.unmount();

  expect(seededState.connection).toEqual(connectionWith(null));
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

const appendPromptRow = ($: any, text: string, rowId: string) =>
  $.session.append({
    message: { type: "user", role: "user", content: [{ type: "text", text }] },
    door: "prompt",
    origin: COMPOSER_ORIGIN,
    uuid: rowId,
  });

const submitTypedPrompt = async ($: any, text: string, rowId: string) => {
  await $.prompt.submit({ text, wait: false, origin: COMPOSER_ORIGIN });
  await appendPromptRow($, text, rowId);
};

test("the note goes under the row of the prompt that took the selection, not an earlier queued one", async ($, on) => {
  const seededState = seedIdeState(on, CONNECTION);
  captureSubmittedPrompts(on);

  await $.prompt.submit({ text: "with the selection", wait: false, origin: COMPOSER_ORIGIN });
  await appendPromptRow($, "an earlier queued prompt", "row-queued");
  await appendPromptRow($, "with the selection", "row-noted");

  expect(seededState.selectionNotes).toEqual({ "row-noted": "⧉ Selected 2 lines from src/server.ts in WebStorm" });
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

test("the next prompt the person types gets the selection once, its text unchanged", async ($, on) => {
  const seededState = seedIdeState(on, CONNECTION);
  const { submittedPrompts } = captureSubmittedPrompts(on);

  await submitTypedPrompt($, "hello", "row-1");
  await submitTypedPrompt($, "and again", "row-2");

  expect(submittedPrompts.map((prompt) => prompt.text)).toEqual(["hello", "and again"]);
  expect(submittedPrompts.map((prompt) => prompt.context ?? [])).toEqual([[ideSelectionContext(SELECTION)], []]);
  expect(seededState.selectionNotes).toEqual({ "row-1": "⧉ Selected 2 lines from src/server.ts in WebStorm" });
  expect(seededState.connection?.pendingSelection).toBeNull();
});

test("the desktop draws the note under the message that took the selection, and only there", async ($, on) => {
  seedIdeState(on, CONNECTION);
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

test("the desktop reads no note for a message until a prompt of the session took a selection", async ($, on) => {
  const seededState = seedIdeState(on, CONNECTION);
  captureSubmittedPrompts(on);
  on("session.start", (_$: any, e: any) => ({ cwd: e.cwd }));

  await $.session.start({ cwd: "/work/app", surface: "desktop", isInteractive: true });
  const quietMessage = await mountUserMessage($, "desktop", "row-0");
  await quietMessage.unmount();
  expect(seededState.selectionNoteReads).toBe(0);

  await submitTypedPrompt($, "hello", "row-1");
  const notedMessage = await mountUserMessage($, "desktop", "row-1");
  expect(await selectionNoteOf(notedMessage)).toBe("⎿ ⧉ Selected 2 lines from src/server.ts in WebStorm");
  await notedMessage.unmount();
  expect(seededState.hasSelectionNotes).toBe(true);
});

test("an open file goes once too, with no line under the prompt", async ($, on) => {
  const seededState = seedIdeState(on, connectionWith(OPEN_FILE));
  const { submittedPrompts } = captureSubmittedPrompts(on);

  await submitTypedPrompt($, "hello", "row-1");

  expect(submittedPrompts[0].context).toEqual([ideSelectionContext(OPEN_FILE)]);
  expect(seededState.selectionNotes).toEqual({});
});

test("with attachments turned off, a prompt gets no selection and uses it up, as in the CLI", async ($, on) => {
  const seededState = seedIdeState(on, CONNECTION);
  const envValues: Record<string, string> = { CLAUDE_CODE_DISABLE_ATTACHMENTS: "1" };
  const { submittedPrompts } = captureSubmittedPrompts(on, envValues);

  await submitTypedPrompt($, "hello", "row-1");
  expect(seededState.connection?.pendingSelection).toBeNull();
  seededState.connection = CONNECTION;
  delete envValues.CLAUDE_CODE_DISABLE_ATTACHMENTS;
  envValues.CLAUDE_CODE_SIMPLE = "true";
  await submitTypedPrompt($, "again", "row-2");

  expect(submittedPrompts.map((prompt) => prompt.context ?? [])).toEqual([[], []]);
  expect(seededState.selectionNotes).toEqual({});
  expect(seededState.connection?.pendingSelection).toBeNull();
});

const answerNestedInstructions = (on: any) => {
  const ancestorRequests: any[] = [];
  on("session.root", () => ({ value: "/work/app" }));
  on("fs.ancestors", (_$: any, e: any) => {
    ancestorRequests.push(e);
    return {
      value: [
        {
          dir: "/work/app/src",
          name: "CLAUDE.md",
          content: "Use tabs.\nShared rules.",
          parts: [
            { path: "/work/app/src/CLAUDE.md", content: "Use tabs." },
            { path: "/work/app/shared.md", content: "Shared rules." },
          ],
        },
      ],
    };
  });
  return ancestorRequests;
};

test("an open file brings the CLAUDE.md files between the session and the file, each once", async ($, on) => {
  const seededState = seedIdeState(on, connectionWith(OPEN_FILE));
  const { submittedPrompts } = captureSubmittedPrompts(on);
  const ancestorRequests = answerNestedInstructions(on);

  await submitTypedPrompt($, "hello", "row-1");
  seededState.connection = connectionWith(OPEN_FILE);
  await submitTypedPrompt($, "again", "row-2");

  expect(ancestorRequests[0]).toEqual({
    names: ["CLAUDE.md", ".claude/CLAUDE.md", "CLAUDE.local.md"],
    of: OPEN_FILE.filePath,
    below: "/work/app",
  });
  expect(submittedPrompts.map((prompt) => prompt.context)).toEqual([
    [
      ideSelectionContext(OPEN_FILE),
      "Contents of /work/app/src/CLAUDE.md:\n\nUse tabs.",
      "Contents of /work/app/shared.md:\n\nShared rules.",
    ],
    [ideSelectionContext(OPEN_FILE)],
  ]);
  expect(seededState.instructionPaths).toEqual(["/work/app/src/CLAUDE.md", "/work/app/shared.md"]);
});

test("an instruction file the session already loaded is not sent again", async ($, on) => {
  seedIdeState(on, connectionWith(OPEN_FILE));
  const { submittedPrompts } = captureSubmittedPrompts(on);
  answerNestedInstructions(on);
  on("classic.InstructionsLoaded", () => ({}));

  await $.classic.InstructionsLoaded({
    file_path: "/work/app/src/CLAUDE.md",
    memory_type: "Project",
    load_reason: "nested_traversal",
  } as any);
  await submitTypedPrompt($, "hello", "row-1");

  expect(submittedPrompts[0].context).toEqual([
    ideSelectionContext(OPEN_FILE),
    "Contents of /work/app/shared.md:\n\nShared rules.",
  ]);
});

test("after a compaction or a /clear, an open file brings its instruction files again", async ($, on) => {
  const seededState = seedIdeState(on, connectionWith(OPEN_FILE));
  const { submittedPrompts } = captureSubmittedPrompts(on);
  answerNestedInstructions(on);
  on("classic.PostCompact", () => ({}));
  on("classic.SessionStart", () => ({}));

  await submitTypedPrompt($, "hello", "row-1");
  await $.classic.PostCompact({ trigger: "auto", compact_summary: "" } as any);
  seededState.connection = connectionWith(OPEN_FILE);
  await submitTypedPrompt($, "after compaction", "row-2");
  await $.classic.SessionStart({ source: "clear" } as any);
  seededState.connection = connectionWith(OPEN_FILE);
  await submitTypedPrompt($, "after clear", "row-3");

  expect(submittedPrompts.map((prompt) => prompt.context.length)).toEqual([3, 3, 3]);
});

test("a selection brings no instruction files, as in the CLI", async ($, on) => {
  seedIdeState(on, CONNECTION);
  const { submittedPrompts } = captureSubmittedPrompts(on);
  const ancestorRequests = answerNestedInstructions(on);

  await submitTypedPrompt($, "hello", "row-1");

  expect(ancestorRequests).toEqual([]);
  expect(submittedPrompts[0].context).toEqual([ideSelectionContext(SELECTION)]);
});

test("a selection in a file Claude may not read goes nowhere and is used up, as in the CLI", async ($, on) => {
  const seededState = seedIdeState(on, CONNECTION);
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
  expect(seededState.connection?.pendingSelection).toBeNull();
});

test("a selection in a file Claude may read, or may be asked about, still goes", async ($, on) => {
  seedIdeState(on, CONNECTION);
  const { submittedPrompts } = captureSubmittedPrompts(on);
  on("tool.check", { tool: "Read" }, () => ({ decision: "ask" }));

  await submitTypedPrompt($, "hello", "row-1");

  expect(submittedPrompts[0].context).toEqual([ideSelectionContext(SELECTION)]);
});

test("a skill or prompt command gets the selection, as the CLI's skill turn does", async ($, on) => {
  seedIdeState(on, CONNECTION);
  const { submittedPrompts } = captureSubmittedPrompts(on);

  await $.prompt.submit({ text: "/echo", wait: false, origin: COMPOSER_ORIGIN, command: { name: "echo", args: "" } });

  expect(submittedPrompts[0].context).toEqual([ideSelectionContext(SELECTION)]);
});

test("a local command uses the selection up, one that prints nothing keeps it", async ($, on) => {
  const seededState = seedIdeState(on, CONNECTION);
  on("command.run", (_$: any, e: any) => (e.command === "cost" ? { text: "Total cost: $0.01" } : {}));

  await $.command.run({ command: "echo", args: "", origin: COMPOSER_ORIGIN } as any);
  expect(seededState.connection?.pendingSelection).toEqual(SELECTION);

  await $.command.run({ command: "cost", args: "", origin: { kind: "plugin", name: "other" } } as any);
  expect(seededState.connection?.pendingSelection).toEqual(SELECTION);

  await $.command.run({ command: "cost", args: "", origin: COMPOSER_ORIGIN } as any);
  expect(seededState.connection?.pendingSelection).toBeNull();
});

test("a prompt gets nothing from a plugin, without a connection or once dismissed", async ($, on) => {
  const seededState = seedIdeState(on, CONNECTION);
  const { submittedPrompts } = captureSubmittedPrompts(on);

  await $.prompt.submit({ text: "from a plugin", wait: false, origin: { kind: "plugin", name: "other" } as any });
  seededState.connection = null;
  await $.prompt.submit({ text: "no ide", wait: false, origin: COMPOSER_ORIGIN });
  seededState.connection = connectionWith(null);
  await $.prompt.submit({ text: "dismissed", wait: false, origin: COMPOSER_ORIGIN });

  expect(submittedPrompts.map((prompt) => prompt.context ?? [])).toEqual([[], [], []]);
});
