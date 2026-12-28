import { clientEnv } from "../../env/client";

const CDN_FOLDER = "/demo/";

interface LandingDemoImage {
  avif: string;
  jpeg: string;
}

export interface LandingDemoCut {
  height: number;
  poster: LandingDemoImage;
  still: LandingDemoImage;
  video: string;
  width: number;
}

interface LandingDemoCuts {
  desktop: LandingDemoCut;
  phone: LandingDemoCut;
}

function cdnFile(name: string): string {
  return new URL(`${CDN_FOLDER}${name}`, clientEnv.NEXT_PUBLIC_CDN_URL).href;
}

export const LANDING_DEMO_CUTS: LandingDemoCuts = {
  desktop: {
    height: 1080,
    poster: {
      avif: cdnFile("demo-desktop-poster.HASH.avif"),
      jpeg: cdnFile("demo-desktop-poster.HASH.jpg"),
    },
    still: {
      avif: cdnFile("demo-desktop-still.HASH.avif"),
      jpeg: cdnFile("demo-desktop-still.HASH.jpg"),
    },
    video: cdnFile("demo-desktop.HASH.mp4"),
    width: 1920,
  },
  phone: {
    height: 1350,
    poster: {
      avif: cdnFile("demo-phone-poster.HASH.avif"),
      jpeg: cdnFile("demo-phone-poster.HASH.jpg"),
    },
    still: {
      avif: cdnFile("demo-phone-still.HASH.avif"),
      jpeg: cdnFile("demo-phone-still.HASH.jpg"),
    },
    video: cdnFile("demo-phone.HASH.mp4"),
    width: 1080,
  },
};
