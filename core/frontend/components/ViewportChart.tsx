import type { ReactNode } from 'react';
import { useChartEntrance } from './useChartEntrance';

function revealReadings(element: HTMLDivElement) {
  const grow = [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }];
  const fade = [{ opacity: 0, transform: 'translateY(3px)' }, { opacity: 1, transform: 'translateY(0)' }];
  const fadeInPlace = [{ opacity: 0 }, { opacity: 1 }];
  return [...element.querySelectorAll<HTMLElement>('[data-chart-mark]')].map(mark => {
    const style = getComputedStyle(mark);
    const isBar = mark.dataset.chartMark === 'bar';
    const delay = parseFloat(style.getPropertyValue('--series-delay')) || 0;
    return mark.animate(isBar ? grow : mark.dataset.chartMark === 'dot' ? fadeInPlace : fade, {
      duration: isBar ? 1400 : 850, delay, easing: isBar ? 'cubic-bezier(.22, .8, .36, 1)' : 'ease-out', fill: 'backwards',
    });
  });
}

export default function ViewportChart({ animationKey, className, children }: {
  animationKey?: string; className: string; children: ReactNode;
}) {
  const chart = useChartEntrance<HTMLDivElement>(animationKey, revealReadings);
  return <div ref={chart} className={className}>{children}</div>;
}
