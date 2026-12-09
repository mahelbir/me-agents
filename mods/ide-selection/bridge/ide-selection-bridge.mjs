import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

import { BRIDGE_SKIP_VALID_CHECK_FLAG, SELECTION_CHARACTER_LIMIT } from "./ide-selection-bridge-contract.mjs";

const IDE_LOCK_FOLDER = join((process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude")).normalize("NFC"), "ide");
const IDE_HOST = process.env.CLAUDE_CODE_IDE_HOST_OVERRIDE || "127.0.0.1";
const IDE_WEBSOCKET_TRANSPORT = "ws";
const IDE_CONNECT_TIMEOUT_MS = Number.parseInt(process.env.MCP_TIMEOUT ?? "", 10) || 30000;
const IDE_RECONNECT_MIN_DELAY_MS = 3000;
const IDE_RECONNECT_MAX_DELAY_MS = 30000;
const IDE_STABLE_CONNECTION_MS = 10000;
const IDE_SELECTION_BATCH_MS = 100;
const PARENT_CHECK_INTERVAL_MS = 30000;
const IDE_INITIALIZE_REQUEST_ID = 1;
const MCP_PROTOCOL_VERSION = "2025-11-25";
const sessionFolder = (process.argv[2] ?? process.cwd()).normalize("NFC");
const engineVersion = process.argv[3];
const isValidCheckSkipped = process.argv.includes(BRIDGE_SKIP_VALID_CHECK_FLAG);
const parentProcessId = process.ppid;
const ideClientInfo = {
  name: "claude-code",
  title: "Claude Code",
  version: engineVersion,
  description: "Anthropic's agentic coding tool",
};

const emitBridgeEvent = (bridgeEvent) => process.stdout.write(`${JSON.stringify(bridgeEvent)}\n`);

const isProcessAlive = (processId) => {
  try {
    process.kill(processId, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

const isFolderInside = (parentFolder, childFolder) => {
  const relativePath = relative(parentFolder, childFolder);
  return relativePath === "" || (!relativePath.startsWith("..") && !isAbsolute(relativePath));
};

const relativePathOf = (filePath) => relative(sessionFolder, filePath.normalize("NFC"));

const readIdeLock = async (lockFileName) => {
  try {
    const lockPath = join(IDE_LOCK_FOLDER, lockFileName);
    const [ideLock, lockStat] = await Promise.all([readFile(lockPath, "utf8").then(JSON.parse), stat(lockPath)]);
    const idePort = Number.parseInt(lockFileName, 10);
    const isIdeAlive = typeof ideLock?.pid !== "number" || isProcessAlive(ideLock.pid);
    if (ideLock?.transport !== IDE_WEBSOCKET_TRANSPORT || !Number.isInteger(idePort) || !isIdeAlive) {
      return null;
    }
    const workspaceFolder =
      (ideLock.workspaceFolders ?? [])
        .map((folder) => folder.normalize("NFC"))
        .filter((folder) => isFolderInside(folder, sessionFolder))
        .sort((first, second) => second.length - first.length)[0] ?? (isValidCheckSkipped ? "" : undefined);
    return workspaceFolder === undefined ? null : { ...ideLock, idePort, workspaceFolder, lockModifiedAt: lockStat.mtimeMs };
  } catch {
    return null;
  }
};

const findIdeLock = async () => {
  const lockFileNames = await readdir(IDE_LOCK_FOLDER).catch(() => []);
  const ideLocks = await Promise.all(lockFileNames.filter((name) => name.endsWith(".lock")).map(readIdeLock));
  return ideLocks
    .filter(Boolean)
    .sort(
      (first, second) =>
        second.workspaceFolder.length - first.workspaceFolder.length || second.lockModifiedAt - first.lockModifiedAt,
    )[0];
};

const toSelectionEvent = (selectionParams) => {
  const { start, end, isEmpty } = selectionParams.selection;
  const lineStart = start.line + 1;
  const isEndAtLineStart = end.character === 0 && end.line > start.line;
  const lineEnd = Math.max(lineStart, end.line + (isEndAtLineStart ? 0 : 1));
  const selectionText = selectionParams.text ?? "";
  const filePath = selectionParams.filePath || (selectionParams.fileUrl ? fileURLToPath(selectionParams.fileUrl) : "");
  return {
    kind: "selection",
    filePath,
    displayPath: filePath ? relativePathOf(filePath) : "",
    text: selectionText.slice(0, SELECTION_CHARACTER_LIMIT + 1),
    lineStart,
    lineEnd,
    isEmpty: Boolean(isEmpty) || selectionText === "",
  };
};

const toMentionEvent = (mentionParams) => {
  const hasMentionLines = Number.isInteger(mentionParams.lineStart) && Number.isInteger(mentionParams.lineEnd);
  return {
    kind: "mention",
    filePath: relativePathOf(mentionParams.filePath),
    lineStart: hasMentionLines ? mentionParams.lineStart + 1 : null,
    lineEnd: hasMentionLines ? mentionParams.lineEnd + 1 : null,
  };
};

const sendIdeMessage = (ideSocket, ideMessage) => ideSocket.send(JSON.stringify({ jsonrpc: "2.0", ...ideMessage }));

const queueSelectionEvent = (ideLink, selectionEvent) => {
  ideLink.selectionEvent = selectionEvent;
  ideLink.selectionTimer ??= setTimeout(() => {
    ideLink.selectionTimer = null;
    emitBridgeEvent(ideLink.selectionEvent);
  }, IDE_SELECTION_BATCH_MS);
};

const dispatchIdeMessage = (ideLink, ideMessage) => {
  const isIdeRequest = ideMessage.method !== undefined && ideMessage.id !== undefined;
  const isInitializeResponse =
    !ideLink.isInitialized && ideMessage.id === IDE_INITIALIZE_REQUEST_ID && ideMessage.method === undefined;
  if (isInitializeResponse && !ideMessage.result) {
    ideLink.ideSocket.close();
  } else if (isInitializeResponse) {
    ideLink.isInitialized = true;
    ideLink.initializedAt = performance.now();
    clearTimeout(ideLink.connectTimer);
    sendIdeMessage(ideLink.ideSocket, { method: "notifications/initialized" });
    sendIdeMessage(ideLink.ideSocket, { method: "ide_connected", params: { pid: process.pid } });
    emitBridgeEvent({ kind: "connected", ideName: ideLink.ideLock.ideName ?? "IDE" });
  } else if (isIdeRequest && ideMessage.method === "ping") {
    sendIdeMessage(ideLink.ideSocket, { id: ideMessage.id, result: {} });
  } else if (isIdeRequest && ideMessage.method === "roots/list") {
    sendIdeMessage(ideLink.ideSocket, { id: ideMessage.id, result: { roots: [{ uri: pathToFileURL(sessionFolder).href }] } });
  } else if (isIdeRequest) {
    sendIdeMessage(ideLink.ideSocket, { id: ideMessage.id, error: { code: -32601, message: "Method not found" } });
  } else if (ideMessage.method === "selection_changed" && ideMessage.params?.selection?.start && ideMessage.params.selection.end) {
    queueSelectionEvent(ideLink, toSelectionEvent(ideMessage.params));
  } else if (ideMessage.method === "at_mentioned" && ideMessage.params?.filePath) {
    emitBridgeEvent(toMentionEvent(ideMessage.params));
  }
};

const handleIdeMessage = (ideLink, messageText) => {
  if (ideLink.isAbandoned) {
    return;
  }
  try {
    const ideMessage = JSON.parse(messageText);
    if (ideMessage && typeof ideMessage === "object") {
      dispatchIdeMessage(ideLink, ideMessage);
    }
  } catch {
    return;
  }
};

const connectIde = (ideLock) =>
  new Promise((resolve) => {
    const ideSocket = new WebSocket(`ws://${IDE_HOST}:${ideLock.idePort}`, {
      protocols: ["mcp"],
      headers: {
        "User-Agent": `claude-code/${engineVersion}`,
        ...(ideLock.authToken ? { "X-Claude-Code-Ide-Authorization": ideLock.authToken } : {}),
      },
    });
    const ideLink = {
      ideSocket,
      ideLock,
      isInitialized: false,
      isAbandoned: false,
      initializedAt: 0,
      connectTimer: null,
      selectionEvent: null,
      selectionTimer: null,
    };
    ideLink.connectTimer = setTimeout(() => {
      if (!ideLink.isInitialized) {
        ideLink.isAbandoned = true;
        ideSocket.close();
        resolve(0);
      }
    }, IDE_CONNECT_TIMEOUT_MS);
    ideSocket.addEventListener("open", () => {
      sendIdeMessage(ideSocket, {
        id: IDE_INITIALIZE_REQUEST_ID,
        method: "initialize",
        params: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: { roots: {} },
          clientInfo: ideClientInfo,
        },
      });
    });
    ideSocket.addEventListener("message", (messageEvent) => handleIdeMessage(ideLink, messageEvent.data));
    ideSocket.addEventListener("close", () => {
      clearTimeout(ideLink.connectTimer);
      clearTimeout(ideLink.selectionTimer);
      if (ideLink.isInitialized) {
        emitBridgeEvent({ kind: "disconnected" });
      }
      resolve(ideLink.isInitialized ? performance.now() - ideLink.initializedAt : 0);
    });
  });

process.stdout.on("error", () => process.exit(0));
setInterval(() => {
  if (process.ppid === 1 || process.ppid !== parentProcessId || !isProcessAlive(parentProcessId)) {
    process.exit(0);
  }
}, PARENT_CHECK_INTERVAL_MS).unref();

let reconnectDelayMs = IDE_RECONNECT_MIN_DELAY_MS;
for (;;) {
  const ideLock = await findIdeLock();
  const ideConnectedMs = ideLock ? await connectIde(ideLock).catch(() => 0) : 0;
  if (ideConnectedMs >= IDE_STABLE_CONNECTION_MS) {
    reconnectDelayMs = IDE_RECONNECT_MIN_DELAY_MS;
  }
  await sleep(reconnectDelayMs);
  reconnectDelayMs = Math.min(reconnectDelayMs * 2, IDE_RECONNECT_MAX_DELAY_MS);
}
