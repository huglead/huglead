import { Color } from "three";
import { COLUMNS, ROWS } from "./timeline";

/** The light value stored as white in each texture: `PEAK` in bake/pack.py. */
const PEAK = {
  den: { dusk: 1, lamp: 2, screen: 1 },
  facade: { dusk: 1, rooms: 2 },
  rooms: { dusk: 0.5, rooms: 2.5 },
} as const;

/** An early dusk: the film sits on a pale page. */
const EARLY = 1.35;

/** Rolls bright lamps off to white instead of clipping them. */
const FINISH = /* glsl */ `
  vec3 finish(vec3 light) {
    vec3 over = max(light - 0.62, 0.0);
    return min(light, 0.62) + 0.38 * (1.0 - exp(-over / 0.38));
  }
`;

const WORLD_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    vUv = uv;
    vWorld = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const BOX = /* glsl */ `
  float outside(vec2 point, vec4 box) {
    vec2 away = abs(point - box.xy) - box.zw;
    return length(max(away, 0.0)) + min(max(away.x, away.y), 0.0);
  }
`;

const CELL = /* glsl */ `
  uniform float uLevels[${COLUMNS * ROWS}];
  vec2 cellOf(vec3 world) {
    return clamp(
      floor(vec2(world.x + ${((COLUMNS * 3.1) / 2).toFixed(3)}, 5.55 - world.y) / vec2(3.1, 3.7)),
      vec2(0.0),
      vec2(${COLUMNS - 1}.0, ${ROWS - 1}.0)
    );
  }
  float levelOf(vec2 cell) {
    return uLevels[int(cell.y) * ${COLUMNS} + int(cell.x)];
  }
`;

export const facadeShader = {
  fragmentShader: /* glsl */ `
    uniform sampler2D tDusk;
    uniform sampler2D tRooms;
    uniform vec4 uQuestion;
    uniform vec4 uReply;
    uniform float uQuestionGlow;
    uniform float uReplyGlow;
    uniform vec3 uPool;
    uniform float uPoolGlow;
    varying vec2 vUv;
    varying vec3 vWorld;
    /* One mip softer: the bricks neither shimmer in the wide shots nor eat the file size. */
    const float SOFTER = 1.5;
    ${CELL}
    ${BOX}
    ${FINISH}
    void main() {
      vec2 cell = cellOf(vWorld);
      float level = levelOf(cell);
      vec3 dusk = texture2D(tDusk, vUv, SOFTER).rgb * ${(PEAK.facade.dusk * EARLY).toFixed(2)};
      vec3 light = dusk + texture2D(tRooms, vUv).rgb * ${PEAK.facade.rooms.toFixed(1)} * level;
      vec2 centre = vec2((cell.x - ${((COLUMNS - 1) / 2).toFixed(1)}) * 3.1, (1.0 - cell.y) * 3.7);
      float spill = max(0.0, 1.0 - max(0.0, outside(vWorld.xy, vec4(centre, 0.95, 1.2))) / 0.62);
      light += (dusk + 0.02) * vec3(1.5, 0.72, 0.3) * spill * spill * level;
      float question = exp(-max(0.0, outside(vWorld.xy, uQuestion)) / 0.55) * uQuestionGlow;
      float reply = exp(-max(0.0, outside(vWorld.xy, uReply)) / 0.6) * uReplyGlow;
      light += dusk * (vec3(0.75, 0.85, 1.0) * question + vec3(0.3, 0.75, 2.2) * reply);
      float pool = 1.0 - smoothstep(uPool.z - 0.35, uPool.z + 0.1, distance(vWorld.xy, uPool.xy));
      light += (dusk + 0.015) * vec3(0.55, 1.0, 1.9) * pool * uPoolGlow;
      gl_FragColor = vec4(finish(light), 1.0);
      #include <colorspace_fragment>
    }
  `,
  vertexShader: WORLD_VERTEX,
};

/** The cats' tails hang in front of the wall, and nothing else of the rooms does: they swing. */
const ROOMS_VERTEX = /* glsl */ `
  uniform float uSway;
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    vUv = uv;
    vWorld = position;
    vec3 place = position;
    float hang = clamp((-1.12 - mod(position.y + 1.85, 3.7) + 1.85) / 0.45, 0.0, 1.0);
    place.x += uSway * hang * hang * step(0.3, position.z) * 0.13;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(place, 1.0);
  }
`;

export const roomsShader = {
  fragmentShader: /* glsl */ `
    uniform sampler2D tDusk;
    uniform sampler2D tRooms;
    varying vec2 vUv;
    varying vec3 vWorld;
    ${CELL}
    ${FINISH}
    void main() {
      vec3 light = texture2D(tDusk, vUv).rgb * ${(PEAK.rooms.dusk * EARLY).toFixed(2)}
        + texture2D(tRooms, vUv).rgb * ${PEAK.rooms.rooms.toFixed(1)} * levelOf(cellOf(vWorld));
      gl_FragColor = vec4(finish(light), 1.0);
      #include <colorspace_fragment>
    }
  `,
  vertexShader: ROOMS_VERTEX,
};

