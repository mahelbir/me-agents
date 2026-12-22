import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { text as readStreamText } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  BRIDGE_STARTER_ENV,
  BRIDGE_TOKEN_HEADER,
  bridgeSelectionPathOf,
  bridgeUsePathOf,
} from "./ide-selection-bridge-contract.mjs";

const bridgeFilePathOf = (fileName) => fileURLToPath(new URL(`./${fileName}`, import.meta.url));

export const BRIDGE_PATH = bridgeFilePathOf("ide-selection-bridge.mjs");
export const BRIDGE_DATA_FOLDER = join(homedir(), ".agents", "data", "ide-selection");

const BRIDGE_STARTER_PATH = bridgeFilePathOf("ide-selection-bridge-starter.mjs");
const BRIDGE_NODE_PATH = process.versions.bun ? "node" : process.execPath;
const BRIDGE_ANSWER_LIMIT_MS = 1000;

const BRIDGE_SOURCE_PATHS = [
  BRIDGE_PATH,
  bridgeFilePathOf("ide-selection-bridge-client.mjs"),
  bridgeFilePathOf("ide-selection-bridge-contract.mjs"),
];
const BRIDGE_ENV_NAMES = ["CLAUDE_CONFIG_DIR", "CLAUDE_CODE_IDE_HOST_OVERRIDE", "MCP_TIMEOUT"];
const BRIDGE_KEY_PART_LENGTH = 8;

const bridgeKeyPartOf = (keyValues) =>
  createHash("sha256").update(JSON.stringify(keyValues)).digest("hex").slice(0, BRIDGE_KEY_PART_LENGTH);

export const BRIDGE_ENV_FILE_PREFIX = `bridge-${bridgeKeyPartOf(BRIDGE_ENV_NAMES.map((envName) => process.env[envName] ?? ""))}`;

export const findBridgeAddressPath = async () => {
  const bridgeSources = await Promise.all(BRIDGE_SOURCE_PATHS.map((sourcePath) => readFile(sourcePath, "utf8")));
  return join(BRIDGE_DATA_FOLDER, `${BRIDGE_ENV_FILE_PREFIX}${bridgeKeyPartOf(bridgeSources)}.json`);
};

export const readBridgeAddress = async (bridgeAddressPath) => {
  try {
    return JSON.parse(await readFile(bridgeAddressPath, "utf8"));
  } catch {
    return null;
  }
};

const readBridgeAnswer = async (bridgeResponse) => {
  const responseText = await readStreamText(bridgeResponse);
  if (![200, 204].includes(bridgeResponse.statusCode)) {
    throw new Error(`the bridge answered ${bridgeResponse.statusCode}`);
  }
  return responseText ? JSON.parse(responseText) : null;
};

export const requestBridge = (bridgeAddress, requestPath, requestLimitMs, abortSignal) =>
  new Promise((resolve, reject) => {
    const limitSignal = AbortSignal.timeout(requestLimitMs);
    const bridgeRequest = httpRequest(
      new URL(requestPath, bridgeAddress.url),
      {
        ...(bridgeAddress.socketPath ? { socketPath: bridgeAddress.socketPath } : {}),
        headers: { [BRIDGE_TOKEN_HEADER]: bridgeAddress.token },
        signal: abortSignal ? AbortSignal.any([limitSignal, abortSignal]) : limitSignal,
      },
      (bridgeResponse) => readBridgeAnswer(bridgeResponse).then(resolve, reject),
    );
    bridgeRequest.on("error", reject);
    bridgeRequest.end();
  });

const bridgeSpawnOptions = () => ({
  cwd: homedir(),
  windowsHide: true,
  env: { ...process.env, ...BRIDGE_STARTER_ENV },
});

export const spawnInBackground = (scriptPath, scriptArgs = []) =>
  spawn(BRIDGE_NODE_PATH, [scriptPath, ...scriptArgs], { ...bridgeSpawnOptions(), detached: true, stdio: "ignore" })
    .on("error", () => {})
    .unref();

export const startBridge = async () => {
  const starterRun = await promisify(execFile)(BRIDGE_NODE_PATH, [BRIDGE_STARTER_PATH], bridgeSpawnOptions());
  return JSON.parse(starterRun.stdout);
};

export const takeBridgeSelection = async ({ sessionFolder, chatId }) => {
  const bridgeAddress = await readBridgeAddress(await findBridgeAddressPath());
  const selectionPath = bridgeSelectionPathOf({ sessionFolder, chatId, answerDeadline: Date.now() + BRIDGE_ANSWER_LIMIT_MS });
  try {
    return await requestBridge(bridgeAddress, selectionPath, BRIDGE_ANSWER_LIMIT_MS);
  } catch {
    spawnInBackground(BRIDGE_STARTER_PATH);
    return null;
  }
};

export const markBridgeSelectionUsed = async (selectionUse) =>
  requestBridge(await readBridgeAddress(await findBridgeAddressPath()), bridgeUsePathOf(selectionUse), BRIDGE_ANSWER_LIMIT_MS);
