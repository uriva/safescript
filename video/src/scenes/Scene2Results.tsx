import React from "react";
import { useCurrentFrame } from "remotion";
import { SceneShell } from "../chrome";
import { COLORS, FONTS, revealStyle, smoothProgress, STAGGER } from "../theme";

type ProjectMetric = {
  readonly name: string;
  readonly subtitle: string;
  readonly tsLoc: number;
  readonly ssLoc: number;
  readonly hostLoc: number;
  readonly delta: string;
  readonly delay: number;
};

const PROJECTS: readonly ProjectMetric[] = [
  {
    name: "AgentMail",
    subtitle: "24 HTTP endpoints · auth, webhooks, SSRF, spam scan, 3 external APIs",
    tsLoc: 3950,
    ssLoc: 2981,
    hostLoc: 195,
    delta: "-25%",
    delay: 20,
  },
  {
    name: "Split",
    subtitle: "30 HTTP endpoints · SQLite, live FX fallback, CSV export, debt solver",
    tsLoc: 3649,
    ssLoc: 2376,
    hostLoc: 135,
    delta: "-35%",
    delay: 34,
  },
];

const ZERO_STATS = [
  { value: "54", label: "HTTP handlers rewritten" },
  { value: "0", label: "try / catch blocks" },
  { value: "0", label: "async / await keywords" },
  { value: "0", label: "for / while loops" },
] as const;

export const Scene2Results: React.FC = () => {
  const frame = useCurrentFrame();

  return (
    <SceneShell index="02" label="Two Real Backends">
      <div style={{ display: "flex", flexDirection: "column", gap: 40 }}>
        {/* Headline */}
        <div style={{ ...revealStyle(frame, 4, 16) }}>
          <h2
            style={{
              fontFamily: FONTS.mono,
              fontSize: 60,
              fontWeight: 700,
              letterSpacing: "-0.03em",
              margin: 0,
              lineHeight: 1.12,
            }}
          >
            Both backends got{" "}
            <span style={{ color: COLORS.emerald }}>25-35% smaller</span>.
          </h2>
          <p
            style={{
              fontSize: 26,
              color: COLORS.muted,
              margin: "12px 0 0 0",
            }}
          >
            Apples-to-apples LOC, including the TypeScript host wrapper on the
            safescript side.
          </p>
        </div>

        {/* Project comparison cards */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 32 }}>
          {PROJECTS.map((p) => {
            const cardStyle = revealStyle(frame, p.delay, 16);
            const barProgress = smoothProgress(frame, p.delay + 12, 26);
            const maxLoc = 4000;
            const tsPct = (p.tsLoc / maxLoc) * 100 * barProgress;
            const ssPct = (p.ssLoc / maxLoc) * 100 * barProgress;
            const animatedTs = Math.round(p.tsLoc * barProgress);
            const animatedSs = Math.round(p.ssLoc * barProgress);

            return (
              <div
                key={p.name}
                style={{
                  ...cardStyle,
                  border: `1px solid ${COLORS.border}`,
                  backgroundColor: COLORS.surface,
                  padding: "30px 32px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 24,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    justifyContent: "space-between",
                    gap: 16,
                  }}
                >
                  <div>
                    <div
                      style={{
                        fontFamily: FONTS.mono,
                        fontSize: 34,
                        fontWeight: 700,
                        color: COLORS.fg,
                      }}
                    >
                      {p.name}
                    </div>
                    <div
                      style={{
                        fontSize: 19,
                        color: COLORS.muted,
                        marginTop: 6,
                        lineHeight: 1.35,
                      }}
                    >
                      {p.subtitle}
                    </div>
                  </div>
                  <div
                    style={{
                      ...revealStyle(frame, p.delay + 30, 8, 10),
                      border: `1px solid ${COLORS.emeraldBorder}`,
                      backgroundColor: COLORS.emeraldSoft,
                      color: COLORS.emeraldBright,
                      fontFamily: FONTS.mono,
                      fontSize: 32,
                      fontWeight: 700,
                      padding: "8px 18px",
                      flexShrink: 0,
                    }}
                  >
                    {p.delta}
                  </div>
                </div>

                {/* Bars */}
                <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
                  {/* TS Bar */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        fontFamily: FONTS.mono,
                        fontSize: 18,
                      }}
                    >
                      <span style={{ color: COLORS.muted }}>Original TypeScript</span>
                      <span style={{ color: COLORS.fg }}>
                        {animatedTs.toLocaleString()} LOC
                      </span>
                    </div>
                    <div
                      style={{
                        height: 22,
                        backgroundColor: "rgba(255,255,255,0.05)",
                        border: `1px solid ${COLORS.border}`,
                      }}
                    >
                      <div
                        style={{
                          height: "100%",
                          width: `${tsPct}%`,
                          backgroundColor: "#4b5563",
                        }}
                      />
                    </div>
                  </div>

                  {/* SafeScript Bar */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        fontFamily: FONTS.mono,
                        fontSize: 18,
                      }}
                    >
                      <span style={{ color: COLORS.emeraldBright }}>
                        safescript (.ss + TS host)
                      </span>
                      <span style={{ color: COLORS.emeraldBright, fontWeight: 700 }}>
                        {animatedSs.toLocaleString()} LOC
                      </span>
                    </div>
                    <div
                      style={{
                        height: 22,
                        backgroundColor: "rgba(255,255,255,0.05)",
                        border: `1px solid ${COLORS.emeraldBorder}`,
                      }}
                    >
                      <div
                        style={{
                          height: "100%",
                          width: `${ssPct}%`,
                          backgroundColor: COLORS.emerald,
                        }}
                      />
                    </div>
                  </div>
                </div>

                {/* Host wrapper note */}
                <div
                  style={{
                    borderTop: `1px solid ${COLORS.border}`,
                    paddingTop: 14,
                    fontFamily: FONTS.mono,
                    fontSize: 17,
                    color: COLORS.muted,
                    display: "flex",
                    justifyContent: "space-between",
                  }}
                >
                  <span>TypeScript host wrapper</span>
                  <span style={{ color: COLORS.fg }}>{p.hostLoc} LOC total</span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Bottom 4-column stat strip */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(4, 1fr)",
            border: `1px solid ${COLORS.border}`,
            backgroundColor: COLORS.codeBar,
          }}
        >
          {ZERO_STATS.map((stat, idx) => (
            <div
              key={stat.label}
              style={{
                ...revealStyle(frame, 84 + idx * STAGGER, 10, 10),
                padding: "20px 26px",
                borderLeft: idx > 0 ? `1px solid ${COLORS.border}` : "none",
                display: "flex",
                alignItems: "baseline",
                gap: 14,
              }}
            >
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 34,
                  fontWeight: 700,
                  color: idx === 0 ? COLORS.fg : COLORS.emerald,
                }}
              >
                {stat.value}
              </span>
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 16,
                  color: COLORS.muted,
                }}
              >
                {stat.label}
              </span>
            </div>
          ))}
        </div>
      </div>
    </SceneShell>
  );
};
