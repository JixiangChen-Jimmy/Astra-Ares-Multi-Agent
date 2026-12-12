import assert from "node:assert/strict";
import {
  createWriteStream,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Bridge } from "../../src/bridge.mjs";
import { TaskRouter } from "../../src/task-router.mjs";
import { CodexRpc } from "./rpc.mjs";

const binary = resolve(process.argv[2]);
const evidence = resolve(process.argv[3]);
const v2 = process.argv[4] === "v2";
mkdirSync(evidence, { recursive: true });
const scratch = mkdtempSync(join(tmpdir(), "ares-child-fast-"));
const home = join(scratch, "home");
mkdirSync(home);
const base = JSON.parse(
  readFileSync(new URL("../fixtures/models.json", import.meta.url), "utf8"),
).models[0];
const models = ["gpt-6.3-astra", "gpt-6.2-sol", "fixture-no-fast"].map((slug) => ({
  ...structuredClone(base),
  slug,
  display_name: slug,
  service_tiers:
    slug === "gpt-6.2-sol"
      ? [{ id: "priority", name: "Fast", description: "Fixture fast tier" }]
      : [],
  supported_reasoning_levels: ["low", "medium", "high", "max"].map(
    (effort) => ({ effort, description: effort }),
  ),
}));
const catalog = join(scratch, "models.json");
writeFileSync(catalog, JSON.stringify({ models }));
writeFileSync(
  join(home, "config.toml"),
  '[agents.simple_worker]\ndescription = "Fixture worker"\n',
);

const requests = [];
const failures = [];
const notifications = [];
const settingsNotifications = [];
const scenarios = new Map();
const decisions = [];
// Only this native capability case bypasses production model selection. The
// synthetic model explicitly advertises no fast tier; all normal cases use
// the production deterministic Sol 6.2 router and its acknowledgement checks.
class CapabilityFixtureRouter extends TaskRouter {
  async handle(message, signal) {
    if (message.type === "route" && message.task.description.includes("unsupported")) {
      const decision = {
        model: "fixture-no-fast", effort: "medium", role: "simple_worker",
        source: "fixture", reason: "unsupported_service_tier",
      };
      this.pending.set(message.routeId, {
        ...decision, parentThreadId: message.parentThreadId,
        expiresAt: this.now() + this.pendingTtlMs,
      });
      this.record({ type: "task_route_decision", routeId: message.routeId,
        parentThreadId: message.parentThreadId, ...decision });
      return { protocol: 1, type: "route_decision", routeId: message.routeId, ...decision };
    }
    return super.handle(message, signal);
  }
}
const router = new CapabilityFixtureRouter({
  socketPath: join(scratch, "route.sock"),
  record: (record) => decisions.push(record),
});
const bridge = new Bridge({
  socketPath: join(scratch, "step.sock"),
  record: () => {},
  jev: {
    decide: async () => ({
      effort: "medium",
      leaseSteps: 10,
      jevMs: 0,
      cost: "0",
    }),
  },
});
const sse = (item) =>
  [
    {
      type: "response.created",
      response: { id: `response-${requests.length}` },
    },
    { type: "response.output_item.done", item },
    {
      type: "response.completed",
      response: {
        id: `response-${requests.length}`,
        usage: {
          input_tokens: 100,
          output_tokens: 10,
          total_tokens: 110,
          input_tokens_details: { cached_tokens: 0 },
          output_tokens_details: { reasoning_tokens: 0 },
        },
      },
    },
  ]
    .map((event) => `data: ${JSON.stringify(event)}\n\n`)
    .join("");
