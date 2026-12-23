import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const PLUGIN_FOLDER = fileURLToPath(new URL("..", import.meta.url));
const ANSWER_LIMIT_MS = 15000;
const isClaudeMissing = spawnSync("claude", ["--version"], { shell: process.platform === "win32" }).status !== 0;

const startFakeModel = async () => {
  const modelServer = createServer((modelRequest, response) => {
    modelRequest.resume();
    if (!/^\/v1\/messages(\?|$)/.test(modelRequest.url)) {
      response.writeHead(404).end("{}");
      return;
    }
    const send = (type, eventFields) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...eventFields })}\n\n`);
    const usage = { input_tokens: 1, output_tokens: 1 };
    response.writeHead(200, { "content-type": "text/event-stream" });
    send("message_start", { message: { id: "message-1", type: "message", role: "assistant", model: "test", content: [], stop_reason: null, stop_sequence: null, usage } });
    send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    send("content_block_delta", { index: 0, delta: { type: "text_delta", text: "OK" } });
    send("content_block_stop", { index: 0 });
    send("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage });
    send("message_stop", {});
    response.end();
  });
  await new Promise((resolve) => modelServer.listen(0, "127.0.0.1", resolve));
  return modelServer;
};

const openClaude = (homeFolder, modelPort) => {
  const inheritedEnv = Object.fromEntries(Object.entries(process.env).filter(([envName]) => !/^(CLAUDE|ANTHROPIC)/.test(envName)));
  const claudeProcess = spawn(
    "claude",
    ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--plugin-dir", PLUGIN_FOLDER],
    {
      cwd: homeFolder,
      shell: process.platform === "win32",
      env: {
        ...inheritedEnv,
        HOME: homeFolder,
        USERPROFILE: homeFolder,
        ANTHROPIC_API_KEY: "test",
        ANTHROPIC_BASE_URL: `http://127.0.0.1:${modelPort}`,
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        CLAUDE_CODE_ENTRYPOINT: "t3-code",
      },
    },
  );
  claudeProcess.stderr.resume();
  const answerWaiters = [];
  createInterface({ input: claudeProcess.stdout }).on("line", (outputLine) => {
    if (JSON.parse(outputLine).type === "result") {
      answerWaiters.shift()?.();
    }
  });
  const ask = (promptText) => {
    const answered = new Promise((resolve) => answerWaiters.push(() => resolve("answered")));
    const claudeMessage = { type: "user", message: { role: "user", content: [{ type: "text", text: promptText }] } };
    claudeProcess.stdin.write(`${JSON.stringify(claudeMessage)}\n`);
    return Promise.race([answered, sleep(ANSWER_LIMIT_MS, "still waiting", { ref: false })]);
  };
  return { ask, close: () => claudeProcess.kill() };
};

const waitForBridge = async (homeFolder) => {
  const bridgeFolder = join(homeFolder, ".agents", "data", "ide-selection");
  const waitDeadline = Date.now() + ANSWER_LIMIT_MS;
  while (Date.now() < waitDeadline) {
    const addressFileName = (await readdir(bridgeFolder).catch(() => [])).find((fileName) => fileName.endsWith(".json"));
    if (addressFileName) {
      return JSON.parse(await readFile(join(bridgeFolder, addressFileName), "utf8"));
    }
    await sleep(50);
  }
  return assert.fail("the mod started no bridge");
};

describe("ide-selection in a running Claude Code chat", { skip: isClaudeMissing && "no claude command" }, () => {
  test("the next message doesn't wait for the request that listens to the IDE", async () => {
    const homeFolder = await mkdtemp(join(tmpdir(), "ide-selection-turns-"));
    await mkdir(join(homeFolder, ".claude"));
    const modelServer = await startFakeModel();
    const claude = openClaude(homeFolder, modelServer.address().port);
    let bridgeAddress = null;
    try {
      assert.equal(await claude.ask("first"), "answered");
      bridgeAddress = await waitForBridge(homeFolder);
      await sleep(1000);
      assert.equal(await claude.ask("second"), "answered");
      assert.equal(await claude.ask("third"), "answered");
    } finally {
      claude.close();
      modelServer.close();
      modelServer.closeAllConnections();
      if (bridgeAddress) {
        process.kill(bridgeAddress.processId);
      }
      await sleep(300);
      await rm(homeFolder, { recursive: true, force: true, maxRetries: 3 });
    }
  });
});
