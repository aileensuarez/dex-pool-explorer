import { useEffect, useRef, type MouseEvent } from 'react';
import { time } from '../pool-data';
import { useChartEntrance } from './useChartEntrance';

export type TimeSeriesPoint = { capturedAt: string; readings: (number | null | undefined)[] };

const leftInset = 86;
const rightInset = 18;
const rangeLabel = new Intl.DateTimeFormat('en-GB', {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
});

function revealSeries(canvas: HTMLCanvasElement) {
  const mask = { maskImage: 'linear-gradient(#000, #000)', maskRepeat: 'no-repeat' };
  return [canvas.animate([
    { ...mask, maskSize: '0% 100%', opacity: .65 },
    { ...mask, maskSize: '100% 100%', opacity: 1 },
  ], { duration: 1600, easing: 'cubic-bezier(.22, .8, .36, 1)' })];
}

export default function TimeSeriesChart({
  points, series, active, onSelect, floor, ceiling, format, description, zeroLine = false, bars = false, highlight, selectOnClick = false, timeRange,
  animationKey,
}: {
  points: TimeSeriesPoint[];
  series: readonly { color: string; dashed?: boolean }[];
  active: number;
  onSelect: (index: number) => void;
  floor: number;
  ceiling: number;
  format: (value: number) => string;
  description: string;
  animationKey: string;
  zeroLine?: boolean;
  bars?: boolean;
  highlight?: { index: number; seriesIndex?: number; label: string; detailsId?: string };
  selectOnClick?: boolean;
  timeRange?: { from: string; through: string; maxGapMs: number };
}) {
  const canvas = useChartEntrance(animationKey, revealSeries);
  const marker = useRef<HTMLButtonElement>(null);
  const highlightIndex = highlight?.index;
  const highlightSeriesIndex = highlight?.seriesIndex ?? 0;
  const start = timeRange?.from ?? points[0].capturedAt;
  const end = timeRange?.through ?? points.at(-1)!.capturedAt;
  const maxGapMs = timeRange?.maxGapMs;
  const first = Date.parse(start);
  const elapsed = Date.parse(end) - first || 1;

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context || !Number.isFinite(floor)) return;

    function draw() {
      if (!element || !context) return;
      const width = element.clientWidth;
      const height = element.clientHeight;
      if (!width || !height) return;
      const ratio = window.devicePixelRatio || 1;
      const pixelWidth = Math.round(width * ratio);
      const pixelHeight = Math.round(height * ratio);
      if (element.width !== pixelWidth) element.width = pixelWidth;
      if (element.height !== pixelHeight) element.height = pixelHeight;
      context.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
      context.clearRect(0, 0, width, height);
      const left = leftInset;
      const right = width - rightInset;
      const top = 14;
      const bottom = height - 27;
      const x = (sample: TimeSeriesPoint) => left + (Date.parse(sample.capturedAt) - first) / elapsed * (right - left);
      const y = (value: number) => bottom - (value - floor) / (ceiling - floor) * (bottom - top);

      if (marker.current && highlightIndex !== undefined) {
        const point = points[highlightIndex];
        const value = point?.readings[highlightSeriesIndex];
        if (value != null) {
          marker.current.style.left = `${x(point)}px`;
          marker.current.style.top = `${y(value)}px`;
          marker.current.style.visibility = 'visible';
        } else {
          marker.current.style.visibility = 'hidden';
        }
      }

      context.font = '11px ui-monospace, monospace';
      context.textAlign = 'right';
      context.textBaseline = 'middle';
      for (let line = 0; line < 5; line++) {
        const value = floor + (ceiling - floor) * line / 4;
        const row = y(value);
        context.strokeStyle = zeroLine && line === 2 ? '#718088' : '#28333b';
        context.lineWidth = 1;
        context.beginPath();
        context.moveTo(left, row);
        context.lineTo(right, row);
        context.stroke();
        context.fillStyle = '#a0afb4';
        context.fillText(format(value), left - 10, row);
      }
      context.fillStyle = '#a0afb4';
      context.textAlign = 'left';
      context.fillText(maxGapMs ? rangeLabel.format(new Date(start)) : time(start), left, height - 9);
      context.textAlign = 'right';
      context.fillText(maxGapMs ? rangeLabel.format(new Date(end)) : time(end), right, height - 9);

      const selectedX = x(points[active]);
      context.strokeStyle = '#788890';
      context.setLineDash([3, 5]);
      context.beginPath();
      context.moveTo(selectedX, top);
      context.lineTo(selectedX, bottom);
      context.stroke();
      context.setLineDash([]);

      series.forEach(({ color, dashed }, indexOfSeries) => {
        const readings = points.map(sample => sample.readings[indexOfSeries]);
        context.strokeStyle = context.fillStyle = color;
        if (bars) {
          const groupWidth = Math.min(20, (right - left) / points.length * .8);
          const barWidth = groupWidth / series.length;
          readings.forEach((value, index) => {
            if (value == null) return;
            const groupLeft = Math.min(right - groupWidth, Math.max(left, x(points[index]) - groupWidth / 2));
            const start = groupLeft + indexOfSeries * barWidth;
            context.globalAlpha = index === active ? 1 : .75;
            context.fillRect(start, y(value), barWidth * .88, bottom - y(value));
          });
          context.globalAlpha = 1;
          return;
        }
        context.lineWidth = 2;
        context.setLineDash(dashed ? [4, 3] : []);
        context.beginPath();
        let gap = true;
        readings.forEach((value, index) => {
          if (value == null) {
            gap = true;
            return;
          }
          const discontinuity = maxGapMs !== undefined && index > 0 &&
            Date.parse(points[index].capturedAt) - Date.parse(points[index - 1].capturedAt) > maxGapMs;
          if (gap || discontinuity) context.moveTo(x(points[index]), y(value));
          else context.lineTo(x(points[index]), y(value));
          gap = false;
        });
        context.stroke();
        context.setLineDash([]);
        readings.forEach((value, index) => {
          if (value == null) return;
          context.beginPath();
          context.arc(x(points[index]), y(value), index === active ? 4 : 2, 0, Math.PI * 2);
          context.fill();
        });
      });
    }

    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    return () => observer.disconnect();
  }, [points, series, active, first, elapsed, floor, ceiling, format, zeroLine, bars, highlightIndex, highlightSeriesIndex, start, end, maxGapMs]);

  function selectNearest(event: MouseEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const fraction = (event.clientX - rect.left - leftInset) / (rect.width - leftInset - rightInset);
    const target = first + fraction * elapsed;
    let nearest = 0;
    points.forEach((sample, index) => {
      if (Math.abs(Date.parse(sample.capturedAt) - target) < Math.abs(Date.parse(points[nearest].capturedAt) - target)) {
        nearest = index;
      }
    });
    onSelect(nearest);
  }

  const plot = (
    <canvas ref={canvas} className="history-canvas" data-select-on-click={selectOnClick || undefined} role="img"
      aria-label={description}
      onClick={selectOnClick ? selectNearest : undefined}
      onPointerMove={selectOnClick ? undefined : event => {
        if (event.pointerType !== 'touch') selectNearest(event);
      }}
    />
  );

  return highlight ? (
    <div className="chart-with-marker">
      {plot}
      <button ref={marker} className="chart-point-marker" type="button" aria-label={highlight.label}
        aria-controls={highlight.detailsId} onClick={() => onSelect(highlight.index)} />
    </div>
  ) : plot;
}
