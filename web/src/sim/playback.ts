/** Playback clock kept outside React: animation code reads it every frame without re-rendering. */
export const playback = {
  time: 0,
  duration: 0,
  playing: false,
  speed: 0.25,
  loop: false,
  endless: false, // more time can be computed, so the clock waits at the end instead of stopping
  started: false, // true once the user has played or scrubbed; nothing is damaged before that
};

type Listener = () => void;
const listeners = new Set<Listener>();

/** Called once per animation frame. Listeners must only touch the DOM or a canvas. */
export function onTick(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function seek(t: number) {
  playback.time = Math.min(playback.duration, Math.max(0, t));
  if (playback.time > 0) playback.started = true;
}

export function setDuration(d: number) {
  playback.duration = d;
  playback.time = 0;
  playback.playing = false;
  playback.started = false;
}

export function togglePlay() {
  if (!playback.playing && !playback.endless && playback.time >= playback.duration) playback.time = 0;
  playback.playing = !playback.playing;
  if (playback.playing) playback.started = true;
}

export function startClock(): () => void {
  let last = performance.now();
  let id = 0;
  const step = (now: number) => {
    const wall = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    if (playback.playing) playback.started = true;
    if (playback.duration <= 0) playback.playing = false;
    else if (playback.playing) {
      let t = playback.time + wall * playback.speed;
      if (t >= playback.duration) {
        if (playback.loop) t %= playback.duration;
        else {
          t = playback.duration;
          if (!playback.endless) playback.playing = false;
        }
      }
      playback.time = t;
    }
    listeners.forEach((fn) => fn());
    id = requestAnimationFrame(step);
  };
  id = requestAnimationFrame(step);
  return () => cancelAnimationFrame(id);
}