"use client";

import * as React from "react";
import { captureEvent } from "@/lib/analytics";

type CopySnippetProps = {
  readonly label: string;
  readonly text: string;
  readonly description?: string;
  readonly copyLabel?: string;
  readonly copiedLabel?: string;
  readonly wrap?: boolean;
  readonly eventName?: string;
  readonly eventProps?: Record<string, unknown>;
};

export const CopySnippet = ({
  label,
  text,
  description,
  copyLabel = "Copy",
  copiedLabel = "✓ Copied",
  wrap = false,
  eventName,
  eventProps,
}: CopySnippetProps) => {
  const [copied, setCopied] = React.useState(false);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const handleCopy = () => {
    const markCopied = () => {
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1800);
    };

    if (eventName) {
      captureEvent(eventName, eventProps);
    }

    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(markCopied).catch(markCopied);
    } else {
      markCopied();
    }
  };

  return (
    <div className="flex flex-col border border-border">
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3.5 py-2"
        style={{ background: "var(--sig-bar-bg)" }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" />
          <span className="font-mono text-xs font-semibold text-foreground">
            {label}
          </span>
        </div>
        <button
          type="button"
          onClick={handleCopy}
          aria-live="polite"
          className={`cursor-pointer border px-2.5 py-1 font-mono text-[11px] transition-colors ${
            copied
              ? "border-emerald-500/50 bg-emerald-500/15 font-semibold text-emerald-800 dark:text-emerald-400"
              : "border-border bg-background text-muted-foreground hover:border-emerald-500/40 hover:text-foreground"
          }`}
        >
          {copied ? copiedLabel : copyLabel}
        </button>
      </div>
      <div
        className="p-4"
        style={{ background: "var(--sig-bg)", color: "var(--sig-text)" }}
      >
        {description && (
          <p className="mb-2.5 text-xs leading-relaxed text-muted-foreground">
            {description}
          </p>
        )}
        {wrap ? (
          <p className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">
            {text}
          </p>
        ) : (
          <pre tabIndex={0} className="overflow-x-auto font-mono text-xs leading-relaxed">
            <code>{text}</code>
          </pre>
        )}
      </div>
    </div>
  );
};
