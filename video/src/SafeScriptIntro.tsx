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
import { SubtitleCue, SubtitleOverlay } from "./chrome";
import { Intro1WhatIs } from "./intro/Intro1WhatIs";
import { Intro2Problem } from "./intro/Intro2Problem";
import { Intro3Signature } from "./intro/Intro3Signature";
import { Intro4DataFlow } from "./intro/Intro4DataFlow";
import { Intro5SupplyChain } from "./intro/Intro5SupplyChain";
import { Intro6Awesome } from "./intro/Intro6Awesome";
import { Intro7Outro } from "./intro/Intro7Outro";
import { COLORS, TRANSITION_FRAMES } from "./theme";
import introTimings from "./vo-intro-timings.json";

export const INTRO_TOTAL_DURATION = introTimings.totalFrames;

const fadeTransition = () => (
  <TransitionSeries.Transition
    presentation={fade()}
    timing={linearTiming({ durationInFrames: TRANSITION_FRAMES })}
  />
);

const SceneAudioAndSubs: React.FC<{
  readonly file: string;
  readonly leadInFrames: number;
  readonly cues: readonly SubtitleCue[];
}> = ({ file, leadInFrames, cues }) => {
  const localFrame = useCurrentFrame();
  return (
    <>
      <Sequence from={leadInFrames} layout="none">
        <Audio src={staticFile(file)} volume={1} />
      </Sequence>
      <SubtitleOverlay frame={localFrame} cues={cues} />
    </>
  );
};

export const SafeScriptIntro: React.FC = () => {
  const frame = useCurrentFrame();
  const progressPct = Math.min(100, (frame / INTRO_TOTAL_DURATION) * 100);
  const outroSpeechEnd =
    introTimings.scenes.outro.startFrame +
    introTimings.scenes.outro.leadInFrames +
    Math.ceil(introTimings.scenes.outro.durationSec * introTimings.fps);

  const bgMusicVolume = (f: number): number => {
    if (f >= INTRO_TOTAL_DURATION - 36) {
      return interpolate(
        f,
        [INTRO_TOTAL_DURATION - 36, INTRO_TOTAL_DURATION],
        [0.42, 0],
        { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
      );
    }
    if (f >= outroSpeechEnd) {
      return interpolate(
        f,
        [outroSpeechEnd, outroSpeechEnd + 18],
        [0.24, 0.42],
        { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
      );
    }
    return 0.24;
  };

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.bg }}>
      <Audio src={staticFile("soundtrack-intro.wav")} volume={bgMusicVolume} />
      <TransitionSeries>
        <TransitionSeries.Sequence
          durationInFrames={introTimings.scenes.whatIs.durationInFrames}
        >
          <Intro1WhatIs />
          <SceneAudioAndSubs
            file={introTimings.scenes.whatIs.file}
            leadInFrames={introTimings.scenes.whatIs.leadInFrames}
            cues={introTimings.scenes.whatIs.cues}
          />
        </TransitionSeries.Sequence>
        {fadeTransition()}

        <TransitionSeries.Sequence
          durationInFrames={introTimings.scenes.problem.durationInFrames}
        >
          <Intro2Problem />
          <SceneAudioAndSubs
            file={introTimings.scenes.problem.file}
            leadInFrames={introTimings.scenes.problem.leadInFrames}
            cues={introTimings.scenes.problem.cues}
          />
        </TransitionSeries.Sequence>
        {fadeTransition()}

        <TransitionSeries.Sequence
          durationInFrames={introTimings.scenes.signature.durationInFrames}
        >
          <Intro3Signature />
          <SceneAudioAndSubs
            file={introTimings.scenes.signature.file}
            leadInFrames={introTimings.scenes.signature.leadInFrames}
            cues={introTimings.scenes.signature.cues}
          />
        </TransitionSeries.Sequence>
        {fadeTransition()}

        <TransitionSeries.Sequence
          durationInFrames={introTimings.scenes.dataflow.durationInFrames}
        >
          <Intro4DataFlow />
          <SceneAudioAndSubs
            file={introTimings.scenes.dataflow.file}
            leadInFrames={introTimings.scenes.dataflow.leadInFrames}
            cues={introTimings.scenes.dataflow.cues}
          />
        </TransitionSeries.Sequence>
        {fadeTransition()}

        <TransitionSeries.Sequence
          durationInFrames={introTimings.scenes.supplyChain.durationInFrames}
        >
          <Intro5SupplyChain />
          <SceneAudioAndSubs
            file={introTimings.scenes.supplyChain.file}
            leadInFrames={introTimings.scenes.supplyChain.leadInFrames}
            cues={introTimings.scenes.supplyChain.cues}
          />
        </TransitionSeries.Sequence>
        {fadeTransition()}

        <TransitionSeries.Sequence
          durationInFrames={introTimings.scenes.awesome.durationInFrames}
        >
          <Intro6Awesome />
          <SceneAudioAndSubs
            file={introTimings.scenes.awesome.file}
            leadInFrames={introTimings.scenes.awesome.leadInFrames}
            cues={introTimings.scenes.awesome.cues}
          />
        </TransitionSeries.Sequence>
        {fadeTransition()}

        <TransitionSeries.Sequence
          durationInFrames={introTimings.scenes.outro.durationInFrames}
        >
          <Intro7Outro />
          <SceneAudioAndSubs
            file={introTimings.scenes.outro.file}
            leadInFrames={introTimings.scenes.outro.leadInFrames}
            cues={introTimings.scenes.outro.cues}
          />
        </TransitionSeries.Sequence>
      </TransitionSeries>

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
