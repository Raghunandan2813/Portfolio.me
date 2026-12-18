"use client";

import { useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

function subscribe(callback: () => void) {
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

/**
 * True when the visitor has asked the OS for less motion.
 *
 * Use this instead of Motion's `useReducedMotion`, which already returns the
 * real setting on the first client render. The server always renders as if
 * motion were allowed, so that first render disagreed with the server HTML;
 * React does not patch mismatched attributes during hydration, and the
 * server's `opacity: 0` stayed on every animated section: a blank page for
 * anyone with reduced motion turned on.
 *
 * The server snapshot here is `false`, so hydration matches and the real value
 * arrives on the render straight after. Use it only for behaviour (autoplay,
 * scroll-linked drift, smooth scrolling). Entrance animations need nothing:
 * `MotionProvider` sets `reducedMotion="user"`, which makes Motion drop their
 * movement and keep only the fade.
 */
export function usePrefersReducedMotion() {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(QUERY).matches,
    () => false,
  );
}
