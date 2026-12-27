import { random } from "remotion";
import { FRAGMENT_SHADER, VERTEX_SHADER } from "./landscape-shader";

const NOISE_SIZE = 512;
const OCTAVES = [
  { cells: 3, weight: 0.46 },
  { cells: 7, weight: 0.27 },
  { cells: 15, weight: 0.15 },
  { cells: 31, weight: 0.08 },
  { cells: 63, weight: 0.04 },
] as const;

export type Uniform = number | readonly number[];

export type ValleyPictures = Record<"farTone" | "lines" | "middleTone" | "nearTone", ImageBitmap>;

function smooth(value: number): number {
  return value ** 3 * (value * (value * 6 - 15) + 10);
}

/** Perlin noise that repeats at the edges, so the clouds can drift a whole turn and meet themselves. */
function octave(cells: number): (x: number, y: number) => number {
  const angles = Array.from(
    { length: cells * cells },
    (_, index) => 2 * Math.PI * random(`one-take-${cells}-${index}`),
  );
  const slope = (knotX: number, knotY: number, x: number, y: number) => {
    const angle = angles[(knotY % cells) * cells + (knotX % cells)] ?? 0;
    return Math.cos(angle) * (x - knotX) + Math.sin(angle) * (y - knotY);
  };

  return (x, y) => {
    const atX = (x / NOISE_SIZE) * cells;
    const atY = (y / NOISE_SIZE) * cells;
    const left = Math.floor(atX);
    const top = Math.floor(atY);
    const across = smooth(atX - left);
    const down = smooth(atY - top);
    const upper =
      slope(left, top, atX, atY) * (1 - across) + slope(left + 1, top, atX, atY) * across;
    const lower =
      slope(left, top + 1, atX, atY) * (1 - across) + slope(left + 1, top + 1, atX, atY) * across;
    return 0.5 + 0.8 * (upper * (1 - down) + lower * down);
  };
}

function noisePixels(): Uint8Array {
  const octaves = OCTAVES.map(({ cells, weight }) => ({ sample: octave(cells), weight }));

  return Uint8Array.from({ length: NOISE_SIZE * NOISE_SIZE }, (_, index) => {
    const x = index % NOISE_SIZE;
    const y = Math.floor(index / NOISE_SIZE);
    const cloud = octaves.reduce((sum, { sample, weight }) => sum + sample(x, y) * weight, 0);
    return 255 * Math.min(1, Math.max(0, cloud));
  });
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);

  if (shader === null) {
    throw new Error("The valley has no WebGL shader.");
  }

  gl.shaderSource(shader, source);
  gl.compileShader(shader);

  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) !== true) {
    throw new Error(gl.getShaderInfoLog(shader) ?? "The valley shader does not compile.");
  }

  return shader;
}

export class Valley {
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;

  public constructor(canvas: HTMLCanvasElement, pictures: ValleyPictures) {
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      preserveDrawingBuffer: true,
    });

    if (gl === null) {
      throw new Error("The valley needs WebGL 2.");
    }

    const program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER));
    gl.linkProgram(program);

    if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) {
      throw new Error(gl.getProgramInfoLog(program) ?? "The valley shader does not link.");
    }

    this.gl = gl;
    this.program = program;
    gl.useProgram(program);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

    for (const [unit, [name, picture]] of Object.entries(pictures).entries()) {
      this.bind(name, unit, name === "lines" ? gl.NEAREST : gl.LINEAR, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    }

    this.bind("noise", Object.keys(pictures).length, gl.LINEAR, gl.REPEAT);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.R8,
      NOISE_SIZE,
      NOISE_SIZE,
      0,
      gl.RED,
      gl.UNSIGNED_BYTE,
      noisePixels(),
    );
  }

  public draw(uniforms: Record<string, Uniform>): void {
    const { gl } = this;
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);

    for (const [name, value] of Object.entries(uniforms)) {
      this.set(name, typeof value === "number" ? [value] : value);
    }

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.finish();
  }

  private bind(name: string, unit: number, filter: number, wrap: number): void {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.uniform1i(gl.getUniformLocation(this.program, name), unit);
  }

  private set(name: string, values: readonly number[]): void {
    const { gl } = this;
    const place = gl.getUniformLocation(this.program, name);

    switch (values.length) {
      case 1:
        gl.uniform1fv(place, values);
        break;
      case 2:
        gl.uniform2fv(place, values);
        break;
      case 3:
        gl.uniform3fv(place, values);
        break;
      default:
        gl.uniform4fv(place, values);
    }
  }
}
