import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const BRIDGE_PATH = fileURLToPath(new URL("../bridge/ide-selection-bridge.mjs", import.meta.url));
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

const startBridge = async ({ sessionFolder, ideLocks, bridgeEnv = {}, bridgeArgs = [] }) => {
  const configFolder = await writeIdeLocks(ideLocks);
  const bridgeProcess = spawn(process.execPath, [BRIDGE_PATH, sessionFolder, ENGINE_VERSION, ...bridgeArgs], {
    env: { ...process.env, CLAUDE_CONFIG_DIR: configFolder, ...bridgeEnv },
  });
  const bridge = { bridgeEvents: [], bridgeErrors: [] };
  let bridgeOutput = "";
  bridgeProcess.stdout.on("data", (outputChunk) => {
    const outputLines = (bridgeOutput + outputChunk).split("\n");
    bridgeOutput = outputLines.pop();
    bridge.bridgeEvents.push(...outputLines.filter(Boolean).map((outputLine) => JSON.parse(outputLine)));
  });
  bridgeProcess.stderr.on("data", (errorChunk) => bridge.bridgeErrors.push(String(errorChunk)));
  bridge.stop = async () => {
    bridgeProcess.kill();
    await rm(configFolder, { recursive: true, force: true });
  };
  return bridge;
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

const withBridge = async ({ fakeIdeOptions, sessionFolder, workspaceFolders, ideLockFields, bridgeEnv, bridgeArgs }, runChecks) => {
  const fakeIde = await startFakeIde(fakeIdeOptions);
  const bridge = await startBridge({
    sessionFolder,
    ideLocks: [ideLockFor(fakeIde, workspaceFolders ?? [sessionFolder], ideLockFields)],
    bridgeEnv,
    bridgeArgs,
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
          { ...ideLockFor(olderIde, [sessionFolder]), lockModifiedAt: new Date(Date.now() - 60_000) },
          { ...ideLockFor(newerIde, [sessionFolder]), lockModifiedAt: new Date() },
        ],
      });
      try {
        await waitFor(() => bridge.bridgeEvents.length > 0, "the connected event");
        assert.equal(newerIde.upgradeRequests.length, 1);
        assert.equal(olderIde.upgradeRequests.length, 0);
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
          { ...ideLockFor(parentIde, [sessionFolderNamed("deepest")]), lockModifiedAt: new Date() },
          { ...ideLockFor(projectIde, [sessionFolder]), lockModifiedAt: new Date(Date.now() - 60_000) },
        ],
      });
      try {
        await waitFor(() => bridge.bridgeEvents.length > 0, "the connected event");
        assert.equal(projectIde.upgradeRequests.length, 1);
        assert.equal(parentIde.upgradeRequests.length, 0);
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
      { sessionFolder, workspaceFolders: [sessionFolderNamed("elsewhere")], bridgeArgs: ["--skip-valid-check"] },
      async ({ bridge }) => {
        await waitFor(() => bridge.bridgeEvents.length > 0, "the connected event");
      },
    );
  });

  test("leaves an IDE whose folders don't hold the session's", async () => {
    const sessionFolder = sessionFolderNamed("no-match");
    await withBridge({ sessionFolder, workspaceFolders: [sessionFolderNamed("elsewhere")] }, async ({ fakeIde }) => {
      await sleep(QUIET_PERIOD_MS);
      assert.equal(fakeIde.upgradeRequests.length, 0);
    });
  });

  test("exits once the process that started it is gone", async () => {
    const configFolder = await writeIdeLocks([]);
    const starterScript =
      "const bridgeProcess = require('node:child_process').spawn(process.execPath, process.argv.slice(1), { stdio: 'ignore' });" +
      "bridgeProcess.unref();" +
      "console.log(bridgeProcess.pid);";
    const starterProcess = spawn(process.execPath, ["-e", starterScript, BRIDGE_PATH, sessionFolderNamed("orphan"), ENGINE_VERSION], {
      env: { ...process.env, CLAUDE_CONFIG_DIR: configFolder },
    });
    let starterOutput = "";
    starterProcess.stdout.on("data", (outputChunk) => {
      starterOutput += outputChunk;
    });
    try {
      await new Promise((resolve) => starterProcess.on("close", resolve));
      const bridgeProcessId = Number.parseInt(starterOutput, 10);
      assert.equal(isProcessAlive(bridgeProcessId), true);
      await waitFor(() => !isProcessAlive(bridgeProcessId), "the bridge to exit", 40_000);
    } finally {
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
