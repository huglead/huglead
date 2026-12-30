import type { NewsStoryDto } from "@huglead/shared/dtos";
import { Button, type ButtonProps } from "@huglead/ui";
import type { StoryProgress } from "../../lib/content-posts";

const LABELS: Readonly<Record<StoryProgress, string>> = {
  none: "Generate post",
  writing: "Writing",
  written: "Generate another",
};

interface GeneratePostButtonProps {
  className?: string;
  disabled?: boolean;
  onGenerate: (story: NewsStoryDto) => void;
  progress: StoryProgress;
  size?: ButtonProps["size"];
  story: NewsStoryDto;
  variant?: "outline" | "solid";
}

export function GeneratePostButton({
  className,
  disabled = false,
  onGenerate,
  progress,
  size = "md",
  story,
  variant = "outline",
}: Readonly<GeneratePostButtonProps>) {
  return (
    <Button
      className={className}
      color={variant === "solid" ? "primary" : "neutral"}
      disabled={disabled}
      onClick={() => onGenerate(story)}
      size={size}
      status={progress === "writing" ? "pending" : "idle"}
      variant={variant}
    >
      {LABELS[progress]}
    </Button>
  );
}
