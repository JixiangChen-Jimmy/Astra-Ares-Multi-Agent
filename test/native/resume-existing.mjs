// Offline compatibility audit on a disposable snapshot from snapshot-profile.py.
// No turn/start and no production credentials are used.
import { readFileSync, writeFileSync, mkdirSync, createWriteStream } from "node:fs";
import { resolve, join } from "node:path";
import { createHash } from "node:crypto";
import { CodexRpc } from "./rpc.mjs";

const [binary, profile, catalog, output, baseline] = process.argv.slice(2);
const modelProvider = process.env.AUDIT_MODEL_PROVIDER ?? "fixture";
if (!/^[A-Za-z0-9_-]+$/.test(modelProvider))
  throw new Error("AUDIT_MODEL_PROVIDER must be a simple provider ID");
if (!output)
  throw new Error(
    "Usage: node resume-existing.mjs BINARY SNAPSHOT CATALOG OUTPUT [BASELINE]",
  );
const home = resolve(profile);
const manifest = JSON.parse(
  readFileSync(join(home, "audit-snapshot.json"), "utf8"),
);
if (!manifest.auditOnly || resolve(manifest.source) === home)
  throw new Error("A disposable audit snapshot is required");
if (!Array.isArray(manifest.threads) || manifest.threads.length === 0) {
  writeFileSync(
    output,
    JSON.stringify({
      passed: false,
      error: "No primary threads selected",
      results: [],
    }),
  );
  throw new Error("No primary threads selected");
}
const cwd = join(home, "audit-workspace");
mkdirSync(cwd, { recursive: true });
const provider = {
  name: "Offline fixture",
  base_url: "http://127.0.0.1:1/v1",
  wire_api: "responses",
  requires_openai_auth: false,
  supports_websockets: false,
  request_max_retries: 0,
  stream_max_retries: 0,
};
const settings = {
  model: "gpt-6-astra",
  model_provider: modelProvider,
  [`model_providers.${modelProvider}`]: provider,
  model_catalog_json: resolve(catalog),
  "features.remote_models": false,
  "features.apps": false,
  "features.plugins": false,
  "features.hooks": false,
  "analytics.enabled": false,
  "feedback.enabled": false,
};
const toml = (value) =>
  typeof value === "object"
    ? "{" +
      Object.entries(value)
        .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
        .join(",") +
      "}"
    : JSON.stringify(value);
const args = Object.entries(settings).flatMap(([key, value]) => [
  "-c",
  `${key}=${toml(value)}`,
]);
args.push("app-server", "--stdio");
const env = {
  PATH: process.env.PATH,
  HOME: home,
  XDG_CONFIG_HOME: join(home, "config"),
  CODEX_HOME: home,
  OPENAI_API_KEY: "fixture-only",
  CODEX_API_KEY: "fixture-only",
};
for (const key of [
  "CODEX_STEP_CONTROLLER_SOCKET",
  "CODEX_TASK_ROUTER_SOCKET",
  "TYPESAFE_API_KEY",
  "AI_GATEWAY_API_KEY",
])
  delete env[key];
