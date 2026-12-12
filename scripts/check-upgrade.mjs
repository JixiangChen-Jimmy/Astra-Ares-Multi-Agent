#!/usr/bin/env node
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readUpstream } from "../src/upstream.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const buildFiles = [
  "codex-rs/Cargo.toml",
  "codex-rs/Cargo.lock",
  "codex-rs/rust-toolchain.toml",
];

function runGit(args, cwd) {
  return spawnSync("git", args, { cwd, encoding: "utf8" });
}

function patchFiles(patch) {
  return [
    ...new Set(
      [...patch.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)].map(
        (match) => match[2],
      ),
    ),
  ].sort();
}

function baselineBytes(source, pinnedCommit, file, candidate) {
  if (source) {
    const path = join(source, file);
    return existsSync(path) ? readFileSync(path) : null;
  }
  const shown = spawnSync("git", ["show", `${pinnedCommit}:${file}`], {
    cwd: candidate,
    encoding: null,
  });
  return shown.status === 0 ? shown.stdout : null;
}

export function checkUpgradeCandidate({
  source,
  baseSource,
  patch = join(root, "patches/native-checkpoint.patch"),
  metadata = readUpstream(),
}) {
  const candidate = resolve(source);
  if (!statSync(candidate).isDirectory())
    throw new Error("Candidate source must be a directory");
  if (baseSource && !statSync(baseSource).isDirectory())
    throw new Error("Baseline source must be a directory");
  const contents = readFileSync(patch);
  const checksum = createHash("sha256").update(contents).digest("hex");
  if (checksum !== metadata.patchSha256)
    throw new Error("Codex patch checksum mismatch");
  const files = [
    ...new Set([...patchFiles(contents.toString("utf8")), ...buildFiles]),
  ].sort();
  const applied = runGit(["apply", "--check", "--verbose", patch], candidate);
  if (applied.error) throw applied.error;

  const pinnedAvailable =
    baseSource ||
    runGit(["cat-file", "-e", `${metadata.commit}^{commit}`], candidate)
      .status === 0;
  const changedRelevantFiles = [];
  const unchangedRelevantFiles = [];
  const unavailableRelevantFiles = [];
  for (const file of files) {
    const currentPath = join(candidate, file);
    const current = existsSync(currentPath) ? readFileSync(currentPath) : null;
    const baseline = pinnedAvailable
      ? baselineBytes(baseSource, metadata.commit, file, candidate)
      : null;
    if (!pinnedAvailable || (!baseline && !current))
      unavailableRelevantFiles.push(file);
    else if (baseline && current && baseline.equals(current))
      unchangedRelevantFiles.push(file);
    else changedRelevantFiles.push(file);
  }
  return {
    candidate,
    pinnedCommit: metadata.commit,
    patchApplicable: applied.status === 0,
    patchCheck: `${applied.stdout ?? ""}${applied.stderr ?? ""}`.trim(),
    comparison: baseSource
      ? `directory: ${resolve(baseSource)}`
      : pinnedAvailable
        ? "pinned Git commit"
        : "unavailable; supply --base-source",
    changedRelevantFiles,
    unchangedRelevantFiles,
    unavailableRelevantFiles,
  };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    let source;
    let baseSource;
    for (let index = 2; index < process.argv.length; index += 2) {
      const name = process.argv[index];
      const value = process.argv[index + 1];
      if (!value || value.startsWith("--"))
        throw new Error(
          "Usage: node scripts/check-upgrade.mjs --source DIR [--base-source DIR]",
        );
      if (name === "--source") source = value;
      else if (name === "--base-source") baseSource = value;
      else throw new Error(`Unknown option: ${name}`);
    }
    if (!source)
      throw new Error(
        "Usage: node scripts/check-upgrade.mjs --source DIR [--base-source DIR]",
      );
    const result = checkUpgradeCandidate({ source, baseSource });
    console.log(JSON.stringify(result, null, 2));
    if (!result.patchApplicable) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
