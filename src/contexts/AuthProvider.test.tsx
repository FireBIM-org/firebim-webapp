// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorResponse, User } from 'oidc-client-ts';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { every, LINK_MAX_AGE_MS } from '../components/SessionEndedDialog';
import { useRequireAuth } from '../hooks/useRequireAuth';
import { AuthProvider } from './AuthContext';

/**
 * What AuthProvider shows over or in place of the app: the session-ended dialog and the
 * account-not-linked page, in a DOM (happy-dom) with a fake session.
 */

/** The parts of AuthSession the provider, the dialog and the page use, driven by the test. */
class FakeSession {
  user = new User({
    access_token: 'a',
    token_type: 'DPoP',
    profile: {
      sub: 'u1',
      iss: 'i',
      aud: 'a',
      exp: 0,
      iat: 0,
      preferred_username: 'anna',
      email: 'anna@acme.test',
    },
  });
  ended = false;
  blocked: string | null = null;
  private endedListeners = new Set<(ended: boolean) => void>();
  private blockedListeners = new Set<(reason: string) => void>();
  reason: { kind: string; maxAge?: number | null } | null = { kind: 'session-ended' };
  signInAgainReason = () => this.reason;
  private failedListeners = new Set<(error: unknown) => void>();
  links = 0;
  /** Each prepared link: `s<n>`, with `hint=1` for the previous user's and `hint=0` for anyone's. */
  prepareSignInAgain = vi.fn(async ({ anotherAccount = false } = {}) => {
    this.links += 1;
    const hint = anotherAccount ? 0 : 1;
    return `https://auth.example/realms/firebim/auth?hint=${hint}&state=s${this.links}%3Btab`;
  });
  previousAccount = () => 'anna@acme.test';
  onSignInAgainFailed(listener: (error: unknown) => void) {
    this.failedListeners.add(listener);
    return () => void this.failedListeners.delete(listener);
  }
  failSignIn(error: unknown) {
    for (const listener of this.failedListeners) listener(error);
  }
  signOut = vi.fn(async () => undefined);

  subscribe = () => () => undefined;
  restore = async () => this.user;
  currentUser = () => this.user;
  isElevated = () => false;
  setKnownAdmin = () => undefined;
  hasEnded = () => this.ended;
  onSessionEnded(listener: (ended: boolean) => void) {
    this.endedListeners.add(listener);
    return () => void this.endedListeners.delete(listener);
  }
  setEnded(ended: boolean) {
    this.ended = ended;
    for (const listener of this.endedListeners) listener(ended);
  }
  blockedReason = () => this.blocked;
  onBlocked(listener: (reason: string) => void) {
    this.blockedListeners.add(listener);
    return () => void this.blockedListeners.delete(listener);
  }
  block(reason: string) {
    this.blocked = reason;
    for (const listener of this.blockedListeners) listener(reason);
  }
}

let session: FakeSession;
const push = vi.fn();

vi.mock('../lib/auth', () => ({
  getAuthSession: () => session,
  currentPath: () => '/rulebuilder?x=1',
}));
vi.mock('next/router', () => ({ useRouter: () => ({ push, asPath: '/rulebuilder?x=1' }) }));
// The API's view of the user (GET /users/me) never arrives: the page runs on the sign-in alone.
vi.mock('../api/generated/authentication', () => ({
  getUsersMe: () => new Promise(() => undefined),
}));

/** A protected page with unsaved work: a counter in component state. */
function Page() {
  const { user } = useRequireAuth();
  const [count, setCount] = useState(0);
  if (!user) return <p>Loading</p>;
  return (
    <button type="button" data-testid="work" onClick={() => setCount((c) => c + 1)}>
      {count}
    </button>
  );
}

let root: Root;
let container: HTMLElement;

async function render() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider>
          <Page />
        </AuthProvider>
      </QueryClientProvider>,
    );
  });
}

const work = () => document.querySelector<HTMLButtonElement>('[data-testid="work"]');
const dialog = () => document.querySelector('[role="dialog"]');
const links = () => [...document.querySelectorAll<HTMLAnchorElement>('[role="dialog"] a')];
const signInLink = () => links().find((a) => a.textContent === 'Sign in again') ?? null;
const anotherAccountLink = () =>
  links().find((a) => a.textContent === 'Use another account') ?? null;
const button = (label: RegExp) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) =>
    label.test(b.textContent ?? ''),
  );
const click = (element: HTMLElement | null | undefined) => act(async () => element?.click());

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  session = new FakeSession();
  push.mockClear();
  await render();
  // Unsaved work on the page.
  for (let i = 0; i < 3; i += 1) await click(work());
  expect(work()?.textContent).toBe('3');
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
});

