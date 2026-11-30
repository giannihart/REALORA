import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/format";

/** Disclosure chevron: points down when closed, up when open. */
export function DisclosureChevron({
  open = false,
  className,
  size = 16,
  /** Use with `<details className="group">` instead of a controlled `open` prop. */
  nativeDetails = false,
}: {
  open?: boolean;
  className?: string;
  size?: number;
  nativeDetails?: boolean;
}) {
  const hasColorOverride = Boolean(className && /\btext-[\w[\]/.%-]+\b/.test(className));

  return (
    <ChevronDown
      size={size}
      className={cn(
        "shrink-0 transition-transform duration-300 ease-out motion-reduce:transition-none",
        !hasColorOverride && "text-muted",
        nativeDetails
          ? "rotate-0 group-open:rotate-180"
          : open
            ? "rotate-180"
            : "rotate-0",
        className,
      )}
      aria-hidden
    />
  );
}
