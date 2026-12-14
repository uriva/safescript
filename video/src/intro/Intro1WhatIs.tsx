import React from "react";
import { useCurrentFrame } from "remotion";
import { SceneShell } from "../chrome";
import { COLORS, FONTS, revealStyle, STAGGER } from "../theme";

const PILLARS = [
  {
    title: "Turing-incomplete",
    detail: "No unbounded loops, no recursion, guaranteed termination.",
  },
  {
    title: "Runs in-process",
    detail: "Zero VM boot, zero containers, zero sandbox overhead.",
  },
  {
    title: "Checked before run",
    detail: "Every host, secret, and data flow proven statically.",
  },
] as const;

export const Intro1WhatIs: React.FC = () => {
  const frame = useCurrentFrame();

  return (
    <SceneShell index="01" label="What is safescript">
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 34,
          maxWidth: 1520,
        }}
      >
        <div
          style={{
            ...revealStyle(frame, 4, 14),
            display: "flex",
            alignItems: "center",
            gap: 18,
          }}
        >
          <span
            style={{
              fontFamily: FONTS.mono,
              fontSize: 34,
              fontWeight: 700,
              letterSpacing: "-0.02em",
            }}
          >
            safe<span style={{ color: COLORS.emerald }}>script</span>
          </span>
          <span
            style={{
              border: `1px solid ${COLORS.emeraldBorder}`,
              backgroundColor: COLORS.emeraldSoft,
              color: COLORS.emeraldBright,
              fontFamily: FONTS.mono,
              fontSize: 15,
              fontWeight: 600,
              padding: "6px 14px",
              letterSpacing: "0.08em",
              textTransform: "uppercase",
            }}
          >
            Open-source · TypeScript-like syntax
          </span>
        </div>

        <h1
          style={{
            ...revealStyle(frame, 14, 18, 16),
            fontFamily: FONTS.mono,
            fontSize: 68,
            fontWeight: 700,
            lineHeight: 1.12,
            letterSpacing: "-0.03em",
            margin: 0,
            color: COLORS.fg,
          }}
        >
          A programming language for AI agents
          <br />
          that doesn&apos;t require{" "}
          <span style={{ color: COLORS.emerald }}>code review</span>.
        </h1>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(3, 1fr)",
            gap: 24,
            marginTop: 10,
          }}
        >
          {PILLARS.map((p, idx) => (
            <div
              key={p.title}
              style={{
                ...revealStyle(frame, 38 + idx * (STAGGER * 2), 14, 12),
                border: `1px solid ${COLORS.border}`,
                backgroundColor: COLORS.surface,
                padding: "26px 28px",
                display: "flex",
                flexDirection: "column",
                gap: 10,
              }}
            >
              <span
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 23,
                  fontWeight: 700,
                  color: COLORS.emeraldBright,
                }}
              >
                {p.title}
              </span>
              <span
                style={{
                  fontSize: 21,
                  color: COLORS.muted,
                  lineHeight: 1.4,
                }}
              >
                {p.detail}
              </span>
            </div>
          ))}
        </div>
      </div>
    </SceneShell>
  );
};
