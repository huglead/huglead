import { type ComponentPropsWithoutRef, type Ref } from "react";
import { cn } from "../utils.js";
import { inputStyles, unframedInputStyles, type InputSize } from "./input-styles.js";

export interface PlainInputProps extends Omit<ComponentPropsWithoutRef<"input">, "size"> {
  framed?: boolean;
  ref?: Ref<HTMLInputElement>;
  size?: InputSize;
}

export function PlainInput({
  className,
  framed = true,
  ref,
  size = "md",
  ...props
}: Readonly<PlainInputProps>) {
  return (
    <input
      className={cn(framed ? inputStyles(size) : unframedInputStyles, className)}
      ref={ref}
      {...props}
    />
  );
}
