import * as registry from "#registry";
import { Composition, Folder, Still } from "remotion";
import { kitScene } from "./test-scenes/kit";
import { threeScene } from "./test-scenes/three";
import { textureCompositionId, type DemoVideo } from "./video";

const videos: DemoVideo[] = Object.values(registry);
const testScenes: DemoVideo[] = [kitScene, threeScene];

const SHUTTER = 2;

function VideoComposition({ video }: Readonly<{ video: DemoVideo }>) {
  const { component, durationInSeconds, fps = 60, height = 1080, id, motionBlur } = video;
  const { posterAt, width = 1920 } = video;
  const frames = Math.round(durationInSeconds * fps);

  return (
    <Composition
      component={component}
      calculateMetadata={({ props }) => {
        const subframes = props.blurred && motionBlur ? motionBlur.samples * SHUTTER : 1;
        return {
          durationInFrames: frames * subframes,
          fps: fps * subframes,
          props: { ...props, subframes },
        };
      }}
      defaultProps={{ blurred: false, motionBlur, posterAt, subframes: 1 }}
      durationInFrames={frames}
      fps={fps}
      height={height}
      id={id}
      width={width}
    />
  );
}

function TextureStills({ video }: Readonly<{ video: DemoVideo }>) {
  return Object.entries(video.textures ?? {}).map(([name, { component, height, width }]) => (
    <Still
      component={component}
      height={height}
      id={textureCompositionId(video.id, name)}
      key={name}
      width={width}
    />
  ));
}

export function Root() {
  return (
    <>
      <Folder name="videos">
        {videos.map((video) => (
          <VideoComposition key={video.id} video={video} />
        ))}
      </Folder>
      <Folder name="test-scenes">
        {testScenes.map((video) => (
          <VideoComposition key={video.id} video={video} />
        ))}
      </Folder>
      <Folder name="textures">
        {[...videos, ...testScenes].map((video) => (
          <TextureStills key={video.id} video={video} />
        ))}
      </Folder>
    </>
  );
}
