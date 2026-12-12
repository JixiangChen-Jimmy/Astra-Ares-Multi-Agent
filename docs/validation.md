# Current upgrade: Codex 0.177.3 / Astra 6.3

On Linux x86_64, 98 Node tests, four Python routing tests, five versioned-launcher tests, two Rust alias tests and twelve native fixture scenarios passed. Synthetic live requests confirmed Astra 6.3 root and low/medium reviewers, Sol 6.2 high children, and Luna low/default persistent incremental summaries. Child priority was requested but the gateway returned default; no backend Fast guarantee is claimed.

A representative Astra 6.2 history copy completed mock turns before/after migration to Astra-6.3-Jev, then resumed without model/provider overrides and applied another Jev checkpoint. A large history copy retained all 76,879 items and 10,787 messages, with identical message/item fingerprints under old and new binaries. All private-history checks were offline, with isolated copies and loopback-only providers.

The current-step persistence fix was source-reviewed and exercised by native/session compatibility checks. Its added Rust core unit tests were not executed; the full upstream workspace suite was not run. The results below describe earlier releases and remain historical.

# Validation

## 0.7.0 / 6.2 model family

The model migration keeps Codex 0.172.0 and adds `Astra-6.2-Jev` / `Sol-6.2-Jev` without redefining historical aliases. The accepted CLI SHA-256 is `f5e6331316ea78670aed167fdc69d3ab6e686ea028ee2a49af215582969345da`; the helper remains `1800682c85429ff546b23a1aa96b5c1405fe74ac6743690d89d6dc5cfaf3b4f1`. Official 0.172 model metadata supplies both 6.2 base models; the deployment catalog retains historical entries for resume compatibility.

All 92 Node tests, four deterministic Python selector tests, two native alias metadata tests, and eleven native fixture scenarios passed. Native fixtures cover Astra/Sol 6.2 requests and adaptive checkpoints, all four historical aliases, V1/V2 routing and child-fast request policies. All 18 copied primary sessions retained message and semantic item fingerprints against the accepted 0.172 baseline. A copied legacy Astra-Jev session was explicitly upgraded to Astra-6.2-Jev, completed a turn, then resumed without model/provider overrides and completed a second turn with another adaptive checkpoint. The original message fingerprint was unchanged. Explicit `modelProvider` is an upstream resume override and is tested separately from a bare restore.

Synthetic real-provider probes completed an Astra 6.2 adaptive root → Sol 6.2 high child → root flow and a separate Sol 6.2 low summary. Requests and completed response model IDs matched the intended 6.2 models. The summary probe stubs its downstream Jev decision to isolate the real summarizer; the root/child probe uses the real effort evaluator. Child requests sent priority while root requests retained their own tier, but completed gateway responses still reported default: backend priority scheduling is not established.

## 0.6.0 / Codex 0.172.0 focused Linux acceptance

The 2026-11-29 Linux x86_64 build passed 91 Node tests, 9 Python routing tests, 9 snapshot/provider migration tests and 5 deployment-launcher tests. After updating the source pin, the 15 build/mode tests passed again. All nine native fixture scenarios passed, including both V1 and V2 child-fast paths. Each child-fast fixture covers eight request-policy cases, saved policy on resume, explicit launch overrides, live settings notifications, and unsupported final-model fallback. Root requests retained their own service tier. Two pre-start failure/cancellation Rust tests, their successful-spawn positive control, and the final-child-model tier unit test passed with a larger test-thread stack (`RUST_MIN_STACK=16777216`); the default-stack run aborted before those checks completed. All eight focused Rust service-tier integration cases passed after correcting test-only setup and assertion issues. An empty thread without a materialized rollout is not resumable; persisted-policy assertions use a materialized session, matching the existing-session workflow. This is focused acceptance, not a full upstream workspace run or cross-platform runtime claim.

The accepted CLI SHA-256 is `f101ed6927d77084beab06796acaa5d414ccc2e8720dc5f0facf1c03e999a54c`; its official code-mode helper SHA-256 is `1800682c85429ff546b23a1aa96b5c1405fe74ac6743690d89d6dc5cfaf3b4f1`. The native patch, source pin, and build receipt identify the same accepted source and binaries.

