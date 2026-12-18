"use client";

import { MotionConfig } from "motion/react";
import type { ReactNode } from "react";

/**
 * Honour the OS "reduce motion" setting in every Motion animation.
 *
 * Motion applies this while animating, not while rendering, so the server and
 * client markup stay identical. Movement (x, y, scale, rotate) is skipped and
 * opacity still fades, so sections appear without travelling.
 */
export function MotionProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
