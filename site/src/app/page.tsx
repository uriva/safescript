import type { Metadata } from "next";
import Link from "next/link";
import { BenchmarksSection } from "@/components/benchmarks-section";
import { ExplainerVideo } from "@/components/explainer-video";
import { InstallTabs } from "@/components/install-tabs";
import { InteractiveProof } from "@/components/interactive-proof";
import { Playground } from "@/components/playground";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { TrackedAnchor } from "@/components/tracked-link";
import { SAFEAPP_URL, TACTICS_URL } from "@/lib/analytics";
import { getVersion } from "@/lib/version";

const HERO_SAFEAPP_URL = SAFEAPP_URL("hero", "primary_cta");
const SECTION_SAFEAPP_URL = SAFEAPP_URL("safeapp_section", "hosted_runtime");

export const metadata: Metadata = {
  alternates: {
    canonical: "https://safescript.cc/",
  },
};

const PILLARS = [
  {
    num: "01",
    title: "Guaranteed halting",
    body: "No loops, no recursion, no dynamic dispatch. Every program compiles to a finite DAG.",
  },
  {
    num: "02",
    title: "Static data-flow proof",
    body: "Literal hosts and column-level taint catch secret leaks before a single op executes.",
  },
  {
    num: "03",
    title: "Zero sandbox overhead",
    body: "Runs inline in Node, Deno, Cloudflare Workers, or the browser. No VM or container.",
  },
] as const;

const SANDBOX_ROWS = [
  { name: "Containers", cold: "500ms-10s", mem: "~35MB+", hermetic: "partial", tone: "bad" },
  { name: "microVMs", cold: "~125ms", mem: "~5MB+", hermetic: "yes", tone: "warn" },
  { name: "V8 Isolates", cold: "~5ms", mem: "~3MB", hermetic: "runtime only", tone: "warn" },
  { name: "Deno perms", cold: "0", mem: "0", hermetic: "no", tone: "bad" },
  { name: "JS sandboxes", cold: "<1ms", mem: "~2MB", hermetic: "varies", tone: "warn" },
  { name: "Wasm", cold: "~10ms", mem: "~2MB", hermetic: "yes", tone: "warn" },
  { name: "safescript", cold: "0", mem: "0", hermetic: "static proof", tone: "good" },
] as const;

const SANDBOX_NOTES = [
  {
    name: "Containers (Docker, Lambda)",
    note: "500ms-10s cold starts and ~35MB+ base RAM per instance. Built for long-lived services, not microsecond agent snippets.",
  },
  {
    name: "microVMs (Firecracker, E2B)",
    note: "Strong kernel isolation (~125ms boot, ~5MB+), but still boots a Linux VM per sandbox and cannot inspect data flow before running.",
  },
  {
    name: "V8 Isolates (Cloudflare Workers)",
    note: "Fast (~5ms, ~3MB), but runtime-only: once network access is exposed, a compromised dependency can still exfiltrate secrets.",
  },
  {
    name: "Deno Permissions",
    note: "Process-level flags (--allow-net) apply to all code on the thread, including third-party imports and dynamic URLs.",
  },
  {
    name: "JS Sandboxes & WebAssembly",
    note: "Lightweight JS wrappers have escape CVEs; Wasm requires an AOT compile step and explicit host bindings for every I/O op.",
  },
] as const;

