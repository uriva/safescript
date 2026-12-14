import React from "react";
import { useCurrentFrame } from "remotion";
import { SceneShell, WindowCard } from "../chrome";
import { COLORS, FONTS, revealStyle, smoothProgress } from "../theme";

type PolicyProof = {
  readonly scope: string;
  readonly guarantee: string;
  readonly app: string;
  readonly revealAt: number;
  readonly checkAt: number;
};

const PROOFS: readonly PolicyProof[] = [
  {
    scope: "GET /accounts, /messages, /balances",
    guarantee: "hosts: [] · secrets: [] · db:write: false",
    app: "AgentMail + Split",
    revealAt: 22,
    checkAt: 42,
  },
  {
    scope: "POST /v1/inbound",
    guarantee: "secret:INBOUND_WEBHOOK_SECRET never leaves HMAC verifier",
    app: "AgentMail",
    revealAt: 36,
    checkAt: 60,
  },
  {
    scope: "RESEND / GEMINI / POSTHOG keys",
    guarantee: "Host-injected on exact host only, never enters script",
    app: "AgentMail",
    revealAt: 50,
    checkAt: 78,
  },
  {
    scope: "DELETE /api/groups/:id/members/:mid",
    guarantee: "hosts: [] · zero outbound network calls",
    app: "Split",
    revealAt: 64,
    checkAt: 96,
  },
];

export const Scene5StaticProofs: React.FC = () => {
  const frame = useCurrentFrame();
  const allDone = frame >= 114;

  return (
    <SceneShell index="05" label="Startup Verification">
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
            Least privilege checked at{" "}
            <span style={{ color: COLORS.emerald }}>startup</span>, not review
          </h2>
        </div>

        <div style={{ ...revealStyle(frame, 14, 14) }}>
          <WindowCard
            title="app.verifyPolicies()"
            badge={allDone ? "54 / 54 handlers pass" : "checking AST signatures..."}
            tone={allDone ? "pass" : "neutral"}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              {PROOFS.map((proof) => {
                const rowStyle = revealStyle(frame, proof.revealAt, 10, 10);
                const checked = smoothProgress(frame, proof.checkAt, 8);
                return (
                  <div
                    key={proof.scope}
                    style={{
                      ...rowStyle,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 24,
                      padding: "18px 22px",
                      border: `1px solid ${
                        checked > 0.5 ? COLORS.emeraldBorder : COLORS.border
                      }`,
                      backgroundColor:
                        checked > 0.5
                          ? "rgba(16, 185, 129, 0.06)"
                          : COLORS.codeBar,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 14,
                        }}
                      >
                        <span
                          style={{
                            fontFamily: FONTS.mono,
                            fontSize: 21,
                            fontWeight: 600,
                            color: COLORS.fg,
                          }}
                        >
                          {proof.scope}
                        </span>
                        <span
                          style={{
                            fontFamily: FONTS.mono,
                            fontSize: 13,
                            color: COLORS.dim,
                            border: `1px solid ${COLORS.border}`,
                            padding: "2px 8px",
                          }}
                        >
                          {proof.app}
                        </span>
                      </div>
                      <span
                        style={{
                          fontFamily: FONTS.mono,
                          fontSize: 18,
                          color: COLORS.muted,
                        }}
                      >
                        {proof.guarantee}
                      </span>
                    </div>

                    <span
                      style={{
                        opacity: 0.25 + checked * 0.75,
                        border: `1px solid ${
                          checked > 0.5 ? COLORS.emeraldBorder : COLORS.border
                        }`,
                        backgroundColor:
                          checked > 0.5 ? COLORS.emeraldSoft : "transparent",
                        color:
                          checked > 0.5 ? COLORS.emeraldBright : COLORS.dim,
                        fontFamily: FONTS.mono,
                        fontSize: 15,
                        fontWeight: 700,
                        padding: "6px 14px",
                        letterSpacing: "0.08em",
                        flexShrink: 0,
                      }}
                    >
                      {checked > 0.5 ? "PROVEN" : "SCAN"}
                    </span>
                  </div>
                );
              })}

              {/* Summary footer */}
              <div
                style={{
                  ...revealStyle(frame, 114, 8, 12),
                  marginTop: 8,
                  padding: "16px 22px",
                  border: `1px solid ${COLORS.emeraldBorder}`,
                  backgroundColor: COLORS.emeraldSoft,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  fontFamily: FONTS.mono,
                  fontSize: 19,
                }}
              >
                <span style={{ color: COLORS.emeraldBright, fontWeight: 700 }}>
                  0 unauthorized hosts · 0 secret leaks · 0 GET ledger writes
                </span>
                <span style={{ color: COLORS.fg }}>
                  explicitDataFlow + dataFlow
                </span>
              </div>
            </div>
          </WindowCard>
        </div>
      </div>
    </SceneShell>
  );
};
