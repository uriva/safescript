"use client";

import * as React from "react";
import { Download, Play } from "lucide-react";

const CHAPTERS = [
  { num: "01", label: "The question", time: 0.0 },
  { num: "02", label: "25-35% smaller", time: 11.13 },
  { num: "03", label: "Flatter code", time: 22.93 },
  { num: "04", label: "DI without ctx", time: 34.9 },
  { num: "05", label: "Startup proofs", time: 47.9 },
  { num: "06", label: "Cached tests", time: 60.27 },
] as const;

export const ExplainerVideo = () => {
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const [started, setStarted] = React.useState(false);
  const [currentTime, setCurrentTime] = React.useState(0);

  const handlePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    setStarted(true);
    void el.play();
  };

  const jumpTo = (seconds: number) => {
    const el = videoRef.current;
    if (!el) return;
    el.currentTime = seconds;
    setStarted(true);
    void el.play();
  };

  const activeIndex = CHAPTERS.reduce(
    (best, ch, idx) => (currentTime >= ch.time - 0.15 ? idx : best),
    0,
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="overflow-hidden rounded-none border border-emerald-500/40 bg-[#15171c]">
        {/* Window chrome matching CodeBlock */}
        <div
          className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5"
          style={{ background: "var(--sig-bar-bg)" }}
        >
          <div className="flex items-center gap-2">
            <span className="size-2 rounded-full bg-emerald-500" />
            <span className="font-mono text-xs text-muted-foreground">
              safescript-explainer.mp4
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span className="border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-emerald-500 uppercase">
              1:17 · 1080p · voice + subs
            </span>
            <a
              href="/explainer.mp4"
              download="safescript-explainer.mp4"
              className="inline-flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:text-foreground"
            >
              <Download className="size-3" />
              MP4
            </a>
          </div>
        </div>

        {/* 16:9 video frame */}
        <div className="relative aspect-video w-full bg-[#15171c]">
          <video
            ref={videoRef}
            src="/explainer.mp4"
            poster="/explainer-poster.png"
            controls={started}
            playsInline
            preload="metadata"
            onPlay={() => setStarted(true)}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            className="h-full w-full object-cover"
          />

          {!started && (
            <button
              type="button"
              onClick={handlePlay}
              aria-label="Play SafeScript explainer video"
              className="group absolute inset-0 flex cursor-pointer items-center justify-center bg-black/25 transition-colors hover:bg-black/15"
            >
              <span className="inline-flex items-center gap-3 border border-emerald-500/70 bg-[#15171c]/90 px-6 py-3.5 font-mono text-sm font-semibold text-foreground shadow-xl transition-transform group-hover:scale-[1.03] group-hover:border-emerald-400">
                <Play className="size-4 fill-emerald-500 text-emerald-500" />
                Play explainer (1:17)
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Chapter jump strip */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {CHAPTERS.map((ch, idx) => {
          const isActive = started && idx === activeIndex;
          return (
            <button
              key={ch.num}
              type="button"
              onClick={() => jumpTo(ch.time)}
              className={`cursor-pointer border px-3 py-2 text-left font-mono text-xs transition-colors ${
                isActive
                  ? "border-emerald-500/60 bg-emerald-500/10 text-foreground"
                  : "border-border bg-card/40 text-muted-foreground hover:border-foreground/30 hover:text-foreground"
              }`}
            >
              <span className="mr-1.5 text-emerald-500">{ch.num}</span>
              <span>{ch.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
