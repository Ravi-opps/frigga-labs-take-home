import type { ComponentProps } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const styles = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap transition-colors disabled:opacity-45 disabled:pointer-events-none focus-visible:ring-2 focus-visible:ring-violet-400",
  {
    variants: {
      variant: {
        default: "bg-primary text-white hover:bg-violet-500 shadow-sm",
        outline: "border border-line hover:bg-white/5",
        ghost: "text-muted hover:text-white hover:bg-white/5",
        danger: "bg-red-500/15 text-red-300 hover:bg-red-500/25",
      },
      size: {
        default: "h-9 px-3.5",
        sm: "h-8 px-3 text-xs",
        icon: "size-8",
        lg: "h-11 px-5 text-sm",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);
export function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: ComponentProps<"button"> &
  VariantProps<typeof styles> & { asChild?: boolean }) {
  const Tag = asChild ? Slot : "button";
  return (
    <Tag
      data-slot="button"
      className={cn(styles({ variant, size }), className)}
      {...props}
    />
  );
}
