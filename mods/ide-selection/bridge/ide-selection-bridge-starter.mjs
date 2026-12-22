import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { BRIDGE_TOKEN_HEADER } from "./ide-selection-bridge-contract.mjs";

const BRIDGE_PATH = fileURLToPath(new URL("./ide-selection-bridge.mjs", import.meta.url));
const BRIDGE_CONTRACT_PATH = fileURLToPath(new URL("./ide-selection-bridge-contract.mjs", import.meta.url));
const BRIDGE_ENV_NAMES = ["CLAUDE_CONFIG_DIR", "CLAUDE_CODE_IDE_HOST_OVERRIDE", "MCP_TIMEOUT"];
const BRIDGE_START_LIMIT_MS = 10000;
const BRIDGE_START_CHECK_MS = 25;
const BRIDGE_PING_LIMIT_MS = 1000;
const engineVersion = process.argv[2];
const dataFolder = process.env.CLAUDE_PLUGIN_DATA;

const bridgeKeyOf = async () => {
  const bridgeSources = await Promise.all([BRIDGE_PATH, BRIDGE_CONTRACT_PATH].map((sourcePath) => readFile(sourcePath, "utf8")));
  const bridgeEnvValues = BRIDGE_ENV_NAMES.map((envName) => process.env[envName] ?? "");
  return createHash("sha256").update(JSON.stringify([bridgeSources, bridgeEnvValues])).digest("hex").slice(0, 12);
};

const isBridgeAnswering = (bridgeAddress) =>
  new Promise((resolve) => {
    const pingRequest = httpRequest(
      new URL("/ping", bridgeAddress.url),
      {
        ...(bridgeAddress.socketPath ? { socketPath: bridgeAddress.socketPath } : {}),
        headers: { [BRIDGE_TOKEN_HEADER]: bridgeAddress.token },
        signal: AbortSignal.timeout(BRIDGE_PING_LIMIT_MS),
      },
      (pingResponse) => {
        pingResponse.resume();
        resolve(pingResponse.statusCode === 200);
      },
    );
    pingRequest.on("error", () => resolve(false));
    pingRequest.end();
  });

const readRecordedAddress = async (addressPath) => {
  try {
    return JSON.parse(await readFile(addressPath, "utf8"));
  } catch {
    return null;
  }
};

const findRunningBridge = async (addressPath) => {
  const recordedAddress = await readRecordedAddress(addressPath);
  return recordedAddress && (await isBridgeAnswering(recordedAddress)) ? recordedAddress : null;
};

const removeGoneBridge = async (addressPath) => {
  const recordedAddress = await readRecordedAddress(addressPath);
  await Promise.all(
    [addressPath, recordedAddress?.socketPath].filter(Boolean).map((leftoverPath) => rm(leftoverPath, { force: true })),
  );
};

const startBridge = async (addressPath) => {
  await removeGoneBridge(addressPath);
  spawn(process.execPath, [BRIDGE_PATH, engineVersion, addressPath], {
    cwd: homedir(),
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  }).unref();
  const startDeadline = Date.now() + BRIDGE_START_LIMIT_MS;
  while (Date.now() < startDeadline) {
    const bridgeAddress = await findRunningBridge(addressPath);
    if (bridgeAddress) {
      return bridgeAddress;
    }
    await sleep(BRIDGE_START_CHECK_MS);
  }
  throw new Error("the bridge did not start in time");
};

await mkdir(dataFolder, { recursive: true, mode: 0o700 });
const bridgeAddressPath = join(dataFolder, `bridge-${await bridgeKeyOf()}.json`);
const runningBridgeAddress = (await findRunningBridge(bridgeAddressPath)) ?? (await startBridge(bridgeAddressPath));
process.stdout.write(`${JSON.stringify(runningBridgeAddress)}\n`, () => process.exit(0));