describe('SessionEndedDialog', () => {
  it('appears over the page when the session ends; the page and its state stay', async () => {
    await act(async () => session.setEnded(true));

    expect(dialog()?.textContent).toContain('Your session has ended');
    expect(dialog()?.textContent).toContain('Your work on this page is kept.');
    expect(work()?.textContent).toBe('3');
    expect(push).not.toHaveBeenCalled();
  });

  it('is labelled, focuses the link and is not dismissed by Escape', async () => {
    await act(async () => session.setEnded(true));

    const labelledBy = dialog()?.getAttribute('aria-labelledby') ?? '';
    expect(document.getElementById(labelledBy)?.textContent).toBe('Your session has ended');
    expect(dialog()?.textContent).toContain(
      'Sign in again in a new tab. Your work on this page is kept.',
    );
    expect(document.activeElement).toBe(signInLink());
    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
    expect(dialog()).not.toBeNull();
  });

  it('offers plain links that open the prepared sign-ins in a new tab', async () => {
    await act(async () => session.setEnded(true));

    const link = signInLink();
    expect(link?.getAttribute('href')).toBe(
      'https://auth.example/realms/firebim/auth?hint=1&state=s1%3Btab',
    );
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('opener');
    expect(dialog()?.textContent).toContain('You were signed in as anna@acme.test.');
    // For someone else: the same, without naming the previous user to Keycloak, and quiet.
    const another = anotherAccountLink();
    expect(another?.getAttribute('href')).toBe(
      'https://auth.example/realms/firebim/auth?hint=0&state=s2%3Btab',
    );
    expect(another?.getAttribute('target')).toBe('_blank');
    expect(another?.getAttribute('rel')).toBe('opener');
    expect(another?.className).toContain('underline');
    expect(links().map((a) => a.textContent)).toEqual(['Sign in again', 'Use another account']);
    expect(dialog()?.querySelectorAll('button')).toHaveLength(0);
    expect(dialog()?.textContent).not.toContain('in this tab');
  });

  it('shows that it is preparing the link, not a dead link', async () => {
    let finish: (url: string) => void = () => undefined;
    session.prepareSignInAgain.mockImplementationOnce(
      () => new Promise<string>((resolve) => (finish = resolve)),
    );
    await act(async () => session.setEnded(true));

    expect(signInLink()).toBeNull();
    expect(button(/^Preparing sign-in\.\.\.$/)?.disabled).toBe(true);

    await act(async () => finish('https://auth.example/ready'));
    expect(signInLink()?.getAttribute('href')).toBe('https://auth.example/ready');
    expect(document.activeElement).toBe(signInLink());
  });

  it('goes away with the page as it was once the sign-in is done', async () => {
    await act(async () => session.setEnded(true));

    await act(async () => session.setEnded(false));

    expect(dialog()).toBeNull();
    expect(work()?.textContent).toBe('3');
    await click(work());
    expect(work()?.textContent).toBe('4');
  });

  it('prepares the link again when the tab comes back into view after a while', async () => {
    await act(async () => session.setEnded(true));
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now');

    clock.mockReturnValue(now + LINK_MAX_AGE_MS - 1000);
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(session.prepareSignInAgain).toHaveBeenCalledTimes(2);

    clock.mockReturnValue(now + LINK_MAX_AGE_MS + 1000);
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(session.prepareSignInAgain).toHaveBeenCalledTimes(4);
    expect(signInLink()?.getAttribute('href')).toContain('hint=1&state=s3');
    clock.mockRestore();
  });

  it('prepares the link again when it gets old while the tab stays in view', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      await act(async () => session.setEnded(true));
      expect(session.prepareSignInAgain).toHaveBeenCalledTimes(2);

      await act(async () => vi.advanceTimersByTime(LINK_MAX_AGE_MS));

      expect(session.prepareSignInAgain).toHaveBeenCalledTimes(4);
      expect(signInLink()?.getAttribute('href')).toContain('hint=1&state=s3');
    } finally {
      vi.useRealTimers();
    }
  });

  it('says why a sign-in through the link did not complete, with a fresh link', async () => {
    await act(async () => session.setEnded(true));

    await act(async () => session.failSignIn(new ErrorResponse({ error: 'access_denied' })));

    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe(
      'The sign-in was cancelled or refused.',
    );
    expect(signInLink()?.getAttribute('href')).toContain('hint=1&state=s3');
  });

  it('says so when the sign-in service cannot be reached, and tries again on request', async () => {
    session.prepareSignInAgain.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await act(async () => session.setEnded(true));

    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe(
      'FireBIM cannot reach the sign-in service right now.',
    );
    expect(signInLink()).toBeNull();

    await click(button(/^Try again$/));

    expect(signInLink()).not.toBeNull();
    expect(dialog()?.querySelector('[role="alert"]')).toBeNull();
  });
});

