/**
 * Runs a callback on the next frame at most once, however often it is asked (#4315)
 *
 * The tour re-measures its ring whenever anything on the page moves, and a
 * mutation observer is one of those triggers. Re-queueing on every request
 * (cancel, then request again) starves the callback while something writes a
 * style each frame - the background glow animates for seconds after a page
 * change - so the ring stayed where the page was before the tour scrolled it.
 * A request that finds a frame already queued joins it instead.
 *
 * @module features/release-center/tour
 */
export interface FrameTask {
  readonly schedule: () => void;
  readonly cancel: () => void;
}

export function oncePerFrame(callback: () => void): FrameTask {
  let frame = 0;
  return {
    schedule: (): void => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        callback();
      });
    },
    cancel: (): void => {
      cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}
