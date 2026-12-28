import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CopySnippet } from "@/components/copy-snippet";
import { MarkdownContent } from "@/components/markdown-content";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { TrackedAnchor } from "@/components/tracked-link";
import { SAFEAPP_URL } from "@/lib/analytics";
import { BLOG_POSTS, getBlogPost } from "@/lib/blog";
import { DEFAULT_OG_IMAGE, ogImage } from "@/lib/og";

const BLOG_AGENT_PROMPT =
  "Read https://app.safescript.cc/llms.txt and build + deploy a small live SafeApp dashboard in Safescript. Give me the live preview URL and claim link.";

export const generateStaticParams = () =>
  BLOG_POSTS.map((post) => ({ slug: post.slug }));

export const generateMetadata = async ({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> => {
  const { slug } = await params;
  const post = getBlogPost(slug);
  if (!post) return { title: "Not found | safescript" };
  const image = post.ogImage ?? DEFAULT_OG_IMAGE;
  return {
    title: `${post.title} | safescript`,
    description: post.subtitle,
    alternates: {
      canonical: `/blog/${post.slug}`,
    },
    openGraph: {
      title: post.title,
      description: post.subtitle,
      url: `/blog/${post.slug}`,
      siteName: "safescript",
      type: "article",
      locale: "en_US",
      publishedTime: post.date,
      images: [ogImage(image, post.title)],
    },
    twitter: {
      card: "summary_large_image",
      title: post.title,
      description: post.subtitle,
      images: [image],
    },
  };
};

const BlogPostPage = async ({
  params,
}: {
  params: Promise<{ slug: string }>;
}) => {
  const { slug } = await params;
  const post = getBlogPost(slug);
  if (!post) notFound();

  return (
    <div className="flex min-h-full flex-col">
      <SiteHeader active="blog" />

      <main className="flex-1">
        <article className="mx-auto max-w-3xl px-6 py-16 sm:px-8 sm:py-24 lg:px-12">
          <div className="mb-8">
            <Link
              href="/blog"
              className="font-mono text-xs text-muted-foreground transition-colors hover:text-emerald-800 dark:text-emerald-500"
            >
              &larr; All posts
            </Link>
          </div>

          <header className="mb-10 border-b border-border pb-8">
            <div className="mb-4 flex flex-wrap items-center gap-3 font-mono text-xs text-muted-foreground">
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

            <h1 className="font-mono text-2xl font-bold tracking-tight sm:text-4xl">
              {post.title}
            </h1>

            <p className="mt-4 text-base leading-relaxed text-muted-foreground sm:text-lg">
              {post.subtitle}
            </p>

            <div className="mt-6 grid gap-3 sm:grid-cols-3">
              {post.metrics.map((m) => (
                <div
                  key={m.label}
                  className="border border-border bg-card/50 p-3.5"
                >
                  <div className="font-mono text-[10px] tracking-wider text-muted-foreground uppercase">
                    {m.label}
                  </div>
                  <div className="mt-1 font-mono text-lg font-bold text-emerald-800 dark:text-emerald-500">
                    {m.value}
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {m.detail}
                  </div>
                </div>
              ))}
            </div>
          </header>

          <MarkdownContent content={post.content} trackPlacement="blog_inline" />

          <div className="mt-16 border-t border-border pt-8">
            <div className="mb-6">
              <CopySnippet
                label="Try SafeApp with your AI agent"
                description="Paste this into Claude Code, Cursor, Codex, or any coding agent — zero sign-in required."
                text={BLOG_AGENT_PROMPT}
                copyLabel="Copy prompt"
                copiedLabel="✓ Copied"
                wrap
                eventName="blog_agent_prompt_copied"
                eventProps={{ slug: post.slug }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Link
                href="/docs"
                className="inline-flex h-10 items-center gap-2 rounded-none border border-primary bg-primary px-5 font-mono text-xs text-primary-foreground transition-colors hover:bg-primary/90"
              >
                Read the language docs
              </Link>
              <TrackedAnchor
                href={SAFEAPP_URL("blog", post.slug)}
                trackTarget="safeapp"
                trackPlacement="blog_footer"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-10 items-center gap-2 rounded-none border border-emerald-500/40 bg-emerald-500/10 px-5 font-mono text-xs text-emerald-800 dark:text-emerald-500 transition-colors hover:bg-emerald-500/20"
              >
                Try SafeApp
              </TrackedAnchor>
              <Link
                href="/#benchmarks"
                className="inline-flex h-10 items-center gap-2 rounded-none border border-border bg-background px-5 font-mono text-xs transition-colors hover:bg-muted"
              >
                See the benchmarks
              </Link>
              <a
                href="/llms.txt"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-10 items-center gap-2 rounded-none border border-emerald-500/40 bg-emerald-500/10 px-5 font-mono text-xs text-emerald-800 dark:text-emerald-500 transition-colors hover:bg-emerald-500/20"
              >
                Give /llms.txt to your agent
              </a>
            </div>
          </div>
        </article>
      </main>

      <SiteFooter />
    </div>
  );
};

export { BlogPostPage as default };
