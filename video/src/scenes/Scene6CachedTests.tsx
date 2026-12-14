import React from "react";
import { useCurrentFrame } from "remotion";
import { SceneShell, WindowCard } from "../chrome";
import { COLORS, FONTS, revealStyle } from "../theme";

export const Scene6CachedTests: React.FC = () => {
  const frame = useCurrentFrame();

  return (
    <SceneShell index="06" label="Deterministic Test Cache">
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
            Don&apos;t re-run{" "}
            <span style={{ color: COLORS.emerald }}>unchanged</span> tests
          </h2>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "0.92fr 1.08fr",
            gap: 28,
            alignItems: "stretch",
          }}
        >
          {/* Left: small diff editing only mul() */}
          <div style={{ ...revealStyle(frame, 14, 14) }}>
            <WindowCard
              title="scripts/math.ss"
              badge="1 function edited"
              tone="neutral"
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
                }}
              >
                <div style={{ color: COLORS.dim }}>{"  // unchanged"}</div>
                <div style={{ whiteSpace: "pre" }}>
                  {"  add = (x: number, y: number) => x + y"}
                </div>
                <div style={{ height: 14 }} />
                <div style={{ color: COLORS.dim }}>
                  {"  // unchanged (mocked via override)"}
                </div>
                <div style={{ whiteSpace: "pre" }}>
                  {"  fetchStatus = (host: string) => {"}
                </div>
                <div style={{ whiteSpace: "pre" }}>
                  {'    res = httpRequest({ host, path: "/health" })'}
                </div>
                <div style={{ whiteSpace: "pre" }}>
                  {"    return res.status"}
                </div>
                <div style={{ whiteSpace: "pre" }}>{"  }"}</div>
                <div style={{ height: 14 }} />
                <div
                  style={{
                    whiteSpace: "pre",
                    backgroundColor: COLORS.redSoft,
                    color: "#f87171",
                    padding: "2px 8px",
                    margin: "0 -8px",
                  }}
                >
                  {"- mul = (x: number, y: number) => x * y"}
                </div>
                <div
                  style={{
                    whiteSpace: "pre",
                    backgroundColor: COLORS.emeraldSoft,
                    color: COLORS.emeraldBright,
                    padding: "2px 8px",
                    margin: "0 -8px",
                  }}
                >
                  {"+ mul = (x: number, y: number) => x * y * 2"}
                </div>
              </div>
            </WindowCard>
          </div>

          {/* Right: terminal output of safescript test */}
          <div style={{ ...revealStyle(frame, 26, 14) }}>
            <WindowCard
              title="safescript test"
              badge=".safescript/test-cache.json"
              tone="pass"
              style={{ height: "100%" }}
            >
              <div
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 20,
                  lineHeight: 1.9,
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                }}
              >
                <div style={{ ...revealStyle(frame, 34, 8, 8) }}>
                  <span style={{ color: COLORS.emerald }}>$</span>{" "}
                  <span style={{ color: COLORS.fg, fontWeight: 600 }}>
                    safescript test
                  </span>
                </div>

                {[
                  {
                    name: "testAdd",
                    status: "(cached)",
                    meta: "sha256:9a3f...e1",
                    cached: true,
                    at: 52,
                  },
                  {
                    name: "testMockedHttp",
                    status: "(cached)",
                    meta: "sha256:4c12...b8",
                    cached: true,
                    at: 64,
                  },
                  {
                    name: "testMul",
                    status: "",
                    meta: "re-ran · 1.2ms",
                    cached: false,
                    at: 80,
                  },
                ].map((row) => (
                  <div
                    key={row.name}
                    style={{
                      ...revealStyle(frame, row.at, 8, 10),
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "10px 16px",
                      backgroundColor: row.cached
                        ? "rgba(16,185,129,0.07)"
                        : COLORS.codeBar,
                      border: `1px solid ${
                        row.cached ? COLORS.emeraldBorder : COLORS.border
                      }`,
                    }}
                  >
                    <div>
                      <span style={{ color: COLORS.emeraldBright, fontWeight: 700 }}>
                        ok
                      </span>{" "}
                      <span style={{ color: COLORS.fg }}>{row.name}</span>{" "}
                      {row.status && (
                        <span style={{ color: COLORS.emeraldBright }}>
                          {row.status}
                        </span>
                      )}
                    </div>
                    <span style={{ color: COLORS.dim, fontSize: 16 }}>
                      {row.meta}
                    </span>
                  </div>
                ))}

                <div
                  style={{
                    ...revealStyle(frame, 102, 8, 10),
                    marginTop: 8,
                    paddingTop: 14,
                    borderTop: `1px solid ${COLORS.border}`,
                    color: COLORS.fg,
                    fontWeight: 700,
                    fontSize: 22,
                  }}
                >
                  3/3 passed{" "}
                  <span style={{ color: COLORS.emeraldBright }}>
                    (2 cached)
                  </span>
                </div>
              </div>
            </WindowCard>
          </div>
        </div>

        <p
          style={{
            ...revealStyle(frame, 114, 10, 12),
            fontSize: 26,
            color: COLORS.muted,
            margin: 0,
          }}
        >
          No hidden globals, no implicit imports. Deterministic tests hash their
          normalized call graph, so edits only re-run what they actually touch.
        </p>
      </div>
    </SceneShell>
  );
};
