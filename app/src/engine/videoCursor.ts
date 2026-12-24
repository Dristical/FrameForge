/**
 * Supplies the right decoded frame of one clip for any requested source time.
 *
 * Moving forward by small steps (playback) reuses one decode iterator, which is fast because frames
 * are decoded sequentially. Jumps (seek/scrub/backwards) restart the iterator at the target, which
 * seeks to the nearest keyframe. Only one decode operation runs at a time; while it runs, newer
 * requests replace older ones, so scrubbing always converges on the latest position.
 */
import type { VideoSample } from 'mediabunny';
import type { OpenedVideo } from './mediaSource';

/** Forward jumps larger than this restart the iterator instead of decoding through. */
const MAX_FORWARD_DECODE_S = 1.5;

export class VideoCursor {
  private iter: AsyncGenerator<VideoSample, void, unknown> | null = null;
  private current: VideoSample | null = null;
  private upcoming: VideoSample | null = null;
  private target: number | null = null;
  private busy = false;
  private disposed = false;

  constructor(private readonly video: OpenedVideo, private readonly onFrame: () => void) {}

  /** Frame to draw right now (may lag the target briefly while decoding). */
  get frame(): VideoSample | null {
    return this.current;
  }

  /** True when the last requested frame is the one shown and nothing is decoding. */
  get settled(): boolean {
    return !this.busy && this.target === null && this.current !== null;
  }

  /** Request the frame at `sourceSec` (relative to source start). */
  request(sourceSec: number): void {
    this.target = this.video.firstTimestamp + Math.max(0, sourceSec);
    if (!this.busy) void this.pump();
  }

  private covers(sample: VideoSample | null, t: number) {
    return !!sample && t >= sample.timestamp && t < sample.timestamp + Math.max(sample.duration, 1e-3);
  }

  private async pump(): Promise<void> {
    this.busy = true;
    let decoded = false;
    try {
      while (this.target !== null && !this.disposed) {
        const t = this.target;
        if (this.covers(this.current, t)) {
          if (this.target === t) this.target = null;
          continue;
        }
        const ahead = this.current && t > this.current.timestamp && t - this.current.timestamp < MAX_FORWARD_DECODE_S;
        decoded = true;
        if (ahead && this.iter) await this.advanceTo(t);
        else await this.restartAt(t);
        if (this.target === t) this.target = null;
      }
    } catch (err) {
      console.warn('[VideoCursor] decode failed', err);
      this.target = null;
    } finally {
      this.busy = false;
      // Frames were shown while still busy; redraw once more now that the cursor is settled.
      if (decoded && !this.disposed) this.onFrame();
    }
  }

  private async restartAt(t: number) {
    await this.closeIterator();
    this.iter = this.video.sink.samples(t);
    const first = await this.iter.next();
    if (this.disposed) { first.value?.close(); return; }
    this.setCurrent(first.done ? null : first.value);
    const next = await this.iter.next();
    this.upcoming = next.done ? null : next.value;
  }

  private async advanceTo(t: number) {
    // Step through decoded frames until the upcoming one is in the future.
    while (this.upcoming && this.upcoming.timestamp <= t && !this.disposed) {
      this.setCurrent(this.upcoming);
      // `upcoming` is now the frame on screen; drop the alias so closing the iterator can't close it.
      this.upcoming = null;
      // Bail out early when a newer, non-sequential target arrived.
      if (this.target !== null && this.target < this.current!.timestamp) return;
      const next = await this.iter!.next();
      this.upcoming = next.done ? null : next.value;
    }
  }

  private setCurrent(sample: VideoSample | null) {
    if (this.current && this.current !== sample) this.current.close();
    this.current = sample;
    this.onFrame();
  }

  private async closeIterator() {
    this.upcoming?.close();
    this.upcoming = null;
    const it = this.iter;
    this.iter = null;
    if (it) await it.return(undefined).catch(() => undefined);
  }

  dispose(): void {
    this.disposed = true;
    this.target = null;
    this.current?.close();
    this.current = null;
    void this.closeIterator();
  }
}
