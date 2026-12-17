// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AuthCallback from '../../pages/auth/callback';

/** The callback page in the tab opened by "Sign in again" (src/pages/auth/callback.tsx). */

const handOver = vi.fn(async (_url: string) => true);
vi.mock('./sign-in-tab', async (original) => ({
  ...(await original<typeof import('./sign-in-tab')>()),
  handOver: (url: string) => handOver(url),
}));
vi.mock('.', () => ({ getAuthSession: () => ({ completeSignIn: vi.fn() }) }));
vi.mock('next/router', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('../../components/Layout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState(null, '', '/auth/callback?code=c&state=abc%3Btab');
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.restoreAllMocks();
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
  });

  it('becomes the app when the page that asked for the sign-in is gone', async () => {
    handOver.mockResolvedValueOnce(false);
    const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => undefined);

    await render();

    expect(replace).toHaveBeenCalledWith('/dashboard');
  });
});
