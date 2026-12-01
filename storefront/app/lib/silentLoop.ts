/**
 * Site design piece 17 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.13): how a «بی‌صدا و پشت سر هم» video plays by
 * itself. It plays silently while at least half of it is in view and pauses when it leaves, unless the visitor asked for
 * less motion (then nothing plays by itself). Once the visitor pauses it, or turns its sound on, it is theirs: it never
 * starts or stops by itself again, so moving content they stopped stays stopped (WCAG 2.2.2).
 */
export interface LoopVideo {
  muted: boolean;
  readonly paused: boolean;
  play: () => Promise<void>;
  pause: () => void;
  addEventListener: (type: 'pause' | 'volumechange', listener: () => void) => void;
  removeEventListener: (type: 'pause' | 'volumechange', listener: () => void) => void;
}

/** `watch` calls back with whether the video is in view, and returns how to stop watching */
export function playSilentLoop(video: LoopVideo, watch: (seen: (inView: boolean) => void) => () => void, lessMotion: boolean): () => void {
  if (lessMotion) return () => undefined;
  // React does not always write `muted` into the page, and a browser plays by itself only a silent video
  video.muted = true;
  let theirs = false;
  // a pause this code asks for is told apart from the visitor's (the event comes later, on its own)
  let pausing = 0;
  const onPause = () => {
    if (pausing > 0) pausing -= 1;
    else theirs = true;
  };
  const onVolume = () => {
    if (!video.muted) theirs = true;
  };
  video.addEventListener('pause', onPause);
  video.addEventListener('volumechange', onVolume);
  const stop = watch((inView) => {
    if (theirs) return;
    if (inView) {
      video.play().catch(() => undefined);
    } else if (!video.paused) {
      // a paused video sends no event for another pause
      pausing += 1;
      video.pause();
    }
  });
  return () => {
    stop();
    video.removeEventListener('pause', onPause);
    video.removeEventListener('volumechange', onVolume);
  };
}
