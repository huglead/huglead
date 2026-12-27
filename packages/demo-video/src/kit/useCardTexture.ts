import { useLoader } from "@react-three/fiber";
import { staticFile } from "remotion";
import { SRGBColorSpace, TextureLoader, type Texture } from "three";
import { textureFile } from "../video";

const MAX_ANISOTROPY = 8;

function prepare(texture: Texture): void {
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = MAX_ANISOTROPY;
}

export function useCardTexture(videoId: string, name: string): Texture {
  return useLoader(TextureLoader, staticFile(textureFile(videoId, name)), (loader) => {
    const load = loader.load.bind(loader);
    loader.load = (url, onLoad, onProgress, onError) =>
      load(
        url,
        (texture) => {
          prepare(texture);
          onLoad?.(texture);
        },
        onProgress,
        onError,
      );
  });
}
