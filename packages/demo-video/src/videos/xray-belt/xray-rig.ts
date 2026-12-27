import {
  AddEquation,
  BufferGeometry,
  Color,
  CustomBlending,
  DoubleSide,
  Group,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NoBlending,
  OneFactor,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  type Texture,
  type WebGLRenderer,
} from "three";
import type { CameraPose } from "../../kit/math/camera";
import { buildShell, propBuilders, type PropName, type ShellSize } from "./geometry";
import { FIELD, RAIL } from "./timeline";

const VANISH = { depth: 2600, y: 412 } as const;

const thicknessVertex = /* glsl */ `
attribute vec3 absorption;
uniform vec2 vanish;
uniform float vanishDepth;
centroid varying vec3 vAbsorption;
centroid varying float vDepth;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  world.xy = vanish + (world.xy - vanish) * (1.0 + world.z / vanishDepth);
  vAbsorption = absorption;
  vDepth = world.z;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const thicknessFragment = /* glsl */ `
uniform float drain;
uniform float strength;
centroid varying vec3 vAbsorption;
centroid varying float vDepth;

void main() {
  float side = gl_FrontFacing ? 1.0 : -1.0;
  vec3 density = vAbsorption * vDepth * side * strength;
  float total = density.r + density.g + density.b;
  gl_FragColor = vec4(density * (1.0 - drain), total * drain * 0.62);
}
`;

const screenVertex = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const developFragment = /* glsl */ `
uniform sampler2D density;
uniform vec2 pixel;
uniform vec2 field;
uniform vec4 view;
uniform vec3 light;
uniform vec3 yesLight;
uniform float yes;
uniform float sweep;
varying vec2 vUv;

const vec3 ORGANIC = vec3(0.05, 0.62, 1.75);
const vec3 MIXED = vec3(1.42, 0.40, 0.95);
const vec3 METAL = vec3(2.2, 0.95, 0.2);
const vec3 DRAINED = vec3(0.62, 0.52, 0.42);

vec4 around(float radius) {
  vec2 step = pixel * radius;
  vec2 near = step * 0.7071;
  return (
    texture2D(density, vUv + vec2(step.x, 0.0)) +
    texture2D(density, vUv - vec2(step.x, 0.0)) +
    texture2D(density, vUv + vec2(0.0, step.y)) +
    texture2D(density, vUv - vec2(0.0, step.y)) +
    texture2D(density, vUv + near) +
    texture2D(density, vUv - near) +
    texture2D(density, vUv + vec2(near.x, -near.y)) +
    texture2D(density, vUv + vec2(-near.x, near.y))
  ) * 0.125;
}

void main() {
  float x = mix(view.x, view.y, vUv.x);
  float y = mix(view.z, view.w, vUv.y);

  if (x < field.x || x > field.y) {
    discard;
  }

  vec4 here = texture2D(density, vUv);
  vec4 edges = 0.75 * (here - around(2.2)) + 0.4 * (here - around(7.0));
  vec4 amount = max(here + edges, vec4(-0.04));
  float across = (x - field.x) / (field.y - field.x);
  float rim = smoothstep(0.0, 0.09, across) * smoothstep(0.0, 0.09, 1.0 - across);
  vec3 back = mix(light, yesLight, yes) * mix(0.93, 1.0, rim);
  float line = x - sweep;
  float trail = line < 0.0 ? exp(line / 130.0) : exp(-line / 3.0);
  back *= mix(vec3(1.0), vec3(0.72, 0.85, 1.0), 0.75 * trail);
  vec3 absorbed =
    amount.r * ORGANIC + amount.g * MIXED + amount.b * METAL + amount.a * DRAINED;
  vec3 color = back * exp(-absorbed);
  color = mix(color, vec3(0.086, 0.337, 0.941), 0.85 * smoothstep(5.0, 1.5, abs(line)));
  gl_FragColor = vec4(min(color, vec3(1.0)), 1.0);
}
`;

const metalVertex = /* glsl */ `
attribute vec3 absorption;
varying vec3 vNormal;
varying float vPlastic;
varying float vHeight;
varying float vAcross;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vAcross = world.x;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vPlastic = step(absorption.b, 0.01);
  vHeight = world.z;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const metalFragment = /* glsl */ `
uniform vec3 plastic;
uniform float edge;
varying vec3 vNormal;
varying float vPlastic;
varying float vHeight;
varying float vAcross;

void main() {
  if (vAcross < edge) {
    discard;
  }

  vec3 normal = normalize(vNormal);
  float up = normal.y * 0.5 + 0.5;
  float band = smoothstep(0.35, 0.5, up) - 0.65 * smoothstep(0.62, 0.78, up);
  vec3 steel = mix(vec3(0.30, 0.36, 0.45), vec3(0.95, 0.97, 1.0), band);
  steel += pow(max(dot(normal, normalize(vec3(-0.4, 0.7, 0.6))), 0.0), 26.0);
  vec3 grip = plastic * (0.72 + 0.42 * up);
  float shade = mix(0.55, 1.0, smoothstep(-230.0, -40.0, vHeight));
  gl_FragColor = vec4(min(mix(steel, grip, vPlastic), vec3(1.0)) * shade, 1.0);
}
`;

export interface XrayObject {
  drain: number;
  id: string;
  prop: PropName | ShellSize;
  scale?: number;
  strength?: number;
  tilt?: readonly [pitch: number, yaw: number, roll: number];
  x: number;
  y: number;
  z?: number;
}

export interface XrayFrame {
  basket: XrayObject | null;
  camera: Pick<CameraPose, "x" | "y" | "zoom">;
  objects: readonly XrayObject[];
  sweep: number;
  yes: number;
}

