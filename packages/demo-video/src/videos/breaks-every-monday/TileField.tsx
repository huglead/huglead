import { useLayoutEffect, useMemo, useRef } from "react";
import {
  Color,
  InstancedBufferAttribute,
  Matrix4,
  MeshStandardMaterial,
  Vector3,
  type InstancedMesh,
  type IUniform,
  type Texture,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { groundOf } from "./city-plan";
import type { Pose } from "./collapse";
import { faceSlot, type TilePrint } from "./TileAtlas";
import { TILE, tiles, type Tile } from "./tiles";

const GAP = 5;

function createMaterial(atlas: Texture, asMap: IUniform<number>): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ roughness: 0.42 });

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { asMap, atlas: { value: atlas } });
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute vec4 face;
        attribute vec3 back;
        uniform float asMap;
        varying vec4 vFace;
        varying vec3 vBack;
        varying vec2 vPlace;
        varying float vSide;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vFace = face;
        vBack = mix(vec3(0.86, 0.89, 0.94), back, asMap);
        vPlace = position.xy / vec2(${(TILE.wide - GAP).toFixed(1)}, ${(TILE.height - GAP).toFixed(1)}) + 0.5;
        vSide = position.z / ${(TILE.depth / 2).toFixed(1)};`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform sampler2D atlas;
        varying vec4 vFace;
        varying vec3 vBack;
        varying vec2 vPlace;
        varying float vSide;`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        vec3 print = texture2D(atlas, vFace.xy + clamp(vPlace, 0.01, 0.99) * vFace.zw).rgb;
        diffuseColor.rgb = mix(diffuseColor.rgb, print, smoothstep(0.86, 0.9, vSide));
        diffuseColor.rgb = mix(diffuseColor.rgb, vBack, smoothstep(0.86, 0.9, -vSide));`,
      );
  };

  return material;
}

const sideColors: Record<Tile["face"], Color> = {
  column: new Color("#1f9d76"),
  corner: new Color("#1f9d76"),
  data: new Color("#eef1f7"),
  row: new Color("#d5efe4"),
};

const cityColor = new Color("#cdd6e6");

const groundColors = {
  land: new Color("#c4cee0"),
  park: new Color("#8fcba4"),
  water: new Color("#86b6f7"),
} as const;

interface TileFieldProps {
  asCity: number;
  asMap: number;
  atlas: Texture;
  print: (tile: Tile) => TilePrint;
  poses: readonly Pose[];
}

export function TileField({ asCity, asMap, atlas, poses, print }: Readonly<TileFieldProps>) {
  const ref = useRef<InstancedMesh>(null);
  const mapUniform = useMemo((): IUniform<number> => ({ value: 0 }), []);
  const material = useMemo(() => createMaterial(atlas, mapUniform), [atlas, mapUniform]);
  const geometry = useMemo(() => {
    const box = new RoundedBoxGeometry(TILE.wide - GAP, TILE.height - GAP, TILE.depth, 3, 9);
    const back = new Float32Array(tiles.flatMap((tile) => groundColors[groundOf(tile)].toArray()));
    box.setAttribute("back", new InstancedBufferAttribute(back, 3));
    box.setAttribute("face", new InstancedBufferAttribute(new Float32Array(tiles.length * 4), 4));
    return box;
  }, []);

  useLayoutEffect(() => {
    const mesh = ref.current;

    if (mesh === null) {
      return;
    }

    mapUniform.value = asMap;
    const matrix = new Matrix4();
    const size = new Vector3(1, 1, 1);
    const color = new Color();
    const face = mesh.geometry.getAttribute("face");

    for (const tile of tiles) {
      const pose = poses[tile.index];

      if (pose !== undefined) {
        size.setX((tile.width - GAP) / (TILE.wide - GAP));
        mesh.setMatrixAt(tile.index, matrix.compose(pose.position, pose.turn, size));
        mesh.setColorAt(tile.index, color.lerpColors(sideColors[tile.face], cityColor, asCity));
        face.setXYZW(tile.index, ...faceSlot(tile, print(tile)));
      }
    }

    face.needsUpdate = true;
    mesh.instanceMatrix.needsUpdate = true;

    if (mesh.instanceColor !== null) {
      mesh.instanceColor.needsUpdate = true;
    }
  });

  return (
    <instancedMesh
      args={[geometry, material, tiles.length]}
      castShadow
      frustumCulled={false}
      receiveShadow
      ref={ref}
    />
  );
}
