import { createContext, use, useMemo, type ReactNode } from "react";
import { useVideoConfig } from "remotion";
import { cameraAt, sharpnessAt, type CameraShots } from "./math/camera";
import { loopWave } from "./math/loop";
import { useDuration, useSeconds } from "./useSeconds";

interface CameraScope {
  shots: CameraShots;
  zoom: number;
}

const CameraContext = createContext<CameraScope | null>(null);

interface CameraProps {
  children: ReactNode;
  drift?: number;
  perspective?: number;
  shots: CameraShots;
}

export function Camera({
  children,
  drift = 0.012,
  perspective = 2000,
  shots,
}: Readonly<CameraProps>) {
  const seconds = useSeconds();
  const duration = useDuration();
  const { height, width } = useVideoConfig();
  const pose = cameraAt(shots, seconds);
  const zoom = pose.zoom * (1 + drift * loopWave(seconds, duration));
  const isTilted = pose.tiltX !== 0 || pose.tiltY !== 0 || pose.tiltZ !== 0;
  const tilt = `rotateX(${pose.tiltX}deg) rotateY(${pose.tiltY}deg) rotateZ(${pose.tiltZ}deg)`;
  const scope = useMemo(() => ({ shots, zoom }), [shots, zoom]);

  return (
    <div
      className="absolute inset-0 overflow-clip"
      style={{ perspective: isTilted ? perspective : undefined }}
    >
      <div
        className="absolute top-0 left-0 origin-top-left"
        style={{
          height,
          transform: [
            `translate(${width / 2}px, ${height / 2}px)`,
            ...(isTilted ? [tilt] : []),
            `scale(${zoom})`,
            `translate(${-pose.x}px, ${-pose.y}px)`,
          ].join(" "),
          width,
        }}
      >
        <CameraContext.Provider value={scope}>{children}</CameraContext.Provider>
      </div>
    </div>
  );
}

export function useCameraZoom(): number {
  return use(CameraContext)?.zoom ?? 1;
}

interface FocusProps {
  blur?: number;
  children: ReactNode;
  className?: string;
  id: string;
}

export function Focus({ blur = 8, children, className, id }: Readonly<FocusProps>) {
  const seconds = useSeconds();
  const camera = use(CameraContext);
  const softness = camera === null ? 0 : 1 - sharpnessAt(camera.shots, seconds, id);

  return (
    <div
      className={className}
      style={{
        filter: softness > 0 ? `blur(${(softness * blur) / (camera?.zoom ?? 1)}px)` : undefined,
      }}
    >
      {children}
    </div>
  );
}
