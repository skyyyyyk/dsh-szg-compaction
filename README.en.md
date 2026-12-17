# dsh-szg-compaction

English | [中文](README.md)

A context-compaction waterline for DeepSeek Harness: set one **automatic compaction waterline**
for all chat models (default 50%, adjustable 20–80%) and compact old history early on safe steps.
Native DSH compaction, manual `/compact`, overflow recovery, the main model, and reasoning effort
stay unchanged.

- Host: `dsh` >= 0.2.0-rc.2 and < 0.4.0 (engines range; accepted on 0.2.2-rc.5, running on 0.3.x)
- Plugin version: 0.2.0
- License: MIT

## What it does

- **Shared early waterline**: the trigger is derived from the model window after reserving the
  actual main-request output and headroom. 50% is the configured upper waterline, not a promise
  that every model compacts at the same meter reading. A stricter native limit wins.
- **Follow native DSH**: disable the early waterline; keep only the Codex summary compatibility
  fix and native DSH compaction.
- **Never changes the main request**: no model, route, or reasoning-effort switch; no window
  enlargement; only a safely replaceable old prefix is compacted.
- Saves apply on the next safe step; no bulk rewrite of old sessions and no background tasks.
- The original log is preserved; summaries, cancellation, and failure records follow DSH's native
  flow.

## How history is protected

1. **Native DSH decides first**: if a native summary was already attempted in the same step
   (success or failure), the plugin does not issue a second one. On a model switch, the target
   model's native protection applies for the first step; the shared waterline is used afterwards.
2. **Above the waterline**: if a native pruner exists, large tool outputs are shortened first; if
   that brings pressure below the waterline, no model call is made. Otherwise a safely
   replaceable old prefix is summarized while preserving recent messages and tool-call/result
   pairing; the plugin never cuts between a call and its result.
3. **Failures do not pollute context**: a failed summary is never written as a partial
   replacement. An early-summary failure cools down for at least 90 seconds on the same
   session/route and is not retried in that turn. Manual `/compact`, native triggers, and real
   overflow recovery are not subject to that cooldown.
4. **Observable**: success logs the waterline, pressure/trigger, and number of replaced items;
   failures log only the category, never adapter messages or model-visible history.

## Codex summary compatibility

When an `openai-codex` compaction request has no `reasoningEffort` and the adapter default is
`off` / `none`, the summary can fail outright. For **`purpose=compaction` Codex requests only**,
the plugin:

- leaves a non-off explicit adapter default untouched;
- otherwise picks the lightest declared standard effort from that model's capability list
  (`minimal` → `low` → `medium` → …);
- never infers custom wire values or invents unsupported level ids;
- re-prepares the same request through the public `prepareCall` (messages, tool history, purpose,
  and signal unchanged).

## Configuration

Entry: **Plugins → SZG context compaction → `szg-compaction` → Configure**.

| Field | Default | Meaning |
|---|---|---|
| `mode` | `managed` | `managed` = shared early waterline; `native` = follow native DSH |
| `waterlinePercent` | `50` | Automatic compaction waterline, integer 20–80 |

The config is stored by DSH settings; saving does not trigger compaction immediately.

## Install

```bash
dsh plugin --profile web add github:skyyyyyk/dsh-szg-compaction
```

Restart DSH after installation (new composition entries are not hot-added), then confirm the
`szg-compaction` row is enabled on the plugins page. The plugin manager's "install from GitHub"
entry works as well.

## Known limits

- A fixed system prompt / tool definition, or a single oversized input, or the absence of a safely
  replaceable old prefix means the plugin **cannot guarantee** reaching the configured waterline;
  it will not rewrite the main request to force it.
- Not applicable to models without a declared context window, custom presets without a compatible
  compaction service, or calls that bypass the DSH agent loop.
- If a preset explicitly selects a summary route, the plugin respects it.
- A lower waterline leaves more room for long tool output but may trigger paid summaries and
  prefix-cache rebuilds earlier. That is an explicit trade-off, not a failure.

## Development

The plugin ships as ESM plus a prebuilt `client.js`; there is no compile step.

```bash
npm test
# equivalent to:
node --test tests/pressure.test.mjs tests/client.cjs
```

The portable tests cover waterline budgeting, prefix selection, tool-pairing boundaries, client
registration, and form actions (14 cases). They do not need a DSH runtime. The original
host/Electron integration tests require an installed DSH and a specific runtime version and are
not included in this repository.

## License

MIT. See [LICENSE](LICENSE).
