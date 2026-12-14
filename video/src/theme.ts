import { Easing, interpolate, spring } from "remotion";
import { loadFont as loadJetBrainsMono } from "@remotion/google-fonts/JetBrainsMono";
import { loadFont as loadDMSans } from "@remotion/google-fonts/DMSans";

const monoFont = loadJetBrainsMono("normal", {
  weights: ["400", "500", "600", "700"],
  subsets: ["latin"],
});

const sansFont = loadDMSans("normal", {
  weights: ["400", "500", "600", "700"],
  subsets: ["latin"],
});

export const FONTS = {
  mono: monoFont.fontFamily,
  sans: sansFont.fontFamily,
} as const;

export const COLORS = {
  bg: "#15171c",
  surface: "#1c1f26",
  codeBg: "#22272e",
  codeBar: "#191c22",
  border: "#2e333e",
  borderStrong: "#3d4452",
  fg: "#ecebe6",
  muted: "#8e96a4",
  dim: "#68707d",
  emerald: "#10b981",
  emeraldBright: "#34d399",
  emeraldSoft: "rgba(16, 185, 129, 0.12)",
  emeraldBorder: "rgba(16, 185, 129, 0.42)",
  red: "#ef4444",
  redSoft: "rgba(239, 68, 68, 0.10)",
  redBorder: "rgba(239, 68, 68, 0.42)",
  kw: "#c678dd",
  str: "#8ddb8c",
  key: "#6cb6ff",
  warn: "#f69d50",
  textCode: "#adbac7",
} as const;

// Calm + Sharp motion language (single easing family, zero bounce)
export const EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);
export const BASE_FRAMES = 12; // 0.4s @ 30fps
export const STAGGER = 4; // ~133ms cascade
export const TRANSITION_FRAMES = 12; // 0.4s fade

export const FPS = 30;
export const WIDTH = 1920;
export const HEIGHT = 1080;

export const SCENE_DURATIONS = {
  question: 165,
  results: 210,
  flatterCode: 240,
  effectsDi: 210,
  staticProofs: 225,
  cachedTests: 195,
  endCard: 180,
} as const;

export const TOTAL_DURATION =
  Object.values(SCENE_DURATIONS).reduce((a, b) => a + b, 0) -
  6 * TRANSITION_FRAMES;

export const smoothProgress = (
  frame: number,
  delay = 0,
  duration = BASE_FRAMES,
): number =>
  interpolate(frame, [delay, delay + duration], [0, 1], {
    easing: EASE_OUT,
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

export const revealStyle = (
  frame: number,
  delay = 0,
  travelY = 16,
  duration = BASE_FRAMES,
): { opacity: number; transform: string } => {
  const p = smoothProgress(frame, delay, duration);
  return {
    opacity: p,
    transform: `translateY(${(1 - p) * travelY}px)`,
  };
};

export const calmSpring = (frame: number, delay = 0, fps = FPS): number =>
  spring({
    frame: Math.max(0, frame - delay),
    fps,
    config: { damping: 200, stiffness: 160, mass: 1 },
  });
