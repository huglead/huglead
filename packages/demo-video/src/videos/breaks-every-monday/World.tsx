import { Quaternion, Vector3 } from "three";
import { ease, lerp, progress, springAt } from "../../kit/math/motion";
import { useCardTexture } from "../../kit/useCardTexture";
import { Balloon, BALLOON_HEIGHT, useFoilReflections, type BalloonState } from "./Balloon";
import { City } from "./City";
import { cityPlace, cityTurn, flight, onBoard } from "./city-plan";
import { collapsePose, useCollapse, type Collapse, type Pose } from "./collapse";
import { Cord, cordAt, flightShare } from "./Cord";
import { headingAt, pointAt } from "./path";
import type { TilePrint } from "./TileAtlas";
import { TileField } from "./TileField";
import {
  COLLAPSE_LEAD_IN,
  FLOOR,
  noise,
  releaseTime,
  ROWS,
  shelfPlace,
  tiles,
  type Tile,
} from "./tiles";
import { megan, props } from "./timeline";

const PITCH = 0.1;
const FLOOR_SHADOW = 0.17;

const PUSH = 2700;

function shelfPose(tile: Tile, seconds: number): Pose {
  const pushed = progress(seconds, { at: props.shelfOut, duration: 0.7, easing: ease.exit });
  const [x, y, z] = shelfPlace(tile);
  return { position: new Vector3(x + PUSH * pushed, y, z), turn: new Quaternion() };
}

function fallenPose(collapse: Collapse, tile: Tile, seconds: number): Pose {
  const fallen = collapsePose(collapse, tile, seconds + COLLAPSE_LEAD_IN);
  const gathered = progress(seconds, {
    at: props.gather + 0.035 * Math.abs(tile.column - 5.5) + 0.02 * (ROWS - tile.row),
    duration: 0.7,
    easing: ease.panel,
  });

  if (gathered === 0) {
    return fallen;
  }

  const shelf = shelfPose(tile, seconds);
  return {
    position: fallen.position.lerp(shelf.position, gathered),
    turn: fallen.turn.slerp(shelf.turn, gathered),
  };
}

function tilePose(collapse: Collapse, tile: Tile, seconds: number): Pose {
  const landing = progress(seconds, {
    at: props.cityIn + 0.045 * tile.row + 0.2 * Math.abs(noise(tile, "land")),
    duration: 0.85,
    easing: ease.panel,
  });

  if (landing === 0) {
    return fallenPose(collapse, tile, seconds);
  }

  if (seconds >= props.wallReady) {
    return collapsePose(collapse, tile, seconds - props.wallReady);
  }

  const wall = collapsePose(collapse, tile, 0);
  const city: Pose = { position: onBoard(cityPlace(tile)), turn: cityTurn.clone() };
  const rising = progress(seconds, {
    at: props.cityOut + 0.018 * tile.column + 0.012 * (8 - tile.row),
    duration: 0.58,
    easing: ease.travel,
  });

  if (rising > 0) {
    const position = city.position.lerp(wall.position, rising);
    position.z += 130 * Math.sin(rising * Math.PI);
    return { position, turn: city.turn.slerp(wall.turn, rising) };
  }

  const rest = shelfPose(tile, Infinity);
  const position = rest.position.lerp(city.position, landing);
  position.y += 160 * Math.sin(landing * Math.PI);
  position.z -= 260 * Math.sin(landing * Math.PI);
  return { position, turn: rest.turn.slerp(city.turn, landing) };
}

function cityness(seconds: number): number {
  return (
    progress(seconds, { at: props.cityIn, duration: 0.5 }) *
    (1 - progress(seconds, { at: props.cityOut + 0.2, duration: 0.4 }))
  );
}

function printOf(tile: Tile, seconds: number): TilePrint {
  if (seconds > props.gather + 0.3 && seconds < props.cityOut) {
    return "done";
  }

  const time = seconds >= props.cityOut ? seconds - props.wallReady : seconds + COLLAPSE_LEAD_IN;
  const isFirst = (tile.column * 7 + tile.row * 5) % 9 === 0;
  const isFailing = noise(tile, "broken") > 0.35 && time > releaseTime(tile) - 0.5;
  return isFirst || isFailing ? "broken" : "plain";
}

