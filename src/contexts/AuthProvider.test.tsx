// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { User } from 'oidc-client-ts';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  notLinked = false;
  private endedListeners = new Set<(ended: boolean) => void>();
  private notLinkedListeners = new Set<() => void>();
  signInInPopup = vi.fn(async (): Promise<void> => undefined);
  signIn = vi.fn(async () => undefined);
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
  isAccountNotLinked = () => this.notLinked;
  onAccountNotLinked(listener: () => void) {
    this.notLinkedListeners.add(listener);
    return () => void this.notLinkedListeners.delete(listener);
  }
  setNotLinked() {
    this.notLinked = true;
    for (const listener of this.notLinkedListeners) listener();
  }
}

let session: FakeSession;
const push = vi.fn();

vi.mock('../lib/auth', () => ({
  getAuthSession: () => session,
  currentPath: () => '/rulebuilder?x=1',
}));
vi.mock('next/router', () => ({ useRouter: () => ({ push, asPath: '/rulebuilder?x=1' }) }));
vi.mock('../utils/api-client', () => ({
  default: { getCurrentUser: () => new Promise(() => undefined) },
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

  it('is labelled, takes the focus and is not dismissed by Escape', async () => {
    await act(async () => session.setEnded(true));

    const labelledBy = dialog()?.getAttribute('aria-labelledby') ?? '';
    expect(document.getElementById(labelledBy)?.textContent).toBe('Your session has ended');
    expect(document.activeElement?.textContent).toBe('Sign in again');
    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
    expect(dialog()).not.toBeNull();
  });

  it('signs in in a popup from the click and goes away with the page as it was', async () => {
    await act(async () => session.setEnded(true));
    session.signInInPopup.mockImplementation(async () => session.setEnded(false));

    await click(button(/^Sign in again$/));

    expect(session.signInInPopup).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    expect(work()?.textContent).toBe('3');
    await click(work());
    expect(work()?.textContent).toBe('4');
  });

  it('says so when the popup is blocked, and lets the user try again', async () => {
    await act(async () => session.setEnded(true));
    session.signInInPopup.mockRejectedValueOnce(
      new Error('Attempted to navigate on a disposed window'),
    );

    await click(button(/^Sign in again$/));

    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toMatch(/could not open/);
    expect(button(/^Sign in again$/)?.disabled).toBe(false);
    await click(button(/^Sign in again$/));
    expect(session.signInInPopup).toHaveBeenCalledTimes(2);
  });

  it('says so when the popup was closed', async () => {
    await act(async () => session.setEnded(true));
    session.signInInPopup.mockRejectedValueOnce(new Error('Popup closed by user'));

    await click(button(/^Sign in again$/));

    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toMatch(/was closed/);
    expect(button(/in this tab/)).toBeDefined();
  });

  it('offers signing in in this tab only as a quiet link', async () => {
    await act(async () => session.setEnded(true));

    const buttons = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Sign in again', 'Sign in in this tab']);
    expect(button(/in this tab/)?.className).toContain('underline');
    expect(button(/in this tab/)?.className).not.toContain('bg-');
  });

  it('asks before signing in in this tab, and Go back returns to the first step', async () => {
    await act(async () => session.setEnded(true));

    await click(button(/^Sign in in this tab$/));

    expect(session.signIn).not.toHaveBeenCalled();
    const labelledBy = dialog()?.getAttribute('aria-labelledby') ?? '';
    expect(document.getElementById(labelledBy)?.textContent).toBe('Sign in in this tab?');
    expect(dialog()?.textContent).toContain('Unsaved changes on this page will be lost.');
    expect(document.activeElement?.textContent).toBe('Go back');

    await click(button(/^Go back$/));

    expect(dialog()?.textContent).toContain('Your session has ended');
    expect(document.activeElement?.textContent).toBe('Sign in again');
    expect(work()?.textContent).toBe('3');
  });

  it('goes back from the confirmation on Escape', async () => {
    await act(async () => session.setEnded(true));
    await click(button(/^Sign in in this tab$/));

    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });

    expect(dialog()?.textContent).toContain('Your session has ended');
    expect(session.signIn).not.toHaveBeenCalled();
  });

  it('signs in in this tab, back to the same page, once confirmed', async () => {
    await act(async () => session.setEnded(true));
    await click(button(/^Sign in in this tab$/));

    await click(button(/^Discard changes and sign in$/));

    expect(session.signIn).toHaveBeenCalledWith('login', '/rulebuilder?x=1');
  });

  it('tells the user when someone else signed in and the app is loading for them', async () => {
    await act(async () => session.setEnded(true));

    await click(button(/^Sign in again$/));

    expect(dialog()?.textContent).toContain('You signed in as a different user.');
    expect(button(/^Sign in again$/)).toBeUndefined();
  });
});

describe('AccountNotLinked', () => {
  it('replaces the app with one page that names the address and offers to sign out', async () => {
    await act(async () => session.setNotLinked());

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