function place(mesh: Mesh, { scale = 1, tilt = [0, 0, 0], x, y, z = 0 }: XrayObject): void {
  mesh.position.set(x, -y, z);
  mesh.rotation.set(...tilt, "ZXY");
  mesh.scale.setScalar(scale);
  mesh.updateMatrixWorld();
}

interface RigOptions {
  height: number;
  light: string;
  plastic: string;
  width: number;
  yesLight: string;
}

export class XrayRig {
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, -2000, 2000);
  private readonly contents = new Group();
  private readonly develop: ShaderMaterial;
  private readonly developScene = new Scene();
  private readonly geometries = new Map<string, BufferGeometry>();
  private readonly metal: ShaderMaterial;
  private readonly metalMesh: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly pool = new Map<string, Mesh<BufferGeometry, ShaderMaterial>>();
  private readonly size: Vector2;
  private readonly target: WebGLRenderTarget<Texture>;

  public constructor({ height, light, plastic, width, yesLight }: RigOptions) {
    this.size = new Vector2(width, height);
    this.target = new WebGLRenderTarget(width, height, {
      depthBuffer: false,
      magFilter: LinearFilter,
      minFilter: LinearFilter,
      samples: 4,
      type: HalfFloatType,
    });
    this.develop = new ShaderMaterial({
      blending: NoBlending,
      depthTest: false,
      depthWrite: false,
      fragmentShader: developFragment,
      uniforms: {
        density: { value: this.target.texture },
        field: { value: new Vector2(FIELD.left - 8, FIELD.right + 8) },
        light: { value: rawColor(light) },
        pixel: { value: new Vector2(1 / width, 1 / height) },
        sweep: { value: 0 },
        view: { value: [0, 0, 0, 0] },
        yes: { value: 0 },
        yesLight: { value: rawColor(yesLight) },
      },
      vertexShader: screenVertex,
    });
    this.metal = new ShaderMaterial({
      fragmentShader: metalFragment,
      uniforms: {
        edge: { value: FIELD.right + RAIL.right / 2 },
        plastic: { value: rawColor(plastic) },
      },
      vertexShader: metalVertex,
    });
    this.metalMesh = new Mesh(this.geometry("basket"), this.metal);
    this.metalMesh.frustumCulled = false;
    const screen = new Mesh(new PlaneGeometry(2, 2), this.develop);
    screen.frustumCulled = false;
    this.developScene.add(screen);
  }

  public dispose(): void {
    this.target.dispose();
    this.develop.dispose();
    this.metal.dispose();

    for (const mesh of this.pool.values()) {
      mesh.material.dispose();
    }

    for (const geometry of this.geometries.values()) {
      geometry.dispose();
    }
  }

  public draw(renderer: WebGLRenderer, { basket, camera, objects, sweep, yes }: XrayFrame): void {
    const halfWidth = this.size.x / 2 / camera.zoom;
    const halfHeight = this.size.y / 2 / camera.zoom;
    const view = [
      camera.x - halfWidth,
      camera.x + halfWidth,
      -camera.y - halfHeight,
      -camera.y + halfHeight,
    ] as const;
    [this.camera.left, this.camera.right, this.camera.bottom, this.camera.top] = view;
    this.camera.updateProjectionMatrix();
    this.contents.clear();

    for (const object of objects) {
      const mesh = this.meshFor(object);
      place(mesh, object);
      this.uniform(mesh.material, "drain", object.drain);
      this.uniform(mesh.material, "strength", object.strength ?? 1);
      this.contents.add(mesh);
    }

    renderer.setClearColor(0x00_00_00, 0);
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(this.contents, this.camera);
    renderer.setRenderTarget(null);
    renderer.clear();
    this.uniform(this.develop, "sweep", sweep);
    this.uniform(this.develop, "yes", yes);
    this.uniform(this.develop, "view", view);
    renderer.autoClear = false;
    renderer.render(this.developScene, this.camera);

    if (basket !== null) {
      place(this.metalMesh, basket);
      renderer.render(this.metalMesh, this.camera);
    }

    renderer.autoClear = true;
  }

  private geometry(prop: XrayObject["prop"]): BufferGeometry {
    const key = typeof prop === "string" ? prop : `shell-${prop.width}-${prop.height}`;
    const known = this.geometries.get(key);
    const geometry = known ?? (typeof prop === "string" ? propBuilders[prop]() : buildShell(prop));
    this.geometries.set(key, geometry);
    return geometry;
  }

  private meshFor({ id, prop }: XrayObject): Mesh<BufferGeometry, ShaderMaterial> {
    const known = this.pool.get(id);

    if (known !== undefined) {
      return known;
    }

    const material = new ShaderMaterial({
      blendDst: OneFactor,
      blendEquation: AddEquation,
      blending: CustomBlending,
      blendSrc: OneFactor,
      depthTest: false,
      depthWrite: false,
      fragmentShader: thicknessFragment,
      side: DoubleSide,
      transparent: true,
      uniforms: {
        drain: { value: 0 },
        strength: { value: 1 },
        vanish: { value: new Vector2((FIELD.left + FIELD.right) / 2, -VANISH.y) },
        vanishDepth: { value: VANISH.depth },
      },
      vertexShader: thicknessVertex,
    });
    const mesh = new Mesh(this.geometry(prop), material);
    mesh.frustumCulled = false;
    this.pool.set(id, mesh);
    return mesh;
  }

  private uniform(material: ShaderMaterial, name: string, value: unknown): void {
    const uniform = material.uniforms[name];

    if (uniform !== undefined) {
      uniform.value = value;
    }
  }
}

function rawColor(value: string): Color {
  return new Color().setStyle(value, "srgb-linear");
}
