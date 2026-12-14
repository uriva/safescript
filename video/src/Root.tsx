import React from "react";
import { Composition } from "remotion";
import { SafeScriptExplainer } from "./SafeScriptExplainer";
import { FPS, HEIGHT, TOTAL_DURATION, WIDTH } from "./theme";

export const RemotionRoot: React.FC = () => (
  <Composition
    id="SafeScriptExplainer"
    component={SafeScriptExplainer}
    durationInFrames={TOTAL_DURATION}
    fps={FPS}
    width={WIDTH}
    height={HEIGHT}
  />
);
