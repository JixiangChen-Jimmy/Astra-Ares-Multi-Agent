# Task-start model routing

The native task router chooses a child model for a bounded task. The bundled `select_model.py` exposes the same deterministic policy for offline inspection; current runtime routing does not launch a separate model-choice subprocess. Adaptive mode does not start the task router and retains the stock spawn tool.

The selector accepts JSON on stdin or from a file:

```json
{
  "kind": "simple_code",
  "description": "Change one synthetic utility with a known acceptance check.",
  "failure_count": 0,
  "uncertainty": "low",
  "scope": "local",
  "effects_known": true,
  "data_class": "synthetic"
}
```

`kind` is `core_implementation`, `simple_code`, or `execution`; the native router also handles `review`, `review_core`, and `research` with fixed rules. `uncertainty` is `low`, `moderate`, or `high`; `scope` is `local`, `cross_module`, or `core`. `data_class` is `public` or `synthetic`. Description is one line and at most 400 characters. Do not include private source, sensitive records, credentials, or internal logs. The caller must check that the description really fits its label.

Core tasks use gpt-6.2-sol high. Prior failures, high uncertainty, cross-module scope and unknown effects also return plain Sol 6.2 high for Root to reassess. Eligible local code and execution tasks start `Sol-6.2-Jev` at medium effort; the native bridge adapts subsequent effort. Root reclassifies work after failure, changed scope, or a new task. A route does not grant tool, spending, or external-action permission.

The current route policy needs no separate task-choice credential. Legacy route credential settings remain accepted but are unused. `ares doctor --probe` probes only the main Jev effort evaluator.

Optional `lunaSummary: true` in config enables Sol 6.2 low context summaries for Jev in either mode. The key name is retained for existing configurations. `summaryMaxAttempts` accepts 1, 2, or 3. Legacy Luna-named worker roles use Sol 6.2 fixed max; new routine routes use Sol 6.2 adaptive.

The dated [pricing snapshot](pricing.json) records the old Sol 6.1/Luna comparison. It is historical evidence and is not read by current routing. No 6.2 price or savings claim is inferred from it.

For an offline contract check:

```sh
python3 -m unittest routing/test_select_model.py
python3 routing/select_model.py --offline task.json
```
