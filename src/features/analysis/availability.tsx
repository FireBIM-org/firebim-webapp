/**
 * The IDS analysis pages start and read checks through endpoints the API removed
 * (firebim-api-server #64): POST /async/check-model-with-ids, GET /async/check-result/{id} and
 * GET /ifc-models/{id}/check. Until the pages use an operation the API offers, they don't call
 * them and say why. Tracked in https://github.com/FireBIM-org/firebim-webapp/issues/191.
 */
export const ANALYSIS_AVAILABLE = false;

export function AnalysisUnavailableNotice() {
  return (
    <div role="status" className="rounded-md border border-yellow-200 bg-yellow-50 p-4">
      <p className="text-sm font-medium text-yellow-800">Model analysis is not available</p>
      <p className="mt-1 text-sm text-yellow-700">
        The FireBIM API no longer offers the IDS check these pages use, so analyses can&apos;t be
        started or shown until it does.
      </p>
    </div>
  );
}
