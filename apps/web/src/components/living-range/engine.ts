import {
  DOME,
  mapNames,
  TERRAIN,
  type MapName,
  type Rest,
  type ScenePack,
  type SunSample,
} from "./assets";
import { frameFor, type WindowSize } from "./frame";
import { lightAt, type LightState, type SceneLight } from "./light";
import { at, clamp, mapVec3, mix, smoothstep, type Vec2, type Vec3, type Vec4 } from "./maths";
import * as shaders from "./shaders";

const FOCAL = 2215;
const HORIZON = 640;
const GROUND_KM = 6.4;
const HEIGHT_RANGE_KM = 2.5;
const NOISE_SIZE = 256;
const SHADOW_SIZE = 256;
const RIDGE_DISTANCE_KM = 12;
/** What is kept for each point of the ground that throws light back. See `measureSlopes`. */
const SLOPE_PARTS = 5;
const SLICES = 110;
const SLICE_RANGES: Vec3 = [18, 72, 20];
const LAST_TEXTURE_UNIT = 15;
/** Chromium's own, Mesa's, Windows' and Apple's drawing without a graphics card. */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|basic render|software/iu;

const sliceDepths = Float32Array.from({ length: SLICES + 1 }, (_, i) => {
  if (i <= 18) {
    return 1.5 * 2.2 ** (i / 18);
  }

  return i <= 90 ? 3.3 * (9.4 / 3.3) ** ((i - 18) / 72) : 9.4 * (60 / 9.4) ** ((i - 90) / 20);
});

const fragmentShaders = {
  columns: shaders.COLUMNS,
  depthSpread: shaders.DEPTH_SPREAD,
  depthTiles: shaders.DEPTH_TILES,
  fog: shaders.FOG,
  pack: shaders.PACK,
  picture: shaders.PICTURE,
  resolve: shaders.RESOLVE,
  seaTop: shaders.SEA_TOP,
  sky: shaders.SKY,
};

type ProgramName = keyof typeof fragmentShaders;

const programNames: readonly ProgramName[] = [
  "pack",
  "seaTop",
  "columns",
  "resolve",
  "depthTiles",
  "depthSpread",
  "fog",
  "sky",
  "picture",
];

type TextureFormat = "r16f" | "r32f" | "rg16f" | "rgba16f" | "rgba8" | "srgba8";

interface Texture {
  readonly format: TextureFormat;
  readonly height: number;
  readonly texture: WebGLTexture;
  readonly width: number;
}

interface Target {
  readonly framebuffer: WebGLFramebuffer;
  readonly height: number;
  readonly textures: readonly Texture[];
  readonly width: number;
}

interface Uniform {
  readonly location: WebGLUniformLocation | null;
  readonly type: number;
  readonly unit: number;
}

interface Program {
  readonly fragment: WebGLShader;
  readonly program: WebGLProgram;
  uniforms: ReadonlyMap<string, Uniform>;
}

type UniformValue = Float32Array | Texture | number | readonly number[];
type Uniforms = Readonly<Record<string, UniformValue>>;

interface Terrain {
  readonly bounce: Texture;
  readonly dome: Texture;
  readonly shadow: Texture;
  readonly textures: Uniforms;
}

interface Buffers {
  readonly columns: Target;
  readonly fog: Target;
  readonly resolved: Target;
  readonly seaTop: Target;
  readonly sky: Target;
  readonly spread: Target;
  readonly tiles: Target;
}

export interface Resolution {
  /** Fog pixels per css pixel. */
  readonly fog: number;
  /** Device pixels per css pixel. */
  readonly scale: number;
}

/** A soft area behind text: stage x and y, one over its half width, strength. */
export type SoftArea = Vec4;

export const noArea: SoftArea = [0, 0, 1, 0];

/** How far each layer of the wind has travelled, in km. */
export interface WindClocks {
  readonly bank: number;
  readonly banner: number;
  readonly cirrus: number;
  /** How far the high clouds have changed their shape. */
  readonly cirrusTurn: number;
  readonly detail: number;
  readonly fast: number;
  readonly looseCloud: number;
  readonly patch: number;
  readonly ridge: number;
  readonly slow: number;
  readonly swell: number;
  readonly warp: number;
}

export interface SceneFrame extends LightState {
  /** Between which stage x the high clouds leave room for the heading: fading, clear, clear, fading. */
  readonly cirrusGap: Vec4;
  readonly clocks: WindClocks;
  readonly eye: Vec2;
  /** Mist behind dark text. */
  readonly mist: readonly [SoftArea, SoftArea];
  /** Cloud shadows behind light text. */
  readonly shade: readonly [SoftArea, SoftArea];
  readonly shadeGround: number;
  readonly shadeSky: number;
  readonly skyRelief: number;
  readonly sunPatches: number;
  readonly warp: number;
}

