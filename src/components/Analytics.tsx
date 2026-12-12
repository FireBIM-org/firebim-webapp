import { useSyncExternalStore } from 'react';

const UMAMI_ANALYTICS_WEBSITE_ID = process.env.NEXT_PUBLIC_UMAMI_ANALYTICS_WEBSITE_ID;

// The Docker build bakes in `_NEXT_PUBLIC_<NAME>_` placeholders, and the entrypoint only replaces
// those whose variable is set in the container. An unset variable leaves the placeholder.
const BUILD_PLACEHOLDER = /^_NEXT_PUBLIC_[A-Z0-9_]+_$/;

/**
 * Analytics is not configured when the ID is empty, starts with 'change-me-ignore-local', or is
 * still the Docker build placeholder.
 */
export function isAnalyticsConfigured(websiteId: string | undefined): websiteId is string {
  const id = websiteId?.trim();
  return (
    !!id && !id.toLowerCase().startsWith('change-me-ignore-local') && !BUILD_PLACEHOLDER.test(id)
  );
}

const subscribe = () => () => {};

export default function Analytics() {
  // Pages are prerendered at build time, when the Docker image still holds a placeholder ID
  // that is only substituted at container start. Decide in the browser, after hydration,
  // so an empty runtime ID really renders nothing. This only works when the component is
  // rendered in the page body: next/head never renders component children in the browser.
  // React hoists the async script into <head> and loads it once.
  const isClient = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );

  if (!isClient || !isAnalyticsConfigured(UMAMI_ANALYTICS_WEBSITE_ID)) {
    return null;
  }

  return (
    <>
      <script
        async
        src="https://cloud.umami.is/script.js"
        data-website-id={UMAMI_ANALYTICS_WEBSITE_ID}
      ></script>
    </>
  );
}
