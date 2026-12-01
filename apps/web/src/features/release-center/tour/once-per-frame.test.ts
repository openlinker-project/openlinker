import { afterEach, describe, expect, it, vi } from 'vitest';
import { oncePerFrame } from './once-per-frame';

describe('oncePerFrame', () => {
  let queue: Map<number, FrameRequestCallback>;
  let next: number;

  function stubFrames(): void {
    queue = new Map();
    next = 1;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      queue.set(next, cb);
      return next++;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => queue.delete(id));
  }

  function runFrame(): void {
    const due = [...queue.values()];
    queue.clear();
    due.forEach((cb) => cb(0));
  }

  afterEach(() => vi.unstubAllGlobals());

  it('should still run on the next frame when it is asked again every frame', () => {
    stubFrames();
    const callback = vi.fn();
    const task = oncePerFrame(callback);

    task.schedule();
    // Something writes a style between the request and the frame, and asks again.
    task.schedule();
    runFrame();

    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('should run once per frame however many times it is asked', () => {
    stubFrames();
    const callback = vi.fn();
    const task = oncePerFrame(callback);

    task.schedule();
    task.schedule();
    task.schedule();
    runFrame();
    task.schedule();
    runFrame();

    expect(callback).toHaveBeenCalledTimes(2);
  });

  it('should not run once cancelled, and accept a new request after', () => {
    stubFrames();
    const callback = vi.fn();
    const task = oncePerFrame(callback);

    task.schedule();
    task.cancel();
    runFrame();
    expect(callback).not.toHaveBeenCalled();

    task.schedule();
    runFrame();
    expect(callback).toHaveBeenCalledTimes(1);
  });
});
