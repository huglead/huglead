import { cn, Text } from "@huglead/ui";
import {
  LEAD_CLASS,
  LEAD_PHOTO_CLASS,
  MORE_STORIES_CLASS,
  STORY_GRID_CLASS,
  STORY_PHOTO_CLASS,
} from "./news-layout.constant";

interface NewsSkeletonProps {
  line?: string;
}

const STORY_COUNT = 4;

export function NewsSkeleton({ line }: Readonly<NewsSkeletonProps>) {
  return (
    <div>
      <div className={LEAD_CLASS}>
        <div className="flex flex-col">
          {line === undefined ? (
            <span className="skeleton h-4 w-32 rounded-chip" />
          ) : (
            <Text className="text-fg-soft" role="status">
              {line}
            </Text>
          )}
          <span className="skeleton mt-3 h-7 rounded-chip lg:h-9" />
          <span className="skeleton mt-2 h-7 w-4/5 rounded-chip lg:h-9" />
          <span className="skeleton mt-4 h-4 rounded-chip lg:mt-6" />
          <span className="skeleton mt-2 h-4 w-3/5 rounded-chip" />
        </div>
        <span className={cn("skeleton", LEAD_PHOTO_CLASS)} />
      </div>

      <div className={MORE_STORIES_CLASS}>
        <span className="skeleton block h-6.5 w-44 rounded-chip" />
        <div className={STORY_GRID_CLASS}>
          {Array.from({ length: STORY_COUNT }, (_, index) => (
            <div className="flex flex-col" key={index}>
              <span className={cn("skeleton", STORY_PHOTO_CLASS)} />
              <span className="skeleton mt-3.5 h-5 rounded-chip" />
              <span className="skeleton mt-1.5 h-5 w-3/5 rounded-chip" />
              <span className="skeleton mt-5 h-4 w-28 rounded-chip" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