/** This device can't draw the scene. */
export class UnsupportedError extends Error {
  public override readonly name = "UnsupportedError";
}

/** The browser took the graphics context back. */
export class LostContextError extends Error {
  public override readonly name = "LostContextError";
}

/** A shader didn't build on a device that has everything it needs. */
export class ShaderError extends Error {
  public override readonly name = "ShaderError";
}

export class SceneEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private readonly programs: Readonly<Record<ProgramName, Program>>;
  private buffers: Buffers | null = null;
  private drawn = { eye: "", grade: "", sun: "" };
  private pack: ScenePack | null = null;
  private shadowEdge: Vec2 = [0, 0];
  private shadowHeights = new Float32Array(0);
  private readonly shadowMap = new Float32Array(SHADOW_SIZE * SHADOW_SIZE * 2);
  /** How far away from its shadow the ridge is that casts it. In the order of `shadowTops`. */
  private readonly shadowReach = new Float32Array(SHADOW_SIZE * SHADOW_SIZE);
  /** The height up to which the ground lies in shadow, column by column. */
  private readonly shadowTops = new Float32Array(SHADOW_SIZE * SHADOW_SIZE);
  private slopes = new Float64Array(0);
  private size = { columns: 0, columnWidth: 1, key: "", tall: 0 };
  private terrain: Terrain | null = null;
  private view: Vec4 = [0, 0, 1440, 900];

  /** Starts compiling at once, while the maps are still on their way. */
  public constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      failIfMajorPerformanceCaveat: true,
      powerPreference: "high-performance",
      stencil: false,
    });

    if (gl === null) {
      throw new UnsupportedError("WebGL2 is not available");
    }

    if (
      isSoftware(gl) ||
      (gl.getExtension("EXT_color_buffer_float") === null &&
        gl.getExtension("EXT_color_buffer_half_float") === null)
    ) {
      release(gl);
      throw new UnsupportedError("A graphics card with float targets is not available");
    }

    this.canvas = canvas;
    this.gl = gl;
    gl.bindVertexArray(gl.createVertexArray());
    gl.disable(gl.DITHER);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);

    const start = (name: ProgramName) => this.compile(fragmentShaders[name]);

    this.programs = {
      columns: start("columns"),
      depthSpread: start("depthSpread"),
      depthTiles: start("depthTiles"),
      fog: start("fog"),
      pack: start("pack"),
      picture: start("picture"),
      resolve: start("resolve"),
      seaTop: start("seaTop"),
      sky: start("sky"),
    };
  }

  /** Links the programs in short pieces, so that the page stays responsive. */
  public async prepare(rest: Rest): Promise<void> {
    const { gl } = this;
    const parallel = gl.getExtension("KHR_parallel_shader_compile");

    for (const name of programNames) {
      const program = this.programs[name];

      while (
        parallel !== null &&
        !gl.isContextLost() &&
        gl.getProgramParameter(program.program, parallel.COMPLETION_STATUS_KHR) === false
      ) {
        await rest();
      }

      this.finish(name, program);
      await rest();
    }
  }

  /** Uploads the maps, again in short pieces. Replaces the maps of another window shape. */
  public async load(pack: ScenePack, rest: Rest): Promise<void> {
    const { gl } = this;
    const before = this.terrain;
    const raw = await this.uploadMaps(pack, rest);
    const fold = async (what: number, format: TextureFormat): Promise<Texture> => {
      const texture = this.createTexture(pack.width, pack.height, format, true);
      const target = this.createTarget(texture);

      this.draw("pack", target, { ...raw, uPart: what });
      gl.deleteFramebuffer(target.framebuffer);
      await rest();

      return texture;
    };
    const maps = {
      tNormal: await fold(0, "rgba8"),
      tAlbedo: await fold(1, "srgba8"),
      tSunFirst: await fold(2, "rgba8"),
      tSunLast: await fold(3, "rgba8"),
      tDepth: await fold(4, "rg16f"),
    };

    for (const { texture } of Object.values(raw)) {
      gl.deleteTexture(texture);
    }

    const heights = Float32Array.from(
      pack.ground,
      (value) => (value * 8 * HEIGHT_RANGE_KM) / 65535,
    );
    this.shadowHeights = shrinkGround(heights);
    await rest();
    this.slopes = measureSlopes(heights);
    await rest();

    const { bounce, ground, ridge } = TERRAIN;
    const terrain = {
      bounce: this.createTexture(bounce, bounce, "r16f", true),
      dome: this.createTexture(DOME.columns, DOME.rows, "rgba16f", true),
      shadow: this.createTexture(SHADOW_SIZE, SHADOW_SIZE, "rg16f", true),
    };

    this.pack = pack;
    this.terrain = {
      ...terrain,
      textures: {
        ...maps,
        tBounce: terrain.bounce,
        tDome: terrain.dome,
        tGround: this.createTexture(ground, ground, "r16f", true, heights),
        tRidge: this.createTexture(ridge, 1, "r32f", false, Float32Array.from(pack.ridge)),
        tShadow: terrain.shadow,
        tNoise: this.createTexture(NOISE_SIZE, NOISE_SIZE, "rg16f", true, noiseTable(), gl.REPEAT),
      },
    };
    this.drawn = { eye: "", grade: "", sun: "" };

    for (const texture of Object.values(before?.textures ?? {})) {
      if (isTexture(texture)) {
        gl.deleteTexture(texture.texture);
      }
    }

    await rest();
  }

  public resize(size: WindowSize, { fog, scale }: Resolution): void {
    const width = Math.max(2, Math.round(size.width * scale));
    const height = Math.max(2, Math.round(size.height * scale));
    const key = [width, height, fog, size.width, size.height].join();

    if (key === this.size.key) {
      return;
    }

    this.freeBuffers();
    this.canvas.width = width;
    this.canvas.height = height;
    this.view = frameFor(size);

    const fogWidth = Math.ceil(size.width * fog);
    const fogHeight = Math.ceil(size.height * fog);
    const columnWidth = this.view[2] / fogWidth;
    const columns = Math.ceil(600 / columnWidth);
    const mapWidth = fogWidth + columns;
    const target = (w: number, h: number, format: TextureFormat, smooth: boolean, count = 1) =>
      this.createTarget(
        ...Array.from({ length: count }, () => this.createTexture(w, h, format, smooth)),
      );

    this.size = { columns, columnWidth, key, tall: HORIZON - this.view[1] };
    this.drawn = { ...this.drawn, eye: "" };
    this.buffers = {
      columns: target(mapWidth, SLICES + 1, "rgba16f", true, 2),
      fog: target(fogWidth, fogHeight, "rgba16f", true, 4),
      resolved: target(width, height, "rgba16f", false),
      seaTop: target(mapWidth, SLICES + 1, "r16f", true),
      sky: target(Math.min(width, fogWidth * 2), Math.min(height, fogHeight * 2), "rgba16f", true),
      spread: target(fogWidth, fogHeight, "rgba16f", false),
      tiles: target(fogWidth, fogHeight, "rgba16f", false),
    };
  }

  public render(frame: SceneFrame): void {
    const { buffers, pack, terrain } = this;

    if (buffers === null || pack === null || terrain === null) {
      return;
    }

    const light = lightAt(frame);
    const angle = (light.elevation * Math.PI) / 180;
    const heading = (light.azimuth * Math.PI) / 180;
    const sun: Vec3 = [
      -Math.sin(heading) * Math.cos(angle),
      Math.sin(angle),
      Math.cos(heading) * Math.cos(angle),
    ];
    const rise = sun[1] / Math.hypot(sun[0], sun[2]);
    const slope = sun[2] / -sun[0];
    const sky = sampleTrack(pack.track, light.grade);
    const sunKey = String(light.sun);
    const gradeKey = [frame.theme, light.grade, light.horizonGlow].join();
    const eyeKey = frame.eye.join();

    if (this.drawn.sun !== sunKey) {
      this.castShadows(pack, terrain, light, sun, { rise, slope });
    }

    if (this.drawn.grade !== gradeKey) {
      this.paintDome(pack, terrain, light, sky);
    }

    const uniforms = this.uniformsFor(frame, light, {
      pack,
      rise,
      sky,
      slope,
      sun,
      textures: terrain.textures,
    });
    const [resolved] = buffers.resolved.textures;
    const [tiles] = buffers.tiles.textures;
    const [spread] = buffers.spread.textures;
    const [seaTop] = buffers.seaTop.textures;
    const [columns, openness] = buffers.columns.textures;
    const [fogNear, fogFar, fogSky, fogDepths] = buffers.fog.textures;
    const [skyColour] = buffers.sky.textures;

    if (
      resolved === undefined ||
      tiles === undefined ||
      spread === undefined ||
      seaTop === undefined ||
      columns === undefined ||
      openness === undefined ||
      fogNear === undefined ||
      fogFar === undefined ||
      fogSky === undefined ||
      fogDepths === undefined ||
      skyColour === undefined
    ) {
      return;
    }

    if (this.drawn.eye !== eyeKey) {
      this.draw("resolve", buffers.resolved, uniforms);
      this.draw("depthTiles", buffers.tiles, { ...uniforms, tSurface: resolved });
      this.draw("depthSpread", buffers.spread, { ...uniforms, tTiles: tiles });
    }

    this.draw("seaTop", buffers.seaTop, uniforms);
    this.draw("columns", buffers.columns, { ...uniforms, tSeaTop: seaTop });
    this.draw("fog", buffers.fog, {
      ...uniforms,
      tColumns: columns,
      tOpenness: openness,
      tDepths: spread,
    });
    this.draw("sky", buffers.sky, { ...uniforms, tDepths: spread });
    this.draw("picture", null, {
      ...uniforms,
      tOpenness: openness,
      tFogNear: fogNear,
      tFogFar: fogFar,
      tFogSky: fogSky,
      tFogDepths: fogDepths,
      tSurface: resolved,
      tSky: skyColour,
      uAmbient: sky.ambient,
    });
    this.drawn = { eye: eyeKey, grade: gradeKey, sun: sunKey };
  }

  /**
   * Resolves when the graphics card has finished everything asked of it. Throws when it refused some
   * of it: nothing else would tell that the picture is black or broken.
   */
  public async settle(rest: Rest): Promise<void> {
    const { gl } = this;
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);

    if (fence !== null) {
      gl.flush();

      while (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) {
        await rest();
      }

      gl.deleteSync(fence);
    }

    this.expectContext();

    const error = gl.getError();

    if (error !== gl.NO_ERROR) {
      throw new Error(`The scene was not drawn: WebGL error ${error}`);
    }
  }

  /** Gives the memory back at once, instead of when the canvas is collected. */
  public dispose(): void {
    release(this.gl);
    this.canvas.width = 0;
    this.canvas.height = 0;
    this.buffers = null;
    this.pack = null;
    this.terrain = null;
  }

  /** Without its context every call fails in its own way, and none of them says why. */
  private expectContext(): void {
    if (this.gl.isContextLost()) {
      throw new LostContextError("The graphics context is gone");
    }
  }

  private compile(source: string): Program {
    const { gl } = this;
    const program = gl.createProgram();
    const attach = (type: number, code: string): WebGLShader => {
      const shader = gl.createShader(type);

      if (shader === null) {
        throw new LostContextError("The graphics context is gone");
      }

      gl.shaderSource(shader, code);
      gl.compileShader(shader);
      gl.attachShader(program, shader);

      return shader;
    };

    attach(gl.VERTEX_SHADER, shaders.VERTEX);

    const fragment = attach(gl.FRAGMENT_SHADER, source);

    gl.linkProgram(program);

    return { fragment, program, uniforms: new Map() };
  }

  private finish(name: ProgramName, { fragment, program }: Program): void {
    const { gl } = this;

    if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) {
      this.expectContext();

      const log = gl.getShaderInfoLog(fragment) || gl.getProgramInfoLog(program);

      throw new ShaderError(`The ${name} shader did not build: ${log ?? "no log"}`);
    }

    const count = Number(gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS));
    const uniforms = new Map<string, Uniform>();
    let units = 0;

    for (let i = 0; i < count; i++) {
      const active = gl.getActiveUniform(program, i);

      if (active !== null) {
        uniforms.set(active.name.replace("[0]", ""), {
          location: gl.getUniformLocation(program, active.name),
          type: active.type,
          unit: active.type === gl.SAMPLER_2D ? units++ : -1,
        });
      }
    }

    this.programs[name].uniforms = uniforms;
  }

  /** Closes each map once it is uploaded, and the rest of them when the scene ends before that. */
  private async uploadMaps({ height, maps, width }: ScenePack, rest: Rest) {
    const upload = async (name: MapName): Promise<Texture> => {
      const texture = this.createTexture(width, height, "rgba8", false, maps[name]);

      maps[name].close();
      await rest();

      return texture;
    };

    try {
      return {
        tAlbedo: await upload("albedo"),
        tCover: await upload("cover"),
        tDepth: await upload("depth"),
        tMask: await upload("mask"),
        tNormal: await upload("normal"),
        tSunA: await upload("suna"),
        tSunB: await upload("sunb"),
      };
    } finally {
      mapNames.forEach((name) => maps[name].close());
    }
  }

  private createTexture(
    width: number,
    height: number,
    format: TextureFormat,
    smooth: boolean,
    data: Float32Array | ImageBitmap | null = null,
    wrap: number = WebGL2RenderingContext.CLAMP_TO_EDGE,
  ): Texture {
    const { gl } = this;
    const texture = gl.createTexture();
    const [internal, layout, type] = this.layoutOf(format);
    const filter = smooth ? gl.LINEAR : gl.NEAREST;

    gl.activeTexture(gl.TEXTURE0 + LAST_TEXTURE_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, texture);

    if (data instanceof ImageBitmap) {
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, layout, type, data);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, layout, type, data);
    }

    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);

    return { format, height, texture, width };
  }

  private layoutOf(format: TextureFormat): Vec3 {
    const { gl } = this;

    switch (format) {
      case "r16f":
        return [gl.R16F, gl.RED, gl.FLOAT];
      case "r32f":
        return [gl.R32F, gl.RED, gl.FLOAT];
      case "rg16f":
        return [gl.RG16F, gl.RG, gl.FLOAT];
      case "rgba16f":
        return [gl.RGBA16F, gl.RGBA, gl.FLOAT];
      case "rgba8":
        return [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE];
      case "srgba8":
        return [gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE];
    }
  }

  private update({ format, height, texture, width }: Texture, data: Float32Array): void {
    const { gl } = this;
    const [, layout, type] = this.layoutOf(format);

    gl.activeTexture(gl.TEXTURE0 + LAST_TEXTURE_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, layout, type, data);
  }

  private createTarget(...textures: readonly Texture[]): Target {
    const { gl } = this;
    const framebuffer = gl.createFramebuffer();
    const attachments = textures.map((_, i) => gl.COLOR_ATTACHMENT0 + i);

    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);

    for (const [i, { texture }] of textures.entries()) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, texture, 0);
    }

    gl.drawBuffers(attachments);

    return {
      framebuffer,
      height: textures[0]?.height ?? 0,
      textures,
      width: textures[0]?.width ?? 0,
    };
  }

  private freeBuffers(): void {
    for (const { framebuffer, textures } of Object.values<Target>({ ...this.buffers })) {
      this.gl.deleteFramebuffer(framebuffer);

      for (const { texture } of textures) {
        this.gl.deleteTexture(texture);
      }
    }

    this.buffers = null;
  }

  private draw(name: ProgramName, target: Target | null, values: Uniforms): void {
    const { canvas, gl } = this;
    const { program, uniforms } = this.programs[name];

    gl.useProgram(program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.framebuffer ?? null);
    gl.viewport(0, 0, target?.width ?? canvas.width, target?.height ?? canvas.height);

    for (const [key, uniform] of uniforms) {
      const value = values[key];

      if (value === undefined) {
        throw new Error(`The ${name} shader needs ${key}`);
      }

      this.setUniform(uniform, value);
    }

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private setUniform({ location, type, unit }: Uniform, value: UniformValue): void {
    const { gl } = this;

    if (isTexture(value)) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, value.texture);
      gl.uniform1i(location, unit);
    } else if (typeof value === "number") {
      if (type === gl.FLOAT) {
        gl.uniform1f(location, value);
      } else {
        gl.uniform1i(location, value);
      }
    } else if (type === gl.FLOAT) {
      gl.uniform1fv(location, value);
    } else if (type === gl.FLOAT_VEC2) {
      gl.uniform2fv(location, value);
    } else if (type === gl.FLOAT_VEC3) {
      gl.uniform3fv(location, value);
    } else {
      gl.uniform4fv(location, value);
    }
  }

  private uniformsFor(
    {
      cirrusGap,
      clocks,
      eye,
      mist,
      shade,
      shadeGround,
      shadeSky,
      skyRelief,
      sunPatches,
      warp,
    }: SceneFrame,
    light: SceneLight,
    { pack, rise, sky, slope, sun, textures }: SunPlacement,
  ): Uniforms {
    const { buffers, size, view } = this;
    const sample = sampleTrack(pack.track, light.sun);
    const key = (light.exposure / sky.meterLum) * 1.25;
    const ownKey = (light.sunExposure / sample.meterLum) * 1.25;
    const own = (ownKey / key) * smoothstep(0.255, 0.285, light.sun);
    const sunlight = mapVec3(sample.sunColour, (value, i) => value * at(light.sunTint, i) * own);
    const flat = Math.hypot(sun[0], sun[2]);
    const veil = skyRelief * (1 - smoothstep(0.03, 0.2, light.grade));
    const ambient = mapVec3(sky.ambient, (value, i) => value + at(sky.ambientY, i));
    const lum = sky.ambientLum;
    const fogSun = light.sunOnFog * light.sunStrength;
    const [summitX, summitY, summitZ] = pack.summit;

    return {
      ...textures,
      uAmbient: ambient,
      uAmbientX: sky.ambientX,
      uAmbientY: sky.ambientY,
      uAmbientZ: sky.ambientZ,
      uCirrus: [light.cirrus + veil * 0.5, 0.97, clocks.cirrus],
      uCirrusSun: mapVec3(
        sample.cirrusSun,
        (value, i) =>
          value *
          own *
          light.sunStrength *
          0.07 *
          smoothstep(0, 0.16, light.grade) *
          at(light.cirrusTint, i),
      ),
      uCirrusSky: mapVec3(
        [0.9, 1, 1.1],
        (value) => value * lum * 0.42 * mix(0.3, 1, smoothstep(0.08, 0.42, light.grade)),
      ),
      uSkyLight: [light.skyHigh, light.skyLow, key],
      uCirrusTurn: clocks.cirrusTurn * 0.12,
      uCirrusVeil: veil * 0.9,
      uClouds: [light.looseCloud, light.banner],
      uCloudDrift: [clocks.looseCloud, clocks.banner],
      uMapCrop: pack.crop,
      uPatches: [clocks.patch, clocks.patch * 0.28, skyRelief > 0 ? 1 : 0, 0],
      uPatchStrength: [0.62 * sunPatches, 0.16 * skyRelief],
      uDrift: [clocks.swell, clocks.ridge, clocks.detail, clocks.bank],
      uShadowEdge: this.shadowEdge,
      uEye: eye,
      uFogLight: [light.haze, light.fog, fogSun, key],
      uFogTint: light.fogTint,
      uFills: light.fills.flat(),
      uFillHeights: light.fillHeights,
      uFogPixels: [buffers?.fog.width ?? 0, buffers?.fog.height ?? 0],
      uCirrusGap: cirrusGap,
      uCrestGlow: mapVec3(light.crestGlow, (value) => value * lum * 0.8),
      uCrestGlowFog: mapVec3(light.crestGlow, (value) => value * lum * light.fog),
      uLight: [light.sunStrength, key, (light.elevation + 1) / 12],
      uGrade: [light.contrast, light.darkerLow, light.darkerHigh, 2.6],
      uColumnMap: [size.columns, size.columnWidth],
      uMistColour: mapVec3(
        sunlight,
        (value, i) =>
          (value * 0.3 * fogSun * light.fog * 0.55 +
            at(ambient, i) * light.fog * at(light.fogTint, i)) *
          key,
      ),
      uMistDrift: clocks.detail * 9,
      uMistAreas: mist.flat(),
      uSliceRanges: SLICE_RANGES,
      uShadeA: shade[0],
      uShadeB: shade[1],
      uShadeSky: shadeSky,
      uShadeGround: shadeGround,
      uRelief: [skyRelief, clocks.ridge, clocks.slow * 0.12, clocks.warp * 1.6],
      uPixels: [buffers?.resolved.width ?? 0, buffers?.resolved.height ?? 0],
      uFogRelief: light.fogRelief,
      uLowSky: light.lowSkyTint,
      uHighSky: light.highSkyTint,
      uSaturation: light.saturation,
      uSkyBounce: mix(0.2, 1, smoothstep(0.3, 0.52, light.sun)),
      uSunlight: sunlight,
      uSea: [light.sea, light.bank],
      uSeaLevel: light.sea,
      uSkyPixels: [buffers?.sky.width ?? 0, buffers?.sky.height ?? 0],
      uShadowSlope: [slope, rise],
      uSummit: [summitX, summitY, summitZ, 720 + (FOCAL * summitX) / summitZ],
      uSun: sun,
      uSunPath: [sun[0] / flat, sun[2] / flat, rise, light.elevation],
      uSkyHeight: size.tall,
      uTurn: [clocks.slow, clocks.fast],
      uView: view,
      uWarp: [warp, clocks.warp, clocks.warp * 0.83 + 5],
      uWhiteBalance: light.whiteBalance,
      uSlices: sliceDepths,
    };
  }

  /** Follows the shadow of the terrain over the ground: its altitude, and how far away it was cast. */
  private castShadows(
    pack: ScenePack,
    terrain: Terrain,
    light: SceneLight,
    sun: Vec3,
    { rise, slope }: SunSlope,
  ): void {
    const { shadowHeights: heights, shadowMap, shadowReach, shadowTops } = this;
    const count = SHADOW_SIZE;
    const step = (GROUND_KM / count) * Math.sqrt(1 + slope * slope);
    const drop = step * rise;

    for (let row = 0; row < count; row++) {
      const along = clamp((row / count) * 256, 0, 255.999);
      const i = Math.floor(along);
      const ridge = mix(at(pack.ridge, i), at(pack.ridge, i + 1), along - i);

      shadowTops[row] = ridge - RIDGE_DISTANCE_KM * rise;
      shadowReach[row] = RIDGE_DISTANCE_KM;
    }

    const shift = Math.floor(slope);
    const part = slope - shift;

    // What stands in the way of the sun, in the column before: the ground, or the shadow over it.
    const tops = new Float32Array(count);
    const reaches = new Float32Array(count);

    for (let column = 1; column < count; column++) {
      const here = column * count;
      const before = here - count;

      for (let row = 0; row < count; row++) {
        const height = read(heights, before + row);
        const shadow = read(shadowTops, before + row);
        const isLit = height > shadow;

        tops[row] = isLit ? height : shadow;
        reaches[row] = isLit ? 0 : read(shadowReach, before + row);
      }

      for (let row = 0; row < count; row++) {
        const from = row + shift;
        const first = clamp(from, 0, count - 2);
        const amount = from < 0 ? 0 : from > count - 2 ? 1 : part;

        shadowTops[here + row] = mix(read(tops, first), read(tops, first + 1), amount) - drop;
        shadowReach[here + row] =
          mix(read(reaches, first), read(reaches, first + 1), amount) + step;
      }
    }

    for (let row = 0; row < count; row++) {
      for (let column = 0; column < count; column++) {
        const out = (row * count + column) * 2;

        shadowMap[out] = read(shadowTops, column * count + row) - 0.4;
        shadowMap[out + 1] = read(shadowReach, column * count + row);
      }
    }

    const lift = (light.elevation > 0 ? 3 * rise : 0) + 0.4;

    this.shadowEdge = [read(shadowTops, 0) - lift, read(shadowTops, count - 1) - lift];
    this.update(terrain.shadow, shadowMap);

    if (light.elevation > -0.75) {
      this.update(terrain.bounce, this.bouncedLight(pack, sun));
    }
  }

  /** Light that the sunlit snow throws back on everything around it. */
  private bouncedLight(pack: ScenePack, sun: Vec3): Float32Array {
    const { shadowTops, slopes } = this;
    const { bounce: count } = TERRAIN;
    let light = new Float32Array(count * count);
    let blurred = new Float32Array(count * count);

    for (let row = 0; row < count; row++) {
      for (let column = 0; column < count; column++) {
        let sum = 0;

        for (let corner = 0; corner < 4; corner++) {
          const i = ((row * count + column) * 4 + corner) * SLOPE_PARTS;
          const facing =
            -readSlope(slopes, i) * sun[0] + sun[1] - readSlope(slopes, i + 1) * sun[2];

          if (facing > 0) {
            const shadow = read(shadowTops, readSlope(slopes, i + 4));

            sum +=
              (facing / readSlope(slopes, i + 2)) *
              smoothstep(-0.03, 0.03, readSlope(slopes, i + 3) - shadow);
          }
        }

        const snow = at(pack.snow, row * count + column) / 255;

        light[row * count + column] = (sum / 4) * 0.5 * (0.15 + 0.65 * snow);
      }
    }

    for (let pass = 0; pass < 6; pass++) {
      const step = pass % 2 === 0 ? 1 : count;
      const line = pass % 2 === 0 ? count : 1;

      for (let row = 0; row < count; row++) {
        const start = row * line;
        const end = start + (count - 1) * step;

        for (let i = start; i <= end; i += step) {
          blurred[i] =
            (read(light, Math.max(start, i - 2 * step)) * 0.875 +
              read(light, Math.max(start, i - step)) +
              read(light, i) +
              read(light, Math.min(end, i + step)) +
              read(light, Math.min(end, i + 2 * step)) * 0.875) /
            4.75;
        }
      }

      [light, blurred] = [blurred, light];
    }

    return light;
  }

  private paintDome(pack: ScenePack, terrain: Terrain, light: SceneLight, sample: SunSample): void {
    const { columns, rows } = DOME;
    const dome = new Float32Array(columns * rows * 4);
    const size = columns * rows * 3;
    const [moment, part] = momentAt(light.grade, DOME.moments);

    for (let row = 0; row < rows; row++) {
      const height = ((1 - row / (rows - 1)) ** 1.6 * 642) / FOCAL;
      const glow = Math.exp(-height / 0.06) * sample.ambientLum * 3;

      for (let column = 0; column < columns; column++) {
        for (let k = 0; k < 3; k++) {
          const i = (row * columns + column) * 3 + k;
          const before = at(pack.sky, moment * size + i);
          const after = at(pack.sky, (moment + 1) * size + i);

          dome[(row * columns + column) * 4 + k] =
            mix(before, after, part) + at(light.horizonGlow, k) * glow;
        }
      }
    }

    this.update(terrain.dome, dome);
  }
}

