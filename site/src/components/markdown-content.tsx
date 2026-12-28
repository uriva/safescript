"use client";

import * as React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import "highlight.js/styles/github-dark-dimmed.css";
import safescriptLanguage from "./safescript-language";

// Register the custom language with rehype-highlight (lowlight under the hood).
// `safescript` aliases also catch the common ` ```ts ` / ` ```typescript `
// fences are handled by highlight.js's built-ins; explicit ` ```safescript `
// or ` ```ss ` fences trigger our grammar.
const rehypeHighlightOptions = {
  languages: { safescript: safescriptLanguage },
  // Allow auto-detection to fall back when the fence doesn't match a known lang.
  detect: true,
};

const extractText = (node: React.ReactNode): string => {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return "";
};

const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-");

const MarkdownContent = ({ content }: { content: string }) => {
  const withoutTitle = content.replace(/^# safescript\n+/, "");

  return (
    <article className="prose-safescript">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, rehypeHighlightOptions]]}
        components={{
          h2: ({ children }) => (
            <h2 id={slugify(extractText(children))}>{children}</h2>
          ),
          h3: ({ children }) => (
            <h3 id={slugify(extractText(children))}>{children}</h3>
          ),
          pre: ({ children, ...props }) => (
            <pre tabIndex={0} {...props}>
              {children}
            </pre>
          ),
          table: ({ children, ...props }) => (
            <div className="mb-5 overflow-x-auto" tabIndex={0}>
              <table {...props}>{children}</table>
            </div>
          ),
        }}
      >
        {withoutTitle}
      </ReactMarkdown>
    </article>
  );
};

export { MarkdownContent, slugify };
