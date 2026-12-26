import { FireIcon } from "@heroicons/react/24/solid";
import { AiScoreLevelSchema, type AiScoreLevel } from "@huglead/shared/dtos";
import { cn } from "@huglead/ui";

export function LeadFlames({ level }: Readonly<{ level: AiScoreLevel }>) {
  return (
    <span aria-hidden="true" className="flex shrink-0">
      {AiScoreLevelSchema.options.map((flame) => (
        <FireIcon
          className={cn("size-4", flame <= level ? "text-warning" : "text-border-strong")}
          key={flame}
        />
      ))}
    </span>
  );
}
