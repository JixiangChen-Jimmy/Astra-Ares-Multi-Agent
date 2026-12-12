// Runs one offline turn on a fresh copy of an audit snapshot, then verifies it
// survives an app-server restart. Never pass a live profile as SNAPSHOT.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Bridge } from "../../src/bridge.mjs";
import { CodexRpc } from "./rpc.mjs";

const [binaryArg, snapshotArg, threadId, mode, outputArg] =
  process.argv.slice(2);
const modelProvider = process.env.AUDIT_MODEL_PROVIDER ?? "fixture";
if (!/^[A-Za-z0-9_-]+$/.test(modelProvider))
  throw new Error("AUDIT_MODEL_PROVIDER must be a simple provider ID");
if (
  !binaryArg ||
  !snapshotArg ||
  !threadId ||
  !["ares", "stock"].includes(mode) ||
  !outputArg
)
  throw new Error(
    "Usage: bun resume-existing-turn.mjs BINARY SNAPSHOT THREAD_ID ares|stock OUTPUT",
  );
const binary = resolve(binaryArg);
const snapshot = resolve(snapshotArg);
const output = resolve(outputArg);
const manifest = JSON.parse(
  readFileSync(join(snapshot, "audit-snapshot.json"), "utf8"),
);
if (!manifest.auditOnly || resolve(manifest.source) === snapshot)
  throw new Error("A disposable audit snapshot is required");
const selected = manifest.threads.find((thread) => thread.id === threadId);
if (!selected || !["legacy", "paginated"].includes(selected.historyMode) || !selected.exists)
  throw new Error("Select an existing primary thread with a supported history mode");
const astraAliases = {
  "Astra-Jev": "gpt-6-astra",
  "Astra-6.2-Jev": "gpt-6.2-astra",
  "Astra-6.3-Jev": "gpt-6.3-astra",
};
if (mode === "ares" && !astraAliases[selected.model])
  throw new Error("Ares fixture requires a persisted Astra Jev thread");

const scratch = mkdtempSync(join(dirname(output), ".resume-turn-"));
chmodSync(scratch, 0o700);
const home = join(scratch, "profile");
const socketDir = mkdtempSync(join(tmpdir(), "ares-resume-turn-"));
const marker = "OFFLINE_RESUME_FIXTURE_" + process.pid;
const prompt = `${marker}_USER`;
const answer = `${marker}_ASSISTANT`;
const resumeModelOverride = process.env.AUDIT_RESUME_MODEL;
if (resumeModelOverride && (mode !== "ares" || !astraAliases[resumeModelOverride]))
  throw new Error("AUDIT_RESUME_MODEL must be a supported Astra Jev alias in ares mode");
const alias = resumeModelOverride ?? (mode === "ares" ? selected.model : "Astra-Jev");
const baseModel = astraAliases[alias];
let stage = "snapshot",
  rpc,
  bridge,
  server;
let providerRequests = 0;
let decisions = 0;
let completed;
let turnFailure;
const fixtureErrors = [];

function fail(message) {
  const error = new Error(message);
  error.auditReason = message;
  throw error;
}

function messageFingerprint(items) {
  const messages = items.filter((item) =>
    item.type === "userMessage" || item.type === "agentMessage");
  return createHash("sha256").update(JSON.stringify(messages.map((item) => ({
    type: item.type, text: item.text, content: item.content,
  })))).digest("hex");
}