All 18 selected primary threads in a private history copy resumed with matching message and semantic item fingerprints against the 0.167.0 baseline and before/after resume. Only the documented null optional metadata additions are normalized. A separate copied legacy Astra-Jev thread completed a synthetic turn, applied its native Jev checkpoint, and retained the added messages after app-server restart. An actual isolated TUI resumed a synthetic session, enabled child fast, restarted/resumed, and disabled child fast while preserving the root model and standard tier. Two isolated starts retained all four trusted plugin hooks without modifying production plugin contents.

A synthetic real-provider probe completed an Astra-Jev root → routed `gpt-6.1-sol` high child → root completion flow. The child request sent `service_tier: priority`; the root requests did not. The completed child response reported `service_tier: default`. This proves the client sends the requested child policy, but does **not** establish backend priority scheduling or reduced latency through the tested gateway. Probe conversations contained synthetic public tasks only.

## 0.5.0 / Codex 0.167.0 focused Linux acceptance

The 2026-11-06 Linux x86_64 staged build passed 90 Node tests, 9 Python routing tests, 3 snapshot safety tests and 6 provider migration tests. Both adaptive and multi-agent launcher checks passed. All seven native fixture scenarios passed. The targeted upstream Rust protocol suite passed 322 tests; two model-alias tests and two child pre-start tests passed. This is focused acceptance, not a full upstream workspace test run or a macOS/Linux ARM compatibility claim. The staged patched CLI has SHA-256 `6932e61eda610f361e72ef2a5b95ef30872b846ff8d606c4a98e5e0cb5f96541`; its official code-mode helper has SHA-256 `83f3e174c2da2f1ca8655cce686e302509640d34c0f4407c1155056f64536e0f`.

