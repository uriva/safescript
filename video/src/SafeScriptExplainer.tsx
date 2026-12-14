import React from "react";
import { AbsoluteFill, Audio, staticFile, useCurrentFrame } from "remotion";
import { linearTiming, TransitionSeries } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { Scene1Question } from "./scenes/Scene1Question";
import { Scene2Results } from "./scenes/Scene2Results";
import { Scene3FlatterCode } from "./scenes/Scene3FlatterCode";
import { Scene4EffectsDI } from "./scenes/Scene4EffectsDI";
import { Scene5StaticProofs } from "./scenes/Scene5StaticProofs";
import { Scene6CachedTests } from "./scenes/Scene6CachedTests";
import { Scene7EndCard } from "./scenes/Scene7EndCard";
import {
  COLORS,
  SCENE_DURATIONS,
  TOTAL_DURATION,
  TRANSITION_FRAMES,
} from "./theme";

const fadeTransition = () => (
  <TransitionSeries.Transition
    presentation={fade()}
    timing={linearTiming({ durationInFrames: TRANSITION_FRAMES })}
  />
);

export const SafeScriptExplainer: React.FC = () => {
  const frame = useCurrentFrame();
  const progressPct = Math.min(100, (frame / TOTAL_DURATION) * 100);

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.bg }}>
      <Audio src={staticFile("soundtrack.wav")} volume={0.85} />
      <TransitionSeries>
        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.question}>
          <Scene1Question />
        </TransitionSeries.Sequence>
        {fadeTransition()}

        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.results}>
          <Scene2Results />
        </TransitionSeries.Sequence>
        {fadeTransition()}

        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.flatterCode}>
          <Scene3FlatterCode />
        </TransitionSeries.Sequence>
        {fadeTransition()}

        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.effectsDi}>
          <Scene4EffectsDI />
        </TransitionSeries.Sequence>
        {fadeTransition()}

        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.staticProofs}>
          <Scene5StaticProofs />
        </TransitionSeries.Sequence>
        {fadeTransition()}

        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.cachedTests}>
          <Scene6CachedTests />
        </TransitionSeries.Sequence>
        {fadeTransition()}

        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.endCard}>
          <Scene7EndCard />
        </TransitionSeries.Sequence>
      </TransitionSeries>

      {/* Subtle 3px emerald timeline progress bar along bottom edge */}
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          height: 3,
          backgroundColor: "rgba(255,255,255,0.06)",
          zIndex: 50,
        }}
      >
        <div
          style={{
            height: "100%",
            width: `${progressPct}%`,
            backgroundColor: COLORS.emerald,
          }}
        />
      </div>
    </AbsoluteFill>
  );
};
