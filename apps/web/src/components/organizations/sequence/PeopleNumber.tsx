import { cn } from "@huglead/ui";

interface PeopleNumberProps {
  className?: string;
  count: number;
}

export function PeopleNumber({ className, count }: Readonly<PeopleNumberProps>) {
  return (
    <b className={cn("animate-count-in font-semibold tabular-nums", className)} key={count}>
      {count.toLocaleString("en-US")}
    </b>
  );
}
