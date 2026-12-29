/** One timeline for the SVG example and the canvas explorer. */
export class StrokeLoop {
  private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)');
  private durations: number[] = [];
  private index = -1;
  private elapsed = 0;
  private frame = 0;
  private previous = 0;
  private playing = false;
  private still = false;
  private visible = false;
  private repeat: number | null = null;

  /** Bind the drawing surface and suspend work outside the viewport. */
  constructor(
    private readonly toggle: HTMLButtonElement,
    private readonly draw: (index: number, progress: number, selected: number | null) => void,
  ) {
    toggle.addEventListener('click', () => {
      if (this.still) {
        this.still = false;
        this.seek(this.repeat ?? 0);
      }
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
    this.repeat = null;
    this.durations = lengths.map(length => 330 + Math.min(980, length * 0.65));
    this.toggle.disabled = false;
    this.restart();
  }

  /** Respect the motion preference on load and when the preference changes. */
  private restart() {
    this.still = this.reduced.matches;
    this.playing = !this.still;
    this.seek(this.repeat ?? (this.playing ? 0 : -1));
    this.sync();
  }

  /** Only an explicit selection pins a stroke. The moving playhead never does. */
  get selected() { return this.repeat; }

  /** A selected stroke repeats until explicitly cleared, independently of the playhead. */
  select(index: number | null) {
    this.repeat = index;
    this.restart();
  }

  /** Start at the beginning of a stroke, or show the entire static glyph. */
  private seek(index: number) {
    this.index = index;
    this.elapsed = 0;
    this.repaint();
  }

  /** Redraw the same instant after an appearance change. */
  repaint() {
    const progress = this.index < 0 || this.still
      ? 1 : Math.min(1, this.elapsed / this.durations[this.index]);
    this.draw(this.index, progress, this.repeat);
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
    const next = this.repeat ?? (this.index + 1) % this.durations.length;
    const lift = this.repeat !== null ? 500 : next === 0 ? 850 : 150;
    if (this.elapsed >= this.durations[this.index] + lift) {
      this.seek(next);
    } else {
      this.repaint();
    }
    this.frame = requestAnimationFrame(this.tick);
  };
}
