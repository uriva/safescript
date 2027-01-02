---
name: safescript
description: Write, verify, and run Safescript programs, or deploy live Safescript mini apps on SafeApp. Safescript is a Turing-incomplete language with static verification — before code runs, you can inspect every host it contacts, every secret it reads, and its resource bounds.
---

# Safescript

A sandboxed, statically verified language designed for secure AI agent automation. Every program compiles to a static DAG before execution, proving which network hosts it contacts, how data flows, and its resource and complexity bounds.

## Quick Start (Local CLI / Deno)

Install the CLI or run directly from JSR:

```sh
# Install CLI globally (macOS / Linux)
curl -fsSL https://raw.githubusercontent.com/uriva/safescript/main/install.sh | sh

# Or run directly with Deno (no install needed)
deno run --allow-read jsr:@uri/safescript/cli check script.ss
```

Common workflow commands:

- `safescript check <file.ss>` — Type-check and statically verify one or more `.ss` files
- `safescript signature <file.ss> [fn]` — Inspect hosts, env reads, effects, data flow, and complexity bounds before execution
- `safescript run <file.ss> [fn] [--args '{"key":"value"}']` — Execute a function
- `safescript test [file.ss]` — Run zero-input test functions with deterministic closure caching
- `safescript transpile-ts <file.ss>` / `safescript transpile-py <file.ss>` — Transpile to TypeScript or Python

## Deploying Live Mini Apps on SafeApp

AI agents can deploy live Safescript mini apps, dashboards, CRMs, and webhooks in one zero-auth HTTP call via **SafeApp** (`https://app.safescript.cc`):

- Read the companion `safeapp` skill (`skills/safeapp/SKILL.md`) or live spec at `https://app.safescript.cc/llms.txt`.
- Validate first with dry-run: `POST https://app.safescript.cc/api/v1/apps?dryRun=true`
- Deploy live with zero sign-in: `POST https://app.safescript.cc/api/v1/apps?title=My+App` (`Content-Type: text/plain`, body = raw Safescript) — returns `liveUrl`, `claimUrl`, and `adminToken`.

## References

Load `references/safescript-language-reference.md` (also mirrored at `https://safescript.cc/llms.txt`) before writing or analyzing any Safescript code:

- `references/safescript-language-reference.md`: Complete Safescript syntax, JS/TS differences (use `==`/`!=`, no `const`/`let`, no loops), idiomatic `pipe()` point-free pipelines & nested/rest destructuring, and built-in operations reference (including hybrid post-quantum crypto: `X25519 + ML-KEM-768` KEM and `Ed25519 + ML-DSA-65` signing).
