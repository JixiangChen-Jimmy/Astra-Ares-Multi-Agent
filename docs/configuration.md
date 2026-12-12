# Configuration

The persistent config is `~/.config/astra-ares-multi-agent/config.json`; `ARES_CONFIG` overrides it. Runtime files and history use `~/.local/share/astra-ares-multi-agent`; `ARES_HOME` overrides that base directory. Both modes use the same `codexHome`. This project does not read the development machine's `CT_ARES_CONFIG` setting.

```sh
ares config-path
ares mode                 # show saved mode
ares mode adaptive
ares mode multi-agent
astra-ares --ares-mode adaptive -C /path/to/project
```

Changing mode affects the next launch, including `resume`; it does not mutate running processes or copy history between directories.

## Effort-evaluator credentials

| `provider`   | Credential environment variable |
| ------------ | ------------------------------- |
| `typesafe`   | `TYPESAFE_API_KEY`              |
| `openrouter` | `OPENROUTER_API_KEY`            |
| `vercel`     | `AI_GATEWAY_API_KEY`            |

New configurations default to OpenRouter unless selected explicitly. The quick-start examples select direct TypeSafe for the Jev effort evaluator.

```sh
ares configure --provider typesafe
```

The hidden prompt saves a private key to the user config with mode `0600`. A password manager can pipe a key with `ares configure --provider typesafe --key-stdin`. Choose one of `apiKey`, `apiKeyEnv`, or `apiKeyFile`; do not commit a filled config. Model inference uses separate Codex authentication.

## Multi-agent task routing

Current routes use a deterministic model policy and the native Jev bridge adapts reasoning effort. They do not send a separate task model-choice request, so multi-agent mode needs no routing credential. Existing `routeProvider`, `routeApiKey`, `routeApiKeyEnv`, `routeApiKeyFile`, and `taskRouterScript` values remain accepted for configuration compatibility but are not used by current routes. `ares configure-route` remains available for older configurations.

`ares doctor` checks local binary compatibility and the effort-evaluator credential. `ares doctor --probe` makes one billable effort-evaluator request. It does not test every model or long-running multi-agent behavior.

## Example

```json
{
  "mode": "adaptive",
  "provider": "typesafe",
  "apiKeyEnv": "TYPESAFE_API_KEY",
  "maxLeaseSteps": 5,
  "lunaSummary": false
}
```

| Field                | Meaning                                                                    |
| -------------------- | -------------------------------------------------------------------------- |
| `mode`               | `adaptive` (default) or `multi-agent`                                      |
| `maxLeaseSteps`      | `1`, `2` or `5`; maximum generations per Jev decision, default `5`         |
| `codexBinary`        | Absolute path to the compatible patched native executable                  |
| `codexHome`          | Optional absolute path for shared history/config                           |
| `lunaSummary`        | Legacy key enabling Luna low semantic summarization; default off        |
| `summaryCodexBinary` | Optional compatible Codex executable for summary requests                  |
| `summaryCodexHome`   | Optional profile for summary model/provider configuration                  |
| `summaryMaxAttempts` | `1`, `2` or `3`, including the first attempt, within the shared deadline   |
| `routeProvider`      | Legacy task-choice provider setting; accepted but unused by current routes |
| `taskRouterScript`   | Legacy absolute selector path; accepted but unused by current routes       |

`taskRouting` is a legacy compatibility setting. Prefer `mode`; `ares mode` removes the legacy flag when switching. Contradictory adaptive/routing settings are rejected.

## Optional Luna low summarization

Edit the file printed by `ares config-path` to set `"lunaSummary": true`. The key name is retained for existing configurations; the summary runner requests `gpt-6-luna` at low effort. Your configured model provider must offer that model; an API key for Jev alone does not grant access. The runner disables execution tools and returns a structured summary. The evaluator retains separate control metadata; it does not ask the summary model to authorize actions or select the final effort.

Summary sessions use standard service (`service_tier = "default"`), independently of main-session and task-agent Fast settings. Reasoning effort is `low`. Each active source thread keeps a reusable summary app-server and session; sessions rotate after eight successful summaries or 256 KB of submitted/returned text. Idle evaluator workers are reclaimed after ten minutes. The first summary uses the available source state; subsequent summaries receive the last validated summary plus changed fields, appended history entries, and explicit field removals. Unchanged source state reuses the validated result without a model call. State is in memory: restarting or resuming rebuilds it from source context without modifying the main conversation history.

Summary timeouts never trigger an immediate retry, even when `summaryMaxAttempts` is greater than one (that setting still bounds transient transport retries). A summary failure starts a five-minute cooldown for that source thread: decisions preserve its supported current effort without calling the summary model or Jev. After cooldown the next request retries using the latest source state; failed updates never replace the last validated summary. Caller cancellation propagates and does not start cooldown. The summary operation has bounded attempts and a time budget. If it fails, the bridge records fallback behavior rather than waiting indefinitely. The native model's full retained history is not replaced by the summary. Jev still has a bounded request size; this is semantic compression with explicit fallback limits, not a promise to send unlimited context.

## Logs and privacy

Decision metadata is recorded under `<ARES_HOME>/runs/<run>/decisions.jsonl`. It includes model/effort applications, routes, attempts, usage, latency and fallback reasons, without intentionally logging keys or complete history. Native Codex retains ordinary conversation history under `codexHome`.

Effort evaluation can transmit workspace-derived prompts and tool outputs to the configured provider. Luna sees the supplied context when summarization is enabled. Task routing sends a short caller-provided description and metadata to the local router; it does not send a separate model-choice request. Public/synthetic labels do not anonymize text. Share only data permitted for those services, and inspect logs before publishing them.
