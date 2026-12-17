/**
 * Input that shows somebody is using the tab. A missed input leaves a request waiting until the
 * next one, so this covers every way a person operates the page, and leaves out what a page that
 * updates itself can cause without anyone there.
 *
 * In:
 * - `pointerdown`, `keydown`, `wheel`, `touchstart`: mouse, pen, keyboard, touch.
 * - `pointermove`, only when the pointer's screen position changed: the browser also dispatches
 *   moves for a pointer that rests while the content under it scrolls or changes.
 * - `click`: assistive technology and some automation activate a control with a click alone.
 * - `input`, `change`: dictation, autofill and assistive technology change a field without keys;
 *   `change` also ends a file picker.
 * - `drop`: a file dragged in from the desktop sends no pointer events to the page.
 * - `paste`: from the browser's Edit menu, without keys.
 * - `focus` of the window itself (not of an element, which scripts move): the user switching
 *   back to a window that stayed visible.
 *
 * Out: `scroll`, `pointerover`/`mouseover`, element `focus`/`blur`, `selectionchange` and
 * `resize`, which a page can cause by itself; follow-up events (`pointerup`, `keyup`,
 * `contextmenu`, `submit`, `dragover`), which come after one that is in. Events dispatched by
 * scripts (`isTrusted` false) never count.
 */
const INPUT_EVENTS = [
  'pointerdown',
  'keydown',
  'wheel',
  'touchstart',
  'click',
  'input',
  'change',
  'drop',
  'paste',
] as const;

type Target = Pick<EventTarget, 'addEventListener'>;

/**
 * When the user last did something in this tab: real input, or the tab becoming visible. The
 * listeners are passive and only store the time (and wake a renewal waiting for the user).
 */
export class UserActivity {
  private last: number;
  private busy = 0;
  private x: number | undefined;
  private y: number | undefined;
  private next: Promise<void> | null = null;
  private wake: (() => void) | null = null;

  constructor(
    window: Target,
    document: Target & Pick<Document, 'visibilityState'>,
    private readonly now: () => number,
  ) {
    this.last = now();
    const record = () => {
      this.last = this.now();
      this.wake?.();
    };
    const seen = (event: Event) => {
      if (event.isTrusted) record();
    };
    const moved = (event: Event) => {
      const { screenX, screenY } = event as PointerEvent;
      if (!event.isTrusted || (screenX === this.x && screenY === this.y)) return;
      this.x = screenX;
      this.y = screenY;
      record();
    };
    const options = { capture: true, passive: true };
    for (const type of INPUT_EVENTS) window.addEventListener(type, seen, options);
    window.addEventListener('pointermove', moved, options);
    // Without capture: element focus events do not bubble, so this sees only the window's own.
    window.addEventListener('focus', seen, { passive: true });
    document.addEventListener(
      'visibilitychange',
      (event) => {
        if (document.visibilityState === 'visible') seen(event);
      },
      options,
    );
  }

  /** Whether the user did something within the last `ms` milliseconds, or is waiting (busyWhile). */
  activeWithin(ms: number): boolean {
    return this.busy > 0 || this.now() - this.last < ms;
  }

  /**
   * Counts the tab as in use while `task` runs, for an operation the user started and is waiting
   * for, whose later requests may come long after the click (an upload that parses and sends a
   * large model). Never for polling or anything else the page does by itself. Ends when the task
   * settles, whether it succeeds, fails or is aborted; a renewal already waiting starts at once.
   */
  async busyWhile<T>(task: Promise<T>): Promise<T> {
    this.busy += 1;
    this.wake?.();
    try {
      return await task;
    } finally {
      this.busy -= 1;
    }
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