interface SunSlope {
  readonly rise: number;
  readonly slope: number;
}

interface SunPlacement extends SunSlope {
  readonly pack: ScenePack;
  readonly sky: SunSample;
  readonly sun: Vec3;
  readonly textures: Uniforms;
}

/** Some browsers hand out software drawing even to a page that refuses it. */
function isSoftware(gl: WebGL2RenderingContext): boolean {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const names = [gl.RENDERER, ...(info === null ? [] : [info.UNMASKED_RENDERER_WEBGL])];

  return names.some((name) => SOFTWARE.test(String(gl.getParameter(name))));
}

function release(gl: WebGL2RenderingContext): void {
  gl.getExtension("WEBGL_lose_context")?.loseContext();
}

function isTexture(value: UniformValue): value is Texture {
  return typeof value === "object" && "texture" in value;
}

function momentAt(position: number, count: number): Vec2 {
  const along = position * (count - 1);
  const moment = Math.min(count - 2, Math.floor(along));

  return [moment, along - moment];
}

function sampleTrack(track: readonly SunSample[], position: number): SunSample {
  const [moment, part] = momentAt(position, track.length);
  const before = track[moment];
  const after = track[moment + 1];

  if (before === undefined || after === undefined) {
    throw new Error("The light table is empty");
  }

  const colour = (from: Vec3, to: Vec3) => mapVec3(from, (value, i) => mix(value, at(to, i), part));

  return {
    ambient: colour(before.ambient, after.ambient),
    ambientLum: mix(before.ambientLum, after.ambientLum, part),
    ambientX: colour(before.ambientX, after.ambientX),
    ambientY: colour(before.ambientY, after.ambientY),
    ambientZ: colour(before.ambientZ, after.ambientZ),
    cirrusSun: colour(before.cirrusSun, after.cirrusSun),
    meterLum: mix(before.meterLum, after.meterLum, part),
    sunColour: colour(before.sunColour, after.sunColour),
  };
}

