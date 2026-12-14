import React from "react";
import { AbsoluteFill } from "remotion";
import { COLORS, FONTS } from "./theme";

export const SceneShell: React.FC<{
  readonly index?: string;
  readonly label?: string;
  readonly children: React.ReactNode;
}> = ({ index, label, children }) => (
  <AbsoluteFill
    style={{
      backgroundColor: COLORS.bg,
      color: COLORS.fg,
      fontFamily: FONTS.sans,
      overflow: "hidden",
    }}
  >
    {/* Subtle 64px technical grid matching safescript.cc hero */}
    <AbsoluteFill
      style={{
        backgroundImage: `linear-gradient(to right, rgba(255,255,255,0.035) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.035) 1px, transparent 1px)`,
        backgroundSize: "64px 64px",
      }}
    />
    {/* Soft top emerald radial wash + bottom vignette */}
    <AbsoluteFill
      style={{
        background:
          "radial-gradient(ellipse 70% 45% at 50% 0%, rgba(16,185,129,0.08), transparent 70%), linear-gradient(to bottom, transparent 60%, rgba(10,12,16,0.55) 100%)",
      }}
    />

    {/* Top header bar */}
    {index && label && (
      <div
        style={{
          position: "absolute",
          top: 52,
          left: 88,
          right: 88,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          zIndex: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <span
            style={{
              fontFamily: FONTS.mono,
              fontSize: 18,
              fontWeight: 600,
              color: COLORS.emerald,
              letterSpacing: "0.08em",
            }}
          >
            {index}
          </span>
          <span
            style={{
              width: 28,
              height: 1,
              backgroundColor: COLORS.borderStrong,
            }}
          />
          <span
            style={{
              fontFamily: FONTS.mono,
              fontSize: 16,
              fontWeight: 500,
              color: COLORS.muted,
              letterSpacing: "0.14em",
              textTransform: "uppercase",
            }}
          >
            {label}
          </span>
        </div>

        <div
          style={{
            fontFamily: FONTS.mono,
            fontSize: 18,
            fontWeight: 700,
            color: COLORS.dim,
            letterSpacing: "-0.02em",
          }}
        >
          safe<span style={{ color: COLORS.emerald }}>script</span>.cc
        </div>
      </div>
    )}

    {/* Main stage */}
    <AbsoluteFill
      style={{
        padding: index ? "104px 88px 132px 88px" : "80px 88px 132px 88px",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
      }}
    >
      {children}
    </AbsoluteFill>
  </AbsoluteFill>
);

export type SubtitleCue = {
  readonly startFrame: number;
  readonly endFrame: number;
  readonly text: string;
};

export const SubtitleOverlay: React.FC<{
  readonly frame: number;
  readonly cues: readonly SubtitleCue[];
}> = ({ frame, cues }) => {
  const active = cues.find(
    (c) => frame >= c.startFrame && frame <= c.endFrame + 4,
  );
  if (!active) return null;

  return (
    <div
      style={{
        position: "absolute",
        left: 88,
        right: 88,
        bottom: 28,
        display: "flex",
        justifyContent: "center",
        pointerEvents: "none",
        zIndex: 40,
      }}
    >
      <div
        style={{
          backgroundColor: "rgba(15, 17, 22, 0.90)",
          border: `1px solid ${COLORS.borderStrong}`,
          padding: "12px 26px",
          maxWidth: 1380,
          textAlign: "center",
          fontFamily: FONTS.sans,
          fontSize: 27,
          fontWeight: 500,
          lineHeight: 1.35,
          color: COLORS.fg,
          letterSpacing: "-0.005em",
        }}
      >
        {active.text}
      </div>
    </div>
  );
};

export const WindowCard: React.FC<{
  readonly title: string;
  readonly badge?: string;
  readonly tone?: "neutral" | "pass" | "fail";
  readonly style?: React.CSSProperties;
  readonly children: React.ReactNode;
}> = ({ title, badge, tone = "neutral", style, children }) => {
  const borderColor =
    tone === "pass"
      ? COLORS.emeraldBorder
      : tone === "fail"
        ? COLORS.redBorder
        : COLORS.border;
  const dotColor = tone === "fail" ? COLORS.red : COLORS.emerald;
  const badgeStyle: React.CSSProperties =
    tone === "pass"
      ? {
          border: `1px solid ${COLORS.emeraldBorder}`,
          backgroundColor: COLORS.emeraldSoft,
          color: COLORS.emeraldBright,
        }
      : tone === "fail"
        ? {
            border: `1px solid ${COLORS.redBorder}`,
            backgroundColor: COLORS.redSoft,
            color: "#f87171",
          }
        : {
            border: `1px solid ${COLORS.border}`,
            backgroundColor: "rgba(255,255,255,0.03)",
            color: COLORS.muted,
          };

  return (
    <div
      style={{
        border: `1px solid ${borderColor}`,
        backgroundColor: COLORS.codeBg,
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        ...style,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "13px 20px",
          backgroundColor: COLORS.codeBar,
          borderBottom: `1px solid ${COLORS.border}`,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span
            style={{
              width: 9,
              height: 9,
              borderRadius: "50%",
              backgroundColor: dotColor,
              display: "inline-block",
            }}
          />
          <span
            style={{
              fontFamily: FONTS.mono,
              fontSize: 16,
              color: COLORS.muted,
            }}
          >
            {title}
          </span>
        </div>
        {badge && (
          <span
            style={{
              ...badgeStyle,
              padding: "4px 10px",
              fontFamily: FONTS.mono,
              fontSize: 13,
              fontWeight: 600,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
            }}
          >
            {badge}
          </span>
        )}
      </div>
      <div style={{ padding: "22px 26px", flex: 1 }}>{children}</div>
    </div>
  );
};
