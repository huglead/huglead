import {
  ArrowPathRoundedSquareIcon,
  ArrowUpIcon,
  ChatBubbleOvalLeftIcon,
  HandThumbUpIcon,
  HeartIcon,
  ShareIcon,
} from "@heroicons/react/24/outline";
import type { LogoProps } from "@huglead/ui";
import { cn, LinkedInLogo, RedditLogo, XLogo } from "@huglead/ui";
import type { ComponentType, SVGProps } from "react";
import { Img } from "remotion";
import type { PublicPost } from "../fixtures";
import { Lift } from "./Lift";

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

interface PostSourceLook {
  like: Icon;
  Logo: ComponentType<LogoProps>;
  share: Icon;
}

const looks: Record<PublicPost["source"], PostSourceLook> = {
  linkedin: { like: HandThumbUpIcon, Logo: LinkedInLogo, share: ArrowPathRoundedSquareIcon },
  reddit: { like: ArrowUpIcon, Logo: RedditLogo, share: ShareIcon },
  x: { like: HeartIcon, Logo: XLogo, share: ArrowPathRoundedSquareIcon },
};

interface PostAvatarProps {
  className?: string;
  post: Pick<PublicPost, "author" | "portrait">;
}

export function PostAvatar({ className, post }: Readonly<PostAvatarProps>) {
  const { author, portrait } = post;

  return (
    <span
      className={cn(
        "relative flex size-12 shrink-0 items-center justify-center overflow-clip rounded-full",
        "bg-accent-tint text-lg font-semibold text-accent-ink",
        className,
      )}
    >
      {portrait === undefined ? (
        author.replace(/^u\//u, "").charAt(0).toUpperCase()
      ) : (
        <Img alt="" className="size-full object-cover" src={portrait} />
      )}
    </span>
  );
}

type PostMarker = "sky" | "yellow";

const markers: Record<PostMarker, string> = {
  sky: cn("bg-linear-to-r from-accent-tint-hover to-accent-tint-hover"),
  yellow: cn("bg-linear-to-r from-[#ffe45c] to-[#ffe45c]"),
};

interface PostTextProps {
  ask?: string;
  highlight: number;
  marker: PostMarker;
  text: string;
}

function PostText({ ask, highlight, marker, text }: Readonly<PostTextProps>) {
  const start = ask === undefined ? -1 : text.indexOf(ask);

  if (ask === undefined || start === -1) {
    return text;
  }

  return (
    <>
      {text.slice(0, start)}
      <span
        className={cn("bg-no-repeat", markers[marker])}
        style={{ backgroundSize: `${highlight * 100}% 100%` }}
      >
        {ask}
      </span>
      {text.slice(start + ask.length)}
    </>
  );
}

interface PostCardProps {
  className?: string;
  highlight?: number;
  lift?: number;
  marker?: PostMarker;
  plain?: boolean;
  post: PublicPost;
}

export function PostCard({
  className,
  highlight = 0,
  lift = 0.4,
  marker = "sky",
  plain = false,
  post,
}: Readonly<PostCardProps>) {
  const { ask, author, comments, handle, hoursOld, likes, source, text } = post;
  const { like: Like, Logo, share: Share } = looks[source];

  return (
    <Lift className={cn("flex w-130 flex-col gap-4 rounded-feature p-6", className)} height={lift}>
      <div className="flex items-center gap-3">
        <PostAvatar post={post} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-lg/6 font-semibold">{author}</span>
          <span className="truncate text-sm/5 text-fg-muted">
            {handle} · {hoursOld}h
          </span>
        </div>
        <Logo className="size-7 shrink-0" />
      </div>

      <p className="text-xl/7 text-pretty whitespace-pre-line">
        <PostText ask={ask} highlight={highlight} marker={marker} text={text} />
      </p>

      {plain ? null : (
        <div className="flex items-center gap-6 text-sm/5 text-fg-muted">
          <span className="flex items-center gap-1.5">
            <Like className="size-5" />
            {likes}
          </span>
          <span className="flex items-center gap-1.5">
            <ChatBubbleOvalLeftIcon className="size-5" />
            {comments}
          </span>
          <Share className="size-5" />
        </div>
      )}
    </Lift>
  );
}
