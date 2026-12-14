import React from "react";
import { useCurrentFrame } from "remotion";
import { SceneShell, WindowCard } from "../chrome";
import { COLORS, FONTS, revealStyle, STAGGER } from "../theme";

export const Intro3Signature: React.FC = () => {
  const frame = useCurrentFrame();

  return (
    <SceneShell index="03" label="Static Signatures">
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
            Every script compiles to an{" "}
            <span style={{ color: COLORS.emerald }}>exact signature</span>
          </h2>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1.02fr 0.98fr",
            gap: 28,
            alignItems: "stretch",
          }}
        >
          {/* Left: script */}
          <div style={{ ...revealStyle(frame, 16, 14) }}>
            <WindowCard
              title="send-receipt.ss"
              badge="Turing-incomplete AST"
              tone="neutral"
              style={{ height: "100%" }}
            >
              <div
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 18,
                  lineHeight: 1.68,
                  color: COLORS.textCode,
                  whiteSpace: "pre",
                }}
              >
                <div>
                  sendReceipt = (orderId:{" "}
                  <span style={{ color: COLORS.warn }}>string</span>, apiKey:{" "}
                  <span style={{ color: COLORS.warn }}>string</span>) =&gt; {"{"}
                </div>
                <div>
                  {"  "}res ={" "}
                  <span style={{ color: COLORS.emeraldBright }}>
                    httpRequest
                  </span>
                  ({"{"}
                </div>
                <div>
                  {"    "}
                  <span style={{ color: COLORS.key }}>host</span>:{" "}
                  <span style={{ color: COLORS.str }}>
                    &quot;api.resend.com&quot;
                  </span>
                  , <span style={{ color: COLORS.key }}>method</span>:{" "}
                  <span style={{ color: COLORS.str }}>&quot;POST&quot;</span>,
                </div>
                <div>
                  {"    "}
                  <span style={{ color: COLORS.key }}>headers</span>: {"{"}{" "}
                  Authorization:{" "}
                  <span style={{ color: COLORS.str }}>
                    `Bearer ${"{apiKey}"}`
                  </span>{" "}
                  {"}"},
                </div>
                <div>
                  {"    "}
                  <span style={{ color: COLORS.key }}>body</span>:{" "}
                  <span style={{ color: COLORS.kw }}>jsonStringify</span>({"{"}{" "}
                  orderId {"}"}),
                </div>
                <div>{"  })"}</div>
                <div>
                  {"  "}
                  <span style={{ color: COLORS.emeraldBright }}>
                    httpRequest
                  </span>
                  ({"{"} <span style={{ color: COLORS.key }}>host</span>:{" "}
                  <span style={{ color: COLORS.str }}>
                    &quot;hooks.slack.com&quot;
                  </span>
                  ,
                </div>
                <div>
                  {"    "}
                  <span style={{ color: COLORS.key }}>body</span>:{" "}
                  <span style={{ color: COLORS.kw }}>jsonStringify</span>({"{"}{" "}
                  sent: orderId {"}"}) {"}"})
                </div>
                <div>
                  {"  "}
                  <span style={{ color: COLORS.kw }}>return</span> res.status
                </div>
                <div>{"}"}</div>
              </div>
            </WindowCard>
          </div>

          {/* Right: computed static signature */}
          <div style={{ ...revealStyle(frame, 30, 14) }}>
            <WindowCard
              title="computeSignature(program)"
              badge="Analyzed before execution"
              tone="pass"
              style={{ height: "100%" }}
            >
              <div
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 18,
                  lineHeight: 1.72,
                  color: COLORS.textCode,
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                {[
                  {
                    k: "hosts",
                    v: '["api.resend.com", "hooks.slack.com"]',
                    color: COLORS.str,
                  },
                  {
                    k: "envReads",
                    v: "[]",
                    color: COLORS.fg,
                  },
                  {
                    k: "dataFlow",
                    v: "{",
                    color: COLORS.dim,
                  },
                  {
                    k: "  host:api.resend.com",
                    v: '["param:apiKey", "param:orderId"]',
                    color: COLORS.emeraldBright,
                  },
                  {
                    k: "  host:hooks.slack.com",
                    v: '["param:orderId"]',
                    color: COLORS.emeraldBright,
                  },
                  {
                    k: "}",
                    v: "",
                    color: COLORS.dim,
                  },
                  {
                    k: "complexity",
                    v: '"O(1)"   // guaranteed termination',
                    color: COLORS.warn,
                  },
                ].map((line, idx) => (
                  <div
                    key={line.k}
                    style={{
                      ...revealStyle(frame, 48 + idx * STAGGER, 6, 8),
                      whiteSpace: "pre",
                    }}
                  >
                    <span style={{ color: COLORS.key }}>{line.k}</span>
                    {line.v && (
                      <>
                        <span style={{ color: COLORS.dim }}>: </span>
                        <span style={{ color: line.color }}>{line.v}</span>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </WindowCard>
          </div>
        </div>
      </div>
    </SceneShell>
  );
};
