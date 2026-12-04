/**
 * Time window shared by both charts. It is mutable (not React state) and outlives new results,
 * so the zoom level stays where the user left it.
 */
export const DEFAULT_SPAN = 30; // seconds
const MIN_SPAN = 0.1;

export interface View {
  start: number;
  span: number;
  last: number; // playhead time at the previous tick
  version: number; // bumped on every change so the charts know to redraw
}

export const makeView = (): View => ({ start: 0, span: DEFAULT_SPAN, last: 0, version: 0 });

export function setWindow(v: View, start: number, span: number, tEnd: number) {
  const s = Math.max(MIN_SPAN, span);
  const from = Math.min(Math.max(0, start), Math.max(0, tEnd - s));
  if (s === v.span && from === v.start) return;
  v.span = s;
  v.start = from;
  v.version++;
}

/** Zoom by a factor (below 1 = in), keeping the time `anchor` at the same place on screen. */
export function zoom(v: View, factor: number, tEnd: number, anchor = v.start + v.span / 2) {
  const widest = Math.max(v.span, tEnd, DEFAULT_SPAN);
  const span = Math.min(widest, Math.max(MIN_SPAN, v.span * factor));
  setWindow(v, anchor - (anchor - v.start) * (span / v.span), span, tEnd);
}

export const pan = (v: View, seconds: number, tEnd: number) => setWindow(v, v.start + seconds, v.span, tEnd);

/** Zoom around the playhead when it is on screen, otherwise around the middle. */
export function zoomAtPlayhead(v: View, factor: number, tEnd: number, time: number) {
  zoom(v, factor, tEnd, time >= v.start && time <= v.start + v.span ? time : undefined);
}

/** Moves the window along when the playhead runs off it. A window the user panned elsewhere is left alone. */
export function follow(v: View, time: number, tEnd: number) {
  if (time === v.last) return;
  const inside = (t: number) => t >= v.start && t <= v.start + v.span;
  if (time === 0) setWindow(v, 0, v.span, tEnd);
  else if (inside(v.last) && !inside(time)) setWindow(v, time - v.span * 0.1, v.span, tEnd);
  v.last = time;
}
