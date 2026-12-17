// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HandOverOutcome } from './sign-in-tab';

import AuthCallback from '../../pages/auth/callback';

/** The callback page in the tab opened by "Sign in again" (src/pages/auth/callback.tsx). */

const handOver = vi.fn(async (_url: string): Promise<HandOverOutcome> => ({ kind: 'signed-in' }));
vi.mock('./sign-in-tab', async (original) => ({
  ...(await original<typeof import('./sign-in-tab')>()),
  handOver: (url: string) => handOver(url),
}));
vi.mock('.', () => ({
  getAuthSession: () => ({ completeSignIn: vi.fn(() => new Promise(() => undefined)) }),
}));
vi.mock('next/router', () => ({
  useRouter: () => ({
    replace: vi.fn(),
    asPath: `${window.location.pathname}${window.location.search}`,
  }),
}));
vi.mock('../../components/Layout', () => ({
  default: ({ children, logoOnly }: { children: React.ReactNode; logoOnly?: boolean }) => (
    <div data-testid="layout" data-logo-only={String(!!logoOnly)}>
      {children}
    </div>
  ),
}));
const logoOnly = () =>
  document.querySelector('[data-testid="layout"]')?.getAttribute('data-logo-only');

let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState(null, '', '/auth/callback?code=c&state=abc%3Btab');
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  handOver.mockClear();
});

async function render() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<AuthCallback />));
}

describe('the callback page in the sign-in tab', () => {
  it('hands the response over, then closes, or says the tab can be closed', async () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);

    await render();

    expect(handOver).toHaveBeenCalledWith(window.location.href);
    expect(close).toHaveBeenCalled();
    expect(document.querySelector('[role="status"]')?.textContent).toBe(
      'You are signed inYou can close this tab and go back to FireBIM in your other tab.',
    );
    // No navigation or sign-in buttons next to "You are signed in": the tab holds no session.
    expect(logoOnly()).toBe('true');
  });

  it('shows only the logo in the header while it hands the response over', async () => {
    handOver.mockReturnValueOnce(new Promise(() => undefined));

    await render();

    expect(document.body.textContent).toContain('Signing in...');
    expect(logoOnly()).toBe('true');
  });

  it('keeps the full header for an ordinary sign-in callback', async () => {
    window.history.replaceState(null, '', '/auth/callback?code=c&state=abc');

    await render();

    expect(handOver).not.toHaveBeenCalled();
    expect(logoOnly()).toBe('false');
  });

  it('says the sign-in did not complete when the other page reports a failure', async () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    handOver.mockResolvedValueOnce({
      kind: 'failed',
      error: Object.assign(new Error('access_denied'), { error: 'access_denied' }),
    });

    await render();

    expect(close).not.toHaveBeenCalled();
    expect(document.querySelector('[role="status"]')).toBeNull();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'The sign-in did not complete.The sign-in was cancelled or refused.Close this tab, go back to FireBIM in your other tab and choose “Sign in again” there.',
    );
  });

  it('stays neutral when the other page took the response but reported nothing', async () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    handOver.mockResolvedValueOnce({ kind: 'no-result' });

    await render();

    expect(close).not.toHaveBeenCalled();
    expect(document.querySelector('[role="status"]')?.textContent).toBe(
      'Go back to FireBIM in your other tab; you can close this one.',
    );
    expect(document.body.textContent).not.toContain('You are signed in');
  });

  it('becomes the app when the page that asked for the sign-in is gone', async () => {
    handOver.mockResolvedValueOnce({ kind: 'gone' });
    const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => undefined);

    await render();

    expect(replace).toHaveBeenCalledWith('/dashboard');
  });
});
