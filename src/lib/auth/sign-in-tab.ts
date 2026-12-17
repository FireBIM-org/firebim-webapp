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
/** How long it then waits for the sign-in's result (the code exchange) before a neutral text. */
export const SIGN_IN_RESULT_TIMEOUT_MS = 30_000;

/** How a sign-in through the tab ended, as the page that prepared it reports it. */
export type SignInResult = { ok: true } | { ok: false; error?: string; message: string };

type Message =
  | { type: 'response'; url: string }
  | { type: 'received' }
  | ({ type: 'result' } & SignInResult);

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
 * The prepared page's side: answers a response for the request `stateId` (and no other) at once,
 * passes its URL on, and reports how the sign-in ended when `onResponse` calls `reply`. Returns
 * the function that stops listening.
 */
export function listenForSignIn(
  stateId: string,
  onResponse: (url: string, reply: (result: SignInResult) => void) => void,
): () => void {
  const channel = new BroadcastChannel(channelName(stateId));
  channel.onmessage = (event: MessageEvent<Partial<Message>>) => {
    const message = event.data;
    if (message?.type !== 'response' || typeof message.url !== 'string') return;
    if (stateParts(message.url)[0] !== stateId) return;
    channel.postMessage({ type: 'received' } satisfies Message);
    onResponse(message.url, (result) =>
      channel.postMessage({ type: 'result', ...result } satisfies Message),
    );
  };
  return () => channel.close();
}

/**
 * What the callback page in the new tab learns:
 * - `gone`: nobody took the response within HAND_OVER_TIMEOUT_MS (the page that prepared the
 *   request was closed, or reloaded so that its request is lost, or the request is unknown);
 * - `signed-in` or `failed`: that page's report on the sign-in (an error from the authorization
 *   server, or a failed code exchange, with `error` its OAuth code if any);
 * - `no-result`: the page took the response but reported nothing within the result timeout.
 */
export type HandOverOutcome =
  | { kind: 'gone' }
  | { kind: 'signed-in' }
  | { kind: 'failed'; error: Error & { error?: string } }
  | { kind: 'no-result' };

/** The callback page's side, in the new tab: offers the response to the page that prepared it. */
export function handOver(
  url: string,
  { ackTimeoutMs = HAND_OVER_TIMEOUT_MS, resultTimeoutMs = SIGN_IN_RESULT_TIMEOUT_MS } = {},
): Promise<HandOverOutcome> {
  const [stateId] = stateParts(url);
  if (!stateId) return Promise.resolve({ kind: 'gone' });
  return new Promise((resolve) => {
    const channel = new BroadcastChannel(channelName(stateId));
    const finish = (outcome: HandOverOutcome) => {
      clearTimeout(timer);
      channel.close();
      resolve(outcome);
    };
    let timer = setTimeout(() => finish({ kind: 'gone' }), ackTimeoutMs);
    channel.onmessage = (event: MessageEvent<Partial<Message>>) => {
      const message = event.data;
      if (message?.type === 'received') {
        clearTimeout(timer);
        timer = setTimeout(() => finish({ kind: 'no-result' }), resultTimeoutMs);
      } else if (message?.type === 'result') {
        if (message.ok) {
          finish({ kind: 'signed-in' });
        } else {
          const failure = message as { error?: unknown; message?: unknown };
          const error = Object.assign(new Error(String(failure.message ?? '')), {
            error: typeof failure.error === 'string' ? failure.error : undefined,
          });
          finish({ kind: 'failed', error });
        }
      }
    };
    channel.postMessage({ type: 'response', url } satisfies Message);
  });
}