const provider = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    if (request.method !== "POST") return new Response(null, { status: 426 });
    try {
      let bytes = Buffer.from(await request.arrayBuffer());
      if (request.headers.get("content-encoding") === "zstd")
        bytes = Bun.zstdDecompressSync(bytes);
      const body = JSON.parse(bytes);
      const threadId = request.headers.get("thread-id");
      const route = decisions.find(
        (record) =>
          record.type === "task_route_applied" &&
          record.childThreadId === threadId,
      );
      const scenario =
        scenarios.get(threadId) ?? scenarios.get(route?.parentThreadId);
      assert(scenario, `unknown provider thread ${threadId}`);
      const child = body.model !== "gpt-6.3-astra";
      if (child) assert(route, "child requested inference before routed ack");
      requests.push({
        scenario: scenario.name,
        model: body.model,
        threadId,
        child,
        serviceTier: body.service_tier ?? null,
      });
      const item =
        !child && !scenario.spawned
          ? (() => {
              scenario.spawned = true;
              return {
                type: "function_call",
                call_id: `spawn-${requests.length}`,
                namespace: v2 ? "routed_agents" : "multi_agent_v1",
                name: "spawn_routed_agent",
                arguments: JSON.stringify({
                  message: `Fixture ${scenario.name} child`,
                  ...(v2
                    ? {
                        task_name: nameForTool(scenario.name),
                        fork_turns: "none",
                      }
                    : { fork_context: false }),
                  task_route: {
                    kind: "simple_code",
                    description: scenario.unsupported
                      ? "unsupported child model"
                      : "supported child model",
                    failure_count: 0,
                    uncertainty: "low",
                    scope: "local",
                    effects_known: true,
                    data_class: "synthetic",
                  },
                }),
              };
            })()
          : {
              type: "message",
              id: `final-${requests.length}`,
              role: "assistant",
              content: [{ type: "output_text", text: "READY" }],
            };
      return new Response(sse(item), {
        headers: { "content-type": "text/event-stream" },
      });
    } catch (error) {
      failures.push(error.message);
      return new Response("Fixture failed", { status: 500 });
    }
  },
});

const settings = {
  model: "gpt-6.3-astra",
  model_provider: "fixture",
  "agents.enabled": true,
  "model_providers.fixture": {
    name: "OpenAI",
    base_url: `http://127.0.0.1:${provider.port}/v1`,
    wire_api: "responses",
    requires_openai_auth: false,
    supports_websockets: false,
    request_max_retries: 0,
    stream_max_retries: 0,
  },
  model_catalog_json: catalog,
  "features.collab": true,
  "features.multi_agent_v2": v2,
  "features.fast_mode": true,
  "features.step_model_switching": true,
  "features.reasoning_effort_override": true,
  "features.hooks": false,
  "features.apps": false,
  "features.plugins": false,
  "features.code_mode_host": false,
  "features.remote_models": false,
  "features.shell_snapshot": false,
  "analytics.enabled": false,
  "feedback.enabled": false,
};
const toml = (value) =>
  typeof value === "object"
    ? `{${Object.entries(value)
        .map(([key, item]) => `${key}=${JSON.stringify(item)}`)
        .join(",")}}`
    : JSON.stringify(value);
