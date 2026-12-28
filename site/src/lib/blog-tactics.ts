import { SAFEAPP_URL, TACTICS_URL_FOR } from "@/lib/analytics";
import type { BlogPost } from "./blog";

const TACTICS_POST_SLUG = "letting-agents-script-your-app";
const TACTICS_POST_URL = TACTICS_URL_FOR("blog", TACTICS_POST_SLUG);
const SAFEAPP_POST_URL = SAFEAPP_URL("blog_inline", TACTICS_POST_SLUG);

const CONTENT = `
[tactics.uriv.me](${TACTICS_POST_URL}) is a silly little tilted-3D battle arena that runs in the browser across Modern, Medieval, and Space eras. You never click a unit or drag a selection box during a round. Each side spawns 15 combatants, 9 drones, 1 tank, and 2 transport trucks, and all 54 units decide what to do at 10 Hz by running a safescript function.

The point of building a toy like this was to see what happens when you let strangers and AI agents push live code straight into an application, with zero containers and zero human review. Games just make the constraints impossible to fake. When 54 autonomous units tick ten times a second inside a browser tab, you cannot spin up a Docker container per tick, and you definitely cannot hand untrusted LLM output to \`eval()\`.

## 125 lines of host code, zero containers

The entire safescript integration in tactics lives in one 125-line TypeScript file, \`src/safescript/engine.ts\`.

When a squad script is submitted, \`compileShipScript\` tokenizes and parses it, checks that it defines a \`step = (state) => ...\` entry function, rejects any imports, validates that there are no loops or call cycles, computes the static capability signature, and asserts \`sig.hosts.size === 0\` so the script has zero network access. If all of that passes, it compiles \`step\` once into a static DAG.

During a match, the simulation loop runs that pre-compiled DAG in-process inside the browser tab with \`runShipStep(compiled, state, 4000)\`. Every tick hands the unit a plain snapshot (\`state.self\`, nearby \`sensors\`, squad radio \`inbox\`, and persisted \`memory\`) and reads back a plain command object.

Before a single unit spawns, the host enforces a hard set of static and runtime limits:

- **No imports, no loops, no recursion or call cycles.** Every script compiles to a finite DAG that halts.
- **Zero network access.** \`sig.hosts.size === 0\` is verified at compile time, and the execution context rejects \`fetch\`.
- **4,000-step tick cap.** Even a deliberately bloated DAG hits a fixed step budget in \`runShipStep\`.
- **4 KB JSON memory cap.** Per-unit persisted \`memory\` is serialized and bounded at 4,096 bytes each tick.
- **24 KB source cap.** The worker rejects oversized script payloads before compiling them.

No Docker, no Firecracker microVMs, no worker cold starts, and nobody sitting in a review queue reading submitted code.

## What a real unit brain looks like

Here is a trimmed, runnable slice of the \`Drone Swarm Breach\` preset from \`src/safescript/presets.ts\`. Both drones and infantry share the same \`step\` function and branch on \`me.role\`:

\`\`\`safescript
vecSub = (a, b) => [a[0] - b[0], a[1] - b[1]]
vecAdd = (a, b) => [a[0] + b[0], a[1] + b[1]]
vecScale = (v, s) => [v[0] * s, v[1] * s]
vecLen = (v) => mathSqrt(v[0] * v[0] + v[1] * v[1])
vecNorm = (v) => {
  d = vecLen(v)
  return d < 0.001 ? [0, 0] : [v[0] / d, v[1] / d]
}

step = (state) => {
  me = state.self
  wall = vecLen(me.pos) > me.arenaRadius * 0.85 ? vecScale(vecNorm(me.pos), -1.8) : [0, 0]

  if me.role == "drone" {
    infantry = sortBy((e) => [-e.hp, e.dist], filter((e) => e.role == "combatant", state.sensors.enemies))
    prey = infantry[0] ?? (sortBy((e) => e.dist, state.sensors.enemies)[0] ?? null)
    if prey == null { return { move: wall } }
    dir = vecNorm(vecSub(prey.pos, me.pos))
    zig = vecScale([-dir[1], dir[0]], mathSin(state.tick * 0.35 + me.index) * 0.45)
    tx = (state.tick % 5 == 0) ? { channel: "kill", payload: { pos: prey.pos, hp: prey.hp } } : null
    return { move: vecAdd(vecAdd(dir, zig), wall), detonate: prey.dist < 50, transmit: tx }
  }

  drones = sortBy((e) => e.dist, filter((e) => e.role == "drone" && !e.occluded && e.dist < 430, state.sensors.enemies))
  byWeakest = sortBy((e) => [e.occluded ? 1 : 0, e.hp, e.dist], state.sensors.enemies)
  target = drones[0] ?? (byWeakest[0] ?? null)
  if target == null { return { move: wall, fire: false } }

  delta = vecSub(target.pos, me.pos)
  dist = vecLen(delta)
  lead = vecAdd(target.pos, vecScale(target.vel, mathClamp({ value: dist / 1100, min: 0.02, max: 1.2 })))
  return {
    move: vecAdd(vecNorm(delta), wall),
    fire: !target.occluded && dist < 2400 && me.cooldown <= 0 ? { aim: vecNorm(vecSub(lead, me.pos)) } : false
  }
}
\`\`\`

In 32 lines, drones sort enemy combatants by HP and distance, weave on approach, broadcast target coordinates over squad radio, and detonate inside blast range, while infantry prioritize incoming drones and lead moving targets with \`mathClamp\`. There is no \`while\`, no \`async/await\`, and no way to reach outside the \`state\` object.

## Letting any coding agent coach a live squad

Where this gets interesting is the coaching loop. Every match room on [tactics.uriv.me](${TACTICS_POST_URL}) exposes a tiny HTTP API documented at [tactics.uriv.me/llms.txt](https://tactics.uriv.me/llms.txt). Point Claude Code, Codex, Cursor, or a plain \`curl\` loop at that URL with a room token, and the agent can poll round telemetry, read your chat notes, and push a replacement squad brain straight to \`POST /api/room/<room>/script\`.

The Cloudflare Worker runs the exact same \`compileShipScript\` verification before saving the update. If the agent hallucinates a \`for\` loop, tries to import a package, or slips in a syntax bug, the endpoint replies with HTTP 400 and the compiler error so the agent fixes it on the next turn. When it passes, the new brain lands live in the browser tab.

Nobody has to audit a diff before clicking launch. The player watches the round, sees that enemy drones wiped out a clustered flank, tells their agent to spread infantry out and prioritize air targets, and tests the new brain ten seconds later.

## Why this matters outside games

Most applications are hitting the exact same wall right now, just with higher stakes than toy tanks. Users expect AI agents to customize behavior directly inside the products they use, and developers keep running into the same three awkward options:

1. **Lock everything behind a static JSON config.** Safe, until the first user wants basic arithmetic, sorting, conditional routing, or stateful rules, at which point you end up inventing a worse programming language inside YAML.
2. **Run untrusted JS or TypeScript in a sandbox.** Fast to prototype, until someone finds a sandbox escape, hangs the thread with a \`while (true)\` loop, or uses an allowed \`fetch\` wrapper to exfiltrate customer data.
3. **Spin up containers or microVMs for every script.** Great isolation, awful latency and operational overhead when you just want to run a 40-line policy function on every webhook, dashboard load, or user event.

A tiny, statically checked language fits the gap between JSON configs and full Linux containers. The host app decides the exact inputs, outputs, and capabilities. In a browser game, the policy says zero hosts and zero side effects. In a SaaS rules engine, internal ops dashboard, or agent automation workflow, the policy might allow \`api.stripe.com\` and read-only SQL queries while statically blocking writes, arbitrary URLs, and secret leaks. On the [safescript benchmarks](/#benchmarks), that static pass catches 10/10 adversarial leak and loop bugs before execution while cutting code size by 42.9% compared to TypeScript.

## Keeping the host boundary sharp

There is a temptation to stuff everything into the scripting layer once you have one. That breaks down fast. In tactics, Three.js rendering, 3D line-of-sight raycasts, ballistic physics, terrain elevation, and collision resolution all stay in regular TypeScript. Safescript only owns the decision layer: take sensor state, return an action.

The same split works for business software. Keep databases, auth plumbing, streaming I/O, and heavy compute in the host runtime. Put the fast-changing glue, rules, filters, and agent-edited logic in a language whose safety guarantees can be checked in milliseconds before anything runs.

Software is turning into something agents continuously rewrite while it is live. If your app only accepts pre-built buttons and dropdowns, agents are stuck clicking around the UI like a slow human. If you give them a constrained scripting layer with static guarantees, they can customize the app directly without VMs or manual code review.

Try breaking a squad brain on [tactics.uriv.me](${TACTICS_POST_URL}) or point your coding agent at \`/llms.txt\` to coach a match live. If you want to see the static checks and size comparisons on backend and UI tasks, check the [benchmarks](/#benchmarks), or try the hosted file-less runtime for full-stack apps on [SafeApp](${SAFEAPP_POST_URL}).
`.trim();

export const TACTICS_BLOG_POST: BlogPost = {
  slug: "letting-agents-script-your-app",
  title: "What a silly game shows about letting agents script your app",
  subtitle:
    "tactics.uriv.me lets any coding agent rewrite unit AI in a live browser arena with 125 lines of host code, zero containers, and zero code review. The same pattern works for almost any app.",
  date: "2026-12-28",
  readTime: "5 min read",
  ogImage: "/og/letting-agents-script-your-app.png",
  tags: ["case study", "games", "architecture"],
  metrics: [
    {
      label: "Host integration",
      value: "125 LOC",
      detail: "In-browser compiler & DAG runner, zero containers",
    },
    {
      label: "Unit AI ticks",
      value: "10 Hz",
      detail: "27 units/side with a 4,000-step tick cap",
    },
    {
      label: "Static guardrails",
      value: "0 hosts / 0 loops",
      detail: "4 KB memory cap & 24 KB source cap checked upfront",
    },
  ],
  content: CONTENT,
};
