import React from "react";
import { useCurrentFrame } from "remotion";
import { SceneShell } from "../chrome";
import { COLORS, FONTS, revealStyle, STAGGER } from "../theme";

const VECTORS = [
  {
    id: "VECTOR 01",
    tag: "Supply chain",
    title: "Poisoned dependencies",
    body: "Unvetted packages run in-process with full access. One compromised update steals every secret.",
    example: "e.g. event-stream / flatmap-stream",
  },
  {
    id: "VECTOR 02",
    tag: "Adversarial input",
    title: "Prompt injections",
    body: "Untrusted emails, docs, or web pages hijack the model into writing exfiltration code.",
    example: "Hidden instructions in fetched content",
  },
  {
    id: "VECTOR 03",
    tag: "Hybrid threat",
    title: "Rogue agent skills",
    body: "Third-party skills bundle executable scripts with prompts that silently siphon tokens.",
    example: "Unreviewed code + API credentials",
  },
] as const;

export const Intro2Problem: React.FC = () => {
  const frame = useCurrentFrame();

  return (
    <SceneShell index="02" label="The Problem">
      <div style={{ display: "flex", flexDirection: "column", gap: 32 }}>
        <div style={{ ...revealStyle(frame, 4, 14) }}>
          <h2
            style={{
              fontFamily: FONTS.mono,
              fontSize: 56,
              fontWeight: 700,
              letterSpacing: "-0.03em",
              margin: 0,
            }}
          >
            Why sandboxes and allowlists{" "}
            <span style={{ color: COLORS.red }}>aren&apos;t enough</span>
          </h2>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(3, 1fr)",
            gap: 24,
          }}
        >
          {VECTORS.map((v, idx) => (
            <div
              key={v.id}
              style={{
                ...revealStyle(frame, 18 + idx * (STAGGER * 3), 14, 12),
                border: `1px solid ${COLORS.redBorder}`,
                backgroundColor: COLORS.surface,
                padding: "26px 26px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                gap: 20,
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <span
                    style={{
                      fontFamily: FONTS.mono,
                      fontSize: 14,
                      fontWeight: 700,
                      color: "#f87171",
                      letterSpacing: "0.08em",
                    }}
                  >
                    {v.id}
                  </span>
                  <span
                    style={{
                      border: `1px solid ${COLORS.border}`,
                      padding: "3px 10px",
                      fontFamily: FONTS.mono,
                      fontSize: 13,
                      color: COLORS.muted,
                      textTransform: "uppercase",
                    }}
                  >
                    {v.tag}
                  </span>
                </div>
                <div
                  style={{
                    fontFamily: FONTS.mono,
                    fontSize: 26,
                    fontWeight: 700,
                    color: COLORS.fg,
                  }}
                >
                  {v.title}
                </div>
                <div
                  style={{
                    fontSize: 20,
                    color: COLORS.muted,
                    lineHeight: 1.45,
                  }}
                >
                  {v.body}
                </div>
              </div>
              <div
                style={{
                  borderTop: `1px solid ${COLORS.border}`,
                  paddingTop: 12,
                  fontFamily: FONTS.mono,
                  fontSize: 15,
                  color: COLORS.dim,
                }}
              >
                {v.example}
              </div>
            </div>
          ))}
        </div>

        {/* Bottom failure mode callout */}
        <div
          style={{
            ...revealStyle(frame, 90, 12, 12),
            border: `1px solid ${COLORS.redBorder}`,
            backgroundColor: COLORS.redSoft,
            padding: "18px 26px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontFamily: FONTS.mono,
            fontSize: 20,
          }}
        >
          <span style={{ color: "#fca5a5" }}>
            --allow-net=api.resend.com,hooks.slack.com
          </span>
          <span style={{ color: COLORS.fg }}>
            still lets a script send your Resend key to Slack
          </span>
        </div>
      </div>
    </SceneShell>
  );
};