async function readItems() {
  if (selected.historyMode === "legacy") {
    const result = await rpc.call("thread/read", { threadId, includeTurns: true }, 120000);
    return result.thread.turns.flatMap(turn => turn.items);
  }
  const items = [];
  let cursor;
  do {
    const page = await rpc.call("thread/items/list", { threadId, limit: 100, cursor, sortDirection: "asc" }, 120000);
    items.push(...page.data.map(entry => entry.item));
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

async function connect(args, env) {
  rpc = new CodexRpc(binary, args, env);
  rpc.on("fault", (error) => turnFailure?.(error));
  rpc.on("message", (message) => {
    if (message.method === "turn/completed") completed?.(message.params.turn);
    else if (message.id !== undefined)
      turnFailure?.(new Error(`Unexpected server request ${message.method}`));
  });
  await rpc.call("initialize", {
    clientInfo: { name: "offline-resume-turn", version: "1" },
    capabilities: { experimentalApi: true },
  });
  rpc.send({ method: "initialized", params: {} });
}

async function stopRpc() {
  if (!rpc) return;
  const current = rpc;
  rpc = null;
  const exited = new Promise((resolveExit) =>
    current.once("exit", resolveExit),
  );
  current.stop();
  let timeout;
  const result = await Promise.race([
    exited.then(() => "exited"),
    new Promise((resolveTimeout) => {
      timeout = setTimeout(() => resolveTimeout("timeout"), 10000);
    }),
  ]);
  clearTimeout(timeout);
  if (result !== "exited") {
    current.child.kill("SIGKILL");
    fail("App-server did not stop before restart");
  }
}

try {
  const snapshotTool = fileURLToPath(
    new URL("../../scripts/snapshot-profile.py", import.meta.url),
  );
  execFileSync("python3", [snapshotTool, snapshot, home], {
    stdio: "ignore",
    timeout: 120000,
  });
  const copy = JSON.parse(
    readFileSync(join(home, "audit-snapshot.json"), "utf8"),
  );
  if (
    !copy.auditOnly ||
    resolve(copy.source) !== snapshot ||
    !copy.threads.some((thread) => thread.id === threadId)
  )
    fail("Snapshot clone validation failed");

  const catalog = JSON.parse(
    readFileSync(new URL("../fixtures/models.json", import.meta.url), "utf8"),
  );
  const model = structuredClone(
    catalog.models.find((entry) => entry.slug === baseModel) ??
      catalog.models.find((entry) => entry.slug === "gpt-6-astra"),
  );
  if (!model) fail("Synthetic Astra catalog entry is missing");
  model.slug = baseModel;
  model.display_name = baseModel;
  model.use_responses_lite = true;
  model.supports_reasoning_effort_updates = true;
  const catalogPath = join(scratch, "models.json");
  writeFileSync(catalogPath, JSON.stringify({ models: [model] }), {
    mode: 0o600,
  });

  stage = "loopback";
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (request.method !== "POST") return new Response(null, { status: 405 });
      try {
        let bytes = Buffer.from(await request.arrayBuffer());
        if (request.headers.get("content-encoding") === "zstd")
          bytes = Bun.zstdDecompressSync(bytes);
        const body = JSON.parse(bytes);
        if (body.model !== baseModel)
          fail("Logical alias reached the provider fixture");
        providerRequests++;
        const responseId = `offline-resume-${providerRequests}`;
        const events = [
          { type: "response.created", response: { id: responseId } },
          {
            type: "response.output_item.done",
            item: {
              type: "message",
              id: `final-${providerRequests}`,
              role: "assistant",
              content: [{ type: "output_text", text: answer }],
            },
          },
          {
            type: "response.completed",
            response: {
              id: responseId,
              usage: {
                input_tokens: 100,
                output_tokens: 10,
                total_tokens: 110,
                input_tokens_details: { cached_tokens: 0 },
                output_tokens_details: { reasoning_tokens: 0 },
              },
            },
          },
        ];
        return new Response(
          events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
          {
            headers: { "content-type": "text/event-stream" },
          },
        );
      } catch (error) {
        fixtureErrors.push(error.name);
        return new Response("Offline fixture failed", { status: 500 });
      }
    },
  });

  if (mode === "ares") {
    bridge = new Bridge({
      socketPath: join(socketDir, "step.sock"),
      record: () => {},
      jev: {
        decide: async (state) => {
          if (state.model !== baseModel || state.latestUserPrompt !== prompt)
            fail("Mock Jev received unexpected model or prompt");
          decisions++;
          return { effort: "low", leaseSteps: 1, jevMs: 0, cost: "0" };
        },
      },
    });
    await bridge.start();
  }

  const settings = {
    model: JSON.stringify(mode === "ares" ? alias : baseModel),
    model_provider: JSON.stringify(modelProvider),
    [`model_providers.${modelProvider}`]: `{name="Offline fixture",base_url="http://127.0.0.1:${server.port}/v1",wire_api="responses",requires_openai_auth=false,supports_websockets=false,request_max_retries=0,stream_max_retries=0}`,
    model_catalog_json: JSON.stringify(catalogPath),
    model_reasoning_effort: '"low"',
    "features.step_model_switching": "true",
    "features.reasoning_effort_override": "true",
    "features.remote_models": "false",
    "features.apps": "false",
    "features.plugins": "false",
    "features.hooks": "false",
    "features.code_mode_host": "false",
    "features.shell_snapshot": "false",
    "analytics.enabled": "false",
    "feedback.enabled": "false",
  };
  const args = Object.entries(settings).flatMap(([key, value]) => [
    "-c",
    `${key}=${value}`,
  ]);
  args.push("app-server", "--stdio");
  const env = {
    PATH: process.env.PATH,
    HOME: scratch,
    XDG_CONFIG_HOME: join(scratch, "config"),
    CODEX_HOME: home,
    OPENAI_API_KEY: "offline-fixture-only",
    CODEX_API_KEY: "offline-fixture-only",
  };
  if (bridge) env.CODEX_STEP_CONTROLLER_SOCKET = bridge.socketPath;

  stage = "initial resume";
  await connect(args, env);
  const original = await readItems();
  const originalMessageSha256 = messageFingerprint(original);
  const resumeParams = {
    threadId,
    modelProvider,
    cwd: scratch,
    approvalPolicy: "never",
    sandbox: "read-only",
    excludeTurns: true,
    config: {
      mcp_servers: {},
      "features.hooks": false,
      "features.plugins": false,
      "features.apps": false,
    },
  };
  if (mode === "stock") resumeParams.model = baseModel;
  const resumed = await rpc.call("thread/resume", { ...resumeParams,
    ...(resumeModelOverride ? { model: resumeModelOverride } : {}),
  }, 120000);
  if (
    resumed.thread.id !== threadId ||
    resumed.model !== (mode === "ares" ? alias : baseModel)
  )
    fail("Persisted thread resume returned an unexpected identity or model");
  const before = await readItems();

  if (messageFingerprint(before) !== originalMessageSha256)
    fail("Model selection changed existing conversation text");

  stage = "turn";
  let timer;
  const completion = new Promise((resolveDone, rejectDone) => {
    completed = resolveDone;
    turnFailure = rejectDone;
    timer = setTimeout(
      () => rejectDone(new Error("Offline turn timed out")),
      60000,
    );
  }).finally(() => clearTimeout(timer));
  completion.catch(() => {});
  await rpc.call(
    "turn/start",
    {
      threadId,
      effort: "low",
      input: [{ type: "text", text: prompt }],
    },
    120000,
  );
  const turn = await completion;
  if (
    turn.status !== "completed" ||
    providerRequests < 1 ||
    fixtureErrors.length
  )
    fail("Resumed turn did not complete through the offline provider");
  if (mode === "ares" && (bridge.completedCheckpoints < 1 || decisions < 1))
    fail("Resumed Ares turn had no applied native checkpoint");

  stage = "restart";
  completed = null;
  turnFailure = null;
  await stopRpc();
  // Do not mask failed persistence with a process-level model override either.
  const restartArgs = resumeModelOverride
    ? [...Object.entries(settings).filter(([key]) => key !== "model")
        .flatMap(([key, value]) => ["-c", `${key}=${value}`]), "app-server", "--stdio"]
    : args;
  await connect(restartArgs, env);
  const restartParams = { ...resumeParams };
  if (resumeModelOverride) {
    // Upstream treats even an unchanged explicit provider as a model override.
    // A bare resume must carry neither model nor modelProvider.
    delete restartParams.model;
    delete restartParams.modelProvider;
  }
  const reopened = await rpc.call("thread/resume", restartParams, 120000);
  if (reopened.thread.id !== threadId || reopened.model !== (mode === "ares" ? alias : baseModel))
    fail(`Restart identity/model mismatch: expected ${mode === "ares" ? alias : baseModel}, got ${reopened.model}`);
  const after = await readItems();
  if (after.length <= before.length)
    fail("Restart did not preserve newly appended items");
  const preservedMessageSha256 = messageFingerprint(after.slice(0, before.length));
  if (preservedMessageSha256 !== originalMessageSha256)
    fail("Restart changed the original conversation text prefix");
  const newItems = after.slice(before.length);
  if (
    !newItems.some(
      (item) =>
        item.type === "userMessage" && JSON.stringify(item).includes(prompt),
    )
  )
    fail("Restart did not preserve the synthetic user message");
  if (
    !newItems.some(
      (item) =>
        item.type === "agentMessage" && JSON.stringify(item).includes(answer),
    )
  )
    fail("Restart did not preserve the synthetic assistant message");

  let restartedCheckpoint = false;
  if (resumeModelOverride) {
    stage = "restarted adaptive turn";
    const checkpointsBefore = bridge.completedCheckpoints;
    const requestsBefore = providerRequests;
    let restartTimer;
    const restartCompletion = new Promise((resolveDone, rejectDone) => {
      completed = resolveDone;
      turnFailure = rejectDone;
      restartTimer = setTimeout(() => rejectDone(new Error("Restarted turn timed out")), 60000);
    }).finally(() => clearTimeout(restartTimer));
    restartCompletion.catch(() => {});
    await rpc.call("turn/start", {
      threadId, input: [{ type: "text", text: prompt }],
    }, 120000);
    const restartedTurn = await restartCompletion;
    if (restartedTurn.status !== "completed" || providerRequests <= requestsBefore ||
        bridge.completedCheckpoints <= checkpointsBefore || fixtureErrors.length)
      fail("Bare-resumed session did not apply an adaptive checkpoint");
    restartedCheckpoint = true;
  }

  writeFileSync(
    output,
    JSON.stringify(
      {
        passed: true,
        mode,
        threadId,
        historyMode: selected.historyMode,
        resumedModel: resumed.model,
        reopenedModel: reopened.model,
        providerModel: baseModel,
        explicitResumeOverride: resumeModelOverride ?? null,
        bareResumeAdaptiveCheckpoint: restartedCheckpoint,
        originalMessageSha256,
        preservedMessageSha256,
        turnStatus: turn.status,
        providerRequests,
        mockDecisions: decisions,
        appliedCheckpoints: bridge?.completedCheckpoints ?? 0,
        itemsBefore: before.length,
        itemsAfterRestart: after.length,
        persistedSyntheticTurn: true,
      },
      null,
      2,
    ) + "\n",
    { mode: 0o600 },
  );
} catch (error) {
  writeFileSync(
    output,
    JSON.stringify(
      { passed: false, mode, threadId, stage, errorType: error.name, auditReason: error.auditReason ?? (/timed out/i.test(error.message) ? error.message : null), errorCode: error.code ?? null },
      null,
      2,
    ) + "\n",
    { mode: 0o600 },
  );
  process.exitCode = 1;
} finally {
  try {
    await stopRpc();
  } catch {
    process.exitCode = 1;
  }
  if (bridge) await bridge.stop();
  if (server) server.stop(true);
  rmSync(scratch, { recursive: true, force: true });
  rmSync(socketDir, { recursive: true, force: true });
}
