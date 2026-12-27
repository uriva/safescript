import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { BLOG_POSTS } from "@/lib/blog";
import { DEFAULT_OG_IMAGE, ogImage } from "@/lib/og";

const title = "Blog | safescript";
const description =
  "Notes, benchmarks, and real-world rewrites in safescript.";

export const metadata: Metadata = {
  title,
  description,
  alternates: {
    canonical: "/blog",
  },
  openGraph: {
    title,
    description,
    url: "/blog",
    siteName: "safescript",
    type: "website",
    locale: "en_US",
    images: [ogImage(DEFAULT_OG_IMAGE, title)],
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
    images: [DEFAULT_OG_IMAGE],
  },
};

const BlogIndexPage = () => (
  <div className="flex min-h-full flex-col">
    <SiteHeader active="blog" />

    <main className="flex-1">
      <div className="mx-auto max-w-4xl px-6 py-16 sm:px-8 sm:py-24 lg:px-12">
        <div className="mb-12 flex flex-col gap-3">
          <span className="font-mono text-xs tracking-wider text-emerald-800 dark:text-emerald-500 uppercase">
            Blog
          </span>
          <h1 className="font-mono text-3xl font-bold tracking-tight sm:text-4xl">
            Notes from using safescript on real code
          </h1>
          <p className="max-w-2xl text-base leading-relaxed text-muted-foreground">
            Benchmarks, language design tradeoffs, and what happens when you
            take a Turing-incomplete language out of toy examples.
          </p>
        </div>

        <div className="flex flex-col gap-6">
          {BLOG_POSTS.map((post) => (
            <Link
              key={post.slug}
              href={`/blog/${post.slug}`}
              className="group block rounded-none border border-border bg-card/40 p-6 transition-colors hover:border-emerald-500/50 hover:bg-card/70 sm:p-8"
            >
              <div className="mb-3 flex flex-wrap items-center gap-3 font-mono text-xs text-muted-foreground">
                <span>{post.date}</span>
                <span>&middot;</span>
                <span>{post.readTime}</span>
                {post.tags.map((tag) => (
                  <span
                    key={tag}
                    className="border border-border bg-muted/40 px-2 py-0.5 text-[10px] tracking-wider uppercase"
                  >
                    {tag}
                  </span>
                ))}
              </div>

              <h2 className="font-mono text-xl font-bold tracking-tight text-foreground transition-colors group-hover:text-emerald-800 dark:text-emerald-500 sm:text-2xl">
                {post.title}
              </h2>

              <p className="mt-3 text-sm leading-relaxed text-muted-foreground sm:text-base">
                {post.subtitle}
              </p>

              <div className="mt-6 grid gap-3 sm:grid-cols-3">
                {post.metrics.map((m) => (
                  <div
                    key={m.label}
                    className="border border-border bg-background/60 p-3"
                  >
                    <div className="font-mono text-[10px] tracking-wider text-muted-foreground uppercase">
                      {m.label}
                    </div>
                    <div className="mt-1 font-mono text-base font-bold text-emerald-800 dark:text-emerald-500">
                      {m.value}
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {m.detail}
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-5 font-mono text-xs text-emerald-800 dark:text-emerald-500">
                Read post &rarr;
              </div>
            </Link>
          ))}
        </div>
      </div>
    </main>

    <SiteFooter />
  </div>
);

export { BlogIndexPage as default };
