import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertPinnedToolchain,
  nativeBuildEnv,
  nativeTargets,
  sourceRustToolchain,
} from "../scripts/build-codex.mjs";
import {
  linuxRuntimeRequirements,
  releaseFiles,
  validateReleaseBinaries,
} from "../scripts/package-release.mjs";
import { checkUpgradeCandidate } from "../scripts/check-upgrade.mjs";
import { readUpstream } from "../src/upstream.mjs";

const digest = (value) => createHash("sha256").update(value).digest("hex");

test("macOS builds preserve proc-macro symbols even with inherited stripping enabled", () => {
  const inherited = {
    PATH: "/example/bin",
    RUSTUP_TOOLCHAIN: "1.95.0",
    CARGO_INCREMENTAL: "1",
    CARGO_PROFILE_DEV_SMALL_STRIP: "symbols",
  };
  const build = nativeBuildEnv(inherited, "darwin");
  assert.equal(build.CARGO_PROFILE_DEV_SMALL_STRIP, "none");
  assert.equal(build.CARGO_INCREMENTAL, "0");
  assert.equal(build.PATH, inherited.PATH);
  assert.equal(build.RUSTUP_TOOLCHAIN, inherited.RUSTUP_TOOLCHAIN);
  assert.equal(inherited.CARGO_PROFILE_DEV_SMALL_STRIP, "symbols");
  assert.equal(inherited.CARGO_INCREMENTAL, "1");
});

test("Linux retains its existing Cargo profile and explicit strip setting", () => {
  assert.deepEqual(nativeBuildEnv({ PATH: "/example/bin" }, "linux"), {
    PATH: "/example/bin",
    CARGO_INCREMENTAL: "0",
  });
  assert.equal(
    nativeBuildEnv({ CARGO_PROFILE_DEV_SMALL_STRIP: "debuginfo" }, "linux")
      .CARGO_PROFILE_DEV_SMALL_STRIP,
    "debuginfo",
  );
});

test("Linux build target and official companion target are distinguished", () => {
  assert.deepEqual(nativeTargets("linux", "x64"), {
    build: "x86_64-unknown-linux-gnu",
    helper: "x86_64-unknown-linux-musl",
  });
  assert.deepEqual(nativeTargets("darwin", "arm64"), {
    build: "aarch64-apple-darwin",
    helper: "aarch64-apple-darwin",
  });
  assert.throws(
    () => nativeTargets("win32", "x64"),
    /Unsupported native build target/,
  );
});

test(
  "Linux release requirements come from the packaged ELF",
  { skip: process.platform !== "linux" },
  () => {
    const requirements = linuxRuntimeRequirements(process.execPath);
    assert.ok(requirements.some((item) => /^glibc >= \d+\.\d+$/.test(item)));
    assert.ok(requirements.every((item) => !item.includes("libc.so.6")));
  },
);

test("release source list contains runtime, profiles and attribution without private state", () => {
  const files = releaseFiles();
  for (const required of [
    "bin/ares.mjs",
    "src/launch.mjs",
    "routing/select_model.py",
    "profiles/ROOT_POLICY.md",
    "README.zh-CN.md",
    "patches/LICENSE.codex",
    "patches/NOTICE.codex",
    "scripts/check-upgrade.mjs",
    "src/upstream.mjs",
    "docs/upgrading.md",
  ])
    assert.ok(files.includes(required), required);
  assert.ok(
    files.every(
      (file) => !file.startsWith("work/") && !file.includes("auth.json"),
    ),
  );
});