describe('SessionEndedDialog for an old company sign-in', () => {
  it('does not say the session ended, and gives the interval the API asks for', async () => {
    session.reason = { kind: 'company-sign-in', maxAge: 86400 };
    await act(async () => session.setEnded(true));

    const labelledBy = dialog()?.getAttribute('aria-labelledby') ?? '';
    expect(document.getElementById(labelledBy)?.textContent).toBe('Sign in again to continue');
    expect(dialog()?.textContent).toContain(
      'FireBIM asks for a new sign-in through your company every 24 hours. Sign in again in a new tab; your work on this page is kept.',
    );
    expect(dialog()?.textContent).toContain('You were signed in as anna@acme.test.');
    expect(dialog()?.textContent).not.toContain('Your session has ended');
    expect(signInLink()).not.toBeNull();
    // The Keycloak session lives on, so another account could not sign in through a link.
    expect(anotherAccountLink()).toBeNull();
    expect(button(/^Sign out$/)?.className).toContain('underline');
    expect(session.prepareSignInAgain).toHaveBeenCalledTimes(1);
    expect(work()?.textContent).toBe('3');
  });

  it('signs out only after saying that unsaved changes are lost', async () => {
    session.reason = { kind: 'company-sign-in', maxAge: 86400 };
    await act(async () => session.setEnded(true));

    await click(button(/^Sign out$/));

    expect(session.signOut).not.toHaveBeenCalled();
    const labelledBy = dialog()?.getAttribute('aria-labelledby') ?? '';
    expect(document.getElementById(labelledBy)?.textContent).toBe('Sign out of FireBIM?');
    expect(dialog()?.textContent).toContain(
      'You can then sign in with another account. Unsaved changes on this page will be lost.',
    );
    expect(document.activeElement?.textContent).toBe('Go back');

    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
    expect(dialog()?.textContent).toContain('Sign in again to continue');
    expect(document.activeElement).toBe(signInLink());

    await click(button(/^Sign out$/));
    await click(button(/^Sign out and lose changes$/));
    expect(session.signOut).toHaveBeenCalledTimes(1);
    expect(work()?.textContent).toBe('3');
  });

  it('leaves the interval out when the API named none', async () => {
    session.reason = { kind: 'company-sign-in', maxAge: null };
    await act(async () => session.setEnded(true));

    expect(dialog()?.textContent).toContain(
      'FireBIM asks for a new sign-in through your company. Sign in again in a new tab;',
    );
  });

  it.each([
    [86400, 'every 24 hours'],
    [3600, 'every hour'],
    [300, 'every 5 minutes'],
    [60, 'every minute'],
    [90, 'every 90 seconds'],
    [1, 'every second'],
  ])('says %i seconds as "%s"', (seconds, text) => {
    expect(every(seconds)).toBe(text);
  });
});

describe('CompanySignInUnconfirmed', () => {
  it('replaces the app when the API refuses again right after a company sign-in', async () => {
    const reload = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, reload } as Location);
    await act(async () => session.block('company-sign-in-unconfirmed'));

    expect(work()).toBeNull();
    const main = document.querySelector('main');
    expect(main?.querySelector('h1')?.textContent).toBe(
      'Your company sign-in could not be confirmed',
    );
    expect(main?.textContent).toContain('Signed in as anna@acme.test');
    expect(main?.textContent).toContain('contact your FireBIM administrator');
    const buttons = [...document.querySelectorAll('main button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Sign out', 'Try again']);

    await click(buttons[1] as HTMLElement);
    expect(reload).toHaveBeenCalled();
    await click(buttons[0] as HTMLElement);
    expect(session.signOut).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });
});

describe('AccountNotLinked', () => {
  it('replaces the app with one page that names the address and offers to sign out', async () => {
    await act(async () => session.block('account-not-linked'));

    expect(work()).toBeNull();
    const main = document.querySelector('main');
    expect(main?.querySelector('h1')?.textContent).toBe(
      'This sign-in is not connected to your FireBIM account',
    );
    expect(main?.textContent).toContain('Signed in as anna@acme.test');
    expect(main?.textContent).toContain('Contact your FireBIM administrator');
    expect(push).not.toHaveBeenCalled();

    const signOut = [...document.querySelectorAll('button')].find(
      (b) => b.textContent === 'Sign out',
    );
    await click(signOut);
    expect(session.signOut).toHaveBeenCalledTimes(1);
  });
});