export const denShader = {
  fragmentShader: /* glsl */ `
    uniform sampler2D tDusk;
    uniform sampler2D tLamp;
    uniform sampler2D tScreen;
    uniform float uLamp;
    uniform float uScreen;
    varying vec2 vUv;
    varying vec3 vWorld;
    ${FINISH}
    void main() {
      vec3 light = texture2D(tDusk, vUv).rgb * ${PEAK.den.dusk.toFixed(1)} * 0.62
        + texture2D(tLamp, vUv).rgb * ${PEAK.den.lamp.toFixed(1)} * uLamp
        + texture2D(tScreen, vUv).rgb * ${PEAK.den.screen.toFixed(1)} * uScreen;
      light *= mix(1.0, 0.3, smoothstep(27.3, 28.8, vWorld.z));
      gl_FragColor = vec4(finish(light), 1.0);
      #include <colorspace_fragment>
    }
  `,
  vertexShader: WORLD_VERTEX,
};

/** Satin plastic at dusk: cool sky above, a lamp-lit window to one side. */
export const bubbleShader = {
  fragmentShader: /* glsl */ `
    uniform vec3 uTint;
    uniform vec3 uShade;
    uniform float uWarm;
    uniform float uAlpha;
    uniform float uRing;
    uniform vec3 uRingColor;
    uniform vec2 uSize;
    varying vec3 vNormalFlat;
    varying vec3 vPoint;
    void main() {
      vec3 normal = normalize(vNormalFlat);
      vec2 place = vPoint.xy / uSize;
      float facing = max(normal.z, 0.0);
      float sky = 0.5 + 0.5 * normal.y;
      float lit = clamp(facing * 0.94 + sky * 0.34 - 0.13 + place.y * 0.07, 0.0, 1.0);
      vec3 color = mix(uShade, uTint, lit);
      color += uTint * 0.25 * pow(max(dot(normal, normalize(vec3(-0.45, 0.8, 0.55))), 0.0), 18.0);
      float side = max(normal.x * uWarm, 0.0) * (1.0 - facing * 0.6);
      float near = smoothstep(0.1, 0.75, place.x * uWarm) * facing * 0.13;
      color = mix(color, vec3(1.0, 0.62, 0.3), clamp(side * 0.8 + near, 0.0, 1.0));
      color = mix(color, uRingColor, uRing * (1.0 - smoothstep(0.9, 0.99, facing)));
      gl_FragColor = vec4(color, uAlpha);
      #include <colorspace_fragment>
    }
  `,
  vertexShader: /* glsl */ `
    varying vec3 vNormalFlat;
    varying vec3 vPoint;
    void main() {
      vNormalFlat = normal;
      vPoint = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
};

export const shadowShader = {
  fragmentShader: /* glsl */ `
    uniform vec2 uHalf;
    uniform vec3 uColor;
    uniform float uSoft;
    uniform float uAlpha;
    varying vec2 vPoint;
    void main() {
      vec2 away = abs(vPoint) - uHalf + uSoft * 0.5;
      float gap = length(max(away, 0.0)) + min(max(away.x, away.y), 0.0);
      float amount = 1.0 - smoothstep(-uSoft * 0.35, uSoft, gap);
      gl_FragColor = vec4(uColor, amount * amount * uAlpha);
      #include <colorspace_fragment>
    }
  `,
  vertexShader: /* glsl */ `
    varying vec2 vPoint;
    void main() {
      vPoint = position.xy;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
};

const PLANE_VERTEX = /* glsl */ `
  varying vec2 vPoint;
  void main() {
    vPoint = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/** A round pool of light with its beam, seen from your side of the street. */
export const poolShader = {
  fragmentShader: /* glsl */ `
    uniform vec3 uPool;
    uniform vec2 uSource;
    uniform float uStrength;
    varying vec2 vPoint;
    void main() {
      float away = distance(vPoint, uPool.xy);
      float pool = 1.0 - smoothstep(uPool.z - 0.3, uPool.z + 0.05, away);
      float rim = pool * smoothstep(uPool.z * 0.3, uPool.z, away);
      vec2 axis = uPool.xy - uSource;
      float reach = length(axis);
      vec2 along = axis / reach;
      vec2 from = vPoint - uSource;
      float far = dot(from, along) / reach;
      float side = abs(from.x * along.y - from.y * along.x) / (uPool.z * max(far, 0.001));
      float beam = (1.0 - smoothstep(0.8, 1.0, side)) * step(0.0, far) * (1.0 - step(1.0, far));
      float alpha = mix(beam * (0.12 + 0.3 * far), 0.6, pool);
      gl_FragColor = vec4(mix(vec3(0.42, 0.74, 1.0), vec3(0.02, 0.2, 1.0), pool * (1.0 - 0.45 * rim)), alpha * uStrength);
      #include <colorspace_fragment>
    }
  `,
  vertexShader: PLANE_VERTEX,
};

export const badgeShader = {
  fragmentShader: /* glsl */ `
    uniform sampler2D tLogo;
    uniform vec3 uColor;
    uniform float uAlpha;
    uniform float uSolid;
    varying vec2 vPoint;
    void main() {
      float away = length(vPoint);
      float edge = fwidth(away) * 1.2;
      float disc = 1.0 - smoothstep(1.0 - edge, 1.0, away);
      float inner = 1.0 - smoothstep(0.88 - edge, 0.88, away);
      vec2 place = vPoint / mix(1.7, 1.24, uSolid) + 0.5;
      float inside = step(abs(place.x - 0.5), 0.5) * step(abs(place.y - 0.5), 0.5);
      float logo = texture2D(tLogo, place).a * inside;
      vec3 color = mix(mix(vec3(1.0), uColor, inner), vec3(1.0), logo);
      gl_FragColor = vec4(mix(vec3(1.0), color, uSolid), mix(logo, disc, uSolid) * uAlpha);
      #include <colorspace_fragment>
    }
  `,
  vertexShader: PLANE_VERTEX,
};

export const linear = (hex: string) => new Color(hex);
