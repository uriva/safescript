import React from "react";
import {
  AbsoluteFill,
  Audio,
  interpolate,
  Sequence,
  staticFile,
  useCurrentFrame,
} from "remotion";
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
  VO_TIMINGS,
} from "./theme";

const fadeTransition = () => (
  <TransitionSeries.Transition
    presentation={fade()}
    timing={linearTiming({ durationInFrames: TRANSITION_FRAMES })}
  />
);

const SceneVoiceover: React.FC<{
  readonly file: string;
  readonly leadInFrames: number;
}> = ({ file, leadInFrames }) => (
  <Sequence from={leadInFrames} layout="none">
    <Audio src={staticFile(file)} volume={1} />
  </Sequence>
);

export const SafeScriptExplainer: React.FC = () => {
  const frame = useCurrentFrame();
  const progressPct = Math.min(100, (frame / TOTAL_DURATION) * 100);
  const endCardSpeechEnd =
    VO_TIMINGS.scenes.endCard.startFrame +
    VO_TIMINGS.scenes.endCard.leadInFrames +
    Math.ceil(VO_TIMINGS.scenes.endCard.durationSec * VO_TIMINGS.fps);

  const bgMusicVolume = (f: number): number => {
    // Soft under voiceover, gentle swell on closing hold, smooth fade-out
    if (f >= TOTAL_DURATION - 36) {
      return interpolate(f, [TOTAL_DURATION - 36, TOTAL_DURATION], [0.42, 0], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      });
    }
    if (f >= endCardSpeechEnd) {
      return interpolate(f, [endCardSpeechEnd, endCardSpeechEnd + 18], [0.24, 0.42], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      });
    }
    return 0.24;
  };

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.bg }}>
      <Audio src={staticFile("soundtrack.wav")} volume={bgMusicVolume} />
      <TransitionSeries>
        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.question}>
          <Scene1Question />
          <SceneVoiceover
            file={VO_TIMINGS.scenes.question.file}
            leadInFrames={VO_TIMINGS.scenes.question.leadInFrames}
          />
        </TransitionSeries.Sequence>
        {fadeTransition()}

        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.results}>
          <Scene2Results />
          <SceneVoiceover
            file={VO_TIMINGS.scenes.results.file}
            leadInFrames={VO_TIMINGS.scenes.results.leadInFrames}
          />
        </TransitionSeries.Sequence>
        {fadeTransition()}

        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.flatterCode}>
          <Scene3FlatterCode />
          <SceneVoiceover
            file={VO_TIMINGS.scenes.flatterCode.file}
            leadInFrames={VO_TIMINGS.scenes.flatterCode.leadInFrames}
          />
        </TransitionSeries.Sequence>
        {fadeTransition()}

        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.effectsDi}>
          <Scene4EffectsDI />
          <SceneVoiceover
            file={VO_TIMINGS.scenes.effectsDi.file}
            leadInFrames={VO_TIMINGS.scenes.effectsDi.leadInFrames}
          />
        </TransitionSeries.Sequence>
        {fadeTransition()}

        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.staticProofs}>
          <Scene5StaticProofs />
          <SceneVoiceover
            file={VO_TIMINGS.scenes.staticProofs.file}
            leadInFrames={VO_TIMINGS.scenes.staticProofs.leadInFrames}
          />
        </TransitionSeries.Sequence>
        {fadeTransition()}

        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.cachedTests}>
          <Scene6CachedTests />
          <SceneVoiceover
            file={VO_TIMINGS.scenes.cachedTests.file}
            leadInFrames={VO_TIMINGS.scenes.cachedTests.leadInFrames}
          />
        </TransitionSeries.Sequence>
        {fadeTransition()}

        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.endCard}>
          <Scene7EndCard />
          <SceneVoiceover
            file={VO_TIMINGS.scenes.endCard.file}
            leadInFrames={VO_TIMINGS.scenes.endCard.leadInFrames}
          />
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
