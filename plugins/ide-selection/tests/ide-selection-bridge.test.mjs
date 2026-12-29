import assert from "node:assert/strict";
import { fork, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFile, cp, mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { createServer, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import {
  BRIDGE_STARTER_ENV,
  BRIDGE_TOKEN_HEADER,
  bridgePollPathOf,
  bridgeSelectionPathOf,
} from "../bridge/ide-selection-bridge-contract.mjs";

const PLUGIN_FOLDER = fileURLToPath(new URL("..", import.meta.url));
const BRIDGE_STARTER_PATH = join(PLUGIN_FOLDER, "bridge", "ide-selection-bridge-starter.mjs");
const OPENCODE_HOST_PATH = join(PLUGIN_FOLDER, "tests", "ide-selection-opencode-host.mjs");
const WEBSOCKET_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const IDE_AUTH_TOKEN = "test-token";
const ENGINE_VERSION = "2.1.0-test";
const WAIT_LIMIT_MS = 8000;
const QUIET_PERIOD_MS = 700;

const SELECTION_PARAMS = {
  selection: { start: { line: 2, character: 0 }, end: { line: 4, character: 5 }, isEmpty: false },
  text: "a\nb\nc",
};

const encodeIdeFrame = (frameOpcode, framePayload) => {
  const frameHeader =
    framePayload.length < 126
      ? Buffer.from([0x80 | frameOpcode, framePayload.length])
      : Buffer.from([0x80 | frameOpcode, 126, framePayload.length >> 8, framePayload.length & 0xff]);
  return Buffer.concat([frameHeader, framePayload]);
};

const decodeBridgeFrames = (frameBuffer) => {
  const bridgeFrames = [];
  let frameOffset = 0;
  while (frameBuffer.length - frameOffset >= 2) {
    const frameOpcode = frameBuffer[frameOffset] & 0x0f;
    let payloadLength = frameBuffer[frameOffset + 1] & 0x7f;
    let headerLength = 2;
    if (payloadLength === 126) {
      payloadLength = frameBuffer.readUInt16BE(frameOffset + 2);
      headerLength = 4;
    }
    const maskOffset = frameOffset + headerLength;
    const payloadOffset = maskOffset + 4;
    if (frameBuffer.length < payloadOffset + payloadLength) {
      break;
    }
    const framePayload = Buffer.from(frameBuffer.subarray(payloadOffset, payloadOffset + payloadLength));
    framePayload.forEach((_, byteIndex) => {
      framePayload[byteIndex] ^= frameBuffer[maskOffset + (byteIndex % 4)];
    });
    bridgeFrames.push({ frameOpcode, framePayload });
    frameOffset = payloadOffset + payloadLength;
  }
  return { bridgeFrames, frameRest: frameBuffer.subarray(frameOffset) };
};

const startFakeIde = ({ initializeMode = "answer", onIdeConnected = () => {}, listenHost = "127.0.0.1" } = {}) =>
  new Promise((resolve) => {
    const fakeIde = { upgradeRequests: [], upgradeTimes: [], closeTimes: [], bridgeMessages: [], closeFrameCount: 0, ideSockets: [] };
    const sendToBridge = (ideSocket, ideMessage) =>
      ideSocket.write(encodeIdeFrame(1, Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...ideMessage }))));
    const ideServer = createServer();
    ideServer.on("upgrade", (upgradeRequest, ideSocket) => {
      fakeIde.upgradeRequests.push(upgradeRequest.headers);
      fakeIde.upgradeTimes.push(Date.now());
      fakeIde.ideSockets.push(ideSocket);
      const connectionMode =
        typeof initializeMode === "function" ? initializeMode(fakeIde.upgradeRequests.length - 1) : initializeMode;
      const closeIdeSocket = () => {
        fakeIde.closeTimes.push(Date.now());
        ideSocket.end(encodeIdeFrame(8, Buffer.alloc(0)));
      };
      const acceptKey = createHash("sha1").update(upgradeRequest.headers["sec-websocket-key"] + WEBSOCKET_GUID).digest("base64");
      ideSocket.write(
        [
          "HTTP/1.1 101 Switching Protocols",
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Accept: ${acceptKey}`,
          "Sec-WebSocket-Protocol: mcp",
          "",
          "",
        ].join("\r\n"),
      );
      let frameBuffer = Buffer.alloc(0);
      ideSocket.on("error", () => {});
      ideSocket.on("data", (socketChunk) => {
        const { bridgeFrames, frameRest } = decodeBridgeFrames(Buffer.concat([frameBuffer, socketChunk]));
        frameBuffer = frameRest;
        for (const { frameOpcode, framePayload } of bridgeFrames) {
          if (frameOpcode === 8) {
            fakeIde.closeFrameCount += 1;
            if (connectionMode !== "silent") {
              ideSocket.end(encodeIdeFrame(8, Buffer.alloc(0)));
            }
            continue;
          }
          const bridgeMessage = JSON.parse(framePayload.toString());
          fakeIde.bridgeMessages.push(bridgeMessage);
          if (bridgeMessage.method === "initialize" && connectionMode === "answer") {
            sendToBridge(ideSocket, { id: bridgeMessage.id, result: { protocolVersion: bridgeMessage.params.protocolVersion, capabilities: {}, serverInfo: { name: "fake-ide" } } });
          } else if (bridgeMessage.method === "initialize" && connectionMode === "refuse") {
            sendToBridge(ideSocket, { id: bridgeMessage.id, error: { code: -32602, message: "Invalid params" } });
          } else if (bridgeMessage.method === "ide_connected") {
            onIdeConnected((ideMessage) => sendToBridge(ideSocket, ideMessage), closeIdeSocket);
          }
        }
      });
    });
    ideServer.listen(0, listenHost, () => {
      fakeIde.idePort = ideServer.address().port;
      fakeIde.stop = () => {
        fakeIde.ideSockets.forEach((ideSocket) => ideSocket.destroy());
        ideServer.close();
      };
      resolve(fakeIde);
    });
  });

const writeIdeLocks = async (ideLocks) => {
  const configFolder = await mkdtemp(join(tmpdir(), "ide-selection-bridge-"));
  await mkdir(join(configFolder, "ide"));
  for (const { idePort, ideLock, lockModifiedAt } of ideLocks) {
    const lockPath = join(configFolder, "ide", `${idePort}.lock`);
    await writeFile(lockPath, JSON.stringify(ideLock));
    if (lockModifiedAt) {
      await utimes(lockPath, lockModifiedAt, lockModifiedAt);
    }
  }
  return configFolder;
};

const isolatedEnvOf = (configFolder) => ({
  ...process.env,
  HOME: configFolder,
  USERPROFILE: configFolder,
  CLAUDE_CONFIG_DIR: configFolder,
});

const runBridgeStarter = (configFolder, bridgeEnv = {}, starterPath = BRIDGE_STARTER_PATH) =>
  new Promise((resolve, reject) => {
    const starterProcess = spawn(process.execPath, [starterPath, ENGINE_VERSION], {
      env: { ...isolatedEnvOf(configFolder), ...BRIDGE_STARTER_ENV, ...bridgeEnv },
    });
    let starterOutput = "";
    let starterErrors = "";
    starterProcess.stdout.on("data", (outputChunk) => (starterOutput += outputChunk));
    starterProcess.stderr.on("data", (errorChunk) => (starterErrors += errorChunk));
    starterProcess.on("close", (exitCode) =>
      exitCode === 0 ? resolve(JSON.parse(starterOutput)) : reject(new Error(`starter exited with ${exitCode}: ${starterErrors}`)),
    );
  });

const askBridge = (bridgeAddress, requestPath, { bridgeToken = bridgeAddress.token, abortSignal } = {}) =>
  new Promise((resolve, reject) => {
    const bridgeRequest = httpRequest(
      new URL(requestPath, bridgeAddress.url),
      {
        ...(bridgeAddress.socketPath ? { socketPath: bridgeAddress.socketPath } : {}),
        headers: { [BRIDGE_TOKEN_HEADER]: bridgeToken },
        signal: abortSignal,
      },
      (bridgeResponse) => {
        let responseText = "";
        bridgeResponse.on("data", (responseChunk) => (responseText += responseChunk));
        bridgeResponse.on("end", () =>
          resolve({ status: bridgeResponse.statusCode, ideUpdate: responseText ? JSON.parse(responseText) : null }),
        );
        bridgeResponse.on("error", reject);
      },
    );
    bridgeRequest.on("error", reject);
    bridgeRequest.end();
  });

const openChat = (bridgeAddress, sessionFolder, { isValidCheckSkipped = false } = {}) => {
  const chat = { bridgeEvents: [], responseStatuses: [] };
  const chatAbort = new AbortController();
  const followIde = async () => {
    let ideCursor = "";
    let ideName = null;
    while (!chatAbort.signal.aborted) {
      const { status, ideUpdate } = await askBridge(
        bridgeAddress,
        bridgePollPathOf({ sessionFolder, ideCursor, isValidCheckSkipped }),
        { abortSignal: chatAbort.signal },
      );
      chat.responseStatuses.push(status);
      if (!ideUpdate) {
        continue;
      }
      if (ideUpdate.ideName !== ideName) {
        chat.bridgeEvents.push(
          ideUpdate.ideName === null ? { kind: "disconnected" } : { kind: "connected", ideName: ideUpdate.ideName },
        );
      }
      ideName = ideUpdate.ideName;
      ideCursor = ideUpdate.ideCursor;
      if (ideUpdate.selection) {
        chat.bridgeEvents.push({ kind: "selection", ...ideUpdate.selection });
      }
      chat.bridgeEvents.push(...ideUpdate.mentions.map((mention) => ({ kind: "mention", ...mention })));
    }
  };
  chat.following = followIde().catch(() => {});
  chat.close = async () => {
    chatAbort.abort();
    await chat.following;
  };
  return chat;
};

const stopBridgeProcess = (bridgeAddress) => {
  try {
    process.kill(bridgeAddress.processId);
  } catch {
    return;
  }
};

const startBridge = async ({ sessionFolder, ideLocks, bridgeEnv = {}, isValidCheckSkipped }) => {
  const configFolder = await writeIdeLocks(ideLocks);
  const bridgeAddress = await runBridgeStarter(configFolder, bridgeEnv);
  const chat = openChat(bridgeAddress, sessionFolder, { isValidCheckSkipped });
  return {
    bridgeAddress,
    configFolder,
    bridgeEvents: chat.bridgeEvents,
    chat,
    stop: async () => {
      await chat.close();
      stopBridgeProcess(bridgeAddress);
      await rm(configFolder, { recursive: true, force: true });
    },
  };
};

const ideLockFor = (fakeIde, workspaceFolders, ideLockFields = {}) => ({
  idePort: fakeIde.idePort,
  ideLock: { workspaceFolders, pid: process.pid, ideName: "FakeStorm", transport: "ws", authToken: IDE_AUTH_TOKEN, ...ideLockFields },
});

const waitFor = async (isReady, waitLabel, waitLimitMs = WAIT_LIMIT_MS) => {
  const waitDeadline = Date.now() + waitLimitMs;
  while (!isReady()) {
    if (Date.now() > waitDeadline) {
      assert.fail(`timed out waiting for ${waitLabel}`);
    }
    await sleep(25);
  }
};

const withBridge = async (
  { fakeIdeOptions, sessionFolder, workspaceFolders, ideLockFields, bridgeEnv, isValidCheckSkipped },
  runChecks,
) => {
  const fakeIde = await startFakeIde(fakeIdeOptions);
  const bridge = await startBridge({
    sessionFolder,
    ideLocks: [ideLockFor(fakeIde, workspaceFolders ?? [sessionFolder], ideLockFields)],
    bridgeEnv,
    isValidCheckSkipped,
  });
  try {
    await runChecks({ fakeIde, bridge });
  } finally {
    await bridge.stop();
    fakeIde.stop();
  }
};

const sessionFolderNamed = (folderName) => join(tmpdir(), "ide-selection-bridge-sessions", folderName);

const withFakeIdes = async (fakeIdeCount, runChecks) => {
  const fakeIdes = await Promise.all(Array.from({ length: fakeIdeCount }, () => startFakeIde()));
  try {
    await runChecks(fakeIdes);
  } finally {
    fakeIdes.forEach((fakeIde) => fakeIde.stop());
  }
};

const isProcessAlive = (processId) => {
  try {
    process.kill(processId, 0);
    return true;
  } catch {
    return false;
  }
};

describe("ide-selection bridge", { concurrency: true }, () => {
  test("connects with the token and the mcp subprotocol, then greets the IDE as the CLI does", async () => {
    const sessionFolder = sessionFolderNamed("handshake");
    await withBridge({ sessionFolder }, async ({ fakeIde, bridge }) => {
      await waitFor(() => bridge.bridgeEvents.length > 0, "the connected event");
      assert.equal(fakeIde.upgradeRequests[0]["x-claude-code-ide-authorization"], IDE_AUTH_TOKEN);
      assert.equal(fakeIde.upgradeRequests[0]["sec-websocket-protocol"], "mcp");
      assert.equal(fakeIde.upgradeRequests[0]["user-agent"], `claude-code/${ENGINE_VERSION}`);
      assert.deepEqual(fakeIde.bridgeMessages[0].params.clientInfo, {
        name: "claude-code",
        title: "Claude Code",
        version: ENGINE_VERSION,
        description: "Anthropic's agentic coding tool",
      });
      assert.deepEqual(
        fakeIde.bridgeMessages.map((bridgeMessage) => bridgeMessage.method),
        ["initialize", "notifications/initialized", "ide_connected"],
      );
      assert.equal(fakeIde.bridgeMessages[2].params.pid > 0, true);
      assert.deepEqual(bridge.bridgeEvents, [{ kind: "connected", ideName: "FakeStorm" }]);
    });
  });

  test("matches a workspace folder whose accents the IDE wrote in another Unicode form", async () => {
    const workspaceFolder = sessionFolderNamed("Desktop Résumés");
    await withBridge(
      { sessionFolder: join(workspaceFolder, "app").normalize("NFD"), workspaceFolders: [workspaceFolder] },
      async ({ bridge }) => {
        await waitFor(() => bridge.bridgeEvents.some((bridgeEvent) => bridgeEvent.kind === "connected"), "the connected event");
      },
    );
  });

  test("skips a selection_changed without a selection and keeps the next one", async () => {
    const sessionFolder = sessionFolderNamed("selection");
    const onIdeConnected = (sendToBridge) => {
      sendToBridge({ method: "selection_changed", params: { selection: null, text: "", filePath: "" } });
      sendToBridge({ method: "selection_changed", params: { ...SELECTION_PARAMS, filePath: join(sessionFolder, "src", "x.ts") } });
    };
    await withBridge({ sessionFolder, fakeIdeOptions: { onIdeConnected } }, async ({ bridge }) => {
      await waitFor(() => bridge.bridgeEvents.some((bridgeEvent) => bridgeEvent.kind === "selection"), "the selection event");
      await sleep(100);
      const selectionEvents = bridge.bridgeEvents.filter((bridgeEvent) => bridgeEvent.kind === "selection");
      assert.equal(selectionEvents.length, 1);
      assert.equal(selectionEvents[0].displayPath, join("src", "x.ts"));
      assert.equal(selectionEvents[0].lineStart, 3);
      assert.equal(selectionEvents[0].lineEnd, 5);
    });
  });

  test("sends only the last of a burst of selection changes", async () => {
    const sessionFolder = sessionFolderNamed("selection-burst");
    const filePath = join(sessionFolder, "src", "x.ts");
    const onIdeConnected = (sendToBridge) => {
      for (const selectionLine of [1, 2, 3, 4, 5]) {
        const selection = { start: { line: selectionLine, character: 0 }, end: { line: selectionLine, character: 3 }, isEmpty: false };
        sendToBridge({ method: "selection_changed", params: { selection, text: `line ${selectionLine}`, filePath } });
      }
    };
    await withBridge({ sessionFolder, fakeIdeOptions: { onIdeConnected } }, async ({ bridge }) => {
      await waitFor(() => bridge.bridgeEvents.some((bridgeEvent) => bridgeEvent.kind === "selection"), "the selection event");
      await sleep(QUIET_PERIOD_MS);
      const selectionEvents = bridge.bridgeEvents.filter((bridgeEvent) => bridgeEvent.kind === "selection");
      assert.deepEqual(
        selectionEvents.map((selectionEvent) => selectionEvent.text),
        ["line 5"],
      );
    });
  });

  test("a cursor that walks through one file tells the chats once, a selection after it at once", async () => {
    const sessionFolder = sessionFolderNamed("cursor-walk");
    const filePath = join(sessionFolder, "src", "x.ts");
    let sendToOpenBridge;
    const onIdeConnected = (sendToBridge) => {
      sendToOpenBridge = sendToBridge;
    };
    await withBridge({ sessionFolder, fakeIdeOptions: { onIdeConnected } }, async ({ bridge }) => {
      const selectionEventsOf = () => bridge.bridgeEvents.filter((bridgeEvent) => bridgeEvent.kind === "selection");
      const moveCursor = (line) => {
        const position = { line, character: 0 };
        const selection = { start: position, end: position, isEmpty: true };
        sendToOpenBridge({ method: "selection_changed", params: { selection, text: "", filePath } });
      };
      await waitFor(() => sendToOpenBridge !== undefined, "the IDE's connection");
      moveCursor(1);
      await waitFor(() => selectionEventsOf().length === 1, "the open file");
      for (const line of [2, 3, 4, 5]) {
        moveCursor(line);
        await sleep(200);
      }
      assert.equal(selectionEventsOf().length, 1);
      await waitFor(() => selectionEventsOf().length === 2, "the cursor's last line", 2000);
      assert.equal(selectionEventsOf()[1].lineStart, 6);
      moveCursor(8);
      const selectedAt = Date.now();
      sendToOpenBridge({ method: "selection_changed", params: { ...SELECTION_PARAMS, filePath } });
      await waitFor(() => selectionEventsOf().length === 3, "the selection");
      assert.equal(selectionEventsOf()[2].isEmpty, false);
      assert.ok(Date.now() - selectedAt < 1000);
      await sleep(1700);
      assert.equal(selectionEventsOf().length, 3);
    });
  });

  test("cuts a long selection one character past what Claude reads, so the mod marks it truncated", async () => {
    const sessionFolder = sessionFolderNamed("selection-long");
    const onIdeConnected = (sendToBridge) =>
      sendToBridge({
        method: "selection_changed",
        params: { ...SELECTION_PARAMS, text: "x".repeat(5000), filePath: join(sessionFolder, "big.ts") },
      });
    await withBridge({ sessionFolder, fakeIdeOptions: { onIdeConnected } }, async ({ bridge }) => {
      await waitFor(() => bridge.bridgeEvents.some((bridgeEvent) => bridgeEvent.kind === "selection"), "the selection event");
      const selectionEvent = bridge.bridgeEvents.find((bridgeEvent) => bridgeEvent.kind === "selection");
      assert.equal(selectionEvent.text, "x".repeat(2001));
      assert.equal(selectionEvent.isEmpty, false);
    });
  });

  test("lives through a broken lock file and an IDE message it cannot read", async () => {
    const sessionFolder = sessionFolderNamed("broken-input");
    const filePath = join(sessionFolder, "src", "x.ts");
    const onIdeConnected = (sendToBridge) => {
      sendToBridge({ method: "selection_changed", params: { ...SELECTION_PARAMS, fileUrl: "https://example.com/x.ts" } });
      sendToBridge({ method: "selection_changed", params: { ...SELECTION_PARAMS, filePath } });
    };
    const fakeIde = await startFakeIde({ onIdeConnected });
    const bridge = await startBridge({
      sessionFolder,
      ideLocks: [
        { idePort: 1, ideLock: { workspaceFolders: "not-a-list", transport: "ws", pid: process.pid } },
        ideLockFor(fakeIde, [sessionFolder]),
      ],
    });
    try {
      await waitFor(() => bridge.bridgeEvents.some((bridgeEvent) => bridgeEvent.kind === "selection"), "the readable selection");
      const selectionEvents = bridge.bridgeEvents.filter((bridgeEvent) => bridgeEvent.kind === "selection");
      assert.deepEqual(
        selectionEvents.map((selectionEvent) => selectionEvent.filePath),
        [filePath],
      );
    } finally {
      await bridge.stop();
      fakeIde.stop();
    }
  });

  test("closes and tries again when the IDE refuses initialize", async () => {
    const sessionFolder = sessionFolderNamed("refused");
    await withBridge({ sessionFolder, fakeIdeOptions: { initializeMode: "refuse" } }, async ({ fakeIde, bridge }) => {
      await waitFor(() => fakeIde.upgradeRequests.length >= 2, "a second connection");
      assert.equal(fakeIde.closeFrameCount >= 1, true);
      assert.deepEqual(bridge.bridgeEvents, []);
    });
  });

  test("takes the newest lock when two IDE windows hold the session's folder alike", async () => {
    const sessionFolder = sessionFolderNamed("newest");
    await withFakeIdes(2, async ([olderIde, newerIde]) => {
      const bridge = await startBridge({
        sessionFolder,
        ideLocks: [
          { ...ideLockFor(olderIde, [sessionFolder], { ideName: "OlderStorm" }), lockModifiedAt: new Date(Date.now() - 60_000) },
          { ...ideLockFor(newerIde, [sessionFolder], { ideName: "NewerStorm" }), lockModifiedAt: new Date() },
        ],
      });
      try {
        await waitFor(() => bridge.bridgeEvents.length > 0, "the connected event");
        await sleep(QUIET_PERIOD_MS);
        assert.deepEqual(bridge.bridgeEvents, [{ kind: "connected", ideName: "NewerStorm" }]);
      } finally {
        await bridge.stop();
      }
    });
  });

  test("takes the deepest workspace folder over a newer lock", async () => {
    const sessionFolder = sessionFolderNamed(join("deepest", "app"));
    await withFakeIdes(2, async ([parentIde, projectIde]) => {
      const bridge = await startBridge({
        sessionFolder,
        ideLocks: [
          { ...ideLockFor(parentIde, [sessionFolderNamed("deepest")], { ideName: "ParentStorm" }), lockModifiedAt: new Date() },
          { ...ideLockFor(projectIde, [sessionFolder], { ideName: "ProjectStorm" }), lockModifiedAt: new Date(Date.now() - 60_000) },
        ],
      });
      try {
        await waitFor(() => bridge.bridgeEvents.length > 0, "the connected event");
        await sleep(QUIET_PERIOD_MS);
        assert.deepEqual(bridge.bridgeEvents, [{ kind: "connected", ideName: "ProjectStorm" }]);
      } finally {
        await bridge.stop();
      }
    });
  });

  test("connects to a lock without a token or a pid, as the CLI does", async () => {
    const sessionFolder = sessionFolderNamed("tokenless");
    await withBridge({ sessionFolder, ideLockFields: { authToken: undefined, pid: undefined } }, async ({ fakeIde, bridge }) => {
      await waitFor(() => bridge.bridgeEvents.length > 0, "the connected event");
      assert.equal(fakeIde.upgradeRequests[0]["x-claude-code-ide-authorization"], undefined);
    });
  });

  test("leaves alone a lock of the old SSE transport, with or without its transport named", async () => {
    const sessionFolder = sessionFolderNamed("sse");
    await withFakeIdes(2, async ([namedSseIde, unnamedSseIde]) => {
      const bridge = await startBridge({
        sessionFolder,
        ideLocks: [
          ideLockFor(namedSseIde, [sessionFolder], { transport: "sse", authToken: undefined }),
          ideLockFor(unnamedSseIde, [sessionFolder], { transport: undefined, authToken: undefined }),
        ],
      });
      try {
        await sleep(QUIET_PERIOD_MS);
        assert.equal(namedSseIde.upgradeRequests.length + unnamedSseIde.upgradeRequests.length, 0);
      } finally {
        await bridge.stop();
      }
    });
  });

  test("reaches the IDE at CLAUDE_CODE_IDE_HOST_OVERRIDE", async () => {
    const sessionFolder = sessionFolderNamed("host-override");
    await withBridge(
      { sessionFolder, fakeIdeOptions: { listenHost: "::1" }, bridgeEnv: { CLAUDE_CODE_IDE_HOST_OVERRIDE: "[::1]" } },
      async ({ bridge }) => {
        await waitFor(() => bridge.bridgeEvents.length > 0, "the connected event");
      },
    );
  });

  test("takes an IDE whose folders don't hold the session's when told to skip the check", async () => {
    const sessionFolder = sessionFolderNamed("skip-check");
    await withBridge(
      { sessionFolder, workspaceFolders: [sessionFolderNamed("elsewhere")], isValidCheckSkipped: true },
      async ({ bridge }) => {
        await waitFor(() => bridge.bridgeEvents.length > 0, "the connected event");
      },
    );
  });

  test("a chat hears nothing from an IDE whose folders don't hold the session's", async () => {
    const sessionFolder = sessionFolderNamed("no-match");
    const elsewhereFolder = sessionFolderNamed("elsewhere");
    const onIdeConnected = (sendToBridge) =>
      sendToBridge({ method: "selection_changed", params: { ...SELECTION_PARAMS, filePath: join(elsewhereFolder, "x.ts") } });
    await withBridge(
      { sessionFolder, workspaceFolders: [elsewhereFolder], fakeIdeOptions: { onIdeConnected } },
      async ({ fakeIde, bridge }) => {
        await waitFor(() => fakeIde.upgradeRequests.length > 0, "the bridge to connect");
        await sleep(QUIET_PERIOD_MS);
        assert.deepEqual(bridge.bridgeEvents, []);
      },
    );
  });

  test("a chat opened after the selection was made gets it at once", async () => {
    const sessionFolder = sessionFolderNamed("selected-before");
    const filePath = join(sessionFolder, "src", "x.ts");
    const onIdeConnected = (sendToBridge) =>
      sendToBridge({ method: "selection_changed", params: { ...SELECTION_PARAMS, filePath } });
    await withBridge({ sessionFolder, fakeIdeOptions: { onIdeConnected } }, async ({ fakeIde, bridge }) => {
      await waitFor(() => bridge.bridgeEvents.length >= 2, "the first chat to hear the selection");
      const laterChat = openChat(bridge.bridgeAddress, sessionFolder);
      try {
        await waitFor(() => laterChat.bridgeEvents.length >= 2, "the later chat to hear the selection", 500);
        assert.deepEqual(laterChat.bridgeEvents, bridge.bridgeEvents);
        assert.equal(laterChat.bridgeEvents[1].filePath, filePath);
        assert.equal(fakeIde.upgradeRequests.length, 1);
      } finally {
        await laterChat.close();
      }
    });
  });

  test("a chat hears a selection once, and the next one with an id of its own", async () => {
    const sessionFolder = sessionFolderNamed("selection-once");
    const filePath = join(sessionFolder, "src", "x.ts");
    let sendSelection;
    const onIdeConnected = (sendToBridge) => {
      sendSelection = () => sendToBridge({ method: "selection_changed", params: { ...SELECTION_PARAMS, filePath } });
      sendSelection();
    };
    await withBridge({ sessionFolder, fakeIdeOptions: { onIdeConnected } }, async ({ bridge }) => {
      const selectionEventsOf = () => bridge.bridgeEvents.filter((bridgeEvent) => bridgeEvent.kind === "selection");
      await waitFor(() => selectionEventsOf().length > 0, "the first selection");
      await sleep(QUIET_PERIOD_MS);
      assert.equal(selectionEventsOf().length, 1);
      sendSelection();
      await waitFor(() => selectionEventsOf().length > 1, "the second selection");
      const [firstSelection, secondSelection] = selectionEventsOf();
      assert.notEqual(firstSelection.selectionId, secondSelection.selectionId);
      assert.equal(firstSelection.text, secondSelection.text);
    });
  });

  test("a mention reaches a chat with its path from the chat's folder, and no chat opened later", async () => {
    const sessionFolder = sessionFolderNamed("mention");
    const onIdeConnected = (sendToBridge) =>
      setTimeout(
        () => sendToBridge({ method: "at_mentioned", params: { filePath: join(sessionFolder, "src", "x.ts"), lineStart: 9, lineEnd: 14 } }),
        300,
      );
    await withBridge({ sessionFolder, fakeIdeOptions: { onIdeConnected } }, async ({ bridge }) => {
      await waitFor(() => bridge.bridgeEvents.some((bridgeEvent) => bridgeEvent.kind === "mention"), "the mention");
      assert.deepEqual(bridge.bridgeEvents.at(-1), { kind: "mention", filePath: join("src", "x.ts"), lineStart: 10, lineEnd: 15 });
      const laterChat = openChat(bridge.bridgeAddress, sessionFolder);
      await sleep(QUIET_PERIOD_MS);
      await laterChat.close();
      assert.deepEqual(laterChat.bridgeEvents, [{ kind: "connected", ideName: "FakeStorm" }]);
    });
  });

  test("connects within a second to a project the IDE opens later", async () => {
    const sessionFolder = sessionFolderNamed("opened-later");
    const fakeIde = await startFakeIde();
    const bridge = await startBridge({ sessionFolder, ideLocks: [] });
    try {
      await sleep(1500);
      const { idePort, ideLock } = ideLockFor(fakeIde, [sessionFolder]);
      await writeFile(join(bridge.configFolder, "ide", `${idePort}.lock`), JSON.stringify(ideLock));
      await waitFor(() => bridge.bridgeEvents.length > 0, "the connected event", 1000);
      assert.deepEqual(bridge.bridgeEvents, [{ kind: "connected", ideName: "FakeStorm" }]);
    } finally {
      await bridge.stop();
      fakeIde.stop();
    }
  });

  test("tells its chats when the IDE closes", async () => {
    const sessionFolder = sessionFolderNamed("ide-closes");
    const onIdeConnected = (_sendToBridge, closeIdeSocket) => setTimeout(closeIdeSocket, 300);
    await withBridge({ sessionFolder, fakeIdeOptions: { onIdeConnected } }, async ({ bridge }) => {
      await waitFor(() => bridge.bridgeEvents.length >= 2, "the disconnected event");
      assert.deepEqual(bridge.bridgeEvents.slice(0, 2), [{ kind: "connected", ideName: "FakeStorm" }, { kind: "disconnected" }]);
    });
  });

  test("answers a waiting chat with nothing once the hold limit passes, and still brings the next change", async () => {
    const sessionFolder = sessionFolderNamed("hold-limit");
    const onIdeConnected = (sendToBridge) =>
      setTimeout(
        () => sendToBridge({ method: "selection_changed", params: { ...SELECTION_PARAMS, filePath: join(sessionFolder, "x.ts") } }),
        1000,
      );
    await withBridge(
      { sessionFolder, fakeIdeOptions: { onIdeConnected }, bridgeEnv: { IDE_SELECTION_BRIDGE_HOLD_MS: "250" } },
      async ({ bridge }) => {
        await waitFor(() => bridge.bridgeEvents.some((bridgeEvent) => bridgeEvent.kind === "selection"), "the selection event");
        assert.equal(bridge.chat.responseStatuses.filter((status) => status === 204).length >= 2, true);
      },
    );
  });

  test("refuses a request without its token", async () => {
    await withBridge({ sessionFolder: sessionFolderNamed("token") }, async ({ bridge }) => {
      const { status, ideUpdate } = await askBridge(bridge.bridgeAddress, "/ide?folder=/", { bridgeToken: "wrong" });
      assert.equal(status, 401);
      assert.equal(ideUpdate, null);
    });
  });

  test("lives through a request without a token whose address it can't read", async () => {
    await withBridge({ sessionFolder: sessionFolderNamed("unreadable-address") }, async ({ bridge }) => {
      const { socketPath, url } = bridge.bridgeAddress;
      const bridgeHost = socketPath ? { socketPath } : { host: "127.0.0.1", port: new URL(url).port };
      const status = await new Promise((resolve, reject) =>
        httpRequest({ ...bridgeHost, path: "//" }, (bridgeResponse) => resolve(bridgeResponse.resume().statusCode))
          .on("error", reject)
          .end(),
      );
      assert.equal(status, 401);
      assert.equal((await askBridge(bridge.bridgeAddress, "/ping")).status, 200);
    });
  });

  test("tries an IDE whose address can't be used once at a time, however often the lock folder changes", async () => {
    const configFolder = await writeIdeLocks([{ idePort: 99999, ideLock: { workspaceFolders: [], pid: process.pid, transport: "ws" } }]);
    const triesPath = join(configFolder, "tries.txt");
    const countTries = `import { appendFileSync } from "node:fs";
      const RealWebSocket = globalThis.WebSocket;
      globalThis.WebSocket = class extends RealWebSocket {
        constructor(...socketArgs) {
          appendFileSync(${JSON.stringify(triesPath)}, "x");
          super(...socketArgs);
        }
      };`;
    const bridgeAddress = await runBridgeStarter(configFolder, {
      NODE_OPTIONS: `--import=data:text/javascript;base64,${Buffer.from(countTries).toString("base64")}`,
    });
    try {
      for (let changeCount = 0; changeCount < 6; changeCount += 1) {
        await writeFile(join(configFolder, "ide", `note-${changeCount}.txt`), "");
        await sleep(200);
      }
      assert.equal(await readFile(triesPath, "utf8"), "x");
    } finally {
      stopBridgeProcess(bridgeAddress);
      await rm(configFolder, { recursive: true, force: true });
    }
  });

  test("every chat of the machine shares one bridge, also when they start together", async () => {
    const configFolder = await writeIdeLocks([]);
    const startedTogether = await Promise.all([1, 2, 3].map(() => runBridgeStarter(configFolder)));
    try {
      await sleep(3000);
      const settledAddress = await runBridgeStarter(configFolder);
      const aliveProcessIds = [...new Set(startedTogether.map((bridgeAddress) => bridgeAddress.processId))].filter(isProcessAlive);
      assert.deepEqual(aliveProcessIds, [settledAddress.processId]);
      assert.deepEqual(await runBridgeStarter(configFolder), settledAddress);
    } finally {
      startedTogether.forEach(stopBridgeProcess);
      await rm(configFolder, { recursive: true, force: true });
    }
  });

  test("starts a new bridge when the one on record is gone", async () => {
    const configFolder = await writeIdeLocks([]);
    const goneAddress = await runBridgeStarter(configFolder);
    process.kill(goneAddress.processId, "SIGKILL");
    await waitFor(() => !isProcessAlive(goneAddress.processId), "the first bridge to be gone");
    const freshAddress = await runBridgeStarter(configFolder);
    try {
      assert.notEqual(freshAddress.processId, goneAddress.processId);
      assert.equal(isProcessAlive(freshAddress.processId), true);
    } finally {
      stopBridgeProcess(freshAddress);
      await rm(configFolder, { recursive: true, force: true });
    }
  });

  test("falls back to a local port when the socket's path would be too long", async () => {
    const configFolder = await writeIdeLocks([]);
    const homeFolder = join(configFolder, "d".repeat(100));
    await mkdir(homeFolder);
    const bridgeAddress = await runBridgeStarter(configFolder, { HOME: homeFolder, USERPROFILE: homeFolder });
    try {
      assert.equal(bridgeAddress.socketPath, null);
      assert.match(bridgeAddress.url, /^http:\/\/127\.0\.0\.1:\d+$/);
      assert.equal((await askBridge(bridgeAddress, "/ping")).status, 200);
    } finally {
      stopBridgeProcess(bridgeAddress);
      await rm(configFolder, { recursive: true, force: true });
    }
  });

  test("listens on a socket in the home folder's shared data folder", { skip: process.platform === "win32" }, async () => {
    const homeFolder = await mkdtemp("/tmp/ide-selection-");
    const bridgeAddress = await runBridgeStarter(homeFolder);
    try {
      assert.equal(bridgeAddress.socketPath.startsWith(join(homeFolder, ".agents", "data", "ide-selection", "bridge-")), true);
      assert.equal((await askBridge(bridgeAddress, "/ping")).status, 200);
    } finally {
      stopBridgeProcess(bridgeAddress);
      await rm(homeFolder, { recursive: true, force: true });
    }
  });

  test("stays while an IDE is connected, and exits the idle limit after it closes, not after the last retry", async () => {
    const sessionFolder = sessionFolderNamed("ide-open");
    const fakeIde = await startFakeIde();
    const configFolder = await writeIdeLocks([ideLockFor(fakeIde, [sessionFolder])]);
    const bridgeAddress = await runBridgeStarter(configFolder, { IDE_SELECTION_BRIDGE_IDLE_MS: "4000" });
    try {
      await waitFor(() => fakeIde.bridgeMessages.some((bridgeMessage) => bridgeMessage.method === "ide_connected"), "the connection");
      await sleep(5000);
      assert.equal(isProcessAlive(bridgeAddress.processId), true);
      fakeIde.stop();
      await sleep(3500);
      assert.equal(isProcessAlive(bridgeAddress.processId), true);
      await waitFor(() => !isProcessAlive(bridgeAddress.processId), "the bridge to exit", 2000);
    } finally {
      fakeIde.stop();
      stopBridgeProcess(bridgeAddress);
      await rm(configFolder, { recursive: true, force: true });
    }
  });

  test("stays while a chat listens and exits once none has for the idle limit", async () => {
    const configFolder = await writeIdeLocks([]);
    const bridgeAddress = await runBridgeStarter(configFolder, { IDE_SELECTION_BRIDGE_IDLE_MS: "800" });
    const chat = openChat(bridgeAddress, sessionFolderNamed("idle"));
    try {
      await sleep(1600);
      assert.equal(isProcessAlive(bridgeAddress.processId), true);
      await chat.close();
      await waitFor(() => !isProcessAlive(bridgeAddress.processId), "the bridge to exit", 3000);
    } finally {
      stopBridgeProcess(bridgeAddress);
      await rm(configFolder, { recursive: true, force: true });
    }
  });

  test("a bridge that a newer one follows leaves after the idle limit, while the newer one stays with the IDE", async () => {
    const sessionFolder = sessionFolderNamed("superseded");
    const fakeIde = await startFakeIde();
    const configFolder = await writeIdeLocks([ideLockFor(fakeIde, [sessionFolder])]);
    const idleEnv = { IDE_SELECTION_BRIDGE_IDLE_MS: "1500" };
    const newerBridgeFolder = join(configFolder, "newer-bridge");
    await cp(join(PLUGIN_FOLDER, "bridge"), newerBridgeFolder, { recursive: true });
    await appendFile(join(newerBridgeFolder, "ide-selection-bridge-contract.mjs"), "\n");
    const olderAddress = await runBridgeStarter(configFolder, idleEnv);
    await sleep(2500);
    const newerAddress = await runBridgeStarter(configFolder, idleEnv, join(newerBridgeFolder, "ide-selection-bridge-starter.mjs"));
    try {
      assert.notEqual(newerAddress.processId, olderAddress.processId);
      assert.equal(isProcessAlive(olderAddress.processId), true);
      await waitFor(() => !isProcessAlive(olderAddress.processId), "the older bridge to exit", 4000);
      await sleep(2000);
      assert.equal(isProcessAlive(newerAddress.processId), true);
    } finally {
      [olderAddress, newerAddress].forEach(stopBridgeProcess);
      fakeIde.stop();
      await rm(configFolder, { recursive: true, force: true });
    }
  });

  test("a bridge whose plugin was removed leaves after the idle limit, also while the IDE is open", async () => {
    const fakeIde = await startFakeIde();
    const configFolder = await writeIdeLocks([ideLockFor(fakeIde, [sessionFolderNamed("removed-plugin")])]);
    const removedBridgeFolder = join(configFolder, "removed-bridge");
    await cp(join(PLUGIN_FOLDER, "bridge"), removedBridgeFolder, { recursive: true });
    const bridgeAddress = await runBridgeStarter(
      configFolder,
      { IDE_SELECTION_BRIDGE_IDLE_MS: "1000" },
      join(removedBridgeFolder, "ide-selection-bridge-starter.mjs"),
    );
    try {
      await sleep(2500);
      assert.equal(isProcessAlive(bridgeAddress.processId), true);
      await rm(removedBridgeFolder, { recursive: true });
      await waitFor(() => !isProcessAlive(bridgeAddress.processId), "the bridge to exit", 4000);
    } finally {
      fakeIde.stop();
      stopBridgeProcess(bridgeAddress);
      await rm(configFolder, { recursive: true, force: true });
    }
  });

  test("two apps with other connection settings each keep their bridge while the IDE is connected", async () => {
    const fakeIde = await startFakeIde();
    const configFolder = await writeIdeLocks([ideLockFor(fakeIde, [sessionFolderNamed("other-settings")])]);
    const idleEnv = { IDE_SELECTION_BRIDGE_IDLE_MS: "1000" };
    const firstAddress = await runBridgeStarter(configFolder, idleEnv);
    const secondAddress = await runBridgeStarter(configFolder, { ...idleEnv, MCP_TIMEOUT: "20000" });
    try {
      assert.notEqual(secondAddress.processId, firstAddress.processId);
      await sleep(4500);
      assert.deepEqual([firstAddress, secondAddress].map(({ processId }) => isProcessAlive(processId)), [true, true]);
    } finally {
      [firstAddress, secondAddress].forEach(stopBridgeProcess);
      fakeIde.stop();
      await rm(configFolder, { recursive: true, force: true });
    }
  });

  test("a bridge that stalled and was replaced leaves after the idle limit", { skip: process.platform === "win32" }, async () => {
    const sessionFolder = sessionFolderNamed("stalled");
    const fakeIde = await startFakeIde();
    const configFolder = await writeIdeLocks([ideLockFor(fakeIde, [sessionFolder])]);
    const idleEnv = { IDE_SELECTION_BRIDGE_IDLE_MS: "1500" };
    const stalledAddress = await runBridgeStarter(configFolder, idleEnv);
    await sleep(2500);
    process.kill(stalledAddress.processId, "SIGSTOP");
    const freshAddress = await runBridgeStarter(configFolder, idleEnv);
    try {
      assert.notEqual(freshAddress.processId, stalledAddress.processId);
      process.kill(stalledAddress.processId, "SIGCONT");
      await waitFor(() => !isProcessAlive(stalledAddress.processId), "the stalled bridge to exit", 4000);
      assert.equal(isProcessAlive(freshAddress.processId), true);
    } finally {
      [stalledAddress, freshAddress].forEach((bridgeAddress) => {
        try {
          process.kill(bridgeAddress.processId, "SIGKILL");
        } catch {
          return;
        }
      });
      fakeIde.stop();
      await rm(configFolder, { recursive: true, force: true });
    }
  });

  test("waits longer after each failed try: 3 seconds, then 6", async () => {
    const sessionFolder = sessionFolderNamed("backoff");
    await withBridge({ sessionFolder, fakeIdeOptions: { initializeMode: "refuse" } }, async ({ fakeIde }) => {
      await waitFor(() => fakeIde.upgradeTimes.length >= 3, "a third connection", 15_000);
      const [firstTry, secondTry, thirdTry] = fakeIde.upgradeTimes;
      assert.equal(secondTry - firstTry >= 2500 && secondTry - firstTry <= 4500, true, `first wait ${secondTry - firstTry} ms`);
      assert.equal(thirdTry - secondTry >= 5500 && thirdTry - secondTry <= 7500, true, `second wait ${thirdTry - secondTry} ms`);
    });
  });

  test("waits 3 seconds again after a connection that lasted 10 seconds closes", async () => {
    const sessionFolder = sessionFolderNamed("backoff-reset");
    const fakeIdeOptions = {
      initializeMode: (connectionIndex) => (connectionIndex < 1 ? "refuse" : "answer"),
      onIdeConnected: (_sendToBridge, closeIdeSocket) => setTimeout(closeIdeSocket, 10_500).unref(),
    };
    await withBridge({ sessionFolder, fakeIdeOptions }, async ({ fakeIde }) => {
      await waitFor(() => fakeIde.upgradeTimes.length >= 3, "a connection after the closed one", 25_000);
      const reconnectWaitMs = fakeIde.upgradeTimes[2] - fakeIde.closeTimes[0];
      assert.equal(reconnectWaitMs >= 2500 && reconnectWaitMs <= 4500, true, `wait after the close ${reconnectWaitMs} ms`);
    });
  });

  test("keeps the longer wait after a connection that closes at once", async () => {
    const sessionFolder = sessionFolderNamed("backoff-flap");
    const fakeIdeOptions = {
      initializeMode: (connectionIndex) => (connectionIndex < 1 ? "refuse" : "answer"),
      onIdeConnected: (_sendToBridge, closeIdeSocket) => closeIdeSocket(),
    };
    await withBridge({ sessionFolder, fakeIdeOptions }, async ({ fakeIde }) => {
      await waitFor(() => fakeIde.upgradeTimes.length >= 3, "a connection after the closed one", 15_000);
      const reconnectWaitMs = fakeIde.upgradeTimes[2] - fakeIde.closeTimes[0];
      assert.equal(reconnectWaitMs >= 5500 && reconnectWaitMs <= 7500, true, `wait after the close ${reconnectWaitMs} ms`);
    });
  });

  test("gives up on an IDE that leaves initialize unanswered, and tries again", async () => {
    const sessionFolder = sessionFolderNamed("silent");
    await withBridge(
      { sessionFolder, fakeIdeOptions: { initializeMode: "silent" }, bridgeEnv: { MCP_TIMEOUT: "300" } },
      async ({ fakeIde, bridge }) => {
        await waitFor(() => fakeIde.upgradeRequests.length >= 2, "a second connection");
        assert.deepEqual(bridge.bridgeEvents, []);
      },
    );
  });
});

const readPluginJson = async (...pathParts) => JSON.parse(await readFile(join(PLUGIN_FOLDER, ...pathParts), "utf8"));

const withPluginRoot = (commandText) => commandText.replaceAll("${PLUGIN_ROOT}", PLUGIN_FOLDER);

const readPromptCommand = {
  codex: async () => {
    const { hooks: hooksPath } = await readPluginJson(".codex-plugin", "plugin.json");
    const { hooks } = await readPluginJson(hooksPath);
    return { command: withPluginRoot(hooks.UserPromptSubmit[0].hooks[0].command), commandArgs: [], isShellCommand: true };
  },
  antigravity: async () => {
    const { hooks } = await readPluginJson("hooks.json");
    const [{ command, args }] = hooks.UserPromptSubmit;
    return { command, commandArgs: args.map(withPluginRoot), isShellCommand: false };
  },
};

const promptInputOf = {
  codex: ({ sessionFolder, chatId, ...promptFields }) => ({
    session_id: chatId,
    turn_id: "turn-1",
    transcript_path: null,
    cwd: sessionFolder,
    hook_event_name: "UserPromptSubmit",
    model: "gpt-test",
    permission_mode: "default",
    prompt: "explain this",
    ...promptFields,
  }),
  antigravity: ({ sessionFolder, chatId }) => ({
    hook_event_name: "UserPromptSubmit",
    session_id: chatId,
    cwd: sessionFolder,
    prompt: "explain this",
  }),
};

const sendPrompt = async (appName, configFolder, promptFields) => {
  const { command, commandArgs, isShellCommand } = await readPromptCommand[appName]();
  return new Promise((resolve, reject) => {
    const hookProcess = spawn(command, commandArgs, { shell: isShellCommand, cwd: PLUGIN_FOLDER, env: isolatedEnvOf(configFolder) });
    let hookOutput = "";
    let hookErrors = "";
    hookProcess.stdout.on("data", (outputChunk) => (hookOutput += outputChunk));
    hookProcess.stderr.on("data", (errorChunk) => (hookErrors += errorChunk));
    hookProcess.on("error", reject);
    hookProcess.on("close", (exitCode) =>
      exitCode === 0 && hookErrors === ""
        ? resolve(hookOutput === "" ? null : JSON.parse(hookOutput))
        : reject(new Error(`hook exited with ${exitCode}: ${hookErrors}`)),
    );
    hookProcess.stdin.end(JSON.stringify(promptInputOf[appName](promptFields)));
  });
};

const readBridgeAddresses = async (configFolder) => {
  const dataFolder = join(configFolder, ".agents", "data", "ide-selection");
  const dataFileNames = await readdir(dataFolder).catch(() => []);
  const addressFileNames = dataFileNames.filter((dataFileName) => dataFileName.endsWith(".json"));
  return Promise.all(addressFileNames.map(async (addressFileName) => JSON.parse(await readFile(join(dataFolder, addressFileName), "utf8"))));
};

const waitForNewBridge = async (configFolder, goneAddress) => {
  const waitDeadline = Date.now() + WAIT_LIMIT_MS;
  for (;;) {
    const [bridgeAddress] = await readBridgeAddresses(configFolder).catch(() => []);
    if (bridgeAddress && bridgeAddress.processId !== goneAddress.processId) {
      assert.equal((await askBridge(bridgeAddress, "/ping")).status, 200);
      return;
    }
    if (Date.now() > waitDeadline) {
      assert.fail("timed out waiting for a new bridge");
    }
    await sleep(50);
  }
};

const withSelectingIde = async (folderName, runChecks) => {
  const sessionFolder = sessionFolderNamed(folderName);
  const filePath = join(sessionFolder, "src", "x.ts");
  let sendToOpenBridge;
  const onIdeConnected = (sendToBridge) => {
    sendToOpenBridge = sendToBridge;
  };
  await withBridge({ sessionFolder, fakeIdeOptions: { onIdeConnected } }, async ({ bridge }) => {
    const selectionEventsOf = () => bridge.bridgeEvents.filter((bridgeEvent) => bridgeEvent.kind === "selection");
    const select = async (selectionParams = SELECTION_PARAMS) => {
      const earlierSelectionCount = selectionEventsOf().length;
      sendToOpenBridge({ method: "selection_changed", params: { ...selectionParams, filePath } });
      await waitFor(() => selectionEventsOf().length > earlierSelectionCount, "the selection to reach the bridge");
    };
    await waitFor(() => sendToOpenBridge !== undefined, "the IDE's connection");
    await runChecks({ bridge, configFolder: bridge.configFolder, sessionFolder, filePath, select });
  });
};

const OPEN_FILE_PARAMS = {
  selection: { start: { line: 7, character: 2 }, end: { line: 7, character: 2 }, isEmpty: true },
  text: "",
};

const selectedContextOf = (filePath) =>
  `The user selected the lines 3 to 5 from ${filePath}:\na\nb\nc\n\nThis may or may not be related to the current task.`;

describe("ide-selection prompt hook", { concurrency: true }, () => {
  test("Codex: a prompt gets the selection once, with a line that names it", async () => {
    await withSelectingIde("codex-once", async ({ configFolder, sessionFolder, filePath, select }) => {
      const promptFields = { sessionFolder, chatId: "chat-1" };
      assert.equal(await sendPrompt("codex", configFolder, promptFields), null);
      await select();
      assert.deepEqual(await sendPrompt("codex", configFolder, promptFields), {
        systemMessage: `⧉ Sent with your last message: 3 lines from ${join("src", "x.ts")} in FakeStorm`,
        hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: selectedContextOf(filePath) },
      });
      assert.equal(await sendPrompt("codex", configFolder, promptFields), null);
    });
  });

  test("Antigravity: each chat gets the selection once, and the same lines selected anew once more", async () => {
    await withSelectingIde("antigravity-once", async ({ configFolder, sessionFolder, filePath, select }) => {
      const selectedOutput = { additional_context: selectedContextOf(filePath) };
      await select();
      assert.deepEqual(await sendPrompt("antigravity", configFolder, { sessionFolder, chatId: "chat-1" }), selectedOutput);
      assert.deepEqual(await sendPrompt("antigravity", configFolder, { sessionFolder, chatId: "chat-2" }), selectedOutput);
      assert.equal(await sendPrompt("antigravity", configFolder, { sessionFolder, chatId: "chat-1" }), null);
      await select();
      assert.deepEqual(await sendPrompt("antigravity", configFolder, { sessionFolder, chatId: "chat-1" }), selectedOutput);
    });
  });

  test("a cursor in a file sends the file's path, with no line about it", async () => {
    await withSelectingIde("open-file", async ({ configFolder, sessionFolder, filePath, select }) => {
      const openFileContext = `The user opened the file ${filePath} in the IDE. This may or may not be related to the current task.`;
      await select(OPEN_FILE_PARAMS);
      assert.deepEqual(await sendPrompt("codex", configFolder, { sessionFolder, chatId: "chat-1" }), {
        hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: openFileContext },
      });
      assert.deepEqual(await sendPrompt("antigravity", configFolder, { sessionFolder, chatId: "chat-2" }), {
        additional_context: openFileContext,
      });
    });
  });

  test("a scripted Codex run leaves the selection to the person's next prompt", async () => {
    await withSelectingIde("codex-exec", async ({ configFolder, sessionFolder, select }) => {
      const writeTranscript = async (chatId, chatSource) => {
        const transcriptPath = join(configFolder, `${chatId}.jsonl`);
        const transcriptRow = { type: "session_meta", payload: { id: chatId, source: chatSource } };
        await writeFile(transcriptPath, `${JSON.stringify(transcriptRow)}\n{"type":"event_msg"}\n`);
        return transcriptPath;
      };
      const scriptTranscript = await writeTranscript("script", "exec");
      const personTranscript = await writeTranscript("person", "vscode");
      await select();
      assert.equal(await sendPrompt("codex", configFolder, { sessionFolder, chatId: "script", transcript_path: scriptTranscript }), null);
      assert.notEqual(await sendPrompt("codex", configFolder, { sessionFolder, chatId: "person", transcript_path: personTranscript }), null);
      await select();
      const goneTranscript = join(configFolder, "gone.jsonl");
      assert.notEqual(await sendPrompt("codex", configFolder, { sessionFolder, chatId: "person", transcript_path: goneTranscript }), null);
    });
  });

  test("a Codex subagent's prompt leaves the selection to the person's next one", async () => {
    await withSelectingIde("codex-subagent", async ({ configFolder, sessionFolder, select }) => {
      await select();
      assert.equal(await sendPrompt("codex", configFolder, { sessionFolder, chatId: "chat-1", agent_id: "agent-1" }), null);
      assert.notEqual(await sendPrompt("codex", configFolder, { sessionFolder, chatId: "chat-1" }), null);
    });
  });

  test("a chat in a folder the IDE doesn't have open gets nothing", async () => {
    await withSelectingIde("own-project", async ({ configFolder, select }) => {
      await select();
      assert.equal(await sendPrompt("codex", configFolder, { sessionFolder: sessionFolderNamed("other-project"), chatId: "chat-1" }), null);
    });
  });

  test("with no bridge running, a prompt passes at once and leaves a bridge that serves the next one", async () => {
    const sessionFolder = sessionFolderNamed("cold-start");
    const filePath = join(sessionFolder, "x.ts");
    let sendToOpenBridge;
    const fakeIde = await startFakeIde({ onIdeConnected: (sendToBridge) => (sendToOpenBridge = sendToBridge) });
    const configFolder = await writeIdeLocks([ideLockFor(fakeIde, [sessionFolder])]);
    try {
      const promptSentAt = performance.now();
      assert.equal(await sendPrompt("codex", configFolder, { sessionFolder, chatId: "chat-1" }), null);
      assert.equal(performance.now() - promptSentAt < 1500, true, "the prompt waited for the bridge");
      await waitFor(() => sendToOpenBridge !== undefined, "the bridge the prompt started");
      sendToOpenBridge({ method: "selection_changed", params: { ...SELECTION_PARAMS, filePath } });
      await sleep(QUIET_PERIOD_MS);
      const promptOutput = await sendPrompt("codex", configFolder, { sessionFolder, chatId: "chat-1" });
      assert.equal(promptOutput?.hookSpecificOutput.additionalContext, selectedContextOf(filePath));
    } finally {
      (await readBridgeAddresses(configFolder)).forEach(stopBridgeProcess);
      fakeIde.stop();
      await rm(configFolder, { recursive: true, force: true });
    }
  });

  test("a prompt whose hook already gave up leaves the selection to the next one", async () => {
    await withSelectingIde("late-answer", async ({ bridge, sessionFolder, select }) => {
      const takeWithDeadline = (answerDeadline) =>
        askBridge(bridge.bridgeAddress, bridgeSelectionPathOf({ sessionFolder, chatId: "chat-1", answerDeadline }));
      await select();
      assert.equal((await takeWithDeadline(Date.now() - 1)).status, 204);
      assert.equal((await takeWithDeadline(Date.now() + 1000)).status, 200);
    });
  });

  test("a prompt replaces a bridge that died without a trace", async () => {
    const configFolder = await writeIdeLocks([]);
    const goneAddress = await runBridgeStarter(configFolder);
    try {
      process.kill(goneAddress.processId, "SIGKILL");
      await waitFor(() => !isProcessAlive(goneAddress.processId), "the first bridge to be gone");
      assert.equal(await sendPrompt("antigravity", configFolder, { sessionFolder: configFolder, chatId: "chat-1" }), null);
      await waitForNewBridge(configFolder, goneAddress);
    } finally {
      (await readBridgeAddresses(configFolder)).forEach(stopBridgeProcess);
      await rm(configFolder, { recursive: true, force: true });
    }
  });

  test("a prompt replaces a bridge whose recorded port now belongs to another server", async () => {
    for (const { strangerStatus, strangerText } of [
      { strangerStatus: 404, strangerText: "" },
      { strangerStatus: 200, strangerText: "<html>" },
    ]) {
      const configFolder = await writeIdeLocks([]);
      const strangerServer = createServer((_strangerRequest, response) => response.writeHead(strangerStatus).end(strangerText));
      await new Promise((resolve) => strangerServer.listen(0, "127.0.0.1", resolve));
      const goneAddress = await runBridgeStarter(configFolder);
      stopBridgeProcess(goneAddress);
      const strangerAddress = { ...goneAddress, socketPath: null, url: `http://127.0.0.1:${strangerServer.address().port}` };
      const dataFolder = join(configFolder, ".agents", "data", "ide-selection");
      const [addressFileName] = (await readdir(dataFolder)).filter((dataFileName) => dataFileName.endsWith(".json"));
      await writeFile(join(dataFolder, addressFileName), JSON.stringify(strangerAddress));
      try {
        assert.equal(await sendPrompt("codex", configFolder, { sessionFolder: configFolder, chatId: "chat-1" }), null);
        await waitForNewBridge(configFolder, goneAddress);
      } finally {
        strangerServer.close();
        (await readBridgeAddresses(configFolder)).forEach(stopBridgeProcess);
        await rm(configFolder, { recursive: true, force: true });
      }
    }
  });

  test("the manifests of the four apps carry one name, version and description", async () => {
    const [claudeManifest, ...otherManifests] = await Promise.all([
      ...[".claude-plugin", ".codex-plugin", ".antigravity-plugin"].map((manifestFolder) => readPluginJson(manifestFolder, "plugin.json")),
      readPluginJson("package.json"),
    ]);
    const { name, version, description } = claudeManifest;
    for (const otherManifest of otherManifests) {
      assert.deepEqual([otherManifest.name, otherManifest.version, otherManifest.description], [name, version, description]);
    }
  });
});

