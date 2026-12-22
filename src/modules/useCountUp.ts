import { useEffect, useRef, useState } from "react";

/**
 * Animates a number towards `target` with an ease-out curve. Used for the big
 * asset / body counters so numbers roll instead of snapping.
 */
export function useCountUp(target: number, duration = 700, enabled = true): number {
  const fromRef = useRef(enabled ? 0 : target);
  const rafRef = useRef(0);
  const [value, setValue] = useState(fromRef.current);

  useEffect(() => {
    if (!enabled) {
      fromRef.current = target;
      setValue(target);
      return;
    }
    const from = fromRef.current;
    if (from === target) {
      setValue(target);
      return;
    }
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / Math.max(1, duration));
      const eased = 1 - Math.pow(1 - t, 3);
      const next = from + (target - from) * eased;
      fromRef.current = next;
      setValue(next);
      if (t < 1) rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafRef.current);
  }, [target, duration, enabled]);

  // When the animation is disabled the value follows the target immediately.
  return enabled ? value : target;
}