A private history copy covered all 15 selected Ares primary threads. After reconciling two legacy `session_meta` provider headers from `crs` to the `OpenAI` value already present in the state database, all 15 resumed with exact message and semantic item fingerprints against the 0.164.0 baseline and before/after resume. A separate loopback fixture appended a synthetic turn to a copied legacy thread, applied a native Ares checkpoint and verified the turn after app-server restart. The migration helper backed up the two original rollout files and changed only their header provider token; production history was not modified during these tests. See [existing-history safeguards](upgrading.md#existing-history).

Live probes confirmed ordinary `gpt-6.1-sol` high inference, `Sol-6.1-Jev` inference with two applied native checkpoints, and a real root-to-core child routed to fixed `gpt-6.1-sol` high that completed its task. A real Astra root through Jev routing to a Luna max child completed on an unchanged retry. The first routed-child attempt reported a child failure despite a `DONE` response; its cause remains undetermined, so the retry is not evidence that every run succeeds. These probes used synthetic tasks, not production conversation text. Activation and release packaging remain separate steps.

## 0.4.0 / Codex 0.164.0 source acceptance

The 2026-10-24 Linux x86_64 upgrade passed 90 Node tests, 9 Python routing tests, 3 snapshot safety tests and 4 deployment-launcher tests. All seven native fixture scenarios passed, including V1/V2 routed child startup and cross-process adaptive model selection. The upstream protocol suite passed 317 tests with one skipped; both targeted child pre-start cancellation/failed-ack tests passed. This is focused upgrade acceptance, not a full upstream workspace test run.

Private offline audit copies covered 23 ordinary Codex primary sessions and 15 Ares primary sessions. Resume preserved message and semantic tool-item fingerprints after normalizing two newly nullable historical activity fields. Separate loopback fixtures completed a turn on a copied existing legacy session and verified the new user/assistant messages after restarting app-server; Ares also recorded an applied native checkpoint. See [history audit boundaries](upgrading.md#existing-history).

Synthetic live probes passed ordinary Sol-6.1 inference/tool use, Sol-6.1 adaptive checkpoints, fixed Sol-6.1 high, Luna max, Astra-Jev root → live Jev route → Luna max child completion, and Luna low summary → Jev effort selection. Production histories were not sent to these live probes. Local build receipts and the release manifest identify the accepted binaries; older artifact hashes below refer only to v0.3.0. There is no new claim of macOS or Linux ARM runtime acceptance.

## Repeating the checks

Run the keyless checks from the repository root:

```sh
npm ci --ignore-scripts
npm test
python3 -m unittest routing/test_select_model.py
npm pack --dry-run
```

The Node tests cover launcher and bridge contracts, configuration, mode behavior, and release packaging rules. The Python tests exercise routing with synthetic inputs. Neither check needs a provider key or spends API credits. The npm pack preview verifies published files; it does not create a native binary.

Native fixture tests require Bun and a compatible patched Codex with `codex-code-mode-host` beside it:

```sh
JEV_TEST_BINARY=/absolute/path/to/codex npm run test:native
```

These fixtures use local synthetic endpoints. The historical v0.3.0 Linux x86_64 GNU binary has SHA-256 `accacf313385c7c20901162af3049a3a6d53428e2df3ebed3759450f327ec05d`. Its helper has SHA-256 `b33e8a5283f3c65c2a0aca6d43a59cfe850f624d8fa16992e3cad4fcc27c14e1`. Use the v0.3.0 tag for that artifact's source and patch hashes; current `patches/upstream.json` identifies the newer source pin. The Linux binary references `GLIBC_2.39`, OpenSSL 3, and libgcc. Do not infer acceptance on macOS, Linux ARM, or every glibc/OpenSSL combination from this result.

## Historical 0.160.1 upgrade acceptance boundary

The source binary was accepted in the earlier local Codex/Ares upgrade, before packaging this new repository. That work completed 20,976 supported upstream workspace tests: 20,876 passed and 100 failed, with 45 more skipped. The standalone `codex-voice-host` was excluded because the host had GStreamer 1.24.2 while that crate requires at least 1.28. The focused upgrade-owned checks passed; a later focused batch passed 18 of 19, with an unchanged skills-ancestry failure. This is not a claim that the upstream workspace passed in full.

The original deployment also ran real model probes for Sol-6.1-Jev checkpoints, ordinary Sol-6.1, Luna max, and routed child startup. Those probes were on that installed runtime, not on a fresh install of this portable archive. The archive and this repository's keyless tests do not repeat paid provider checks.

Historical limitations from that acceptance (not revalidated by the 0.164.0 focused suite): both stock and patched Codex left live command processes after an owning WebSocket disconnected; network rejection also left live sandbox processes in an unchanged, non-Jev cancellation path, without an exact stock-equivalent network-rejection comparison. Host login scripts reintroduced `BASH_ENV` and broke shell snapshot fixtures; container namespace restrictions blocked a Landlock test. Upstream TUI snapshots expected version 0.0.0 rather than 0.160.1. The full-workspace V8 proof-of-concept test conflicted with code-mode runtime feature unification, though the isolated official V8 asset matched the shipped runtime. TLS fallback classification, mock authentication, short-deadline MCP, and remaining skills/path fixtures were not claimed passing. See the original upgrade's `UPGRADE.md` and `checks/` records for the full local evidence; those records are not bundled with this release.

After installing, `ares doctor` checks the local binary and configured provider key. `ares doctor --probe` makes a small billable provider request and is optional. Keep keys, session transcripts, and decision logs out of public validation reports.

## GitHub Actions templates

Optional workflows are provided under `ci/workflows/` and are not activated by this initial publication. See [CI instructions](../ci/README.md). Local test results are independent of GitHub Actions status.

## Portable package checks — 2026-10-08

On Linux x86_64, using the required Node 22+ runtime, all **86 Node tests** and **9 Python selector tests** passed. The complete packaged native fixture runner also passed: context, session, routed child acknowledgement, and Astra/Sol/Sol-6.1/Luna selection cases. These fixtures use synthetic local endpoints and are separate from the earlier live-provider evidence.

An initial run under the host's unsupported Node 18 rejected CLI cases as designed; the acceptance run used the supported runtime. Package contents were checked to exclude Python bytecode, private paths in source files, credentials and conversation logs. The unchanged native binary can retain compiler source-path metadata, as documented in the build notes.

Summary cost update (2026-12-09): nine synthetic real-provider Luna low turns completed on standard service. Turns 1–8 reused a summary session and showed cached inputs; turn 9 rotated the session. This verifies routing and reuse, not production long-history quality or a guaranteed cost reduction. Downstream Jev was stubbed for this probe.
