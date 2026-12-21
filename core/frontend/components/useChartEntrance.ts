import { useLayoutEffect, useRef } from 'react';
import type { Pool } from '../pool-data';

// The document remembers its charts across view remounts. Reloading starts a new visit.
const played = new Set<string>();
const threshold = .2;
export const chartKey = (...parts: (string | number)[]) => JSON.stringify(parts);
export const chartPoolKey = (pool: Pool) => chartKey(pool.network, pool.address, pool.baseAddress);

function visibleInViewport(element: Element) {
  const { top, right, bottom, left, width, height } = element.getBoundingClientRect();
  const visibleWidth = Math.max(0, Math.min(right, document.documentElement.clientWidth) - Math.max(left, 0));
  const visibleHeight = Math.max(0, Math.min(bottom, document.documentElement.clientHeight) - Math.max(top, 0));
  return width * height > 0 && visibleWidth * visibleHeight >= width * height * threshold;
}

export function useChartEntrance<ElementType extends Element>(
  key: string | undefined, animate: (element: ElementType) => Animation[],
) {
  const target = useRef<ElementType>(null);

  useLayoutEffect(() => {
    const element = target.current;
    if (!element || !key || played.has(key) || !('IntersectionObserver' in window) || !element.animate) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let animations: Animation[] = [];
    function play() {
      if (motion.matches || !element || !key || played.has(key)) return;
      observer.disconnect();
      animations = animate(element);
      if (animations.length) played.add(key);
    }

    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting && entry.intersectionRatio >= threshold) play();
    }, { threshold });

    function syncMotion() {
      if (motion.matches) {
        observer.disconnect();
        animations.forEach(animation => animation.cancel());
      } else if (element && key && !played.has(key)) {
        // A chart filled in place can paint before the first observer callback.
        if (visibleInViewport(element)) play();
        else observer.observe(element);
      }
    }

    syncMotion();
    motion.addEventListener('change', syncMotion);
    return () => {
      observer.disconnect();
      motion.removeEventListener('change', syncMotion);
      animations.forEach(animation => animation.cancel());
    };
  }, [key, animate]);

  return target;
}