const stderr = createWriteStream(`${output}.stderr.log`, { mode: 0o600 });
const rpc = new CodexRpc(resolve(binary), args, env, stderr);
rpc.on("fault", () => {});
const previous = baseline ? JSON.parse(readFileSync(baseline, "utf8")) : null;
const results = [];
async function fingerprint(id, legacy = false) {
  const digest = createHash("sha256");
  const allItems = createHash("sha256");
  let count = 0,
    messages = 0,
    cursor;
  const record = (item) => {
    count++;
    // Ignore presentation/lifecycle fields that can change when a running turn
    // is recovered. Preserve tool arguments, outputs and other semantic fields.
    const canonical = (value) =>
      Array.isArray(value)
        ? value.map(canonical)
        : value && typeof value === "object"
          ? Object.fromEntries(
              Object.keys(value)
                .sort()
                .map((key) => [key, canonical(value[key])]),
            )
          : value;
    const semantic = Object.fromEntries(
      Object.entries(item).filter(
        ([key]) =>
          ![
            "id",
            "status",
            "startedAtMs",
            "completedAtMs",
            "durationMs",
          ].includes(key),
      ),
    );
    // 0.164 adds these optional fields as null on older activity records;
    // 0.160 omitted them. Keep any actual model/effort value in the digest.
    if (semantic.type === "subAgentActivity") {
      for (const key of ["model", "reasoningEffort"])
        if (semantic[key] === null) delete semantic[key];
    }
    // 0.172 serializes these newly added optional fields as null for older
    // history. Only normalize absent information; retain actual moderation or
    // MCP registration scope values in the semantic digest.
    if (semantic.type === "agentMessage" && semantic.moderation === null)
      delete semantic.moderation;
    if (semantic.type === "mcpToolCall" && semantic.environmentId === null)
      delete semantic.environmentId;
    allItems.update(JSON.stringify(canonical(semantic)) + "\n");
    if (item.type === "userMessage" || item.type === "agentMessage") {
      digest.update(
        JSON.stringify({
          type: item.type,
          text: item.text,
          content: item.content,
        }) + "\n",
      );
      messages++;
    }
  };
  if (legacy) {
    const result = await rpc.call(
      "thread/read",
      { threadId: id, includeTurns: true },
      120000,
    );
    for (const turn of result.thread.turns)
      for (const item of turn.items) record(item);
    return {
      items: count,
      messages,
      sha256: digest.digest("hex"),
      itemSha256: allItems.digest("hex"),
    };
  }
  do {
    const page = await rpc.call(
      "thread/items/list",
      { threadId: id, limit: 100, cursor, sortDirection: "asc" },
      120000,
    );
    for (const entry of page.data) {
      record(entry.item);
    }
    cursor = page.nextCursor;
  } while (cursor);
  return {
    items: count,
    messages,
    sha256: digest.digest("hex"),
    itemSha256: allItems.digest("hex"),
  };
}
try {
  await rpc.call("initialize", {
    clientInfo: { name: "offline-resume-audit", version: "1" },
    capabilities: { experimentalApi: true },
  }, 300000);
  rpc.send({ method: "initialized", params: {} });
  for (const thread of manifest.threads) {
    const result = { id: thread.id, historyMode: thread.historyMode };
    try {
      result.before = await fingerprint(
        thread.id,
        thread.historyMode === "legacy",
      );
      const resumed = await rpc.call(
        "thread/resume",
        {
          threadId: thread.id,
          model: thread.model,
          modelProvider,
          cwd,
          excludeTurns: true,
          config: {
            mcp_servers: {},
            "features.hooks": false,
            "features.plugins": false,
            "features.apps": false,
          },
        },
        120000,
      );
      result.model = resumed.model;
      result.after = await fingerprint(
        thread.id,
        thread.historyMode === "legacy",
      );
      result.passed =
        resumed.thread.id === thread.id &&
        JSON.stringify(result.before) === JSON.stringify(result.after);
      if (previous) {
        const old = previous.results.find((x) => x.id === thread.id);
        result.matchesBaseline =
          !!old?.passed &&
          JSON.stringify(old.before) === JSON.stringify(result.before);
        result.passed &&= result.matchesBaseline;
      }
    } catch (error) {
      result.error = error.message;
      result.passed = false;
    }
    results.push(result);
    process.stderr.write(
      `${thread.id} ${result.passed ? "PASS" : "FAIL: " + result.error}\n`,
    );
    writeFileSync(
      output,
      JSON.stringify(
        {
          binary: resolve(binary),
          profile: home,
          passed:
            results.length === manifest.threads.length &&
            results.every((x) => x.passed),
          results,
        },
        null,
        2,
      ),
    );
  }
} finally {
  rpc.stop();
  stderr.end();
}
if (!results.every((x) => x.passed)) process.exitCode = 1;
