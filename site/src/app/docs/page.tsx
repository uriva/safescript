import fs from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import Link from "next/link";
import { DocsToc } from "@/components/docs-toc";
import { MarkdownContent } from "@/components/markdown-content";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { DEFAULT_OG_IMAGE, ogImage } from "@/lib/og";

export const metadata: Metadata = {
  title: "Docs | safescript",
  description:
    "Full language reference, static signature analyzer, host runtime, and built-in operations for safescript.",
  alternates: {
    canonical: "/docs",
  },
  openGraph: {
    title: "Docs | safescript",
    description:
      "Full language reference, static signature analyzer, host runtime, and built-in operations for safescript.",
    url: "/docs",
    images: [ogImage(DEFAULT_OG_IMAGE, "safescript documentation")],
  },
  twitter: {
    card: "summary_large_image",
    title: "Docs | safescript",
    description:
      "Full language reference, static signature analyzer, host runtime, and built-in operations for safescript.",
    images: [DEFAULT_OG_IMAGE],
  },
};

const getReadmeContent = () => {
  const readmePath = path.join(
    /*turbopackIgnore: true*/ process.cwd(),
    "..",
    "README.md",
  );
  return fs.readFileSync(readmePath, "utf-8");
};

const DocsPage = () => {
  const readmeContent = getReadmeContent();

  return (
    <div className="flex min-h-full flex-col">
      <SiteHeader active="docs" />

      <main className="flex-1">
        <div className="mx-auto max-w-6xl px-6 py-12 sm:px-8 sm:py-16 lg:px-12">
          <div className="mb-10 flex flex-wrap items-center justify-between gap-4 border-b border-border pb-6">
            <div>
              <span className="font-mono text-xs tracking-wider text-emerald-800 dark:text-emerald-500 uppercase">
                Documentation
              </span>
              <h1 className="mt-1 font-mono text-2xl font-bold tracking-tight sm:text-3xl">
                Language Reference &amp; Host Runtime
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
              <a
                href="/llms.txt"
                target="_blank"
                rel="noopener noreferrer"
                className="border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-emerald-800 dark:text-emerald-400 transition-colors hover:bg-emerald-500/20"
              >
                Agent spec (/llms.txt)
              </a>
              <Link
                href="/"
                className="border border-border bg-background px-3 py-2 text-muted-foreground transition-colors hover:text-foreground"
              >
                &larr; Overview
              </Link>
            </div>
          </div>

          <div className="flex gap-10">
            <DocsToc content={readmeContent} />
            <div className="min-w-0 max-w-3xl flex-1">
              <MarkdownContent content={readmeContent} />
            </div>
          </div>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
};

export { DocsPage as default };
