# Upgrading pinned Codex

`patches/upstream.json` is the source of truth for the Codex version, commit, source archive, patch, and helper release. A change to that pin does not activate a new runtime. The launcher accepts only the pinned version and native checkpoint markers, and a release archive requires a matching local build receipt.

Start with a candidate upstream source directory. This check reads the candidate and current patch but does not modify either:

```sh
node scripts/check-upgrade.mjs --source /absolute/path/to/candidate-codex
```

The check runs `git apply --check` and reports files touched by the patch plus Cargo and Rust toolchain files. If the candidate Git repository contains the currently pinned commit, it compares those files against that commit. For extracted archives, supply the pristine, unpatched source tree of the currently pinned release with `--base-source /absolute/path/to/current-codex`; without a baseline the report explicitly marks comparison unavailable. A passing patch check only means that the existing patch applies. Review each changed relevant file for semantic changes, and port the patch when needed.

Stage the upgraded source pin, checked patch, and matching helper archive hashes together. Build into an isolated `ARES_HOME`, preserving the current binary, config, and `codex-home`. The builder writes `build-receipt.json` only after installing both binaries. A receipt alone does not establish correct routing or resume behavior.

Compile the focused Rust test targets during the port, before freezing the patch hash and packaging. An upstream change can leave the production CLI compiling while old test operation names or new fixture lifetimes fail. Keep a successful-spawn positive control beside failed/cancelled pre-start checks; wait for the child to terminate before asserting that no initial input reached its history. Record any test-only environment adjustment, such as a larger `RUST_MIN_STACK`, rather than hiding failed attempts.

Before switching the regular profile, run the keyless tests (`npm test` and the Python selector tests), then the native fixtures against the staged binary. Verify both adaptive and multi-agent modes, including routed child startup and bridge checkpoints. Test `resume --last` against a copy of an existing session home and confirm that the resumed thread can complete a turn; keep the original session home intact. Record the exact pin, binary hashes, results, and any failures. Paid provider probes are a separate, explicit gate when the upgrade requires them.

Activate by pointing the chosen configuration to the staged binary only after those checks pass. Keep the previous binary and profile snapshot until launch, mode switching, and resume have worked on the target machine. To roll back, restore the previous binary path and profile snapshot. If rebuilding an older pin is needed, use its repository revision and metadata; do not relabel a newer binary or edit its receipt.

## Existing history

Keep `codexHome` stable across binary upgrades. Do not repeatedly import old conversations into a new version-specific home: running sessions can continue writing to the original and create divergent histories. Both modes should use the same home. Stop the old version's writers before first opening that home with a newer binary; a running process does not acquire new code when the launcher changes.

For an offline compatibility audit, create a private disposable history snapshot:

```sh
python3 scripts/snapshot-profile.py /absolute/profile /outside/profile/audit-copy
node test/native/resume-existing.mjs /path/to/codex /outside/profile/audit-copy /path/to/models.json /private/result.json
```

Use the old binary for a baseline, then the candidate with that result as the final argument. The audit checks every indexed, non-archived primary thread, actual `thread/resume`, message digests and semantic tool item digests. It normalizes the two null optional `subAgentActivity` fields added in 0.164.0 and the null `agentMessage.moderation` / `mcpToolCall.environmentId` fields added in 0.172.0; non-null values remain checked. Lifecycle status, item identifiers and presentation timestamps are excluded. It does not send a model request. `test/native/resume-existing-turn.mjs` separately verifies appending a synthetic turn to a copied legacy session and recovering it after a process restart, using loopback model/Jev fixtures only.

The snapshot uses SQLite's online backup API to include committed WAL data. SQLite may update read-side WAL/SHM bookkeeping in the source; conversation records are not changed. A snapshot of an actively changing profile is not an atomic cross-database backup, so repeat the backup after old writers exit before activation. The utility deliberately excludes credentials, integrations and most configuration, and rewrites rollout paths into the snapshot. It is a history audit copy, not a complete profile replacement. Restore only while all writers are stopped, preserve post-upgrade history separately, and rebase database rollout paths to the intended restored home; do not blindly copy its SQLite databases over a live profile.

If a new Codex version refuses a legacy rollout because its `session_meta` provider is `crs` while the indexed state already records `OpenAI`, inspect the exact dry-run plan with `python3 scripts/migrate-provider-alias.py /absolute/profile`. The helper selects only legacy rows already indexed as `OpenAI`; it rejects unexpected headers, duplicate metadata records, unsafe paths and symlinks. After stopping all writers and taking a fresh external backup, `--apply --backup-dir /outside/profile/original-rollouts` changes only that header provider token. It saves each original rollout in the supplied external directory before atomic replacement and is idempotent. Re-run the full offline resume audit before activation; keep the backup until rollback is no longer needed.

## Maintenance boundary

Keep Jev policy, leases, summaries and task classification in the sidecar. Keep native changes limited to capturing context, applying decisions before inference/child input, acknowledging the settings actually used, and exposing the aliases. Generate protocol assets from source instead of hand-editing them. An upstream move of these integration points still needs a reviewed port: successful patch application is not a semantic compatibility guarantee, and a generic plugin/MCP connection is not a substitute for a per-generation native checkpoint.

Use a candidate-build-test-activate pipeline and retain the accepted previous runtime. Do not auto-activate every upstream release merely because its version is newer. The official CLI, its shared daemon, and the patched Ares process are separate components; restarting the shared daemon can interrupt other active sessions and is a separate deployment step.

## Session child-speed policy

The native patch adds `agents.default_subagent_service_tier` (`priority`, `default`, or `inherit`) and the corresponding persisted thread setting. `--agent-fast on|off|inherit` is launcher syntax for an explicit per-launch override; `/agent-fast on|off|inherit` changes only the current session policy through `thread/settings/update`. Preserve that policy when resuming without an override, and give an explicit launch override precedence over saved state. Old histories without the field retain normal inheritance.

When porting, check the controller-owned child runtime and final model capability validation as well as the config parser. A role's model or routed model can differ from the root. Verify actual request JSON for new children, existing children, reloaded children, and resumed sessions, including unsupported models. Keep root service tier and reasoning effort independent. UI acceptance must reach the actual settings RPC; testing the slash-command event alone misses change-detector regressions.

Keep approved plugin installations stable during CLI upgrades. In particular, preserve exact-commit marketplace pins and hook trust records; ambiguous short Git refs can trigger repeated reinstall and invalidate a previously approved bundle. Do not copy an audit profile over the live home or bypass hook trust to hide this failure.
