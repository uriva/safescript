import React from "react";
import { useCurrentFrame } from "remotion";
import { SceneShell } from "../chrome";
import { COLORS, FONTS, revealStyle, smoothProgress, STAGGER } from "../theme";

const REMOVED_CONSTRUCTS = [
  "for",
  "while",
  "recursion",
  "try / catch",
  "async / await",
  "let",
] as const;

export const Scene1Question: React.FC = () => {
  const frame = useCurrentFrame();

  return (
    <SceneShell index="01" label="The Question">
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 36,
          maxWidth: 1460,
        }}
      >
        {/* Wordmark */}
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
              fontSize: 30,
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
              fontSize: 14,
              fontWeight: 600,
              padding: "5px 12px",
              letterSpacing: "0.08em",
              textTransform: "uppercase",
            }}
          >
            Turing-incomplete by design
          </span>
        </div>

        {/* Hero Headline */}
        <h1
          style={{
            ...revealStyle(frame, 12, 18, 16),
            fontFamily: FONTS.mono,
            fontSize: 70,
            fontWeight: 700,
            lineHeight: 1.12,
            letterSpacing: "-0.03em",
            margin: 0,
            color: COLORS.fg,
          }}
        >
          Does removing half the language
          <br />
          make real backends{" "}
          <span style={{ color: COLORS.emerald }}>simpler</span>?
        </h1>

        {/* Removed constructs row with crisp red strikethrough sweep */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 16, marginTop: 8 }}>
          {REMOVED_CONSTRUCTS.map((item, idx) => {
            const appearDelay = 30 + idx * STAGGER;
            const strikeDelay = 48 + idx * STAGGER;
            const strikeProgress = smoothProgress(frame, strikeDelay, 10);
            return (
              <div
                key={item}
                style={{
                  ...revealStyle(frame, appearDelay, 12, 10),
                  position: "relative",
                  border: `1px solid ${
                    strikeProgress > 0.5 ? COLORS.redBorder : COLORS.borderStrong
                  }`,
                  backgroundColor:
                    strikeProgress > 0.5
                      ? COLORS.redSoft
                      : "rgba(255,255,255,0.03)",
                  padding: "12px 22px",
                  fontFamily: FONTS.mono,
                  fontSize: 22,
                  color: strikeProgress > 0.5 ? COLORS.muted : COLORS.fg,
                }}
              >
                {item}
                <div
                  style={{
                    position: "absolute",
                    left: 10,
                    right: 10,
                    top: "50%",
                    height: 2,
                    backgroundColor: COLORS.red,
                    transform: `scaleX(${strikeProgress})`,
                    transformOrigin: "left center",
                  }}
                />
              </div>
            );
          })}
        </div>

        {/* Supporting statement */}
        <p
          style={{
            ...revealStyle(frame, 88, 14, 14),
            fontFamily: FONTS.sans,
            fontSize: 32,
            lineHeight: 1.45,
            color: COLORS.muted,
            margin: "12px 0 0 0",
            maxWidth: 1120,
          }}
        >
          We rewrote two production TypeScript backends into{" "}
          <span style={{ color: COLORS.fg, fontWeight: 500 }}>safescript</span>,
          keeping every route and test suite intact, to see what actually
          happens.
        </p>
      </div>
    </SceneShell>
  );
};
