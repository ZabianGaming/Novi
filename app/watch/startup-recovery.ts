/** Metadata and play events do not prove that a browser decoded any video. */
export class StartupRecovery {
  attempts = 0;
  terminal = false;
  private position: number | null = null;
  private advanced = 0;
  nextDelay() {
    if (this.terminal) return null;
    if (this.attempts >= 5) { this.terminal = true; return null; }
    return Math.min(1_000 * 2 ** this.attempts++, 8_000);
  }
  beginAttempt() { this.position = null; this.advanced = 0; }
  observe(position: number, playable: boolean, seeking: boolean) {
    const previous = this.position; this.position = position;
    if (!playable || seeking || previous === null || position < previous || position - previous > 2) { this.advanced = 0; return; }
    if (position === previous) return;
    this.advanced += position - previous;
    if (!this.terminal && this.advanced >= 3) this.attempts = 0;
  }
  fail() { this.terminal = true; }
}
