import { mkdir, rm } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

import {
  BRIDGE_DATA_FOLDER,
  BRIDGE_PATH,
  findBridgeAddressPath,
  readBridgeAddress,
  requestBridge,
  spawnInBackground,
} from "./ide-selection-bridge-client.mjs";

const BRIDGE_START_LIMIT_MS = 10000;
const BRIDGE_START_CHECK_MS = 25;
const BRIDGE_PING_LIMIT_MS = 1000;
const ENGINE_VERSION_FALLBACK = "2.1.0";
const engineVersion = process.argv[2] ?? ENGINE_VERSION_FALLBACK;

const isBridgeAnswering = (bridgeAddress) =>
  requestBridge(bridgeAddress, "/ping", BRIDGE_PING_LIMIT_MS).then(
    () => true,
    () => false,
  );

const findRunningBridge = async (addressPath) => {
  const recordedAddress = await readBridgeAddress(addressPath);
  return recordedAddress && (await isBridgeAnswering(recordedAddress)) ? recordedAddress : null;
};

const removeGoneBridge = async (addressPath) => {
  const recordedAddress = await readBridgeAddress(addressPath);
  await Promise.all(
    [addressPath, recordedAddress?.socketPath].filter(Boolean).map((leftoverPath) => rm(leftoverPath, { force: true })),
  );
};

const startBridge = async (addressPath) => {
  await removeGoneBridge(addressPath);
  spawnInBackground(BRIDGE_PATH, [engineVersion, addressPath]);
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

await mkdir(BRIDGE_DATA_FOLDER, { recursive: true, mode: 0o700 });
const bridgeAddressPath = await findBridgeAddressPath();
const runningBridgeAddress = (await findRunningBridge(bridgeAddressPath)) ?? (await startBridge(bridgeAddressPath));
process.stdout.write(`${JSON.stringify(runningBridgeAddress)}\n`, () => process.exit(0));