const nameForTool = (name) => name.replaceAll("-", "_");
const stderr = createWriteStream(join(evidence, "stderr.log"));
let rpc;
let threadId;
const run = async (name, unsupported = false) => {
  const scenario = { name, unsupported, spawned: false };
  scenarios.set(threadId, scenario);
  const previous = requests.length;
  let complete;
  const finished = new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${name}: turn timeout`)),
      40_000,
    );
    complete = (turn) => {
      clearTimeout(timer);
      resolve(turn);
    };
  });
  const onMessage = (message) => {
    if (
      message.method === "turn/completed" &&
      message.params.threadId === threadId
    )
      complete(message.params.turn);
  };
  rpc.on("message", onMessage);
  try {
    await rpc.call("turn/start", {
      threadId,
      input: [{ type: "text", text: `Run ${name}` }],
    });
    const turn = await finished;
    assert.equal(
      turn.status,
      "completed",
      `${name}: ${JSON.stringify(turn.error)}`,
    );
    const deadline = Date.now() + 10_000;
    while (!requests.slice(previous).some((entry) => entry.child)) {
      if (Date.now() >= deadline)
        throw new Error(`${name}: child request missing`);
      await Bun.sleep(20);
    }
    const pair = requests.slice(previous);
    assert(
      pair.some((entry) => !entry.child),
      `${name}: root request missing`,
    );
    return pair;
  } finally {
    rpc.off("message", onMessage);
  }
};
const start = async (childPolicy) => {
  const config = { ...settings };
  if (childPolicy !== undefined)
    config["agents.default_subagent_service_tier"] = childPolicy;
  const args = Object.entries(config).flatMap(([key, value]) => [
    "-c",
    `${key}=${toml(value)}`,
  ]);
  args.push("app-server", "--stdio");
  rpc = new CodexRpc(
    binary,
    args,
    {
      ...process.env,
      CODEX_HOME: home,
      CODEX_TASK_ROUTER_SOCKET: router.socketPath,
      CODEX_STEP_CONTROLLER_SOCKET: bridge.socketPath,
      OPENAI_API_KEY: "fixture-only",
      CODEX_API_KEY: "fixture-only",
    },
    stderr,
  );
  rpc.on("fault", (error) => failures.push(error.message));
  rpc.on("message", (message) => {
    if (
      message.method?.includes("agent") ||
      message.method === "turn/completed"
    )
      notifications.push({ method: message.method, params: message.params });
    if (message.method === "thread/settings/updated")
      settingsNotifications.push({
        threadId: message.params.threadId,
        policy:
          message.params.threadSettings?.defaultSubagentServiceTier ?? null,
      });
  });
  await rpc.call("initialize", {
    clientInfo: { name: "native-child-fast-fixture", version: "1" },
    capabilities: { experimentalApi: true },
  });
  rpc.send({ method: "initialized", params: {} });
};
const stop = async () => {
  const process = rpc;
  await new Promise((resolve) => {
    process.once("exit", resolve);
    process.stop();
  });
};
const assertTiers = (name, pair, expectedChild) => {
  const root = pair.find((entry) => !entry.child);
  const child = pair.find((entry) => entry.child);
  assert.equal(root.serviceTier, null, `${name}: root tier changed`);
  assert.equal(child.serviceTier, expectedChild, `${name}: child tier`);
  assert.equal(
    child.model,
    name.includes("unsupported") ? "fixture-no-fast" : "gpt-6.2-sol",
  );
};
const expectSettings = async (since, expected) => {
  const deadline = Date.now() + 5_000;
  while (
    !settingsNotifications
      .slice(since)
      .some((entry) => entry.threadId === threadId && entry.policy === expected)
  ) {
    if (Date.now() >= deadline)
      throw new Error(`settings notification missing policy ${expected}`);
    await Bun.sleep(20);
  }
};

try {
  await router.start();
  await bridge.start();
  await start("priority");
  threadId = (
    await rpc.call("thread/start", {
      model: "gpt-6.3-astra",
      cwd: scratch,
      approvalPolicy: "never",
      sandbox: "read-only",
    })
  ).thread.id;
  assertTiers(
    "configured-priority",
    await run("configured-priority"),
    "priority",
  );
  let settingsIndex = settingsNotifications.length;
  await rpc.call("thread/settings/update", {
    threadId,
    defaultSubagentServiceTier: "default",
  });
  await expectSettings(settingsIndex, "default");
  assertTiers("live-default", await run("live-default"), null);
  settingsIndex = settingsNotifications.length;
  await rpc.call("thread/settings/update", {
    threadId,
    defaultSubagentServiceTier: null,
  });
  await expectSettings(settingsIndex, null);
  assertTiers("live-inherit", await run("live-inherit"), null);
  await stop();

  await start();
  let resumed = await rpc.call("thread/resume", {
    threadId,
    cwd: scratch,
    excludeTurns: true,
  });
  assert.equal(resumed.defaultSubagentServiceTier ?? null, null);
  assertTiers("resumed-inherit", await run("resumed-inherit"), null);
  settingsIndex = settingsNotifications.length;
  await rpc.call("thread/settings/update", {
    threadId,
    defaultSubagentServiceTier: "priority",
  });
  await expectSettings(settingsIndex, "priority");
  assertTiers("unsupported-child", await run("unsupported-child", true), null);
  await stop();

  await start();
  resumed = await rpc.call("thread/resume", {
    threadId,
    cwd: scratch,
    excludeTurns: true,
  });
  assert.equal(resumed.defaultSubagentServiceTier, "priority");
  assertTiers("resumed-priority", await run("resumed-priority"), "priority");
  await stop();

  await start("default");
  resumed = await rpc.call("thread/resume", {
    threadId,
    cwd: scratch,
    excludeTurns: true,
  });
  assert.equal(resumed.defaultSubagentServiceTier, "default");
  assertTiers("explicit-off", await run("explicit-off"), null);
  await stop();

  await start("inherit");
  resumed = await rpc.call("thread/resume", {
    threadId,
    cwd: scratch,
    excludeTurns: true,
  });
  assert.equal(resumed.defaultSubagentServiceTier ?? null, null);
  assertTiers("explicit-inherit", await run("explicit-inherit"), null);
  await stop();

  assert.deepEqual(failures, []);
  const result = {
    passed: true,
    version: v2 ? "v2" : "v1",
    threadId,
    requests,
    settingsNotifications,
    applied: decisions.filter((r) => r.type === "task_route_applied"),
  };
  writeFileSync(join(evidence, "result.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  writeFileSync(
    join(evidence, "diagnostic.json"),
    JSON.stringify(
      {
        error: error.message,
        requests,
        failures,
        decisions,
        notifications,
        settingsNotifications,
      },
      null,
      2,
    ),
  );
  throw error;
} finally {
  if (rpc && !rpc.closedError) rpc.stop();
  await router.stop();
  await bridge.stop();
  provider.stop(true);
  stderr.end();
  rmSync(scratch, { recursive: true, force: true });
}
