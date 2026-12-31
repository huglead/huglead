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

interface LandingDemoChapter {
  name: string;
  start: number;
}

interface LandingDemoCuts {
  desktop: LandingDemoCut;
  phone: LandingDemoCut;
}

function cdnFile(name: string): string {
  return new URL(`${CDN_FOLDER}${name}`, clientEnv.NEXT_PUBLIC_CDN_URL).href;
}

export const LANDING_DEMO_SECONDS = 18;

export const LANDING_DEMO_CHAPTERS: readonly LandingDemoChapter[] = [
  { name: "Enter your website", start: 0 },
  { name: "See who is asking", start: 2.25 },
  { name: "Read why they need you", start: 4.99 },
  { name: "Send the message", start: 10.8 },
];

export const LANDING_DEMO_CUTS: LandingDemoCuts = {
  desktop: {
    height: 1080,
    poster: {
      avif: cdnFile("demo-desktop-poster.eac895f9.avif"),
      jpeg: cdnFile("demo-desktop-poster.a73fbd8c.jpg"),
    },
    still: {
      avif: cdnFile("demo-desktop-still.88c477ff.avif"),
      jpeg: cdnFile("demo-desktop-still.60c89705.jpg"),
    },
    video: cdnFile("demo-desktop.c5c9d135.mp4"),
    width: 1920,
  },
  phone: {
    height: 1350,
    poster: {
      avif: cdnFile("demo-phone-poster.832c2329.avif"),
      jpeg: cdnFile("demo-phone-poster.bc4b923c.jpg"),
    },
    still: {
      avif: cdnFile("demo-phone-still.f175c7d0.avif"),
      jpeg: cdnFile("demo-phone-still.18ff6230.jpg"),
    },
    video: cdnFile("demo-phone.877a4924.mp4"),
    width: 1080,
  },
};
