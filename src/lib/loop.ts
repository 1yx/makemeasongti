/** One timeline for the SVG example and the canvas explorer. */
export class StrokeLoop {
  private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)');
  private durations: number[] = [];
  private index = -1;
  private elapsed = 0;
  private frame = 0;
  private previous = 0;
  private playing = false;
  private visible = false;

  /** Bind the drawing surface and suspend work outside the viewport. */
  constructor(
    private readonly toggle: HTMLButtonElement,
    private readonly draw: (index: number, progress: number) => void,
  ) {
    toggle.addEventListener('click', () => {
      if (this.index < 0) { this.seek(0); }
      this.playing = !this.playing;
      this.sync();
    });
    const visibility = new IntersectionObserver(([entry]) => {
      this.visible = entry.isIntersecting;
      this.sync();
    });
    visibility.observe(toggle);
    document.addEventListener('visibilitychange', () => this.sync());
    this.reduced.addEventListener('change', () => this.restart());
  }

  /** Give short dots a visible dwell time and long strokes more writing time. */
  load(lengths: number[]) {
    this.durations = lengths.map(length => 330 + Math.min(980, length * 0.65));
    this.toggle.disabled = false;
    this.restart();
  }

  /** Respect the motion preference on load and when the preference changes. */
  private restart() {
    this.playing = !this.reduced.matches;
    this.seek(this.playing ? 0 : -1);
    this.sync();
  }

  /** A thumbnail restarts its stroke, even when that stroke is already playing. */
  jump(index: number) {
    this.playing = !this.reduced.matches;
    this.seek(!this.playing && index === this.index ? -1 : index);
    this.sync();
  }

  /** Start at the beginning of a stroke, or show the entire static glyph. */
  private seek(index: number) {
    this.index = index;
    this.elapsed = 0;
    this.repaint();
  }

  /** Redraw the same instant after an appearance change. */
  repaint() {
    const progress = this.index < 0 || this.reduced.matches
      ? 1 : Math.min(1, this.elapsed / this.durations[this.index]);
    this.draw(this.index, progress);
  }

  /** Keep at most one pending frame while the animation is visible. */
  private sync() {
    cancelAnimationFrame(this.frame);
    const action = this.playing ? 'Pause' : 'Resume';
    this.toggle.title = `${action} stroke animation`;
    this.toggle.setAttribute('aria-label', this.toggle.title);
    if (this.playing && this.visible && !document.hidden) {
      this.previous = performance.now();
      this.frame = requestAnimationFrame(this.tick);
    }
  }

  private tick = (now: number) => {
    this.elapsed += Math.max(0, Math.min(100, now - this.previous));
    this.previous = now;
    const next = (this.index + 1) % this.durations.length;
    const lift = next === 0 ? 850 : 150;
    if (this.elapsed >= this.durations[this.index] + lift) {
      this.seek(next);
    } else {
      this.repaint();
    }
    this.frame = requestAnimationFrame(this.tick);
  };
}
