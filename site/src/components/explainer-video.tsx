"use client";

import * as React from "react";
import { Download, Play } from "lucide-react";

type Chapter = {
  readonly num: string;
  readonly label: string;
  readonly time: number;
};

type VideoTrack = {
  readonly id: "intro" | "case-study";
  readonly tabLabel: string;
  readonly heading: string;
  readonly filename: string;
  readonly src: string;
  readonly poster: string;
  readonly durationLabel: string;
  readonly chapters: readonly Chapter[];
};

const VIDEOS: readonly VideoTrack[] = [
  {
    id: "intro",
    tabLabel: "What is safescript?",
    heading: "What safescript is, what it solves, and how it works",
    filename: "safescript-intro.mp4",
    src: "/explainer-intro.mp4",
    poster: "/explainer-intro-poster.png",
    durationLabel: "1:28",
    chapters: [
      { num: "01", label: "What is safescript", time: 0.0 },
      { num: "02", label: "The problem", time: 12.53 },
      { num: "03", label: "Static signatures", time: 25.27 },
      { num: "04", label: "Per-host data flow", time: 41.07 },
      { num: "05", label: "Supply-chain lock", time: 56.63 },
      { num: "06", label: "Why it's nice", time: 69.87 },
    ],
  },
  {
    id: "case-study",
    tabLabel: "Case study: 2 backends",
    heading: "What we learned rewriting two real TypeScript backends",
    filename: "safescript-case-study.mp4",
    src: "/explainer.mp4",
    poster: "/explainer-poster.png",
    durationLabel: "1:17",
    chapters: [
      { num: "01", label: "The question", time: 0.0 },
      { num: "02", label: "25-35% smaller", time: 11.13 },
      { num: "03", label: "Flatter code", time: 22.93 },
      { num: "04", label: "DI without ctx", time: 34.9 },
      { num: "05", label: "Startup proofs", time: 47.9 },
      { num: "06", label: "Cached tests", time: 60.27 },
    ],
  },
];

export const ExplainerVideo = () => {
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const [activeId, setActiveId] = React.useState<VideoTrack["id"]>("intro");
  const [started, setStarted] = React.useState(false);
  const [currentTime, setCurrentTime] = React.useState(0);

  const track = VIDEOS.find((v) => v.id === activeId) ?? VIDEOS[0];

  const selectTrack = (id: VideoTrack["id"]) => {
    if (id === activeId) return;
    setActiveId(id);
    setStarted(false);
    setCurrentTime(0);
  };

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

  const activeChapter = track.chapters.reduce(
    (best, ch, idx) => (currentTime >= ch.time - 0.15 ? idx : best),
    0,
  );

  return (
    <div className="flex flex-col gap-5">
      {/* Video switcher tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap gap-2">
          {VIDEOS.map((v, idx) => {
            const isSelected = v.id === activeId;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => selectTrack(v.id)}
                className={`cursor-pointer border px-4 py-2 font-mono text-xs transition-colors ${
                  isSelected
                    ? "border-emerald-500/60 bg-emerald-500/15 font-semibold text-foreground"
                    : "border-border bg-card/40 text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                }`}
              >
                <span className="mr-2 text-emerald-800 dark:text-emerald-500">0{idx + 1}</span>
                {v.tabLabel}
                <span className="ml-2 text-muted-foreground">({v.durationLabel})</span>
              </button>
            );
          })}
        </div>
        <p className="font-mono text-xs text-muted-foreground">
          {track.heading}
        </p>
      </div>

      {/* Main video window */}
      <div className="overflow-hidden rounded-none border border-emerald-500/40 bg-[#15171c]">
        <div
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border px-4 py-2.5"
          style={{ background: "var(--sig-bar-bg)" }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="size-2 shrink-0 rounded-full bg-emerald-500" />
            <span className="truncate font-mono text-xs text-muted-foreground">
              {track.filename}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-emerald-800 dark:text-emerald-400 uppercase">
              {track.durationLabel} · 1080p · voice + subs
            </span>
            <a
              href={track.src}
              download={track.filename}
              className="inline-flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:text-foreground"
            >
              <Download className="size-3" />
              MP4
            </a>
          </div>
        </div>

        <div className="relative aspect-video w-full bg-[#15171c]">
          <video
            key={track.id}
            ref={videoRef}
            src={track.src}
            poster={track.poster}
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
              aria-label={`Play ${track.tabLabel}`}
              className="group absolute inset-0 flex cursor-pointer items-center justify-center bg-black/25 transition-colors hover:bg-black/15"
            >
              <span className="inline-flex items-center gap-3 border border-emerald-500/70 bg-[#15171c]/90 px-6 py-3.5 font-mono text-sm font-semibold text-foreground shadow-xl transition-transform group-hover:scale-[1.03] group-hover:border-emerald-400">
                <Play className="size-4 fill-emerald-500 text-emerald-500" />
                Play {track.tabLabel.toLowerCase()} ({track.durationLabel})
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Chapter jump strip */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {track.chapters.map((ch, idx) => {
          const isActive = started && idx === activeChapter;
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
              <span className="mr-1.5 text-emerald-800 dark:text-emerald-500">{ch.num}</span>
              <span>{ch.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
