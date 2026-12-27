"use client";

import * as React from "react";

type InstallTab = {
  readonly id: string;
  readonly label: string;
  readonly command: string;
};

const INSTALL_TABS: readonly InstallTab[] = [
  {
    id: "cli",
    label: "CLI",
    command:
      "curl -fsSL https://raw.githubusercontent.com/uriva/safescript/main/install.sh | sh",
  },
  {
    id: "deno",
    label: "Deno",
    command: "deno add jsr:@uri/safescript",
  },
  {
    id: "npm",
    label: "npm",
    command: "npx jsr add @uri/safescript",
  },
  {
    id: "agent",
    label: "AI Agent",
    command: "Read https://safescript.cc/llms.txt before writing .ss scripts.",
  },
];

export const InstallTabs = () => {
  const [activeId, setActiveId] = React.useState<string>("cli");
  const [copied, setCopied] = React.useState(false);

  const current =
    INSTALL_TABS.find((t) => t.id === activeId) ?? INSTALL_TABS[0];

  const handleCopy = () => {
    navigator.clipboard?.writeText(current.command).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <div className="flex flex-col border border-border">
      <div
        className="flex items-center justify-between gap-2 border-b border-border px-3 py-2"
        style={{ background: "var(--sig-bar-bg)" }}
      >
        <div className="flex flex-wrap items-center gap-1">
          {INSTALL_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveId(t.id);
                setCopied(false);
              }}
              className={`cursor-pointer px-2 py-1 font-mono text-[11px] transition-colors ${
                t.id === current.id
                  ? "border border-emerald-500/40 bg-emerald-500/15 font-semibold text-emerald-800 dark:text-emerald-400"
                  : "border border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="cursor-pointer border border-border bg-background px-2.5 py-1 font-mono text-[11px] text-muted-foreground transition-colors hover:border-emerald-500/40 hover:text-foreground"
        >
          {copied ? "✓ Copied" : "Copy"}
        </button>
      </div>
      <pre
        tabIndex={0}
        className="overflow-x-auto p-4 font-mono text-xs leading-relaxed"
        style={{ background: "var(--sig-bg)", color: "var(--sig-text)" }}
      >
        <code>{current.command}</code>
      </pre>
    </div>
  );
};
