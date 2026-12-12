import { readFileSync } from "node:fs";

export function readUpstream(
  file = new URL("../patches/upstream.json", import.meta.url),
) {
  const metadata = JSON.parse(readFileSync(file, "utf8"));
  if (!/^\d+\.\d+\.\d+$/.test(metadata.version))
    throw new Error("Pinned Codex version is missing or invalid");
  if (!/^[0-9a-f]{40}$/.test(metadata.commit))
    throw new Error("Pinned Codex commit is missing or invalid");
  if (!/^[0-9a-f]{64}$/.test(metadata.patchSha256))
    throw new Error("Pinned Codex patch checksum is missing or invalid");
  if (!/^\d+\.\d+\.\d+$/.test(metadata.rustToolchain))
    throw new Error("Pinned Codex Rust toolchain is missing or invalid");
  if (
    !Number.isSafeInteger(metadata.contextProtocol) ||
    metadata.contextProtocol < 1
  )
    throw new Error("Pinned Codex context protocol is missing or invalid");
  return metadata;
}
