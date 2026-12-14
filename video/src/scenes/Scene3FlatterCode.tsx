import React from "react";
import { useCurrentFrame } from "remotion";
import { SceneShell, WindowCard } from "../chrome";
import { COLORS, FONTS, revealStyle, STAGGER } from "../theme";

const CALLOUTS = [
  {
    title: "Non-throwing ops",
    body: "httpRequest & tryJsonParse return { ok, ... } values instead of throwing.",
  },
  {
    title: "Bounded reduce + sortBy",
    body: "Replaces mutable while loops with provably terminating pipelines.",
  },
  {
    title: "No async coloring",
    body: "Code reads synchronously. map and filter run in parallel automatically.",
  },
] as const;

export const Scene3FlatterCode: React.FC = () => {
  const frame = useCurrentFrame();

  return (
    <SceneShell index="03" label="Flatter Code">
      <div style={{ display: "flex", flexDirection: "column", gap: 30 }}>
        {/* Headline */}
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
            Where the noise disappeared
          </h2>
        </div>

        {/* Side-by-side code comparison */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "0.95fr 1.05fr",
            gap: 28,
            alignItems: "stretch",
          }}
        >
          {/* TypeScript before */}
          <div style={{ ...revealStyle(frame, 14, 16) }}>
            <WindowCard
              title="worker/lib/fx.ts"
              badge="248 LOC · TypeScript"
              tone="fail"
              style={{ height: "100%" }}
            >
              <pre
                style={{
                  margin: 0,
                  fontFamily: FONTS.mono,
                  fontSize: 18,
                  lineHeight: 1.62,
                  color: COLORS.textCode,
                  whiteSpace: "pre",
                }}
              >
                <span style={{ color: COLORS.kw }}>async function</span>{" "}
                fetchLiveRates(fetcher: FetchLike) {"{\n"}
                {"  "}
                <span style={{ color: COLORS.kw }}>const</span> ctrl ={" "}
                <span style={{ color: COLORS.kw }}>new</span> AbortController();
                {"\n"}
                {"  "}
                <span style={{ color: COLORS.kw }}>const</span> timer =
                setTimeout(() =&gt; ctrl.abort(), 6000);{"\n"}
                {"  "}
                <span style={{ color: COLORS.red }}>try</span> {"{\n"}
                {"    "}
                <span style={{ color: COLORS.kw }}>const</span> res ={" "}
                <span style={{ color: COLORS.red }}>await</span> fetcher(url1,{" "}
                {"{ signal: ctrl.signal }"});{"\n"}
                {"    "}
                <span style={{ color: COLORS.kw }}>if</span> (res.ok) {"{\n"}
                {"      "}
                <span style={{ color: COLORS.red }}>try</span> {"{\n"}
                {"        "}
                <span style={{ color: COLORS.kw }}>const</span> data ={" "}
                <span style={{ color: COLORS.red }}>await</span> res.json();
                {"\n"}
                {"        "}
                <span style={{ color: COLORS.kw }}>if</span> (data?.rates?.EUR){" "}
                <span style={{ color: COLORS.kw }}>return</span> ...;{"\n"}
                {"      "}
                {"}"} <span style={{ color: COLORS.red }}>catch</span> {"{}"}{" "}
                <span style={{ color: COLORS.dim }}>// swallow parse</span>
                {"\n"}
                {"    }"}
                {"\n"}
                {"  }"} <span style={{ color: COLORS.red }}>catch</span> {"{}"}{" "}
                <span style={{ color: COLORS.kw }}>finally</span> {"{"}{" "}
                clearTimeout(timer); {"}"}
                {"\n"}
                {"  "}
                <span style={{ color: COLORS.dim }}>
                  // repeat entire try/catch for fallback provider...
                </span>
                {"\n"}
                {"}"}
              </pre>
            </WindowCard>
          </div>

          {/* SafeScript after */}
          <div style={{ ...revealStyle(frame, 28, 16) }}>
            <WindowCard
              title="fx.ss"
              badge="124 LOC · -50%"
              tone="pass"
              style={{ height: "100%" }}
            >
              <pre
                style={{
                  margin: 0,
                  fontFamily: FONTS.mono,
                  fontSize: 18,
                  lineHeight: 1.62,
                  color: COLORS.textCode,
                  whiteSpace: "pre",
                }}
              >
                fetchLiveUsdRates = () =&gt; {"{\n"}
                {"  "}res1 ={" "}
                <span style={{ color: COLORS.emeraldBright }}>httpRequest</span>
                ({"{"} <span style={{ color: COLORS.key }}>host</span>:{" "}
                <span style={{ color: COLORS.str }}>
                  &quot;open.er-api.com&quot;
                </span>
                ,{"\n"}
                {"    "}
                <span style={{ color: COLORS.key }}>path</span>:{" "}
                <span style={{ color: COLORS.str }}>
                  &quot;/v6/latest/USD&quot;
                </span>{" "}
                {"}"}){"\n"}
                {"  "}
                <span style={{ color: COLORS.kw }}>if</span> res1.ok {"{\n"}
                {"    "}p1 ={" "}
                <span style={{ color: COLORS.emeraldBright }}>
                  tryJsonParse
                </span>
                (res1.body){"\n"}
                {"    "}
                <span style={{ color: COLORS.kw }}>if</span> p1.ok &amp;&amp;{" "}
                <span style={{ color: COLORS.kw }}>typeof</span>{" "}
                p1.value?.rates?.EUR =={" "}
                <span style={{ color: COLORS.str }}>&quot;number&quot;</span>{" "}
                {"{\n"}
                {"      "}
                <span style={{ color: COLORS.kw }}>return</span> {"{"} usdRates:{" "}
                {"{"} ...p1.value.rates, USD: 1 {"}"} {"}"}
                {"\n"}
                {"    }"}
                {"\n"}
                {"  }"}
                {"\n"}
                {"  "}res2 ={" "}
                <span style={{ color: COLORS.emeraldBright }}>httpRequest</span>
                ({"{"} <span style={{ color: COLORS.key }}>host</span>:{" "}
                <span style={{ color: COLORS.str }}>
                  &quot;api.frankfurter.dev&quot;
                </span>
                , ... {"}"}){"\n"}
                {"  "}
                <span style={{ color: COLORS.dim }}>
                  // compiler statically proves exact 2 hosts
                </span>
                {"\n"}
                {"}"}
              </pre>
            </WindowCard>
          </div>
        </div>

        {/* 3 takeaway callouts */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(3, 1fr)",
            gap: 20,
          }}
        >
          {CALLOUTS.map((c, idx) => (
            <div
              key={c.title}
              style={{
                ...revealStyle(frame, 64 + idx * (STAGGER * 2), 12, 12),
                border: `1px solid ${COLORS.border}`,
                backgroundColor: COLORS.surface,
                padding: "18px 22px",
              }}
            >
              <div
                style={{
                  fontFamily: FONTS.mono,
                  fontSize: 19,
                  fontWeight: 700,
                  color: COLORS.emeraldBright,
                  marginBottom: 6,
                }}
              >
                {c.title}
              </div>
              <div
                style={{
                  fontSize: 18,
                  color: COLORS.muted,
                  lineHeight: 1.4,
                }}
              >
                {c.body}
              </div>
            </div>
          ))}
        </div>
      </div>
    </SceneShell>
  );
};
