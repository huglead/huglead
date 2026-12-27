import { useLoader } from "@react-three/fiber";
import {
  BufferAttribute,
  BufferGeometry,
  Loader,
  SRGBColorSpace,
  TextureLoader,
  type LoadingManager,
  type Texture,
} from "three";

const files = {
  den: new URL("./assets/den.mesh", import.meta.url).href,
  denDusk: new URL("./assets/den-dusk.webp", import.meta.url).href,
  denLamp: new URL("./assets/den-lamp.webp", import.meta.url).href,
  denScreen: new URL("./assets/den-screen.webp", import.meta.url).href,
  facade: new URL("./assets/facade.mesh", import.meta.url).href,
  facadeDusk: new URL("./assets/facade-dusk.webp", import.meta.url).href,
  facadeRooms: new URL("./assets/facade-rooms.webp", import.meta.url).href,
  rooms: new URL("./assets/rooms.mesh", import.meta.url).href,
  roomsDusk: new URL("./assets/rooms-dusk.webp", import.meta.url).href,
  roomsRooms: new URL("./assets/rooms-rooms.webp", import.meta.url).href,
} as const;

type MeshName = "den" | "facade" | "rooms";
type LightName = Exclude<keyof typeof files, MeshName>;

const HEADER_BYTES = 32;

/** Layout written by bake/pack.py: counts, the bounds, then positions, uvs and triangles. */
function parseMesh(buffer: ArrayBuffer): BufferGeometry {
  const [vertices = 0, indices = 0] = new Uint32Array(buffer, 0, 2);
  const [x = 0, y = 0, z = 0, sizeX = 1, sizeY = 1, sizeZ = 1] = new Float32Array(buffer, 8, 6);
  const packed = new Uint16Array(buffer, HEADER_BYTES, vertices * 6);
  const position = new Float32Array(vertices * 3);
  const uv = new Float32Array(vertices * 2);
  const at = (index: number) => (packed[index] ?? 0) / 65_535;

  for (let index = 0; index < vertices; index += 1) {
    position[index * 3] = x + sizeX * at(index * 6);
    position[index * 3 + 1] = y + sizeY * at(index * 6 + 1);
    position[index * 3 + 2] = z + sizeZ * at(index * 6 + 2);
    uv[index * 2] = at(index * 6 + 3);
    uv[index * 2 + 1] = at(index * 6 + 4);
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  geometry.setIndex(
    new BufferAttribute(new Uint32Array(buffer, HEADER_BYTES + vertices * 12, indices), 1),
  );
  return geometry;
}

async function fetchMesh(url: string): Promise<BufferGeometry> {
  const { body } = await fetch(url);

  if (body === null) {
    throw new Error(`${url} is empty.`);
  }

  return parseMesh(
    await new Response(body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer(),
  );
}

class MeshLoader extends Loader<BufferGeometry> {
  public constructor(manager?: LoadingManager) {
    super(manager);
  }

  public override load(
    url: string,
    onLoad: (geometry: BufferGeometry) => void,
    _onProgress?: (event: ProgressEvent) => void,
    onError?: (error: unknown) => void,
  ): void {
    fetchMesh(url).then(onLoad, onError);
  }
}

const MAX_ANISOTROPY = 8;

class BakeLoader extends TextureLoader {
  public override load(...[url, onLoad, onProgress, onError]: Parameters<TextureLoader["load"]>) {
    return super.load(
      url,
      (texture) => {
        texture.colorSpace = SRGBColorSpace;
        texture.anisotropy = MAX_ANISOTROPY;
        onLoad?.(texture);
      },
      onProgress,
      onError,
    );
  }
}

export function useBakedMesh(name: MeshName): BufferGeometry {
  return useLoader(MeshLoader, files[name]);
}

export function useBakedLight(name: LightName): Texture {
  return useLoader(BakeLoader, files[name]);
}
