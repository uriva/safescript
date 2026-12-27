"use client";

import * as React from "react";
import { trackCtaClick } from "@/lib/analytics";

type TrackedAnchorProps = React.AnchorHTMLAttributes<HTMLAnchorElement> & {
  readonly href: string;
  readonly trackTarget: string;
  readonly trackPlacement: string;
};

export const TrackedAnchor = ({
  trackTarget,
  trackPlacement,
  href,
  onClick,
  children,
  ...rest
}: TrackedAnchorProps) => (
  <a
    href={href}
    onClick={(e) => {
      trackCtaClick(trackTarget, trackPlacement, href);
      onClick?.(e);
    }}
    {...rest}
  >
    {children}
  </a>
);
