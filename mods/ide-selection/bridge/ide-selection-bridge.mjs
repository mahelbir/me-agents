import { randomUUID } from "node:crypto";
import { rmSync, watch } from "node:fs";
import { link, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

import { BRIDGE_HOLD_MS, BRIDGE_TOKEN_HEADER, SELECTION_CHARACTER_LIMIT } from "./ide-selection-bridge-contract.mjs";

const IDE_LOCK_FOLDER = join((process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude")).normalize("NFC"), "ide");
const IDE_HOST = process.env.CLAUDE_CODE_IDE_HOST_OVERRIDE || "127.0.0.1";
const IDE_WEBSOCKET_TRANSPORT = "ws";
const IDE_CONNECT_TIMEOUT_MS = Number.parseInt(process.env.MCP_TIMEOUT ?? "", 10) || 30000;
const IDE_RECONNECT_MIN_DELAY_MS = 3000;
const IDE_RECONNECT_MAX_DELAY_MS = 30000;
const IDE_STABLE_CONNECTION_MS = 10000;
const IDE_SELECTION_BATCH_MS = 100;
const IDE_FIRST_TRY_LIMIT_MS = 1000;
const IDE_LOCK_SCAN_DELAY_MS = 100;
const IDE_MENTION_LIMIT = 10;
const IDE_INITIALIZE_REQUEST_ID = 1;
const MCP_PROTOCOL_VERSION = "2025-11-25";
const CHAT_HOLD_MS = Number.parseInt(process.env.IDE_SELECTION_BRIDGE_HOLD_MS ?? "", 10) || BRIDGE_HOLD_MS;
const CHAT_IDLE_LIMIT_MS = Number.parseInt(process.env.IDE_SELECTION_BRIDGE_IDLE_MS ?? "", 10) || 60 * 60 * 1000;
const BRIDGE_OWNER_CHECK_DELAY_MS = 2000;
const SOCKET_PATH_BYTE_LIMIT = 100;
const [, , engineVersion, bridgeAddressPath = ""] = process.argv;
if (!isAbsolute(bridgeAddressPath)) {
  process.exit(1);
}
const bridgeId = randomUUID().slice(0, 8);
const bridgeToken = randomUUID();
const bridgeSocketPath = `${bridgeAddressPath.replace(/\.json$/, "")}-${process.pid}.sock`;
const isBridgeSocketUsable = process.platform !== "win32" && Buffer.byteLength(bridgeSocketPath) <= SOCKET_PATH_BYTE_LIMIT;
const ideLinks = new Map();
const waitingChats = new Set();
let ideLinkCount = 0;
let ideLockWatcher = null;
let ideLockScanTimer = null;
let chatIdleTimer = null;
const ideClientInfo = {
  name: "claude-code",
  title: "Claude Code",
  version: engineVersion,
  description: "Anthropic's agentic coding tool",
};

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

const relativePathOf = (sessionFolder, filePath) => relative(sessionFolder, filePath.normalize("NFC"));

const readIdeLock = async (lockFileName) => {
  try {
    const lockPath = join(IDE_LOCK_FOLDER, lockFileName);
    const [ideLock, lockStat] = await Promise.all([readFile(lockPath, "utf8").then(JSON.parse), stat(lockPath)]);
    const idePort = Number.parseInt(lockFileName, 10);
    const isIdeAlive = typeof ideLock?.pid !== "number" || isProcessAlive(ideLock.pid);
    if (ideLock?.transport !== IDE_WEBSOCKET_TRANSPORT || !Number.isInteger(idePort) || !isIdeAlive) {
      return null;
    }
    const workspaceFolders = (ideLock.workspaceFolders ?? []).map((folder) => folder.normalize("NFC"));
    return { ...ideLock, idePort, workspaceFolders, lockModifiedAt: lockStat.mtimeMs };
  } catch {
    return null;
  }
};

const workspaceDepthOf = (ideLock, { sessionFolder, isValidCheckSkipped }) =>
  Math.max(
    isValidCheckSkipped ? 0 : -1,
    ...ideLock.workspaceFolders.filter((folder) => isFolderInside(folder, sessionFolder)).map((folder) => folder.length),
  );

const findIdeLink = (chat) => {
  const [bestLink = null] = [...ideLinks.values()]
    .filter((ideLink) => ideLink.isInitialized || ideLink.isFirstTry)
    .map((ideLink) => ({ ideLink, workspaceDepth: workspaceDepthOf(ideLink.ideLock, chat) }))
    .filter(({ workspaceDepth }) => workspaceDepth >= 0)
    .sort(
      (first, second) =>
        second.workspaceDepth - first.workspaceDepth ||
        second.ideLink.ideLock.lockModifiedAt - first.ideLink.ideLock.lockModifiedAt,
    )
    .map(({ ideLink }) => ideLink);
  return bestLink;
};

const ideUpdateFor = (chat) => {
  const ideLink = findIdeLink(chat);
  if (ideLink && !ideLink.isInitialized) {
    return null;
  }
  const linkId = ideLink?.linkId ?? "none";
  const ideRevision = ideLink?.ideRevision ?? 0;
  const [cursorLinkId, cursorRevisionText] = chat.ideCursor.split(":");
  const isSameLink = cursorLinkId === linkId;
  const cursorRevision = isSameLink ? Number(cursorRevisionText) : -1;
  if (ideRevision <= cursorRevision) {
    return null;
  }
  const selection = ideLink?.selection ?? null;
  const isSelectionNew = !ideLink || ideLink.selectionRevision > (isSameLink ? cursorRevision : 0);
  const newMentions = isSameLink ? (ideLink?.mentions ?? []).filter((mention) => mention.ideRevision > cursorRevision) : [];
  return {
    ideCursor: `${linkId}:${ideRevision}`,
    ideName: ideLink ? (ideLink.ideLock.ideName ?? "IDE") : null,
    ...(isSelectionNew
      ? {
          selection: selection && {
            ...selection,
            selectionId: `${linkId}:${ideLink.selectionRevision}`,
            displayPath: relativePathOf(chat.sessionFolder, selection.filePath),
          },
        }
      : {}),
    mentions: newMentions.map(({ filePath, lineStart, lineEnd }) => ({
      filePath: relativePathOf(chat.sessionFolder, filePath),
      lineStart,
      lineEnd,
    })),
  };
};

const answerChat = (chat, ideUpdate) => {
  waitingChats.delete(chat);
  clearTimeout(chat.holdTimer);
  chat.response.writeHead(ideUpdate ? 200 : 204, { "content-type": "application/json" });
  chat.response.end(ideUpdate ? JSON.stringify(ideUpdate) : undefined);
};

const answerWaitingChats = () => {
  for (const chat of [...waitingChats]) {
    const ideUpdate = ideUpdateFor(chat);
    if (ideUpdate) {
      answerChat(chat, ideUpdate);
    }
  }
};

const toSelection = (selectionParams) => {
  const { start, end, isEmpty } = selectionParams.selection;
  const lineStart = start.line + 1;
  const isEndAtLineStart = end.character === 0 && end.line > start.line;
  const lineEnd = Math.max(lineStart, end.line + (isEndAtLineStart ? 0 : 1));
  const selectionText = selectionParams.text ?? "";
  const filePath = selectionParams.filePath || (selectionParams.fileUrl ? fileURLToPath(selectionParams.fileUrl) : "");
  return filePath
    ? {
        filePath,
        text: selectionText.slice(0, SELECTION_CHARACTER_LIMIT + 1),
        lineStart,
        lineEnd,
        isEmpty: Boolean(isEmpty) || selectionText === "",
      }
    : null;
};

const toMention = (mentionParams) => {
  const hasMentionLines = Number.isInteger(mentionParams.lineStart) && Number.isInteger(mentionParams.lineEnd);
  return {
    filePath: mentionParams.filePath,
    lineStart: hasMentionLines ? mentionParams.lineStart + 1 : null,
    lineEnd: hasMentionLines ? mentionParams.lineEnd + 1 : null,
  };
};

const sendIdeMessage = (ideSocket, ideMessage) => ideSocket.send(JSON.stringify({ jsonrpc: "2.0", ...ideMessage }));

const queueSelection = (ideLink, selection) => {
  ideLink.queuedSelection = selection;
  ideLink.selectionTimer ??= setTimeout(() => {
    ideLink.selectionTimer = null;
    ideLink.selection = ideLink.queuedSelection;
    ideLink.ideRevision += 1;
    ideLink.selectionRevision = ideLink.ideRevision;
    answerWaitingChats();
  }, IDE_SELECTION_BATCH_MS);
};

const addMention = (ideLink, mention) => {
  ideLink.ideRevision += 1;
  ideLink.mentions = [...ideLink.mentions, { ...mention, ideRevision: ideLink.ideRevision }].slice(-IDE_MENTION_LIMIT);
  answerWaitingChats();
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
    answerWaitingChats();
  } else if (isIdeRequest && ideMessage.method === "ping") {
    sendIdeMessage(ideLink.ideSocket, { id: ideMessage.id, result: {} });
  } else if (isIdeRequest && ideMessage.method === "roots/list") {
    const ideRoots = ideLink.ideLock.workspaceFolders.map((folder) => ({ uri: pathToFileURL(folder).href }));
    sendIdeMessage(ideLink.ideSocket, { id: ideMessage.id, result: { roots: ideRoots } });
  } else if (isIdeRequest) {
    sendIdeMessage(ideLink.ideSocket, { id: ideMessage.id, error: { code: -32601, message: "Method not found" } });
  } else if (ideMessage.method === "selection_changed" && ideMessage.params?.selection?.start && ideMessage.params.selection.end) {
    queueSelection(ideLink, toSelection(ideMessage.params));
  } else if (ideMessage.method === "at_mentioned" && ideMessage.params?.filePath) {
    addMention(ideLink, toMention(ideMessage.params));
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

const connectIde = (lockFileName, ideLock, isFirstTry) =>
  new Promise((resolve) => {
    const ideSocket = new WebSocket(`ws://${IDE_HOST}:${ideLock.idePort}`, {
      protocols: ["mcp"],
      headers: {
        "User-Agent": `claude-code/${engineVersion}`,
        ...(ideLock.authToken ? { "X-Claude-Code-Ide-Authorization": ideLock.authToken } : {}),
      },
    });
    ideLinkCount += 1;
    const ideLink = {
      linkId: `${bridgeId}-${ideLinkCount}`,
      ideSocket,
      ideLock,
      isFirstTry,
      isInitialized: false,
      isAbandoned: false,
      initializedAt: 0,
      connectTimer: null,
      ideRevision: 0,
      selection: null,
      selectionRevision: 0,
      queuedSelection: null,
      selectionTimer: null,
      mentions: [],
    };
    ideLinks.set(lockFileName, ideLink);
    const endFirstTry = () => {
      ideLink.isFirstTry = false;
      answerWaitingChats();
    };
    const firstTryTimer = setTimeout(endFirstTry, IDE_FIRST_TRY_LIMIT_MS);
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
      clearTimeout(firstTryTimer);
      clearTimeout(ideLink.connectTimer);
      clearTimeout(ideLink.selectionTimer);
      const ideConnectedMs = ideLink.isInitialized ? performance.now() - ideLink.initializedAt : 0;
      ideLink.isInitialized = false;
      endFirstTry();
      resolve(ideConnectedMs);
    });
  });

const followIde = async (lockFileName, firstIdeLock) => {
  let ideLock = firstIdeLock;
  let isFirstTry = true;
  let reconnectDelayMs = IDE_RECONNECT_MIN_DELAY_MS;
  while (ideLock) {
    const ideConnectedMs = await connectIde(lockFileName, ideLock, isFirstTry).catch(() => 0);
    isFirstTry = false;
    if (ideConnectedMs >= IDE_STABLE_CONNECTION_MS) {
      reconnectDelayMs = IDE_RECONNECT_MIN_DELAY_MS;
    }
    await sleep(reconnectDelayMs);
    reconnectDelayMs = Math.min(reconnectDelayMs * 2, IDE_RECONNECT_MAX_DELAY_MS);
    ideLock = await readIdeLock(lockFileName);
  }
  ideLinks.delete(lockFileName);
};

const watchIdeLocks = () => {
  try {
    return watch(IDE_LOCK_FOLDER, queueIdeLockScan).on("error", () => {
      ideLockWatcher = null;
    });
  } catch {
    return null;
  }
};

const scanIdeLocks = async () => {
  await mkdir(IDE_LOCK_FOLDER, { recursive: true }).catch(() => {});
  ideLockWatcher ??= watchIdeLocks();
  const lockFileNames = await readdir(IDE_LOCK_FOLDER).catch(() => []);
  const newLockFileNames = lockFileNames.filter((name) => name.endsWith(".lock") && !ideLinks.has(name));
  const newIdeLocks = await Promise.all(newLockFileNames.map(readIdeLock));
  newLockFileNames.forEach((lockFileName, lockIndex) => {
    if (newIdeLocks[lockIndex] && !ideLinks.has(lockFileName)) {
      void followIde(lockFileName, newIdeLocks[lockIndex]);
    }
  });
};

const queueIdeLockScan = () => {
  ideLockScanTimer ??= setTimeout(() => {
    ideLockScanTimer = null;
    void scanIdeLocks();
  }, IDE_LOCK_SCAN_DELAY_MS);
};

const readRecordedAddress = async () => {
  try {
    return JSON.parse(await readFile(bridgeAddressPath, "utf8"));
  } catch {
    return null;
  }
};

const exitBridge = async () => {
  const recordedAddress = await readRecordedAddress();
  if (recordedAddress?.processId === process.pid) {
    rmSync(bridgeAddressPath, { force: true });
  }
  rmSync(bridgeSocketPath, { force: true });
  process.exit(0);
};

const startChatIdleTimer = () => {
  clearTimeout(chatIdleTimer);
  chatIdleTimer = setTimeout(exitBridge, CHAT_IDLE_LIMIT_MS);
};

const holdChat = (chat) => {
  clearTimeout(chatIdleTimer);
  chat.response.on("close", () => {
    clearTimeout(chat.holdTimer);
    waitingChats.delete(chat);
    if (waitingChats.size === 0) {
      startChatIdleTimer();
    }
  });
  const ideUpdate = ideUpdateFor(chat);
  if (ideUpdate) {
    answerChat(chat, ideUpdate);
    return;
  }
  waitingChats.add(chat);
  chat.holdTimer = setTimeout(() => {
    queueIdeLockScan();
    answerChat(chat, null);
  }, CHAT_HOLD_MS);
};

const bridgeServer = createServer((bridgeRequest, response) => {
  const requestUrl = new URL(bridgeRequest.url, "http://ide-selection");
  const isTokenRight = bridgeRequest.headers[BRIDGE_TOKEN_HEADER] === bridgeToken;
  if (!isTokenRight || requestUrl.pathname !== "/ide") {
    response.writeHead(!isTokenRight ? 401 : requestUrl.pathname === "/ping" ? 200 : 404).end();
    return;
  }
  const chat = {
    response,
    sessionFolder: (requestUrl.searchParams.get("folder") ?? "").normalize("NFC"),
    ideCursor: requestUrl.searchParams.get("cursor") ?? "",
    isValidCheckSkipped: requestUrl.searchParams.get("skipValidCheck") === "1",
    holdTimer: null,
  };
  if (chat.ideCursor === "") {
    queueIdeLockScan();
  }
  holdChat(chat);
});

const recordBridgeAddress = async () => {
  const draftAddressPath = `${bridgeAddressPath}.${process.pid}`;
  const bridgeAddress = {
    processId: process.pid,
    url: isBridgeSocketUsable ? "http://ide-selection" : `http://127.0.0.1:${bridgeServer.address().port}`,
    socketPath: isBridgeSocketUsable ? bridgeSocketPath : null,
    token: bridgeToken,
  };
  await writeFile(draftAddressPath, JSON.stringify(bridgeAddress), { mode: 0o600 });
  const isRecorded = await link(draftAddressPath, bridgeAddressPath).then(
    () => true,
    () => false,
  );
  rmSync(draftAddressPath, { force: true });
  await sleep(isRecorded ? BRIDGE_OWNER_CHECK_DELAY_MS : 0);
  const recordedAddress = await readRecordedAddress();
  if (recordedAddress?.processId !== process.pid) {
    await exitBridge();
  }
};

await scanIdeLocks();
startChatIdleTimer();
bridgeServer.listen(isBridgeSocketUsable ? bridgeSocketPath : { host: "127.0.0.1", port: 0 }, recordBridgeAddress);
