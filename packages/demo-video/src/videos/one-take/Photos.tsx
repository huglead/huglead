import type { PreviewLeadDto } from "@huglead/shared/dtos";
import {
  createContext,
  use,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useDelayRender } from "remotion";
import { useSeconds } from "../../kit/useSeconds";
import { found } from "./cast";
import { loadedOnce, loadFile } from "./load-file";

const FoundContext = createContext<readonly PreviewLeadDto[]>([]);

const portraits = loadedOnce(async () => {
  const files = new Map<string, Blob>();

  await Promise.all(
    found.map(async ({ id, photoUrl }) => {
      if (photoUrl !== null) {
        files.set(id, await loadFile(photoUrl));
      }
    }),
  );

  return files;
});

export function useFound(): readonly PreviewLeadDto[] {
  return useContext(FoundContext);
}

/** The app shows a photo only from its own CDN or from a file on the page, so each becomes a file. */
export function FoundProvider({ children }: Readonly<{ children: ReactNode }>) {
  const files = use(portraits());
  const [leads, setLeads] = useState<readonly PreviewLeadDto[] | null>(null);

  useLayoutEffect(() => {
    const urls = new Map<string, string>();

    for (const [id, file] of files) {
      urls.set(id, URL.createObjectURL(file));
    }

    setLeads(found.map((lead) => ({ ...lead, photoUrl: urls.get(lead.id) ?? null })));

    return () => {
      for (const url of urls.values()) {
        URL.revokeObjectURL(url);
      }
    };
  }, [files]);

  return leads === null ? null : <FoundContext value={leads}>{children}</FoundContext>;
}

/** The app lets a photo arrive late. A frame of the film waits for it. */
export function PhotosInFrame({ children }: Readonly<{ children: ReactNode }>) {
  const { cancelRender, continueRender, delayRender } = useDelayRender();
  const ref = useRef<HTMLDivElement>(null);
  const seconds = useSeconds();

  useLayoutEffect(() => {
    const late = [...(ref.current?.querySelectorAll("img") ?? [])].filter(
      ({ decoding }) => decoding !== "sync",
    );

    if (late.length === 0) {
      return;
    }

    const handle = delayRender("Decoding the photos in the frame");

    Promise.all(
      late.map(async (image) => {
        image.decoding = "sync";
        image.loading = "eager";
        await image.decode();
      }),
    )
      .then(() => {
        continueRender(handle);
      })
      .catch(cancelRender);
  }, [cancelRender, continueRender, delayRender, seconds]);

  return (
    <div className="contents" ref={ref}>
      {children}
    </div>
  );
}
