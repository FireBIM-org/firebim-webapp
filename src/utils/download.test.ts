// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('react-toastify', () => ({ toast }));

import { downloadFile } from './download';

describe('downloadFile', () => {
  afterEach(() => vi.restoreAllMocks());

  it('saves the fetched file under its name', async () => {
    window.URL.createObjectURL = vi.fn(() => 'blob:x');
    window.URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      expect(this.download).toBe('model.ifc');
      expect(this.href).toBe('blob:x');
    });

    const saved = await downloadFile(
      async () => new Blob(['ISO-10303-21;']),
      'model.ifc',
      'application/ifc',
      'failed',
    );

    expect(saved).toBe(true);
    expect(click).toHaveBeenCalledOnce();
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith('blob:x');
    expect(document.querySelectorAll('a')).toHaveLength(0);
    expect(toast.success).toHaveBeenCalledWith('Download started');
  });

  it('shows the failure message when the file cannot be fetched', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const saved = await downloadFile(
      () => Promise.reject(new Error('502')),
      'a.ids',
      'application/xml',
      'Failed to download IDS file. Please try again.',
    );

    expect(saved).toBe(false);
    expect(toast.error).toHaveBeenCalledWith('Failed to download IDS file. Please try again.');
  });
});
