"use client";

import { MotionConfig } from "motion/react";
import type { ReactNode } from "react";

// App-wide motion defaults. reducedMotion="user" turns transform animations off when the OS asks for reduced motion.
export const motionEase = [0.22, 1, 0.36, 1] as const;

export function MotionProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user" transition={{ duration: 0.32, ease: motionEase }}>{children}</MotionConfig>;
}
