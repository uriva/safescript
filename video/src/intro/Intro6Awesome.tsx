import React from "react";
import { useCurrentFrame } from "remotion";
import { SceneShell } from "../chrome";
import { COLORS, FONTS, revealStyle, STAGGER } from "../theme";

const HIGHLIGHTS = [
  {
    badge: "REAL BACKENDS",
    title: "25-35% smaller than TypeScript",
    body: "Rewrote AgentMail (24 routes) and Split (30 routes). Zero try/catch, zero async/await, zero loops.",
    code: "AgentMail -25% · Split -35% · 54/54 verified",
  },
  {
    badge: "ZERO LOCK-IN",
    title: "Transpiles to TypeScript & Python",
    body: "Run in-process in browsers, Deno, Node, or edge workers, or emit clean readable TS and Python.",
    code: "safescript transpile-ts | transpile-py",
  },
  {
    badge: "ALGEBRAIC EFFECTS",
    title: "Mock any op without DI plumbing",
    body: "No threading ctx or db handles through helpers. Swap any op transitively down the call graph.",
    code: "override(fetchRates, { httpRequest: mockHttp })",
  },
  {
    badge: "SOUND CACHING",
    title: "Skip unchanged deterministic tests",
    body: "Zero hidden globals. Pure and mocked tests hash their normalized call graph in .safescript/test-cache.json.",
    code: "ok testAdd (cached)  sha256:9a3f...e1",
  },
] as const;

export const Intro6Awesome: React.FC = () => {
  const frame = useCurrentFrame();

  return (
    <SceneShell index="06" label="Why It Feels Great">
      <div style={{ display: "flex", flexDirection: "column", gap: 30 }}>
        <div style={{ ...revealStyle(frame, 4, 14) }}>
          <h2
            style={{
              fontFamily: FONTS.mono,
              fontSize: 54,
              fontWeight: 700,
              letterSpacing: "-0.03em",
              margin: 0,
            }}
          >
            Not just safer.{" "}
            <span style={{ color: COLORS.emerald }}>Actually nicer to write.</span>
          </h2>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 24,
          }}
        >
          {HIGHLIGHTS.map((h, idx) => (
            <div
              key={h.title}
              style={{
                ...revealStyle(frame, 18 + idx * (STAGGER * 3), 14, 12),
                border: `1px solid ${COLORS.border}`,
                backgroundColor: COLORS.surface,
                padding: "24px 26px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                gap: 16,
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <span
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 13,
                    fontWeight: 700,
                    color: COLORS.emerald,
                    letterSpacing: "0.1em",
                  }}
                >
                  {h.badge}
                </span>
                <div
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 24,
                    fontWeight: 700,
                    color: COLORS.fg,
                  }}
                >
                  {h.title}
                </div>
                <div
                  style={{
                    fontSize: 19,
                    color: COLORS.muted,
                    lineHeight: 1.4,
                  }}
                >
                  {h.body}
                </div>
              </div>

              <div
                style={{
                  borderTop: `1px solid ${COLORS.border}`,
                  paddingTop: 12,
                  fontFamily: FONTS.mono,
                  fontSize: 16,
                  color: COLORS.emeraldBright,
                }}
              >
                {h.code}
              </div>
            </div>
          ))}
        </div>
      </div>
    </SceneShell>
  );
};
