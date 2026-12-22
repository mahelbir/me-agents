import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

const guiSource = await readFile(new URL("../opencode/gui/init.js", import.meta.url), "utf8");

const FOLDER = "/work/app";
const SELECTION = { selectionId: "link-1:1", label: "⧉ 3 lines selected · x.ts" };
const NEXT_SELECTION = { selectionId: "link-1:2", label: "⧉ 1 line selected · y.ts" };

const openWindow = async ({ composerFolder = FOLDER, openFolders = [], isServerLocal = true } = {}) => {
  const appWindow = {
    composerFolder,
    openFolders,
    isServerLocal,
    contributions: {},
    rpcCalls: [],
    waitedSeconds: [],
    redrawCount: 0,
    serverEventHandlers: {},
  };
  const guiServices = {
    Composer: { Directory: () => appWindow.composerFolder },
    Sessions: { Open: () => appWindow.openFolders.map((directory) => ({ directory })) },
    Server: {
      IsLocal: () => appWindow.isServerLocal,
      OnEvent: (eventPrefix) => ({ Connect: (handler) => (appWindow.serverEventHandlers[eventPrefix] = handler) }),
      RpcAsync: (rpcId, method, input, options) =>
        new Promise((resolve) => appWindow.rpcCalls.push({ rpcId, method, input, options, answer: resolve })),
    },
  };
  const guiContext = {
    GetService: (serviceName) => guiServices[serviceName],
    CreateSignal: () => ({ Fire: () => (appWindow.redrawCount += 1) }),
    AddComposerPill: (pillSpec) => (appWindow.contributions.pill = pillSpec),
    AddSlot: (slotSpec) => (appWindow.contributions.slot = slotSpec),
  };
  const guiModules = {
    "@opencode/plugin": { defineWindow: (setupWindow) => setupWindow },
    "@opencode/ui": { row: (props, children) => ({ props, children }), pill: (props) => props },
  };
  const guiTask = {
    spawn: (callback) => void callback(),
    wait: async (seconds) => {
      appWindow.waitedSeconds.push(seconds);
      await nextTurn();
    },
  };
  const guiModule = { exports: null };
  new Function("require", "module", "task", guiSource)((moduleName) => guiModules[moduleName], guiModule, guiTask);
  guiModule.exports(guiContext);

  const showPill = (sessionId, directory = FOLDER) => appWindow.contributions.pill.show({ directory, sessionId });
  const drawDraft = (directory = FOLDER) =>
    appWindow.contributions.slot.render({ Handler: (handler) => handler }, { directory })?.children[0] ?? null;
  const followCalls = () => appWindow.rpcCalls.filter(({ method }) => method === "follow");
  const answerFollow = async (output) => {
    followCalls().at(-1).answer(output ? { ok: true, json: { output } } : { ok: false });
    await nextTurn();
    await nextTurn();
  };
  return { appWindow, showPill, drawDraft, followCalls, answerFollow };
};