const openOpencode = async ({ configFolder, sessionFolder }) => {
  const hostProcess = fork(OPENCODE_HOST_PATH, [sessionFolder], { env: isolatedEnvOf(configFolder) });
  const waitingRequests = new Map();
  await new Promise((resolve, reject) => {
    hostProcess.on("exit", (exitCode) => reject(new Error(`the OpenCode host exited with ${exitCode}`)));
    hostProcess.on("message", ({ isReady, requestId, actionOutput, actionError }) => {
      if (isReady) {
        resolve();
        return;
      }
      const { resolve: resolveRequest, reject: rejectRequest } = waitingRequests.get(requestId);
      return actionError ? rejectRequest(new Error(actionError)) : resolveRequest(actionOutput);
    });
  });
  const askHost = (actionName, actionInput) =>
    new Promise((resolve, reject) => {
      const requestId = randomUUID();
      waitingRequests.set(requestId, { resolve, reject });
      hostProcess.send({ requestId, actionName, actionInput });
    });
  return { askHost, close: () => hostProcess.disconnect() };
};

const opencodeChatOf = (chatId, chatFields = {}) => ({ id: chatId, time: { created: Date.now() }, ...chatFields });

const readSelectionFile = ({ uri, name }) => ({ name, text: Buffer.from(uri.split(",")[1], "base64").toString() });

