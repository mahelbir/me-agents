import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { text as readStreamText } from "node:stream/consumers";
import { fileURLToPath } from "node:url";

import { BRIDGE_STARTER_ENV, BRIDGE_TOKEN_HEADER } from "./ide-selection-bridge-contract.mjs";

const bridgeFilePathOf = (fileName) => fileURLToPath(new URL(`./${fileName}`, import.meta.url));

export const BRIDGE_PATH = bridgeFilePathOf("ide-selection-bridge.mjs");
export const BRIDGE_STARTER_PATH = bridgeFilePathOf("ide-selection-bridge-starter.mjs");
export const BRIDGE_DATA_FOLDER = join(homedir(), ".agents", "data", "ide-selection");

const BRIDGE_SOURCE_PATHS = [
  BRIDGE_PATH,
  bridgeFilePathOf("ide-selection-bridge-client.mjs"),
  bridgeFilePathOf("ide-selection-bridge-contract.mjs"),
];
const BRIDGE_ENV_NAMES = ["CLAUDE_CONFIG_DIR", "CLAUDE_CODE_IDE_HOST_OVERRIDE", "MCP_TIMEOUT"];

export const findBridgeAddressPath = async () => {
  const bridgeSources = await Promise.all(BRIDGE_SOURCE_PATHS.map((sourcePath) => readFile(sourcePath, "utf8")));
  const bridgeEnvValues = BRIDGE_ENV_NAMES.map((envName) => process.env[envName] ?? "");
  const bridgeKey = createHash("sha256").update(JSON.stringify([bridgeSources, bridgeEnvValues])).digest("hex").slice(0, 12);
  return join(BRIDGE_DATA_FOLDER, `bridge-${bridgeKey}.json`);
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

export const requestBridge = (bridgeAddress, requestPath, requestLimitMs) =>
  new Promise((resolve, reject) => {
    const bridgeRequest = httpRequest(
      new URL(requestPath, bridgeAddress.url),
      {
        ...(bridgeAddress.socketPath ? { socketPath: bridgeAddress.socketPath } : {}),
        headers: { [BRIDGE_TOKEN_HEADER]: bridgeAddress.token },
        signal: AbortSignal.timeout(requestLimitMs),
      },
      (bridgeResponse) => readBridgeAnswer(bridgeResponse).then(resolve, reject),
    );
    bridgeRequest.on("error", reject);
    bridgeRequest.end();
  });

export const spawnInBackground = (scriptPath, scriptArgs = []) =>
  spawn(process.execPath, [scriptPath, ...scriptArgs], {
    cwd: homedir(),
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: { ...process.env, ...BRIDGE_STARTER_ENV },
  }).unref();
