import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { createServer, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { BRIDGE_STARTER_ENV, BRIDGE_TOKEN_HEADER, bridgePollPathOf } from "../bridge/ide-selection-bridge-contract.mjs";

const BRIDGE_STARTER_PATH = fileURLToPath(new URL("../bridge/ide-selection-bridge-starter.mjs", import.meta.url));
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

const runBridgeStarter = (configFolder, bridgeEnv = {}) =>
  new Promise((resolve, reject) => {
    const starterProcess = spawn(process.execPath, [BRIDGE_STARTER_PATH, ENGINE_VERSION], {
      env: {
        ...process.env,
        ...BRIDGE_STARTER_ENV,
        CLAUDE_CONFIG_DIR: configFolder,
        CLAUDE_PLUGIN_DATA: join(configFolder, "data"),
        ...bridgeEnv,
      },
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
    const workspaceFolder = sessionFolderNamed("Masaüstü");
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
    const bridgeAddress = await runBridgeStarter(configFolder, { CLAUDE_PLUGIN_DATA: join(configFolder, "d".repeat(100)) });
    try {
      assert.equal(bridgeAddress.socketPath, null);
      assert.match(bridgeAddress.url, /^http:\/\/127\.0\.0\.1:\d+$/);
      assert.equal((await askBridge(bridgeAddress, "/ping")).status, 200);
    } finally {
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
