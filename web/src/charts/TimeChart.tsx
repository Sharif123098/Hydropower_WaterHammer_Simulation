import { useEffect, useRef } from 'react';
import { onTick, playback, seek } from '../sim/playback';
import { minMaxColumns, niceTicks } from './decimate';

export interface Series {
  label: string;
  color: string;
  y: Float64Array;
  axis?: 'right';
}

export interface RefLine {
  label: string;
  color: string;
  value: number;
}

interface Props {
  title: string;
  unit: string;
  time: Float64Array;
  series: Series[];
  refs?: RefLine[];
  full: boolean; // false = traces are drawn only up to the playhead
}

const NO_REFS: RefLine[] = [];
const PAD = { l: 58, r: 52, t: 8, b: 20 };

function range(values: number[]): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (!Number.isFinite(lo)) return [0, 1];
  const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.1 || 1;
  return [lo - pad, hi + pad];
}

function extent(y: Float64Array): number[] {
  let lo = Infinity;
  let hi = -Infinity;
  for (let k = 0; k < y.length; k++) {
    if (y[k] < lo) lo = y[k];
    if (y[k] > hi) hi = y[k];
  }
  return [lo, hi];
}

const fmt = (v: number) => (v !== 0 && Math.abs(v) < 0.01 ? v.toExponential(1) : String(Number(v.toPrecision(4))));

export function TimeChart({ title, unit, time, series, refs = NO_REFS, full }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = box.current!;
    const cv = canvas.current!;
    const ctx = cv.getContext('2d')!;
    const base = document.createElement('canvas');
    const trace = document.createElement('canvas');
    let w = 0;
    let h = 0;
    let dpr = 1;
    let drawn = NaN;
    const tEnd = time[time.length - 1] || 1;
    const hasRight = series.some((s) => s.axis === 'right');

    const drawBase = () => {
      dpr = window.devicePixelRatio || 1;
      w = el.clientWidth;
      h = el.clientHeight;
      cv.width = base.width = Math.max(1, Math.round(w * dpr));
      cv.height = base.height = Math.max(1, Math.round(h * dpr));
      const g = base.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.font = '11px system-ui, sans-serif';
      const pw = Math.max(1, w - PAD.l - PAD.r);
      const ph = Math.max(1, h - PAD.t - PAD.b);
      const left = range([
        ...series.filter((s) => s.axis !== 'right').flatMap((s) => extent(s.y)),
        ...refs.map((r) => r.value),
      ]);
      const right = range(series.filter((s) => s.axis === 'right').flatMap((s) => extent(s.y)));
      const px = (t: number) => PAD.l + (t / tEnd) * pw;
      const py = (v: number, [lo, hi]: [number, number]) => PAD.t + ph - ((v - lo) / (hi - lo)) * ph;

      g.strokeStyle = '#1f2a3a';
      g.fillStyle = '#8b9bb4';
      g.lineWidth = 1;
      g.textBaseline = 'middle';
      g.textAlign = 'right';
      for (const v of niceTicks(left[0], left[1], 4)) {
        g.beginPath();
        g.moveTo(PAD.l, py(v, left));
        g.lineTo(PAD.l + pw, py(v, left));
        g.stroke();
        g.fillText(fmt(v), PAD.l - 6, py(v, left));
      }
      if (hasRight) {
        g.textAlign = 'left';
        for (const v of niceTicks(right[0], right[1], 4)) g.fillText(fmt(v), PAD.l + pw + 6, py(v, right));
      }
      g.textAlign = 'center';
      for (const t of niceTicks(0, tEnd, 8)) {
        g.beginPath();
        g.moveTo(px(t), PAD.t);
        g.lineTo(px(t), PAD.t + ph);
        g.stroke();
        g.fillText(`${fmt(t)} s`, px(t), h - 8);
      }

      for (const r of refs) {
        g.strokeStyle = r.color;
        g.setLineDash([5, 4]);
        g.beginPath();
        g.moveTo(PAD.l, py(r.value, left));
        g.lineTo(PAD.l + pw, py(r.value, left));
        g.stroke();
        g.fillStyle = r.color;
        g.textAlign = 'right';
        g.fillText(r.label, PAD.l + pw - 4, py(r.value, left) - 7);
      }
      g.setLineDash([]);

      const columns = Math.max(1, Math.floor(pw * dpr));
      trace.width = base.width;
      trace.height = base.height;
      const tg = trace.getContext('2d')!;
      tg.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (const s of series) {
        const axis = s.axis === 'right' ? right : left;
        tg.strokeStyle = s.color;
        tg.lineWidth = 1.3;
        tg.beginPath();
        if (time.length <= columns) {
          for (let k = 0; k < time.length; k++) {
            if (k === 0) tg.moveTo(px(time[k]), py(s.y[k], axis));
            else tg.lineTo(px(time[k]), py(s.y[k], axis));
          }
        } else {
          const { min, max } = minMaxColumns(time, s.y, tEnd, columns);
          let started = false;
          let prev = 0;
          for (let c = 0; c < columns; c++) {
            if (min[c] > max[c]) continue;
            const x = PAD.l + ((c + 0.5) / columns) * pw;
            const top = py(max[c], axis);
            const bottom = py(min[c], axis);
            const [first, second] = Math.abs(prev - top) < Math.abs(prev - bottom) ? [top, bottom] : [bottom, top];
            if (started) tg.lineTo(x, first);
            else tg.moveTo(x, first);
            tg.lineTo(x, second);
            prev = second;
            started = true;
          }
        }
        tg.stroke();
      }
      drawn = NaN;
    };

    const drawHead = () => {
      if (playback.time === drawn) return;
      drawn = playback.time;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.drawImage(base, 0, 0);
      const shown = full ? 1 : Math.min(playback.time, tEnd) / tEnd;
      const clip = Math.round((PAD.l + shown * (w - PAD.l - PAD.r)) * dpr);
      if (playback.time > 0 || full) ctx.drawImage(trace, 0, 0, clip, trace.height, 0, 0, clip, trace.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const x = PAD.l + (Math.min(playback.time, tEnd) / tEnd) * (w - PAD.l - PAD.r);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x - 0.75, PAD.t, 1.5, h - PAD.t - PAD.b);
    };

    const scrub = (e: PointerEvent) => {
      const rect = cv.getBoundingClientRect();
      seek(((e.clientX - rect.left - PAD.l) / Math.max(1, rect.width - PAD.l - PAD.r)) * tEnd);
    };
    const down = (e: PointerEvent) => {
      cv.setPointerCapture(e.pointerId);
      playback.playing = false;
      scrub(e);
    };
    const move = (e: PointerEvent) => {
      if (cv.hasPointerCapture(e.pointerId)) scrub(e);
    };
    cv.addEventListener('pointerdown', down);
    cv.addEventListener('pointermove', move);
    const observer = new ResizeObserver(drawBase);
    observer.observe(el);
    drawBase();
    const off = onTick(drawHead);
    return () => {
      off();
      observer.disconnect();
      cv.removeEventListener('pointerdown', down);
      cv.removeEventListener('pointermove', move);
    };
  }, [time, series, refs, full]);

  return (
    <div className="chart">
      <div className="chart-head">
        <strong>{title}</strong> <span className="muted">({unit})</span>
        {series.map((s) => (
          <span key={s.label} style={{ color: s.color }}>
            ● {s.label}
          </span>
        ))}
      </div>
      <div className="chart-body" ref={box}>
        <canvas ref={canvas} />
      </div>
    </div>
  );
}