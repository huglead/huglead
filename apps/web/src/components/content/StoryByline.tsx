import type { NewsStoryDto } from "@huglead/shared/dtos";
import { Text } from "@huglead/ui";
import { HumanDate } from "../HumanDate";

interface StoryBylineProps {
  className?: string;
  story: NewsStoryDto;
}

export function StoryByline({
  className,
  story: { publishedAt, publisher },
}: Readonly<StoryBylineProps>) {
  return (
    <Text className={className}>
      {publisher},{" "}
      <span className="whitespace-nowrap">
        <HumanDate format="past" value={publishedAt} />
      </span>
    </Text>
  );
}