/** The same generator as the baked maps. The second channel holds the next layer. */
function noiseTable(): Float32Array<ArrayBuffer> {
  const table = new Float32Array(NOISE_SIZE * NOISE_SIZE * 2);
  let seed = 97;
  const values = Float32Array.from({ length: NOISE_SIZE * NOISE_SIZE }, () => {
    seed = (seed * 16807) % 2147483647;

    return seed / 2147483647;
  });

  for (let row = 0; row < NOISE_SIZE; row++) {
    for (let column = 0; column < NOISE_SIZE; column++) {
      const i = row * NOISE_SIZE + column;
      const next = ((row + 91) % NOISE_SIZE) * NOISE_SIZE + ((column + 37) % NOISE_SIZE);

      table[i * 2] = at(values, i);
      table[i * 2 + 1] = at(values, next);
    }
  }

  return table;
}

/** Column by column, the way the shadows fall. */
function shrinkGround(ground: Float32Array): Float32Array<ArrayBuffer> {
  const size = TERRAIN.ground;
  const small = new Float32Array(SHADOW_SIZE * SHADOW_SIZE);
  const along = (i: number) => clamp(((i + 0.5) * size) / SHADOW_SIZE - 0.5, 0, size - 1.001);

  for (let row = 0; row < SHADOW_SIZE; row++) {
    for (let column = 0; column < SHADOW_SIZE; column++) {
      const x = along(column);
      const z = along(row);
      const i = Math.floor(z) * size + Math.floor(x);
      const [u, v] = [x % 1, z % 1];

      small[column * SHADOW_SIZE + row] = mix(
        mix(at(ground, i), at(ground, i + 1), u),
        mix(at(ground, i + size), at(ground, i + size + 1), u),
        v,
      );
    }
  }

  return small;
}

