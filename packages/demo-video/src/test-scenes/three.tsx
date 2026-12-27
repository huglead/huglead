import { useMemo } from "react";
import { random } from "remotion";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { leads } from "../fixtures";
import { Backdrop } from "../kit/Backdrop";
import { loopWave } from "../kit/math/loop";
import { PostCard } from "../kit/PostCard";
import { themeColor } from "../kit/theme-color";
import { ThreeStage } from "../kit/ThreeStage";
import { useCardTexture } from "../kit/useCardTexture";
import { useDuration, useSeconds } from "../kit/useSeconds";
import type { DemoVideo } from "../video";

const ID = "test-three";
const TILES = Array.from({ length: 48 }, (_, index) => ({
  id: `tile-${index}`,
  phase: random(`phase-${index}`),
  x: ((index % 8) - 3.5) * 210,
  y: (2.5 - Math.floor(index / 8)) * 150,
}));
const CARD = { height: 262, width: 520 };

function CardFace() {
  const { post } = leads.rachel;

  return post === null ? null : <PostCard post={post} />;
}

function TexturedCard({ turn }: Readonly<{ turn: number }>) {
  const texture = useCardTexture(ID, "card");

  return (
    <mesh castShadow position={[0, 0, 320]} rotation={[0, turn, 0]}>
      <planeGeometry args={[CARD.width * 1.6, CARD.height * 1.6]} />
      <meshBasicMaterial map={texture} transparent />
    </mesh>
  );
}

function ThreeTest() {
  const seconds = useSeconds();
  const duration = useDuration();
  const tile = useMemo(() => new RoundedBoxGeometry(190, 130, 40, 4, 14), []);
  const accent = useMemo(() => themeColor("--color-accent"), []);

  return (
    <Backdrop light={{ x: 0.3, y: 0.1 }}>
      <ThreeStage floor={-470}>
        {TILES.map(({ id, phase, x, y }) => {
          const wave = loopWave(seconds, duration, { phase });

          return (
            <mesh
              castShadow
              geometry={tile}
              key={id}
              position={[x, y, 40 * wave]}
              receiveShadow
              rotation={[0.25 * wave, 0.3 * wave, 0]}
            >
              <meshStandardMaterial color={y > 370 ? accent : "#f4f6fa"} roughness={0.35} />
            </mesh>
          );
        })}
        <TexturedCard turn={0.5 * loopWave(seconds, duration)} />
      </ThreeStage>
    </Backdrop>
  );
}

export const threeScene: DemoVideo = {
  component: ThreeTest,
  durationInSeconds: 2,
  id: ID,
  posterAt: 0.5,
  textures: { card: { component: CardFace, ...CARD } },
};
