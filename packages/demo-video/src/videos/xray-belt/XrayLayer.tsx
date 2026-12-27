import { useFrame } from "@react-three/fiber";
import { ThreeCanvas } from "@remotion/three";
import { useEffect, useState } from "react";
import { useVideoConfig } from "remotion";
import { XrayRig, type XrayFrame } from "./xray-rig";

function Exposure({ frame }: Readonly<{ frame: XrayFrame }>) {
  const { height, width } = useVideoConfig();
  const [rig] = useState(
    () =>
      new XrayRig({
        height,
        light: "#f6faff",
        plastic: "#1656f0",
        width,
        yesLight: "#d3e6ff",
      }),
  );

  useEffect(() => () => rig.dispose(), [rig]);
  useFrame(({ gl }) => rig.draw(gl, frame), 1);

  return null;
}

export function XrayLayer({ frame }: Readonly<{ frame: XrayFrame }>) {
  const { height, width } = useVideoConfig();

  return (
    <ThreeCanvas
      className="absolute inset-0"
      flat
      gl={{ alpha: true, antialias: true }}
      height={height}
      width={width}
    >
      <Exposure frame={frame} />
    </ThreeCanvas>
  );
}
