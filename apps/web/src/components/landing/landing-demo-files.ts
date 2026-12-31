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
  { name: "Send the message", start: 11.1 },
];

export const LANDING_DEMO_CUTS: LandingDemoCuts = {
  desktop: {
    height: 1080,
    poster: {
      avif: cdnFile("demo-desktop-poster.89253316.avif"),
      jpeg: cdnFile("demo-desktop-poster.cdb706c2.jpg"),
    },
    still: {
      avif: cdnFile("demo-desktop-still.c0bf68e6.avif"),
      jpeg: cdnFile("demo-desktop-still.0ff18a08.jpg"),
    },
    video: cdnFile("demo-desktop.2ce913b0.mp4"),
    width: 1920,
  },
  phone: {
    height: 1350,
    poster: {
      avif: cdnFile("demo-phone-poster.266b3280.avif"),
      jpeg: cdnFile("demo-phone-poster.306a5690.jpg"),
    },
    still: {
      avif: cdnFile("demo-phone-still.97c63e0c.avif"),
      jpeg: cdnFile("demo-phone-still.818e8f25.jpg"),
    },
    video: cdnFile("demo-phone.f23e1730.mp4"),
    width: 1080,
  },
};
