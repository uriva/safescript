import React from "react";
import { Composition } from "remotion";
import { SafeScriptExplainer } from "./SafeScriptExplainer";
import { INTRO_TOTAL_DURATION, SafeScriptIntro } from "./SafeScriptIntro";
import { FPS, HEIGHT, TOTAL_DURATION, WIDTH } from "./theme";

export const RemotionRoot: React.FC = () => (
  <>
    <Composition
      id="SafeScriptIntro"
      component={SafeScriptIntro}
      durationInFrames={INTRO_TOTAL_DURATION}
      fps={FPS}
      width={WIDTH}
      height={HEIGHT}
    />
    <Composition
      id="SafeScriptExplainer"
      component={SafeScriptExplainer}
      durationInFrames={TOTAL_DURATION}
      fps={FPS}
      width={WIDTH}
      height={HEIGHT}
    />
  </>
);
