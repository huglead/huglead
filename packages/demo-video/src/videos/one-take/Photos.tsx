import type { PreviewLeadDto } from "@huglead/shared/dtos";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useDelayRender } from "remotion";
import { useSeconds } from "../../kit/useSeconds";
import { found } from "./cast";

const FoundContext = createContext<readonly PreviewLeadDto[]>([]);

/** The app shows a photo only from its own CDN or from a file on the page, so each becomes a file. */
async function withPhotoFile(lead: PreviewLeadDto): Promise<PreviewLeadDto> {
  if (lead.photoUrl === null) {
    return lead;
  }

  const response = await fetch(lead.photoUrl);
  return { ...lead, photoUrl: URL.createObjectURL(await response.blob()) };
}

export function useFound(): readonly PreviewLeadDto[] {
  return useContext(FoundContext);
}

export function FoundProvider({ children }: Readonly<{ children: ReactNode }>) {
  const { cancelRender, continueRender, delayRender } = useDelayRender();
  const [leads, setLeads] = useState<readonly PreviewLeadDto[] | null>(null);

  useLayoutEffect(() => {
    if (leads !== null) {
      return;
    }

    const handle = delayRender("Loading the portraits");
    Promise.all(found.map(withPhotoFile)).then(setLeads).catch(cancelRender);

    return () => {
      continueRender(handle);
    };
  }, [cancelRender, continueRender, delayRender, leads]);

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