describe("ide-selection label in OpenCode Desktop", () => {
  test("shows the folder's selection above each chat that hasn't got it", async () => {
    const { appWindow, showPill, followCalls, answerFollow } = await openWindow();
    assert.equal(showPill("chat-1"), null);
    await answerFollow({ ideCursor: "link-1:1", selection: SELECTION, usedChatIds: ["chat-2"] });
    assert.equal(appWindow.redrawCount, 1);
    assert.equal(showPill("chat-1").label, SELECTION.label);
    assert.equal(showPill("chat-2"), null);
    assert.deepEqual(followCalls().map(({ rpcId, input, options }) => ({ rpcId, input, options })), [
      { rpcId: "ide-selection", input: { ideCursor: "" }, options: { directory: FOLDER, timeout: 290 } },
      { rpcId: "ide-selection", input: { ideCursor: "link-1:1" }, options: { directory: FOLDER, timeout: 290 } },
    ]);
  });

  test("an answer without news keeps the label and redraws nothing", async () => {
    const { appWindow, showPill, answerFollow } = await openWindow();
    showPill("chat-1");
    await answerFollow({ ideCursor: "link-1:1", selection: SELECTION, usedChatIds: [] });
    await answerFollow({ ideCursor: "link-1:1" });
    assert.equal(showPill("chat-1").label, SELECTION.label);
    assert.equal(appWindow.redrawCount, 1);
  });

  test("goes from the chat that sent the selection, and comes back with the next one", async () => {
    const { appWindow, showPill, answerFollow } = await openWindow();
    showPill("chat-1");
    await answerFollow({ ideCursor: "link-1:1", selection: SELECTION, usedChatIds: [] });
    appWindow.serverEventHandlers["rpc.ide-selection.selectionUsed"]({ data: { chatId: "chat-1", selectionId: SELECTION.selectionId } });
    assert.equal(showPill("chat-1"), null);
    assert.equal(showPill("chat-2").label, SELECTION.label);
    await answerFollow({ ideCursor: "link-1:2", selection: NEXT_SELECTION, usedChatIds: [] });
    assert.equal(showPill("chat-1").label, NEXT_SELECTION.label);
    await answerFollow({ ideCursor: "none:0", selection: null, usedChatIds: [] });
    assert.equal(showPill("chat-1"), null);
  });

  test("a click drops the selection from that chat at once and tells the server", async () => {
    const { appWindow, showPill, answerFollow } = await openWindow();
    showPill("chat-1");
    await answerFollow({ ideCursor: "link-1:1", selection: SELECTION, usedChatIds: [] });
    appWindow.contributions.pill.run({ directory: FOLDER, sessionId: "chat-1" });
    assert.equal(showPill("chat-1"), null);
    const { method, input, options, answer } = appWindow.rpcCalls.at(-1);
    assert.deepEqual({ method, input, options }, {
      method: "dismiss",
      input: { chatId: "chat-1", selectionId: SELECTION.selectionId },
      options: { directory: FOLDER },
    });
    answer({ ok: true, json: { output: {} } });
    await nextTurn();
    assert.equal(showPill("chat-1"), null);
  });

  test("the label comes back when the server didn't take the click", async () => {
    const { appWindow, showPill, answerFollow } = await openWindow();
    showPill("chat-1");
    await answerFollow({ ideCursor: "link-1:1", selection: SELECTION, usedChatIds: [] });
    appWindow.contributions.pill.run({ directory: FOLDER, sessionId: "chat-1" });
    appWindow.rpcCalls.at(-1).answer({ ok: false });
    await nextTurn();
    assert.equal(showPill("chat-1").label, SELECTION.label);
  });

  test("keeps the label and its place while OpenCode loads the server part again", async () => {
    const { appWindow, showPill, followCalls, answerFollow } = await openWindow();
    showPill("chat-1");
    await answerFollow({ ideCursor: "link-1:1", selection: SELECTION, usedChatIds: [] });
    await answerFollow(null);
    assert.equal(showPill("chat-1").label, SELECTION.label);
    assert.equal(appWindow.redrawCount, 1);
    assert.deepEqual(followCalls().at(-1).input, { ideCursor: "link-1:1" });
  });

  test("the new-chat screen shows and drops it as a chat without an id", async () => {
    const { appWindow, showPill, drawDraft, answerFollow } = await openWindow();
    assert.equal(drawDraft(), null);
    await answerFollow({ ideCursor: "link-1:1", selection: SELECTION, usedChatIds: [] });
    const draftPill = drawDraft();
    assert.equal(draftPill.text, SELECTION.label);
    draftPill.onPress();
    assert.equal(drawDraft(), null);
    assert.equal(showPill("chat-1").label, SELECTION.label);
    assert.deepEqual(appWindow.rpcCalls.at(-1).input, { chatId: "", selectionId: SELECTION.selectionId });
  });

  test("follows a folder once however often it draws, and stops when no tab shows it", async () => {
    const { appWindow, showPill, followCalls, answerFollow } = await openWindow();
    showPill("chat-1");
    showPill("chat-1");
    showPill("chat-2");
    assert.equal(followCalls().length, 1);
    appWindow.composerFolder = "/work/other";
    appWindow.openFolders = [FOLDER];
    await answerFollow({ ideCursor: "link-1:1", selection: SELECTION, usedChatIds: [] });
    assert.equal(followCalls().length, 2);
    appWindow.openFolders = [];
    await answerFollow({ ideCursor: "link-1:1" });
    assert.equal(followCalls().length, 2);
    appWindow.composerFolder = FOLDER;
    showPill("chat-1");
    assert.deepEqual(followCalls().at(-1).input, { ideCursor: "" });
  });

  test("waits longer after each failed try, up to a minute, and starts over after an answer", async () => {
    const { appWindow, showPill, answerFollow } = await openWindow();
    showPill("chat-1");
    for (let failedTry = 0; failedTry < 8; failedTry += 1) {
      await answerFollow(null);
    }
    assert.deepEqual(appWindow.waitedSeconds, [1, 2, 4, 8, 16, 32, 60, 60]);
    await answerFollow({ ideCursor: "link-1:1" });
    await answerFollow(null);
    assert.equal(appWindow.waitedSeconds.at(-1), 1);
  });

  test("asks nothing of a server on another machine", async () => {
    const { showPill, drawDraft, followCalls } = await openWindow({ isServerLocal: false });
    assert.equal(showPill("chat-1"), null);
    assert.equal(drawDraft(), null);
    assert.equal(followCalls().length, 0);
  });
});
