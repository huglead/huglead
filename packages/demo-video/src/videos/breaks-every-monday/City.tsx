import { useMemo } from "react";
import { LatheGeometry, Matrix4, Quaternion, Vector2, Vector3 } from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { ease, lerp, progress, springAt } from "../../kit/math/motion";
import { Buildings } from "./Buildings";
import { board, BOARD_SIZE, boardUp, pins, route } from "./city-plan";
import { headingAt, pointAt } from "./path";
import { greg, props } from "./timeline";

const HEAD = 46;
const PIN_HEIGHT = 150;

function pinOutline(): Vector2[] {
  const centre = PIN_HEIGHT - HEAD;
  const touch = Math.acos(HEAD / centre);
  const ball = Array.from({ length: 25 }, (_, index) => {
    const angle = lerp(-Math.PI / 2 + touch, Math.PI / 2, index / 24);
    return new Vector2(Math.cos(angle) * HEAD, centre + Math.sin(angle) * HEAD);
  });
  return [new Vector2(0, 0), ...ball];
}

function Pins({ seconds }: Readonly<{ seconds: number }>) {
  const body = useMemo(() => new LatheGeometry(pinOutline(), 36), []);

  return pins.map((pin, index) => {
    const popped = springAt(seconds, props.pins + index * 0.06, "physical");
    const passed = seconds - (props.untangle + 0.1 + index * 0.045);
    const hop = passed > 0 && passed < 0.4 ? Math.sin((passed / 0.4) * Math.PI) : 0;
    const gone = progress(seconds, {
      at: props.cityOut - 0.1 + index * 0.01,
      duration: 0.2,
      easing: ease.exit,
    });
    const size = popped * (1 - gone);

    return size <= 0.01 ? null : (
      <group key={pin.x + pin.y} position={[pin.x, pin.y + 34 * hop, pin.z]} scale={size}>
        <mesh castShadow geometry={body}>
          <meshPhysicalMaterial clearcoat={0.6} color="#1656f0" roughness={0.35} />
        </mesh>
        <mesh position={[0, PIN_HEIGHT - HEAD, HEAD * 0.86]} scale={[1, 1, 0.45]}>
          <sphereGeometry args={[HEAD * 0.46, 24, 16]} />
          <meshStandardMaterial color="#ffffff" roughness={0.4} />
        </mesh>
      </group>
    );
  });
}

const WHEELS = [
  [-26, -24],
  [26, -24],
  [-26, 24],
  [26, 24],
] as const;

const VAN_FROM = 0.15;
const VAN_SPEED = 0.165;

function Van({ seconds }: Readonly<{ seconds: number }>) {
  const box = useMemo(() => new RoundedBoxGeometry(74, 50, 52, 3, 8), []);
  const cab = useMemo(() => new RoundedBoxGeometry(40, 46, 36, 3, 9), []);
  const size =
    springAt(seconds, greg.flipAt + 0.6, "physical") *
    (1 - progress(seconds, { at: props.cityOut - 0.1, duration: 0.2, easing: ease.exit }));

  if (size <= 0.01) {
    return null;
  }

  const driven = VAN_FROM - VAN_SPEED * Math.max(0, seconds - greg.flipAt - 0.55);
  const share = ((driven % 1) + 1) % 1;
  const place = pointAt(route, share);
  const ahead = headingAt(route, share).negate();
  const side = new Vector3().crossVectors(boardUp, ahead).normalize();
  const turn = new Quaternion().setFromRotationMatrix(
    new Matrix4().makeBasis(ahead, side, boardUp),
  );

  return (
    <group position={place} quaternion={turn} scale={size * 1.7}>
      <mesh castShadow geometry={box} position={[-14, 0, 38]}>
        <meshStandardMaterial color="#ffb52e" roughness={0.4} />
      </mesh>
      <mesh castShadow geometry={cab} position={[36, 0, 30]}>
        <meshStandardMaterial color="#ffffff" roughness={0.4} />
      </mesh>
      <mesh position={[49, 0, 36]}>
        <boxGeometry args={[18, 40, 14]} />
        <meshStandardMaterial color="#33466b" roughness={0.2} />
      </mesh>
      {WHEELS.map(([x, y]) => (
        <mesh key={`${x}${y}`} position={[x, y, 12]}>
          <cylinderGeometry args={[12, 12, 8, 20]} />
          <meshStandardMaterial color="#1b2740" roughness={0.6} />
        </mesh>
      ))}
    </group>
  );
}

export function City({ seconds }: Readonly<{ seconds: number }>) {
  const plate = useMemo(
    () => new RoundedBoxGeometry(BOARD_SIZE.width, BOARD_SIZE.height, BOARD_SIZE.depth, 4, 16),
    [],
  );
  const risen = progress(seconds, { at: props.cityIn, duration: 0.9, easing: ease.panel });
  const sunk = progress(seconds, { at: props.cityOut + 0.1, duration: 0.45, easing: ease.exit });

  if (risen === 0 || sunk === 1) {
    return null;
  }

  const down = lerp(-1300, 0, risen) - 1400 * sunk;

  return (
    <>
      <mesh
        geometry={plate}
        position={[board.place.x, board.place.y + down, board.place.z]}
        quaternion={board.turn}
        receiveShadow
      >
        <meshStandardMaterial color="#e9eef6" roughness={0.85} />
      </mesh>
      <Pins seconds={seconds} />
      <Buildings seconds={seconds} />
      <Van seconds={seconds} />
    </>
  );
}
