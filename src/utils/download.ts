import { toast } from 'react-toastify';

/** Saves a downloaded file in the browser under `filename`. */
export function saveBlob(blob: Blob, filename: string, mimeType: string): void {
  const url = window.URL.createObjectURL(new Blob([blob], { type: mimeType }));
  const a = document.createElement('a');
  a.style.display = 'none';
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  window.URL.revokeObjectURL(url);
  document.body.removeChild(a);
}

/**
 * Fetches a file and saves it, with the "Download started" / failure toasts the detail pages
 * show. Resolves to whether the file was saved.
 */
export async function downloadFile(
  fetchFile: () => Promise<Blob>,
  filename: string,
  mimeType: string,
  failureMessage: string,
): Promise<boolean> {
  try {
    saveBlob(await fetchFile(), filename, mimeType);
    toast.success('Download started');
    return true;
  } catch (error) {
    console.error('Download error:', error);
    toast.error(failureMessage);
    return false;
  }
}