test("build preflight reads the verified source's Rust pin", () => {
  const directory = mkdtempSync(join(tmpdir(), "ares-toolchain-"));
  try {
    mkdirSync(join(directory, "codex-rs"));
    const file = join(directory, "codex-rs/rust-toolchain.toml");
    writeFileSync(
      file,
      '[toolchain]\nchannel = "1.96.0"\nprofile = "minimal"\n',
    );
    assert.equal(sourceRustToolchain(directory), "1.96.0");
    assert.equal(
      assertPinnedToolchain(directory, { rustToolchain: "1.96.0" }),
      "1.96.0",
    );
    assert.throws(
      () => assertPinnedToolchain(directory, { rustToolchain: "1.95.0" }),
      /Verified source requires Rust/,
    );
    writeFileSync(file, '[toolchain]\nchannel = "nightly"\n');
    assert.throws(() => sourceRustToolchain(directory), /Cannot read pinned/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("upgrade check verifies patch applicability and compares relevant source", () => {
  const directory = mkdtempSync(join(tmpdir(), "ares-upgrade-"));
  const baseline = join(directory, "baseline");
  const candidate = join(directory, "candidate");
  const file = "codex-rs/core/src/example.rs";
  const patch = join(directory, "checkpoint.patch");
  const contents = [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    "@@ -1 +1 @@",
    "-before",
    "+after",
    "",
  ].join("\n");
  try {
    for (const source of [baseline, candidate]) {
      mkdirSync(join(source, "codex-rs/core/src"), { recursive: true });
      writeFileSync(join(source, file), "before\n");
    }
    writeFileSync(patch, contents);
    const metadata = { commit: "0".repeat(40), patchSha256: digest(contents) };
    const first = checkUpgradeCandidate({
      source: candidate,
      baseSource: baseline,
      patch,
      metadata,
    });
    assert.equal(first.patchApplicable, true, first.patchCheck);
    assert.ok(first.unchangedRelevantFiles.includes(file));
    writeFileSync(join(candidate, file), "different\n");
    const second = checkUpgradeCandidate({
      source: candidate,
      baseSource: baseline,
      patch,
      metadata,
    });
    assert.equal(second.patchApplicable, false);
    assert.ok(second.changedRelevantFiles.includes(file));
    assert.equal(readFileSync(join(candidate, file), "utf8"), "different\n");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("release validation requires a current receipt and both unchanged binaries", () => {
  const directory = mkdtempSync(join(tmpdir(), "ares-release-"));
  const bin = join(directory, "bin");
  const codex = join(bin, "codex");
  const helper = join(bin, "codex-code-mode-host");
  const pin = readUpstream();
  try {
    mkdirSync(bin);
    writeFileSync(
      codex,
      [
        "#!/bin/sh",
        `# CODEX_STEP_CONTROLLER_CONTEXT_V${pin.contextProtocol} CODEX_TASK_ROUTER_SOCKET`,
        "# Jev requires its bridge Astra 6.3 Ares Sol 6.2 Ares default_subagent_service_tier",
        `printf 'codex-cli ${pin.version}\\n'`,
        "",
      ].join("\n"),
    );
    chmodSync(codex, 0o755);
    writeFileSync(helper, "synthetic helper");
    const record = {
      commit: pin.commit,
      version: pin.version,
      patchSha256: pin.patchSha256,
      target: "x86_64-unknown-linux-gnu",
      helperTarget: "x86_64-unknown-linux-musl",
      rustToolchain: pin.rustToolchain,
      binaries: {
        codex: digest(readFileSync(codex)),
        "codex-code-mode-host": digest(readFileSync(helper)),
      },
    };
    const receipt = join(directory, "build-receipt.json");
    writeFileSync(receipt, JSON.stringify(record));
    const metadata = {
      ...pin,
      helpers: {
        [record.helperTarget]: {
          binarySha256: record.binaries["codex-code-mode-host"],
        },
      },
    };
    assert.equal(
      validateReleaseBinaries({ codex, helper, receipt }, metadata).commit,
      pin.commit,
    );
    writeFileSync(helper, "modified helper");
    assert.throws(
      () => validateReleaseBinaries({ codex, helper, receipt }, metadata),
      /Companion checksum/,
    );
    writeFileSync(helper, "synthetic helper");
    writeFileSync(
      receipt,
      JSON.stringify({ ...record, commit: "f".repeat(40) }),
    );
    assert.throws(
      () => validateReleaseBinaries({ codex, helper, receipt }, metadata),
      /Build receipt does not match/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
