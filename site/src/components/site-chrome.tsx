import Link from "next/link";
import { ThemeToggle } from "@/components/theme-toggle";

export const SiteHeader = ({
  active,
}: {
  active?: "home" | "blog" | "skills";
}) => (
  <header className="sticky top-0 z-50 border-b border-border bg-background/80 backdrop-blur-sm">
    <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6 sm:px-8 lg:px-12">
      <Link href="/" className="font-mono text-sm font-bold tracking-tight">
        safe<span className="text-emerald-500">script</span>
      </Link>
      <nav className="flex items-center gap-1">
        <Link
          href={active === "home" ? "#docs" : "/#docs"}
          className="rounded-none px-3 py-1.5 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          Docs
        </Link>
        <Link
          href="/blog"
          className={`rounded-none px-3 py-1.5 font-mono text-xs transition-colors ${
            active === "blog"
              ? "text-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          Blog
        </Link>
        <Link
          href="/skills"
          className={`rounded-none px-3 py-1.5 font-mono text-xs transition-colors ${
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
          className="hidden rounded-none px-3 py-1.5 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground sm:inline-block"
        >
          llms.txt
        </a>
        <a
          href="https://app.safescript.cc"
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-none px-3 py-1.5 font-mono text-xs text-emerald-500 transition-colors hover:text-emerald-400"
        >
          SafeApp &nearr;
        </a>
        <a
          href="https://github.com/uriva/safescript"
          target="_blank"
          rel="noopener noreferrer"
          className="hidden rounded-none px-3 py-1.5 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground sm:inline-block"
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
    <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6 sm:px-8 lg:px-12">
      <span className="font-mono text-xs text-muted-foreground">
        safescript &middot;{" "}
        <Link href="/blog" className="hover:text-emerald-500">
          Blog
        </Link>{" "}
        &middot;{" "}
        <a
          href="https://app.safescript.cc"
          target="_blank"
          rel="noopener noreferrer"
          className="hover:text-emerald-500"
        >
          SafeApp
        </a>
      </span>
      <span className="font-mono text-xs text-muted-foreground">
        MIT License
      </span>
    </div>
  </footer>
);
