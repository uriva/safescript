import React from "react";
import { useCurrentFrame } from "remotion";
import { SceneShell, WindowCard } from "../chrome";
import { COLORS, FONTS, revealStyle, STAGGER } from "../theme";

export const Scene4EffectsDI: React.FC = () => {
  const frame = useCurrentFrame();

  return (
    <SceneShell index="04" label="Dependency Injection">
      <div style={{ display: "flex", flexDirection: "column", gap: 34 }}>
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
            Mocking without threading{" "}
            <span style={{ color: COLORS.emerald }}>ctx</span> everywhere
          </h2>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 32,
            alignItems: "stretch",
          }}
        >
          {/* Left: TypeScript DI plumbing */}
          <div style={{ ...revealStyle(frame, 16, 16) }}>
            <WindowCard
              title="TypeScript explicit DI"
              badge="Plumbing down every layer"
              tone="fail"
              style={{ height: "100%" }}
            >
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 18,
                  fontFamily: FONTS.mono,
                  fontSize: 20,
                  lineHeight: 1.5,
                }}
              >
                {[
                  {
                    fn: "handleCreateExpense",
                    args: "(ctx, db, fetcher, now, id, body)",
                  },
                  {
                    fn: "listMemberRows",
                    args: "(ctx.db, groupId)",
                  },
                  {
                    fn: "convertToBase",
                    args: "(ctx.db, ctx.fetcher, ctx.now, amt)",
                  },
                ].map((layer, idx) => (
                  <div
                    key={layer.fn}
                    style={{
                      ...revealStyle(frame, 26 + idx * 10, 10, 10),
                      border: `1px solid ${COLORS.border}`,
                      backgroundColor: COLORS.codeBar,
                      padding: "16px 20px",
                    }}
                  >
                    <span style={{ color: COLORS.fg }}>{layer.fn}</span>
                    <span style={{ color: "#f87171" }}>{layer.args}</span>
                  </div>
                ))}
                <div
                  style={{
                    ...revealStyle(frame, 62, 8, 10),
                    fontFamily: FONTS.sans,
                    fontSize: 20,
                    color: COLORS.muted,
                    marginTop: 4,
                  }}
                >
                  Either thread a ServiceContext through dozens of helpers, or
                  reach into global singletons and fight shared test state.
                </div>
              </div>
            </WindowCard>
          </div>

          {/* Right: SafeScript algebraic effects */}
          <div style={{ ...revealStyle(frame, 28, 16) }}>
            <WindowCard
              title="safescript · host ops + override()"
              badge="Algebraic effects by default"
              tone="pass"
              style={{ height: "100%" }}
            >
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 18,
                  fontFamily: FONTS.mono,
                  fontSize: 20,
                  lineHeight: 1.5,
                }}
              >
                {[
                  { fn: "fetchLiveUsdRates", args: "()", note: "// 0 args" },
                  {
                    fn: "listMemberRows",
                    args: "(groupId)",
                    note: "// just the data",
                  },
                ].map((layer, idx) => (
                  <div
                    key={layer.fn}
                    style={{
                      ...revealStyle(frame, 40 + idx * STAGGER * 2, 10, 10),
                      border: `1px solid ${COLORS.emeraldBorder}`,
                      backgroundColor: COLORS.emeraldSoft,
                      padding: "16px 20px",
                      display: "flex",
                      justifyContent: "space-between",
                    }}
                  >
                    <span>
                      <span style={{ color: COLORS.fg }}>{layer.fn}</span>
                      <span style={{ color: COLORS.emeraldBright }}>
                        {layer.args}
                      </span>
                    </span>
                    <span style={{ color: COLORS.muted, fontSize: 17 }}>
                      {layer.note}
                    </span>
                  </div>
                ))}

                {/* override snippet */}
                <div
                  style={{
                    ...revealStyle(frame, 66, 12, 12),
                    border: `1px solid ${COLORS.borderStrong}`,
                    backgroundColor: COLORS.codeBar,
                    padding: "18px 20px",
                    fontSize: 19,
                    lineHeight: 1.6,
                  }}
                >
                  <div style={{ color: COLORS.dim, fontSize: 16 }}>
                    // In .ss tests, swap any op transitively down the call graph
                  </div>
                  <div>
                    mocked ={" "}
                    <span style={{ color: COLORS.emeraldBright }}>override</span>
                    (fetchLiveUsdRates, {"{"}
                  </div>
                  <div style={{ paddingLeft: 24 }}>
                    <span style={{ color: COLORS.key }}>httpRequest</span>:{" "}
                    <span style={{ color: COLORS.str }}>mockHttp</span>
                  </div>
                  <div>{"})"}</div>
                </div>
              </div>
            </WindowCard>
          </div>
        </div>

        {/* Bottom caption */}
        <p
          style={{
            ...revealStyle(frame, 88, 10, 12),
            fontSize: 26,
            color: COLORS.muted,
            margin: 0,
          }}
        >
          Every test spins up an isolated in-memory DB, mock fetch, and frozen
          clock with zero globals and zero signature changes.
        </p>
      </div>
    </SceneShell>
  );
};