const BALLOON = { size: 0.93, x: 765, z: -170 };

function puffs(seconds: number, at: number): number {
  return 0.45 * springAt(seconds, at, "physical") + 0.55 * springAt(seconds, at + 0.42, "physical");
}

function standing(seconds: number, at: number, x: number): BalloonState {
  const grown = puffs(seconds, at);
  const size = BALLOON.size * lerp(0.05, 1, grown);

  return {
    air: Math.min(1, Math.max(0, grown)),
    position: [x, FLOOR + (size * BALLOON_HEIGHT) / 2, BALLOON.z],
    scale: size,
    tilt: 0.035 * Math.sin(seconds * 1.9 + x),
    turn: 0.14 * Math.sin(seconds * 1.3 + x) - Math.sign(x) * 0.12,
  };
}

function balloonsAt(seconds: number): BalloonState[] {
  const shown: BalloonState[] = [];
  const left = standing(seconds, props.firstBalloon, -BALLOON.x);
  const freed = progress(seconds, { at: megan.leaveAt - 0.3, duration: 0.75, easing: ease.exit });

  if (seconds > props.firstBalloon && freed < 1) {
    const [x, y, z] = left.position;
    shown.push({
      ...left,
      position: [x - 60 * freed, y + 1250 * freed, z],
      tilt: left.tilt + 0.2 * freed,
    });
  }

  const flown = flightShare(seconds);

  if (seconds > props.secondBalloon && flown < 1) {
    const right = standing(seconds, props.secondBalloon, BALLOON.x);

    if (flown === 0) {
      const shake = progress(seconds, { at: props.letGo - 0.25, duration: 0.25 });
      shown.push({ ...right, tilt: right.tilt + 0.06 * shake * Math.sin(seconds * 70) });
    } else {
      const leaving = Math.min(1, flown * 6);
      const place = pointAt(flight, Math.min(1, flown + 0.02));
      const heading = headingAt(flight, Math.min(0.99, flown + 0.02));
      const aim = Math.atan2(heading.y, heading.x) - Math.PI / 2;
      const scale = right.scale * lerp(1, 0.36, Math.min(1, flown * 1.7));
      shown.push({
        air: lerp(1, 0.25, flown),
        position: [
          lerp(right.position[0], place.x, leaving),
          lerp(right.position[1], place.y, leaving),
          lerp(right.position[2], place.z + 40, leaving),
        ],
        scale,
        tilt: aim * leaving + 0.25 * Math.sin(seconds * 45) * leaving,
        turn: 1.1 * Math.sin(seconds * 24) * leaving,
      });
    }
  }

  return shown;
}

interface WorldProps {
  id: string;
  seconds: number;
}

export function World({ id, seconds }: Readonly<WorldProps>) {
  const collapse = useCollapse();
  const atlas = useCardTexture(id, "atlas");
  const reflections = useFoilReflections();
  const cord = cordAt(seconds);

  return (
    <>
      <hemisphereLight args={["#ffffff", "#d3e0fa", 0.3]} />
      <group rotation-x={PITCH}>
        <mesh position={[0, FLOOR, 0]} receiveShadow rotation-x={-Math.PI / 2}>
          <planeGeometry args={[8000, 6000]} />
          <shadowMaterial color="#1c3c7a" opacity={FLOOR_SHADOW} />
        </mesh>
        <TileField
          atlas={atlas}
          asCity={cityness(seconds)}
          asMap={
            seconds < props.wallReady ? progress(seconds, { at: props.cityIn, duration: 0.4 }) : 0
          }
          print={(tile) => printOf(tile, seconds)}
          poses={tiles.map((tile) => tilePose(collapse, tile, seconds))}
        />
        {balloonsAt(seconds).map((state, index) => (
          <Balloon key={index === 0 ? "first" : "second"} reflections={reflections} state={state} />
        ))}
        {cord === null ? null : <Cord {...cord} />}
        <City seconds={seconds} />
      </group>
    </>
  );
}