const HeroSection = ({ version }: { version?: string }) => (
  <section className="relative overflow-hidden border-b border-border">
    <div className="absolute inset-0 bg-[linear-gradient(to_right,var(--color-border)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-border)_1px,transparent_1px)] bg-[size:4rem_4rem] opacity-35" />
    <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-background" />

    <div className="relative mx-auto max-w-6xl px-6 py-14 sm:px-8 sm:py-20 lg:px-12">
      <div className="grid items-center gap-10 lg:grid-cols-12">
        <div className="flex flex-col gap-6 lg:col-span-6">
          <div className="flex flex-wrap items-center gap-2.5">
            {version && (
              <span className="inline-flex items-center gap-2 rounded-none border border-primary/30 bg-primary/5 px-2.5 py-1 font-mono text-xs text-primary">
                <span className="inline-block size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                v{version}
              </span>
            )}
            <Link
              href="/blog/rattle-blood-and-file-less-programming"
              className="inline-flex items-center gap-1.5 rounded-none border border-emerald-500/40 bg-emerald-500/5 px-2.5 py-1 font-mono text-xs text-emerald-800 transition-colors hover:bg-emerald-500/15 dark:text-emerald-400"
            >
              Rattle, Blood &amp; file-less apps &rarr;
            </Link>
          </div>

          <div className="flex flex-col gap-3">
            <h1 className="font-mono text-4xl font-bold tracking-tight sm:text-5xl lg:text-6xl">
              safe<span className="text-emerald-800 dark:text-emerald-500">script</span>
            </h1>
            <p className="text-lg font-medium tracking-tight text-foreground sm:text-xl">
              Run AI-generated code without code review or VMs.
            </p>
            <p className="max-w-lg text-sm leading-relaxed text-muted-foreground sm:text-base">
              Turing-<span className="font-medium text-emerald-800 dark:text-emerald-400">in</span>complete
              by design. Every script compiles to a static data-flow signature checked
              against policy before anything runs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <a
              href="#playground"
              className="inline-flex h-10 items-center gap-2 rounded-none border border-emerald-500 bg-emerald-500 px-5 font-mono text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
            >
              Try live playground
            </a>
            <TrackedAnchor
              href={HERO_SAFEAPP_URL}
              trackTarget="safeapp"
              trackPlacement="hero"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center gap-2 rounded-none border border-border bg-background px-4 font-mono text-xs transition-colors hover:bg-muted"
            >
              SafeApp (no sign-in) ↗
            </TrackedAnchor>
            <Link
              href="/docs"
              className="inline-flex h-10 items-center gap-2 rounded-none border border-border bg-background px-4 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              Docs
            </Link>
            <a
              href="/llms.txt"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center gap-2 rounded-none border border-emerald-500/40 bg-emerald-500/10 px-3.5 font-mono text-xs text-emerald-800 transition-colors hover:bg-emerald-500/20 dark:text-emerald-400"
            >
              /llms.txt
            </a>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono text-xs text-muted-foreground">
            <span><strong className="text-foreground">-42.9%</strong> LOC vs TS</span>
            <span>&middot;</span>
            <span><strong className="text-foreground">10/10</strong> leaks blocked statically</span>
            <span>&middot;</span>
            <span><strong className="text-foreground">0ms</strong> cold start</span>
          </div>
        </div>

        <div className="min-w-0 lg:col-span-6">
          <InteractiveProof />
        </div>
      </div>
    </div>
  </section>
);

const PillarsSection = () => (
  <section className="border-b border-border bg-card/30">
    <div className="mx-auto max-w-5xl px-6 py-10 sm:px-8 lg:px-12">
      <div className="grid gap-6 sm:grid-cols-3">
        {PILLARS.map((p) => (
          <div key={p.num} className="border-l-2 border-emerald-500/50 pl-4">
            <div className="font-mono text-[11px] text-emerald-800 dark:text-emerald-500">
              {p.num}
            </div>
            <h2 className="mt-1 font-mono text-sm font-semibold text-foreground">
              {p.title}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {p.body}
            </p>
          </div>
        ))}
      </div>
    </div>
  </section>
);

const PlaygroundSection = () => (
  <section
    id="playground"
    className="scroll-mt-14 border-b border-border bg-emerald-500/[0.015]"
  >
    <div className="mx-auto max-w-6xl px-6 py-14 sm:px-8 sm:py-16 lg:px-12">
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="font-mono text-xs tracking-widest text-emerald-800 dark:text-emerald-500 uppercase">
              Interactive Playground &middot; Runs in your browser
            </span>
            <h2 className="mt-1 font-mono text-2xl font-bold tracking-tight sm:text-3xl">
              Try SafeScript live
            </h2>
          </div>
          <span className="font-mono text-xs text-muted-foreground">
            Real parser, static verifier &amp; DAG interpreter
          </span>
        </div>
        <Playground />
      </div>
    </div>
  </section>
);

