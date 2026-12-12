# Native build and release archive

`node bin/ares.mjs setup` builds the Codex version pinned in `patches/upstream.json`. The builder checks the patch and source archive SHA-256 values before applying the patch. It checks that the metadata's `rustToolchain` matches the verified source's `codex-rs/rust-toolchain.toml`; Cargo uses that pin and `--locked` dependencies. The code-mode helper comes from the pinned upstream release archive and is checksum checked. On Linux, the CLI build is GNU/glibc; the official helper archive is labeled musl. Those are separate executables.

Install Node.js 22+, rustup with the pinned source's toolchain, Git, curl, tar, a C/C++ compiler, CMake, and pkg-config. Linux needs the OpenSSL 3 runtime and development package. For example, on Ubuntu or Debian, the native packages include `build-essential cmake pkg-config libssl-dev`. On macOS, install Xcode Command Line Tools. The builder checks the tools before downloading and checks the Rust toolchain after verifying and extracting the source. Native builds need substantial disk space and time; an accepted Linux binary archive avoids compilation on a matching host. The pinned `codex-cli` target uses the official separate code-mode helper; a full-workspace build additionally compiles code-mode host and its V8 sandbox dependency.

To create the shareable Linux archive from the accepted local binaries, run from this repository after final tests:

```sh
node scripts/package-release.mjs \
  --codex /absolute/path/to/verified/codex \
  --helper /absolute/path/to/verified/codex-code-mode-host \
  --receipt /absolute/path/to/build-receipt.json \
  --output /outside/the/repo/astra-ares-multi-agent-0.7.0-linux-x86_64-gnu.tar.gz
```

The command checks the build receipt's pin, target, and hashes against the current metadata and actual binaries; it also verifies the patched CLI. Without `--receipt`, it looks for `build-receipt.json` beside the binaries' `bin` directory. `readelf` is required to record the actual CLI's glibc floor and linked libraries. A receipt records build identity, not acceptance: run the native checks and inspect the upgrade evidence before packaging. The command writes an archive, a `.sha256` sidecar, and an internal `release-manifest.json` with hashes of every file. The archive includes runtime JavaScript, routing scripts, profiles, metadata, and MIT/Apache notices. It excludes local credentials, sessions, test logs, caches, and build trees. Keep release artifacts outside the source repository.

A new archive needs its own build, helper verification, native fixture checks, and platform compatibility assessment; changing the filename is insufficient. The release manifest records the actual Linux binary's glibc floor and linked libraries.

The supplied native executable is the unchanged, locally verified build. Compiler diagnostic strings may retain source build paths; no runtime profile, credentials or chat transcripts are packaged. Rebuilding with compiler path remapping is appropriate if your distribution policy requires removing all build-path metadata.