const withOpencode = (folderName, runChecks) =>
  withSelectingIde(folderName, async (selectingIde) => {
    const opencode = await openOpencode(selectingIde);
    const prompt = (chat, files) => opencode.askHost("prompt", { chat, files });
    const follow = (ideCursor) => opencode.askHost("follow", { ideCursor });
    try {
      await runChecks({ ...selectingIde, ...opencode, prompt, follow });
    } finally {
      opencode.close();
    }
  });

describe("ide-selection in OpenCode", { concurrency: true }, () => {
  test("a prompt carries the selection once, as a file after its own files", async () => {
    await withOpencode("opencode-once", async ({ filePath, select, prompt }) => {
      const chat = opencodeChatOf("chat-1");
      const ownFile = { uri: "file:///work/notes.md" };
      await select();
      const { prompt: sentPrompt } = await prompt(chat, [ownFile]);
      assert.equal(sentPrompt.text, "explain this");
      assert.deepEqual(sentPrompt.files[0], ownFile);
      assert.deepEqual(readSelectionFile(sentPrompt.files[1]), { name: "Lines 3-5 of x.ts", text: selectedContextOf(filePath) });
      assert.equal(sentPrompt.files.length, 2);
      assert.equal((await prompt(chat)).prompt.files, undefined);
      assert.equal((await prompt(opencodeChatOf("chat-2"))).prompt.files.length, 1);
    });
  });

  test("a cursor in a file goes with the prompt too, as the file's path", async () => {
    await withOpencode("opencode-open-file", async ({ filePath, select, prompt }) => {
      await select(OPEN_FILE_PARAMS);
      const { prompt: sentPrompt } = await prompt(opencodeChatOf("chat-1"));
      assert.deepEqual(sentPrompt.files.map(readSelectionFile), [
        {
          name: "Cursor in x.ts",
          text: `The user opened the file ${filePath} in the IDE. This may or may not be related to the current task.`,
        },
      ]);
    });
  });

  test("a selection dismissed or sent stays so after OpenCode loads the plugin again", async () => {
    await withOpencode("opencode-reload", async ({ askHost, select, prompt, follow }) => {
      await select();
      const { selection } = await follow("");
      await askHost("dismiss", { chatId: "chat-1", selectionId: selection.selectionId });
      await askHost("dismiss", { chatId: "", selectionId: selection.selectionId });
      await prompt(opencodeChatOf("chat-2", { time: { created: Date.now() - 60_000 } }));
      await askHost("reloadPlugin");
      assert.deepEqual((await follow("")).usedChatIds, ["chat-1", "", "chat-2"]);
      assert.equal((await prompt(opencodeChatOf("chat-1"))).prompt.files, undefined);
      assert.equal((await prompt(opencodeChatOf("chat-3"))).prompt.files, undefined);
    });
  });

  test("a dismissal the bridge didn't get is reported, so the label can come back", async () => {
    await withOpencode("opencode-dismiss-lost", async ({ askHost, bridge, select, follow }) => {
      await select();
      const { selection } = await follow("");
      stopBridgeProcess(bridge.bridgeAddress);
      await waitFor(() => !isProcessAlive(bridge.bridgeAddress.processId), "the bridge to exit");
      await assert.rejects(askHost("dismiss", { chatId: "chat-1", selectionId: selection.selectionId }));
    });
  });

  test("a subagent's prompt leaves the selection to the person's chats", async () => {
    await withOpencode("opencode-subagent", async ({ select, prompt }) => {
      await select();
      const { prompt: subagentPrompt, emittedEvents } = await prompt(opencodeChatOf("child-1", { parentID: "chat-1" }));
      assert.equal(subagentPrompt.files, undefined);
      assert.deepEqual(emittedEvents, []);
      assert.equal((await prompt(opencodeChatOf("chat-1"))).prompt.files.length, 1);
    });
  });

  test("a chat T3 Code opens to write a title or a commit message gets nothing, one of the person's with a like name does", async () => {
    await withOpencode("opencode-t3-text", async ({ select, prompt }) => {
      await select();
      const { prompt: titlePrompt, emittedEvents } = await prompt(opencodeChatOf("text-1", { title: "T3 Code generateThreadTitle" }));
      assert.equal(titlePrompt.files, undefined);
      assert.deepEqual(emittedEvents, []);
      const personChat = opencodeChatOf("chat-1", { title: "T3 Code generates wrong titles" });
      assert.equal((await prompt(personChat)).prompt.files.length, 1);
    });
  });

  test("a prompt goes through when the chat can't be read", async () => {
    await withOpencode("opencode-unreadable", async ({ askHost }) => {
      const { prompt: sentPrompt } = await askHost("prompt", { chat: { id: undefined } });
      assert.equal(sentPrompt.text, "explain this");
    });
  });

  test("the label's window hears each selection, and which chats already have it", async () => {
    await withOpencode("opencode-follow", async ({ select, prompt, follow }) => {
      await select();
      const firstUpdate = await follow("");
      assert.equal(firstUpdate.selection.label, "⧉ 3 lines selected · x.ts");
      assert.deepEqual(firstUpdate.usedChatIds, []);
      const { emittedEvents } = await prompt(opencodeChatOf("chat-1"));
      assert.deepEqual(emittedEvents, [
        { eventName: "selectionUsed", eventData: { chatId: "chat-1", selectionId: firstUpdate.selection.selectionId } },
      ]);
      assert.deepEqual((await follow("")).usedChatIds, ["chat-1"]);
      const nextUpdate = follow(firstUpdate.ideCursor);
      await select(OPEN_FILE_PARAMS);
      const { selection, usedChatIds } = await nextUpdate;
      assert.equal(selection.label, "⧉ In x.ts");
      assert.deepEqual(usedChatIds, []);
    });
  });

  test("a window that closes ends its wait at the bridge, and the next one is served", async () => {
    await withOpencode("opencode-window-close", async ({ askHost, select, follow }) => {
      await select();
      const { ideCursor } = await follow("");
      const waitingFollow = follow(ideCursor);
      await sleep(100);
      await askHost("abortFollows");
      await assert.rejects(waitingFollow, /AbortError/);
      assert.equal((await follow("")).selection.label, "⧉ 3 lines selected · x.ts");
    });
  });

  test("a dismissed selection stays out of that chat alone, until the next selection", async () => {
    await withOpencode("opencode-dismiss", async ({ askHost, select, prompt, follow }) => {
      await select();
      const { selection } = await follow("");
      const selectionUse = { chatId: "chat-1", selectionId: selection.selectionId };
      assert.deepEqual(await askHost("dismiss", selectionUse), {
        emittedEvents: [{ eventName: "selectionUsed", eventData: selectionUse }],
      });
      assert.equal((await prompt(opencodeChatOf("chat-1"))).prompt.files, undefined);
      assert.equal((await prompt(opencodeChatOf("chat-2"))).prompt.files.length, 1);
      await select();
      assert.equal((await prompt(opencodeChatOf("chat-1"))).prompt.files.length, 1);
    });
  });

  test("a selection dismissed on the new-chat screen stays out of the chats started after it", async () => {
    await withOpencode("opencode-draft", async ({ askHost, select, prompt, follow }) => {
      const earlierChat = opencodeChatOf("chat-1", { time: { created: Date.now() - 60_000 } });
      await select();
      const { selection } = await follow("");
      await askHost("dismiss", { chatId: "", selectionId: selection.selectionId });
      assert.deepEqual((await follow("")).usedChatIds, [""]);
      assert.equal((await prompt(opencodeChatOf("chat-2"))).prompt.files, undefined);
      assert.equal((await prompt(earlierChat)).prompt.files.length, 1);
    });
  });
});
