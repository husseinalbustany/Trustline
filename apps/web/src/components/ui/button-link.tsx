import Link from "next/link";
import type { ReactNode } from "react";
import { buttonBase, buttonSizes, buttonStyles } from "./button";

export function ButtonLink({
  href,
  variant = "primary",
  size = "md",
  children,
}: {
  href: string;
  variant?: keyof typeof buttonStyles;
  size?: keyof typeof buttonSizes;
  children: ReactNode;
}) {
  return (
    <Link href={href} className={`${buttonBase} ${buttonSizes[size]} ${buttonStyles[variant]}`}>
      {children}
    </Link>
  );
}