/**
 * Four points for each cell of the bounced light: the slope to the east and to the south, the length
 * of the normal, the height, and which shadow falls on it. They stay the same while the sun moves.
 */
function measureSlopes(heights: Float32Array): Float64Array<ArrayBuffer> {
  const { bounce: count, ground } = TERRAIN;
  const cell = GROUND_KM / ground;
  const slopes = new Float64Array(count * count * 4 * SLOPE_PARTS);
  const shadowCell = (value: number) =>
    Math.min(SHADOW_SIZE - 1, Math.floor((value * SHADOW_SIZE) / ground));

  for (let n = 0; n < count * count * 4; n++) {
    const column = Math.floor(n / 4) % count;
    const row = Math.floor(n / 4 / count);
    const x = clamp(column * 4 + (n % 2 === 0 ? 1 : 3), 1, ground - 2);
    const z = clamp(row * 4 + (n % 4 < 2 ? 1 : 3), 1, ground - 2);
    const i = z * ground + x;
    const slopeX = (at(heights, i + 1) - at(heights, i - 1)) / (2 * cell);
    const slopeZ = (at(heights, i + ground) - at(heights, i - ground)) / (2 * cell);

    slopes.set(
      [
        slopeX,
        slopeZ,
        Math.hypot(slopeX, slopeZ, 1),
        at(heights, i),
        shadowCell(x) * SHADOW_SIZE + shadowCell(z),
      ],
      n * SLOPE_PARTS,
    );
  }

  return slopes;
}

/**
 * `at` for the loops that run with every frame. It must only ever see this one kind of array: a
 * helper that has met several kinds makes these loops many times slower.
 */
function read(values: Float32Array, index: number): number {
  return values[index] ?? 0;
}

function readSlope(values: Float64Array, index: number): number {
  return values[index] ?? 0;
}
