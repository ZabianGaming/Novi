type Sample = { position: number; decodedFrames?: number; droppedFrames?: number; paused: boolean; ended: boolean; seeking: boolean; readyState: number };
/** One report after a minute of visible, advancing, well-buffered playback. */
export class SourceSuccessTracker {
  private start: { time: number; sample: Sample } | null = null;
  private previous: { time: number; sample: Sample } | null = null;
  private reported = false;
  reset() { this.start = null; this.previous = null; }
  observe(sample: Sample, now: number, visible: boolean) {
    if (this.reported) return null;
    if (!visible || sample.paused || sample.ended || sample.seeking || sample.readyState < 3 || sample.decodedFrames == null || sample.droppedFrames == null) { this.reset(); return null; }
    const previous = this.previous;
    if (previous) {
      const elapsed = (now - previous.time) / 1000, progress = sample.position - previous.sample.position;
      const frames = sample.decodedFrames - previous.sample.decodedFrames!, dropped = sample.droppedFrames - previous.sample.droppedFrames!;
      // Long scheduling gaps, jumps, stalls and frame loss break continuity.
      if (elapsed <= 0 || elapsed > 15 || progress < elapsed * .5 || progress > elapsed * 2.5 || frames <= 0 || dropped < 0 || dropped / frames > .01) this.reset();
    }
    this.start ??= { time: now, sample };
    this.previous = { time: now, sample };
    const playedSeconds = (now - this.start.time) / 1000;
    const playedFrames = sample.decodedFrames - this.start.sample.decodedFrames!;
    const droppedFramesDelta = sample.droppedFrames - this.start.sample.droppedFrames!;
    if (playedSeconds < 60 || sample.position - this.start.sample.position < 50 || playedFrames < 600 || droppedFramesDelta / playedFrames > .01) return null;
    this.reported = true;
    return { playedSeconds, playedFrames, droppedFramesDelta };
  }
}