const ExplainerSection = () => (
  <section id="explainer" className="scroll-mt-14 border-b border-border">
    <div className="mx-auto max-w-5xl px-6 py-14 sm:px-8 sm:py-16 lg:px-12">
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 className="font-mono text-xl font-bold tracking-tight sm:text-2xl">
            See safescript in 90 seconds
          </h2>
          <Link
            href="/blog/rewriting-two-backends-in-safescript"
            className="font-mono text-xs text-emerald-800 transition-colors hover:underline dark:text-emerald-400"
          >
            Case study: 2 TS backends rewritten (-25% to -35% LOC) &rarr;
          </Link>
        </div>
        <ExplainerVideo />
      </div>
    </div>
  </section>
);

const SandboxComparisonSection = () => (
  <section className="border-b border-border">
    <div className="mx-auto max-w-5xl px-6 py-14 sm:px-8 sm:py-16 lg:px-12">
      <div className="flex flex-col gap-6">
        <div>
          <span className="font-mono text-xs tracking-widest text-emerald-800 dark:text-emerald-500 uppercase">
            Why not a sandbox?
          </span>
          <h2 className="mt-1 font-mono text-2xl font-bold tracking-tight sm:text-3xl">
            0ms cold start. 0MB isolation tax.
          </h2>
        </div>

        <div
          tabIndex={0}
          aria-label="Sandbox comparison table"
          className="overflow-x-auto rounded-none border border-border"
        >
          <table className="w-full text-left font-mono text-xs">
            <thead>
              <tr
                className="border-b border-border"
                style={{ background: "var(--sig-bar-bg)" }}
              >
                <th className="px-4 py-2.5 font-semibold">Approach</th>
                <th className="px-4 py-2.5 font-semibold">Cold start</th>
                <th className="px-4 py-2.5 font-semibold">Memory</th>
                <th className="px-4 py-2.5 font-semibold">Guarantee</th>
              </tr>
            </thead>
            <tbody
              className="divide-y divide-border"
              style={{ background: "var(--sig-bg)" }}
            >
              {SANDBOX_ROWS.map((row) => (
                <tr
                  key={row.name}
                  className={
                    row.tone === "good" ? "bg-emerald-500/10 font-semibold" : ""
                  }
                >
                  <td
                    className={`px-4 py-2.5 ${
                      row.tone === "good"
                        ? "text-emerald-800 dark:text-emerald-400"
                        : ""
                    }`}
                  >
                    {row.name}
                  </td>
                  <td className="px-4 py-2.5">{row.cold}</td>
                  <td className="px-4 py-2.5">{row.mem}</td>
                  <td
                    className={`px-4 py-2.5 ${
                      row.tone === "good"
                        ? "text-emerald-800 dark:text-emerald-400"
                        : row.tone === "bad"
                          ? "text-red-700 dark:text-red-400"
                          : "text-amber-800 dark:text-yellow-400"
                    }`}
                  >
                    {row.hermetic}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <details className="border border-border bg-card/40 p-4">
          <summary className="cursor-pointer font-mono text-xs font-medium text-muted-foreground hover:text-foreground">
            Compare each runtime sandbox tradeoff in detail
          </summary>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {SANDBOX_NOTES.map((item) => (
              <div
                key={item.name}
                className="border border-border bg-background/60 p-3.5"
              >
                <div className="font-mono text-xs font-semibold text-foreground">
                  {item.name}
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {item.note}
                </p>
              </div>
            ))}
          </div>
        </details>
      </div>
    </div>
  </section>
);

const StartSection = () => (
  <section className="py-14 sm:py-16">
    <div className="mx-auto max-w-5xl px-6 sm:px-8 lg:px-12">
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="flex flex-col justify-between gap-4 border border-border bg-card/40 p-6">
          <div>
            <span className="font-mono text-xs tracking-wider text-muted-foreground uppercase">
              Embed in your runtime
            </span>
            <h2 className="mt-1 font-mono text-xl font-bold">
              Install CLI or JS/TS library
            </h2>
            <p className="mt-1.5 text-sm text-muted-foreground">
              Isomorphic TypeScript library for Node, Deno, Cloudflare Workers, and browsers.
            </p>
          </div>
          <InstallTabs />
          <div className="flex flex-wrap gap-3 font-mono text-xs">
            <Link
              href="/docs"
              className="text-emerald-800 hover:underline dark:text-emerald-400"
            >
              Full docs (/docs) &rarr;
            </Link>
            <a
              href="https://github.com/uriva/safescript"
              target="_blank"
              rel="noopener noreferrer"
              className="text-muted-foreground hover:text-foreground"
            >
              GitHub ↗
            </a>
          </div>
        </div>

        <div className="flex flex-col justify-between gap-4 border-2 border-emerald-500/40 bg-emerald-500/[0.03] p-6">
          <div>
            <span className="font-mono text-xs font-semibold tracking-wider text-emerald-800 dark:text-emerald-500 uppercase">
              Hosted File-Less Runtime
            </span>
            <h2 className="mt-1 font-mono text-xl font-bold">
              Ship full-stack apps on SafeApp
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              Copy instructions to your agent and deploy live SQLite + UI + cron apps in ~50ms with no sign-in, git repo, or code review.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <TrackedAnchor
              href={SECTION_SAFEAPP_URL}
              trackTarget="safeapp"
              trackPlacement="safeapp_section"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center gap-2 rounded-none border border-emerald-500 bg-emerald-500 px-5 font-mono text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
            >
              Try SafeApp without signing in ↗
            </TrackedAnchor>
            <a
              href="https://app.safescript.cc/llms.txt"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center gap-2 rounded-none border border-border bg-background px-4 font-mono text-xs transition-colors hover:bg-muted"
            >
              SafeApp /llms.txt
            </a>
          </div>
        </div>
      </div>

      {/* Compact showcase + blog strip */}
      <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border border-border bg-card/30 px-5 py-3.5 font-mono text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <Link
            href="/blog/rattle-blood-and-file-less-programming"
            className="text-emerald-800 hover:underline dark:text-emerald-400"
          >
            Blog: Rattle, Blood &amp; file-less apps &rarr;
          </Link>
          <Link
            href="/blog/rewriting-two-backends-in-safescript"
            className="text-muted-foreground hover:text-foreground"
          >
            2 TS backends rewritten &rarr;
          </Link>
        </div>
        <TrackedAnchor
          href={TACTICS_URL}
          trackTarget="tactics"
          trackPlacement="tactics_showcase"
          target="_blank"
          rel="noopener noreferrer"
          className="text-muted-foreground hover:text-emerald-400"
        >
          Live browser showcase: Tactics ↗
        </TrackedAnchor>
      </div>
    </div>
  </section>
);

const buildJsonLd = (version: string) => ({
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      name: "safescript",
      url: "https://safescript.cc/",
      description:
        "Turing-incomplete language for AI agents with static verification. Provably safe against supply chain attacks, running in-process with zero VM overhead.",
    },
    {
      "@type": "SoftwareApplication",
      name: "safescript",
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Cross-platform",
      url: "https://safescript.cc/",
      downloadUrl: "https://github.com/uriva/safescript",
      codeRepository: "https://github.com/uriva/safescript",
      license: "https://opensource.org/licenses/MIT",
      ...(version ? { softwareVersion: version } : {}),
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "USD",
      },
      description:
        "Turing-incomplete language for AI agents with static verification. Provably safe against supply chain attacks, running in-process with zero VM overhead.",
    },
    {
      "@type": "ComputerLanguage",
      name: "safescript",
      url: "https://safescript.cc/",
      description:
        "A Turing-incomplete programming language for AI agents designed for static verification of hosts, secrets, and data flow.",
    },
  ],
});

const Page = () => {
  const version = getVersion();
  const jsonLd = buildJsonLd(version);

  return (
    <div className="flex min-h-full flex-col">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <SiteHeader active="home" />

      <main className="flex-1">
        <HeroSection version={version} />
        <PillarsSection />
        <PlaygroundSection />
        <ExplainerSection />
        <BenchmarksSection />
        <SandboxComparisonSection />
        <StartSection />
      </main>

      <SiteFooter />
    </div>
  );
};

export { Page as default };
