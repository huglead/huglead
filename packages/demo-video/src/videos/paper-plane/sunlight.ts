import { random } from "remotion";
import {
  CanvasTexture,
  Color,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  RGBAFormat,
  ShaderChunk,
  Vector2,
  Vector3,
  type Material,
  type Texture,
  type WebGLProgramParametersWithUniforms,
} from "three";

export const SUN = {
  bottom: -1500,
  direction: new Vector3(0.66, 0.5, 0.72).normalize(),
  far: 5000,
  left: -1900,
  near: 500,
  right: 1900,
  top: 1500,
};

const GOBO_SIZE = 1024;

function leaf(context: CanvasRenderingContext2D, length: number, width: number): void {
  context.beginPath();
  context.moveTo(0, 0);
  context.quadraticCurveTo(length * 0.45, -width, length, 0);
  context.quadraticCurveTo(length * 0.45, width, 0, 0);
  context.fill();
}

function branch(
  context: CanvasRenderingContext2D,
  seed: string,
  from: { angle: number; x: number; y: number },
): void {
  const leaves = 13;
  context.save();
  context.translate(from.x, from.y);
  context.rotate(from.angle);
  context.lineWidth = 5;
  context.beginPath();
  context.moveTo(-60, 0);
  context.quadraticCurveTo(160, -22, 330, 10);
  context.stroke();

  for (let index = 0; index < leaves; index += 1) {
    const side = index % 2 === 0 ? 1 : -1;
    context.save();
    context.translate(20 + index * 25, -12 + 6 * random(`${seed}-y-${index}`));
    context.rotate(side * (0.65 + 0.35 * random(`${seed}-r-${index}`)));
    leaf(context, 78 + 34 * random(`${seed}-l-${index}`), 15 + 8 * random(`${seed}-w-${index}`));
    context.restore();
  }

  context.restore();
}

function goboLayer(blur: number, draw: (context: CanvasRenderingContext2D) => void): ImageData {
  const canvas = document.createElement("canvas");
  canvas.width = GOBO_SIZE;
  canvas.height = GOBO_SIZE;
  const context = canvas.getContext("2d");

  if (context === null) {
    throw new Error("No 2D canvas to draw the light with.");
  }

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, GOBO_SIZE, GOBO_SIZE);
  context.filter = `blur(${blur}px)`;
  context.fillStyle = "#000000";
  context.strokeStyle = "#000000";
  draw(context);
  return context.getImageData(0, 0, GOBO_SIZE, GOBO_SIZE);
}

function drawWindow(context: CanvasRenderingContext2D): void {
  context.fillRect(-50, 26, 1124, 58);
  context.fillRect(-50, 962, 1124, 40);
  context.fillRect(24, -50, 44, 1124);
  context.fillRect(985, -50, 22, 1124);
  context.fillRect(806, -50, 24, 1124);
  context.fillRect(-50, 735, 1124, 22);
}

function drawNearBranches(context: CanvasRenderingContext2D): void {
  branch(context, "near-a", { angle: 2.55, x: 1010, y: 40 });
  branch(context, "near-b", { angle: -0.62, x: 10, y: 985 });
  branch(context, "near-c", { angle: 3.0, x: 1040, y: 690 });
}

function drawFarBranches(context: CanvasRenderingContext2D): void {
  branch(context, "far-a", { angle: 1.75, x: 640, y: -70 });
  branch(context, "far-b", { angle: 2.75, x: 1040, y: 330 });
  branch(context, "far-c", { angle: -1.15, x: 330, y: 1060 });
  branch(context, "far-d", { angle: 0.5, x: -60, y: 120 });
}

