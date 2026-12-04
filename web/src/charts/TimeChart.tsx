import { useEffect, useRef } from 'react';
import { onTick, playback, seek } from '../sim/playback';
import { minMaxColumns, niceTicks } from './decimate';
import { View, follow, pan, zoom } from './view';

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
  view: View;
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

/** Index of the first sample at or after `t`. */
function firstAt(time: Float64Array, t: number): number {
  let lo = 0;
  let hi = time.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (time[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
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

export function TimeChart({ title, unit, time, series, refs = NO_REFS, full, view }: Props) {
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
    let version = -1;
    let dragging: 'scrub' | 'pan' | null = null;
    let grabbed = 0;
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
      version = view.version;
      const { start, span } = view;
      const px = (t: number) => PAD.l + ((t - start) / span) * pw;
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
      for (const t of niceTicks(start, start + span, 8)) {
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
      tg.beginPath();
      tg.rect(PAD.l, 0, pw, h);
      tg.clip();
      // Samples inside the window, and one beyond each edge so the lines reach the border.
      const i0 = firstAt(time, start);
      const i1 = firstAt(time, start + span + 1e-9);
      const from = Math.max(0, i0 - 1);
      const to = Math.min(time.length, i1 + 1);
      const shifted = time.subarray(i0, i1).map((v) => v - start);
      for (const s of series) {
        const axis = s.axis === 'right' ? right : left;
        tg.strokeStyle = s.color;
        tg.lineWidth = 1.3;
        tg.beginPath();
        if (to - from <= columns) {
          for (let k = from; k < to; k++) {
            if (k === from) tg.moveTo(px(time[k]), py(s.y[k], axis));
            else tg.lineTo(px(time[k]), py(s.y[k], axis));
          }
        } else {
          const { min, max } = minMaxColumns(shifted, s.y.subarray(i0, i1), span, columns);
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

    const plotWidth = () => Math.max(1, w - PAD.l - PAD.r);

    const drawHead = () => {
      if (dragging) view.last = playback.time;
      else follow(view, playback.time, tEnd);
      if (version !== view.version) drawBase();
      if (playback.time === drawn) return;
      drawn = playback.time;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.drawImage(base, 0, 0);
      const at = (Math.min(playback.time, tEnd) - view.start) / view.span;
      const shown = full ? 1 : Math.min(1, Math.max(0, at));
      const clip = Math.round((PAD.l + shown * plotWidth()) * dpr);
      if ((playback.time > 0 && shown > 0) || full) ctx.drawImage(trace, 0, 0, clip, trace.height, 0, 0, clip, trace.height);
      if (at < 0 || at > 1) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(PAD.l + at * plotWidth() - 0.75, PAD.t, 1.5, h - PAD.t - PAD.b);
    };

    const timeAt = (clientX: number) => {
      const rect = cv.getBoundingClientRect();
      const f = (clientX - rect.left - PAD.l) / Math.max(1, rect.width - PAD.l - PAD.r);
      return view.start + Math.min(1, Math.max(0, f)) * view.span;
    };
    const down = (e: PointerEvent) => {
      cv.setPointerCapture(e.pointerId);
      // Left button scrubs; right or middle button (or Shift) drags the window.
      if (e.button !== 0 || e.shiftKey) {
        dragging = 'pan';
        grabbed = e.clientX;
      } else {
        dragging = 'scrub';
        playback.playing = false;
        seek(timeAt(e.clientX));
      }
    };
    const move = (e: PointerEvent) => {
      if (dragging === 'scrub') seek(timeAt(e.clientX));
      else if (dragging === 'pan') {
        pan(view, ((grabbed - e.clientX) / plotWidth()) * view.span, tEnd);
        grabbed = e.clientX;
      }
    };
    const up = () => { dragging = null; };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : 1;
      const sideways = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (sideways) pan(view, (((e.deltaX || e.deltaY) * unit) / plotWidth()) * view.span, tEnd);
      else zoom(view, Math.exp(Math.max(-100, Math.min(100, e.deltaY * unit)) * 0.0025), tEnd, timeAt(e.clientX));
    };
    const noMenu = (e: Event) => e.preventDefault();
    cv.addEventListener('pointerdown', down);
    cv.addEventListener('pointermove', move);
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', wheel, { passive: false });
    cv.addEventListener('contextmenu', noMenu);
    const observer = new ResizeObserver(drawBase);
    observer.observe(el);
    drawBase();
    const off = onTick(drawHead);
    return () => {
      off();
      observer.disconnect();
      cv.removeEventListener('pointerdown', down);
      cv.removeEventListener('pointermove', move);
      cv.removeEventListener('pointerup', up);
      cv.removeEventListener('pointercancel', up);
      cv.removeEventListener('wheel', wheel);
      cv.removeEventListener('contextmenu', noMenu);
    };
  }, [time, series, refs, full, view]);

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