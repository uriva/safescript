import React from "react";
import { useCurrentFrame } from "remotion";
import { SceneShell } from "../chrome";
import { COLORS, FONTS, revealStyle, STAGGER } from "../theme";

const PILLS = [
  "safescript.cc",
  "safescript.cc/llms.txt",
  "deno add jsr:@uri/safescript",
] as const;

export const Intro7Outro: React.FC = () => {
  const frame = useCurrentFrame();

  return (
    <SceneShell>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          textAlign: "center",
          gap: 30,
        }}
      >
        <div
          style={{
            ...revealStyle(frame, 6, 12, 12),
            border: `1px solid ${COLORS.emeraldBorder}`,
            backgroundColor: COLORS.emeraldSoft,
            color: COLORS.emeraldBright,
            fontFamily: FONTS.mono,
            fontSize: 16,
            fontWeight: 600,
            padding: "8px 18px",
            letterSpacing: "0.1em",
            textTransform: "uppercase",
          }}
        >
          No VM · No container · No sandbox
        </div>

        <h1
          style={{
            ...revealStyle(frame, 16, 16, 16),
            fontFamily: FONTS.mono,
            fontSize: 112,
            fontWeight: 700,
            letterSpacing: "-0.04em",
            margin: 0,
            lineHeight: 1.0,
          }}
        >
          safe<span style={{ color: COLORS.emerald }}>script</span>
        </h1>

        <p
          style={{
            ...revealStyle(frame, 30, 14, 14),
            fontFamily: FONTS.sans,
            fontSize: 38,
            color: COLORS.muted,
            margin: 0,
            maxWidth: 960,
            lineHeight: 1.35,
          }}
        >
          Never review the code.{" "}
          <span style={{ color: COLORS.fg, fontWeight: 500 }}>
            Review the policy.
          </span>
        </p>

        <div
          style={{
            display: "flex",
            gap: 20,
            marginTop: 14,
            flexWrap: "wrap",
            justifyContent: "center",
          }}
        >
          {PILLS.map((text, idx) => (
            <div
              key={text}
              style={{
                ...revealStyle(frame, 44 + idx * STAGGER, 10, 12),
                border: `1px solid ${
                  idx === 0 ? COLORS.emeraldBorder : COLORS.borderStrong
                }`,
                backgroundColor: idx === 0 ? COLORS.emerald : COLORS.surface,
                color: idx === 0 ? "#0d1117" : COLORS.fg,
                fontFamily: FONTS.mono,
                fontSize: 21,
                fontWeight: idx === 0 ? 700 : 500,
                padding: "16px 28px",
              }}
            >
              {text}
            </div>
          ))}
        </div>
      </div>
    </SceneShell>
  );
};