export function paintGobo(): Texture {
  const window = goboLayer(9, drawWindow);
  const near = goboLayer(6, drawNearBranches);
  const far = goboLayer(13, drawFarBranches);
  const canvas = document.createElement("canvas");
  canvas.width = GOBO_SIZE;
  canvas.height = GOBO_SIZE;
  const merged = new ImageData(GOBO_SIZE, GOBO_SIZE);

  for (let index = 0; index < merged.data.length; index += 4) {
    merged.data[index] = window.data[index] ?? 0;
    merged.data[index + 1] = near.data[index] ?? 0;
    merged.data[index + 2] = far.data[index] ?? 0;
    merged.data[index + 3] = 255;
  }

  canvas.getContext("2d")?.putImageData(merged, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.generateMipmaps = false;
  texture.minFilter = LinearFilter;
  return texture;
}

const GRAIN_SIZE = 256;

export function paintGrain(): Texture {
  const data = new Uint8Array(GRAIN_SIZE * GRAIN_SIZE * 4);
  const waves = Array.from({ length: 22 }, (_, index) => ({
    phase: random(`wave-phase-${index}`) * 2 * Math.PI,
    x: Math.round(random(`wave-x-${index}`) * 12 - 6),
    y: Math.round(random(`wave-y-${index}`) * 12 - 6),
  }));
  const fibre = Array.from({ length: GRAIN_SIZE * GRAIN_SIZE }, (_, index) =>
    random(`fibre-${index}`),
  );

  for (let y = 0; y < GRAIN_SIZE; y += 1) {
    for (let x = 0; x < GRAIN_SIZE; x += 1) {
      const at = y * GRAIN_SIZE + x;
      let slopeX = 0;
      let slopeY = 0;
      let height = 0;

      for (const wave of waves) {
        const angle = (2 * Math.PI * (wave.x * x + wave.y * y)) / GRAIN_SIZE + wave.phase;
        height += Math.cos(angle);
        slopeX -= (wave.x * Math.sin(angle)) / 6;
        slopeY -= (wave.y * Math.sin(angle)) / 6;
      }

      const grain = ((fibre[at] ?? 0) + (fibre[(at + 1) % fibre.length] ?? 0)) / 2;
      data[at * 4] = grain * 255;
      data[at * 4 + 1] = 127.5 + slopeX * 14;
      data[at * 4 + 2] = 127.5 + slopeY * 14;
      data[at * 4 + 3] = 127.5 + height * 9;
    }
  }

  const texture = new DataTexture(data, GRAIN_SIZE, GRAIN_SIZE, RGBAFormat);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export interface SunUniforms {
  uGobo: { value: Texture };
  uGrain: { value: Texture };
  uSway: { value: Vector3 };
}

const SHADOWS = `
uniform sampler2D uGobo;
uniform sampler2D uGrain;
uniform vec3 uSway;

const vec2 SUN_EXTENT = vec2(${(SUN.right - SUN.left).toFixed(1)}, ${(SUN.top - SUN.bottom).toFixed(1)});
const float SUN_DEPTH = ${(SUN.far - SUN.near).toFixed(1)};
const float SUN_SPREAD = 0.055;

float sunNoise(vec2 position) {
  return fract(52.9829189 * fract(dot(position, vec2(0.06711056, 0.00583715))));
}

vec2 sunDisk(int index, int count, float phi) {
  float r = sqrt((float(index) + 0.5) / float(count));
  float theta = float(index) * 2.399963229728653 + phi;
  return vec2(cos(theta), sin(theta)) * r;
}

float throughWindow(vec2 light) {
  vec2 at = clamp((light - 0.5) * vec2(2.2, 1.65) + 0.5, 0.002, 0.998);
  float window = texture2D(uGobo, at).r;
  float near = texture2D(uGobo, at + uSway.xy).g;
  float far = texture2D(uGobo, at + vec2(uSway.y, uSway.z)).b;
  return window * near * mix(0.38, 1.0, far);
}

float getShadow(sampler2D shadowMap, vec2 mapSize, float intensity, float bias, float radius, vec4 coord) {
  vec3 at = coord.xyz / coord.w;
  float window = throughWindow(at.xy);

  if (window < 0.004 || any(lessThan(at.xy, vec2(0.0))) || any(greaterThan(at.xy, vec2(1.0)))) {
    return window;
  }

  vec3 dx = dFdx(at);
  vec3 dy = dFdy(at);
  float det = dx.x * dy.y - dx.y * dy.x;
  vec2 slope = abs(det) < 1e-14 ? vec2(0.0) : vec2(dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z) / det;
  vec2 limit = vec2(5.0) * SUN_EXTENT / SUN_DEPTH;
  slope = clamp(slope, -limit, limit);
  float gap = 1.3 / SUN_DEPTH;
  float phi = sunNoise(gl_FragCoord.xy) * 6.2831853;
  float blockers = 0.0;
  float depth = 0.0;

  for (int index = 0; index < 9; index++) {
    vec2 offset = sunDisk(index, 9, phi) * 34.0 / SUN_EXTENT;
    float found = texture2D(shadowMap, at.xy + offset).r;
    if (found < at.z + dot(slope, offset) - gap) {
      blockers += 1.0;
      depth += at.z + dot(slope, offset) - found;
    }
  }

  float lit = 0.0;

  if (blockers == 0.0) {
    for (int index = 0; index < 5; index++) {
      vec2 offset = sunDisk(index, 5, phi) * 1.8 / SUN_EXTENT;
      lit += step(at.z + dot(slope, offset) - gap, texture2D(shadowMap, at.xy + offset).r);
    }
    return window * lit / 5.0;
  }

  float penumbra = clamp(depth / blockers * SUN_DEPTH * SUN_SPREAD, 1.6, 46.0);
  for (int index = 0; index < 18; index++) {
    vec2 offset = sunDisk(index, 18, phi) * penumbra / SUN_EXTENT;
    lit += step(at.z + dot(slope, offset) - gap, texture2D(shadowMap, at.xy + offset).r);
  }

  return window * lit / 18.0;
}
`;

const SHOULDER = `
outgoingLight = mix(outgoingLight, 1.0 - 0.28 * exp(-(outgoingLight - 0.72) / 0.28), step(vec3(0.72), outgoingLight));
#include <opaque_fragment>
`;

const THROUGH_PAPER = `
#include <lights_fragment_begin>
#if NUM_DIR_LIGHTS > 0 && defined(USE_SHADOWMAP)
  float behind = saturate(dot(-normal, directionalLights[0].direction));
  float glowThrough = behind * uGlow * throughWindow(vDirectionalShadowCoord[0].xy);
  reflectedLight.directDiffuse += glowThrough * directionalLights[0].color * BRDF_Lambert(diffuseColor.rgb);
#endif
`;

interface LightPatch {
  bump?: number;
  color?: string;
  declare?: string;
  glow?: number;
  grain?: number;
  grainScale?: Vector2;
  uniforms?: Record<string, { value: unknown }>;
}

export function patchForSun(material: Material, sun: SunUniforms, patch: LightPatch = {}): void {
  const { bump = 0.05, color = "", declare = "", glow = 0, grain = 0.02 } = patch;
  const { grainScale = new Vector2(1, 1), uniforms = {} } = patch;
  const isLambert = material.type === "MeshLambertMaterial";
  material.defines = { ...material.defines, USE_UV: "" };
  material.customProgramCacheKey = () => `${material.type}-${color}-${declare}`;
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, sun, uniforms, {
      uBump: { value: bump },
      uGlow: { value: glow },
      uGrainAmount: { value: grain },
      uGrainScale: { value: grainScale },
    });
    let { fragmentShader } = shader;
    fragmentShader = fragmentShader
      .replace(
        "#include <shadowmap_pars_fragment>",
        `${ShaderChunk.shadowmap_pars_fragment.replaceAll("float getShadow(", "float getPlainShadow(")}
        ${SHADOWS}
        uniform float uBump;
        uniform float uGlow;
        uniform float uGrainAmount;
        uniform vec2 uGrainScale;
        ${declare}`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        ${color}
        diffuseColor.rgb *= 1.0 + uGrainAmount * (texture2D(uGrain, vUv * uGrainScale * 5.0).r - 0.5);`,
      )
      .replace("#include <opaque_fragment>", SHOULDER);

    if (isLambert) {
      fragmentShader = fragmentShader
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          vec2 dent = texture2D(uGrain, vUv * uGrainScale * 0.35).gb - 0.5;
          normal = normalize(normal + uBump * vec3(dent, 0.0));`,
        )
        .replace("#include <lights_fragment_begin>", THROUGH_PAPER);
    }

    shader.fragmentShader = fragmentShader;
  };
}

export const palette = {
  accent: new Color("#1c5cf2"),
  desk: new Color("#e8dccb"),
  ink: new Color("#0e1c33"),
  sheet: new Color("#d3e3ff"),
};
