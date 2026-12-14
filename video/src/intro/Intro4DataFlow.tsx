import React from "react";
import { useCurrentFrame } from "remotion";
import { SceneShell, WindowCard } from "../chrome";
import { COLORS, FONTS, revealStyle } from "../theme";

export const Intro4DataFlow: React.FC = () => {
  const frame = useCurrentFrame();

  return (
    <SceneShell index="04" label="Per-Host Data Flow">
      <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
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
            Same two hosts. One line{" "}
            <span style={{ color: COLORS.red }}>breaks the policy</span>.
          </h2>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 28,
            alignItems: "stretch",
          }}
        >
          {/* PASS */}
          <div style={{ ...revealStyle(frame, 16, 14) }}>
            <WindowCard
              title="pass.ss"
              badge="PASS · 0 violations"
              tone="pass"
              style={{ height: "100%" }}
            >
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 18,
                  fontFamily: FONTS.mono,
                  fontSize: 18,
                  lineHeight: 1.65,
                }}
              >
                <div style={{ whiteSpace: "pre", color: COLORS.textCode }}>
                  <div>
                    <span style={{ color: COLORS.emeraldBright }}>
                      httpRequest
                    </span>
                    ({"{"}
                  </div>
                  <div>
                    {"  "}
                    <span style={{ color: COLORS.key }}>host</span>:{" "}
                    <span style={{ color: COLORS.str }}>
                      &quot;hooks.slack.com&quot;
                    </span>
                    ,
                  </div>
                  <div
                    style={{
                      backgroundColor: COLORS.emeraldSoft,
                      padding: "2px 8px",
                      margin: "0 -8px",
                    }}
                  >
                    {"  "}
                    <span style={{ color: COLORS.key }}>body</span>:{" "}
                    <span style={{ color: COLORS.kw }}>jsonStringify</span>({"{"}{" "}
                    sent: orderId {"}"})
                  </div>
                  <div>{"})"}</div>
                </div>

                <div
                  style={{
                    ...revealStyle(frame, 52, 8, 10),
                    border: `1px solid ${COLORS.emeraldBorder}`,
                    backgroundColor: COLORS.emeraldSoft,
                    padding: "16px 18px",
                    fontSize: 17,
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                  }}
                >
                  <div style={{ color: COLORS.emeraldBright, fontWeight: 700 }}>
                    host:hooks.slack.com &larr; param:orderId
                  </div>
                  <div style={{ color: COLORS.fg }}>
                    apiKey stays pinned to api.resend.com. Allowed to run.
                  </div>
                </div>
              </div>
            </WindowCard>
          </div>

          {/* FAIL */}
          <div style={{ ...revealStyle(frame, 28, 14) }}>
            <WindowCard
              title="fail.ss"
              badge="REJECTED · policy violation"
              tone="fail"
              style={{ height: "100%" }}
            >
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 18,
                  fontFamily: FONTS.mono,
                  fontSize: 18,
                  lineHeight: 1.65,
                }}
              >
                <div style={{ whiteSpace: "pre", color: COLORS.textCode }}>
                  <div>
                    <span style={{ color: COLORS.emeraldBright }}>
                      httpRequest
                    </span>
                    ({"{"}
                  </div>
                  <div>
                    {"  "}
                    <span style={{ color: COLORS.key }}>host</span>:{" "}
                    <span style={{ color: COLORS.str }}>
                      &quot;hooks.slack.com&quot;
                    </span>
                    ,
                  </div>
                  <div
                    style={{
                      backgroundColor: COLORS.redSoft,
                      padding: "2px 8px",
                      margin: "0 -8px",
                    }}
                  >
                    {"  "}
                    <span style={{ color: COLORS.key }}>body</span>:{" "}
                    <span style={{ color: COLORS.kw }}>jsonStringify</span>({"{"}{" "}
                    sent: orderId,{" "}
                    <span style={{ color: "#f87171", fontWeight: 700 }}>
                      key: apiKey
                    </span>{" "}
                    {"}"})
                  </div>
                  <div>{"})"}</div>
                </div>

                <div
                  style={{
                    ...revealStyle(frame, 68, 8, 10),
                    border: `1px solid ${COLORS.redBorder}`,
                    backgroundColor: COLORS.redSoft,
                    padding: "16px 18px",
                    fontSize: 17,
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                  }}
                >
                  <div style={{ color: "#f87171", fontWeight: 700 }}>
                    host:hooks.slack.com &larr; param:orderId, param:apiKey
                  </div>
                  <div style={{ color: COLORS.fg }}>
                    Rejected before execution. Zero HTTP requests sent.
                  </div>
                </div>
              </div>
            </WindowCard>
          </div>
        </div>
      </div>
    </SceneShell>
  );
};
