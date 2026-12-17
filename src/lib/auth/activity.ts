/**
 * Input that shows somebody is using the tab. `scroll` is left out because a page that scrolls
 * itself (a log that follows new lines) fires it too; scrolling by hand starts with a wheel, a key
 * or a touch.
 */
const INPUT_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;

/**
 * When the user last did something in this tab: real input, or the tab becoming visible. The
 * listeners are passive and only store the time (and wake a renewal waiting for the user).
 */
export class UserActivity {
  private last: number;
  private next: Promise<void> | null = null;
  private wake: (() => void) | null = null;

  constructor(
    window: EventTarget,
    document: EventTarget & Pick<Document, 'visibilityState'>,
    private readonly now: () => number,
  ) {
    this.last = now();
    const seen = () => {
      this.last = this.now();
      this.wake?.();
    };
    const options = { capture: true, passive: true };
    for (const type of INPUT_EVENTS) window.addEventListener(type, seen, options);
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'visible') seen();
      },
      options,
    );
  }

  /** Whether the user did something within the last `ms` milliseconds. */
  activeWithin(ms: number): boolean {
    return this.now() - this.last < ms;
  }

  /** Resolves on the user's next input in this tab (or when it becomes visible). */
  nextInput(): Promise<void> {
    this.next ??= new Promise((resolve) => {
      this.wake = () => {
        this.next = null;
        this.wake = null;
        resolve();
      };
    });
    return this.next;
  }
}
