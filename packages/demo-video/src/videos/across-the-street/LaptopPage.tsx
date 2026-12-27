import { Wordmark } from "@huglead/ui";
import { PostAvatar } from "../../kit/PostCard";
import { useSeconds } from "../../kit/useSeconds";
import { MessageCard } from "../../product/MessageCard";
import { ProductStage } from "../../product/ProductStage";
import { asker, message } from "./cast";
import { CARD, PAGE, pageAt } from "./reply";
import { copyPress, time } from "./timeline";

/** Chromium skips what an opaque box hides, and cuts that hole mirrored into the WebGL canvas behind. */
const NOT_OPAQUE = 0.999;
const COPIED_AFTER = 0.1;

/** Lies between the street and your room, and shows through the hole in the laptop's lid. */
export function LaptopPage() {
  const seconds = useSeconds();

  const page = pageAt(seconds);

  if (page === null) {
    return null;
  }

  const { left, scale, top } = page;

  return (
    <div
      className="absolute top-0 left-0 origin-top-left bg-linear-to-b from-white to-bg-page"
      style={{
        height: PAGE.height,
        opacity: NOT_OPAQUE,
        transform: `translate(${left}px, ${top}px) scale(${scale})`,
        width: PAGE.width,
      }}
    >
      <div className="absolute" style={{ left: CARD.left, top: CARD.top }}>
        <ProductStage scale={CARD.pixel} width={CARD.width}>
          <MessageCard
            copied={seconds > time.copy + COPIED_AFTER}
            message={message}
            press={copyPress(seconds)}
          />
        </ProductStage>
      </div>
      <div
        className="absolute flex flex-col items-center gap-12"
        style={{
          left: CARD.left * 2 + CARD.width * CARD.pixel,
          right: CARD.left,
          top: CARD.top + 14,
        }}
      >
        <Wordmark className="h-20 text-fg" />
        <PostAvatar className="size-52" post={asker} />
      </div>
    </div>
  );
}
