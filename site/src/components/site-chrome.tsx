import Link from "next/link";
import { ThemeToggle } from "@/components/theme-toggle";
import { TrackedAnchor } from "@/components/tracked-link";
import { SAFEAPP_URL } from "@/lib/analytics";

const HEADER_SAFEAPP_URL = SAFEAPP_URL("header", "nav_cta");
const FOOTER_SAFEAPP_URL = SAFEAPP_URL("footer", "footer_cta");

export const SiteHeader = ({
  active,
}: {
  active?: "home" | "docs" | "blog" | "skills";
}) => (
  <header className="sticky top-0 z-50 border-b border-border bg-background/80 backdrop-blur-sm">
    <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4 sm:px-8 lg:px-12">
      <Link
        href="/"
        className="shrink-0 font-mono text-sm font-bold tracking-tight"
      >
        safe<span className="text-emerald-800 dark:text-emerald-500">script</span>
      </Link>
      <nav aria-label="Primary" className="flex min-w-0 items-center gap-0.5 sm:gap-1">
        <TrackedAnchor
          href={active === "home" ? "#playground" : "/#playground"}
          trackTarget="playground"
          trackPlacement="header"
          className="rounded-none px-1.5 py-1.5 font-mono text-xs whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground sm:px-3"
        >
          Playground
        </TrackedAnchor>
        <Link
          href="/docs"
          className={`hidden rounded-none px-2 py-1.5 font-mono text-xs whitespace-nowrap transition-colors sm:inline-block sm:px-3 ${
            active === "docs"
              ? "text-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          Docs
        </Link>
        <Link
          href="/blog"
          className={`rounded-none px-1.5 py-1.5 font-mono text-xs whitespace-nowrap transition-colors sm:px-3 ${
            active === "blog"
              ? "text-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          Blog
        </Link>
        <Link
          href="/skills"
          className={`hidden rounded-none px-2 py-1.5 font-mono text-xs whitespace-nowrap transition-colors sm:inline-block sm:px-3 ${
            active === "skills"
              ? "text-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          Skills
        </Link>
        <a
          href="/llms.txt"
          target="_blank"
          rel="noopener noreferrer"
          className="hidden rounded-none px-3 py-1.5 font-mono text-xs whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground sm:inline-block"
        >
          llms.txt
        </a>
        <TrackedAnchor
          href={HEADER_SAFEAPP_URL}
          trackTarget="safeapp"
          trackPlacement="header"
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-none px-1.5 py-1.5 font-mono text-xs whitespace-nowrap text-emerald-800 transition-colors hover:text-emerald-700 dark:text-emerald-500 dark:hover:text-emerald-400 sm:px-3"
        >
          SafeApp ↗
        </TrackedAnchor>
        <a
          href="https://github.com/uriva/safescript"
          target="_blank"
          rel="noopener noreferrer"
          className="hidden rounded-none px-3 py-1.5 font-mono text-xs whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground sm:inline-block"
        >
          GitHub
        </a>
        <ThemeToggle />
      </nav>
    </div>
  </header>
);

export const SiteFooter = () => (
  <footer className="border-t border-border">
    <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4 sm:px-8 lg:px-12">
      <span className="font-mono text-xs text-muted-foreground">
        safescript &middot;{" "}
        <Link href="/docs" className="hover:text-emerald-500">
          Docs
        </Link>{" "}
        &middot;{" "}
        <Link href="/blog" className="hover:text-emerald-500">
          Blog
        </Link>{" "}
        &middot;{" "}
        <TrackedAnchor
          href={FOOTER_SAFEAPP_URL}
          trackTarget="safeapp"
          trackPlacement="footer"
          target="_blank"
          rel="noopener noreferrer"
          className="hover:text-emerald-500"
        >
          SafeApp
        </TrackedAnchor>
      </span>
      <span className="shrink-0 font-mono text-xs text-muted-foreground">
        MIT License
      </span>
    </div>
  </footer>
);
