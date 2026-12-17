/**
 * The sign-in after a session ended runs in another tab, opened by a plain link (a link the user
 * clicks is never blocked, unlike a window opened by script). The page whose session ended
 * prepares the authorization request ahead (AuthSession.prepareSignInAgain), so the link has a
 * real address. Keycloak returns the new tab to the redirect URI; its callback page hands the
 * response URL, and nothing else, back over a BroadcastChannel named after the request's state,
 * and the page that prepared the request completes the sign-in with its own state, PKCE verifier
 * and DPoP key. A BroadcastChannel reaches only pages of the app's own origin, whether or not the
 * tab knows its opener (a middle click or "open in new tab" leaves none).
 */

/** Marks the request in its `state` parameter (oidc-client-ts `url_state`): `<id>;tab`. */
export const SIGN_IN_TAB_URL_STATE = 'tab';

/** How long the callback page waits for the page that prepared the request to answer. */
export const HAND_OVER_TIMEOUT_MS = 2000;

type Message = { type: 'response'; url: string } | { type: 'received' };

const channelName = (stateId: string) => `firebim.sign-in-tab.${stateId}`;

/** `url` may be relative (the router's path on the server). */
function stateParts(url: string): string[] {
  try {
    return (new URL(url, 'https://app.invalid').searchParams.get('state') ?? '').split(';');
  } catch {
    return [];
  }
}

/** Whether a response on the redirect URI answers a sign-in prepared for another tab. */
export function isSignInTabResponse(url: string): boolean {
  return stateParts(url).slice(1).includes(SIGN_IN_TAB_URL_STATE);
}

/**
 * The prepared page's side: answers a response for the request `stateId` (and no other) and
 * passes its URL on. Returns the function that stops listening.
 */
export function listenForSignIn(stateId: string, onResponse: (url: string) => void): () => void {
  const channel = new BroadcastChannel(channelName(stateId));
  channel.onmessage = (event: MessageEvent<Partial<Message>>) => {
    const message = event.data;
    if (message?.type !== 'response' || typeof message.url !== 'string') return;
    if (stateParts(message.url)[0] !== stateId) return;
    channel.postMessage({ type: 'received' } satisfies Message);
    onResponse(message.url);
  };
  return () => channel.close();
}

/**
 * The callback page's side, in the new tab: offers the response to the page that prepared the
 * request. Resolves to whether that page took it; false when it is gone (closed, or reloaded so
 * that its request is lost) or the request is unknown.
 */
export function handOver(url: string, timeoutMs = HAND_OVER_TIMEOUT_MS): Promise<boolean> {
  const [stateId] = stateParts(url);
  if (!stateId) return Promise.resolve(false);
  return new Promise((resolve) => {
    const channel = new BroadcastChannel(channelName(stateId));
    const finish = (received: boolean) => {
      clearTimeout(timer);
      channel.close();
      resolve(received);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    channel.onmessage = (event: MessageEvent<Partial<Message>>) => {
      if (event.data?.type === 'received') finish(true);
    };
    channel.postMessage({ type: 'response', url } satisfies Message);
  });
}
