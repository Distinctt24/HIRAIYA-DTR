import { cn } from "@/lib/utils";

/**
 * Official HIRAIYA SVG Brand Asset Wrappers.
 *
 * Strictly renders unmodified official SVGs from /brand/*.svg.
 * Never recreate the wordmark with editable text or alter SVG paths/fills.
 */

interface LogoProps {
  variant?: "primary" | "reverse";
  className?: string;
}

export function HiraiyaWordmark({ variant = "primary", className }: LogoProps) {
  const src =
    variant === "reverse" ? "/brand/hiraiya-wordmark-reverse.svg" : "/brand/hiraiya-wordmark.svg";
  return (
    <img
      src={src}
      alt="HIRAIYA"
      width={682}
      height={116}
      className={cn("block h-auto w-36 select-none", className)}
    />
  );
}

export function HiraiyaEmblem({ className }: { className?: string }) {
  return (
    <img
      src="/brand/hiraiya-emblem.svg"
      alt="HIRAIYA emblem"
      width={124}
      height={100}
      className={cn("block h-auto w-7 select-none", className)}
    />
  );
}
