import { afterEach, describe, expect, it, vi } from 'vitest';

import apiClient from '../utils/api-client';
import { getAdminUsersByUserId, patchAdminUsersByUserId } from './generated/admin/admin';

describe('generated calls', () => {
  afterEach(() => vi.restoreAllMocks());

  it('go through the shared axios instance, with path parameters encoded', async () => {
    const request = vi
      .spyOn(apiClient.http, 'request')
      .mockResolvedValue({ data: { id: 'a/b' } } as never);

    await expect(getAdminUsersByUserId('a/b')).resolves.toEqual({ id: 'a/b' });
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: '/admin/users/a%2Fb', method: 'GET' }),
    );

    await patchAdminUsersByUserId('a/b', { is_active: false }, { skipAuthRedirect: true });
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        url: '/admin/users/a%2Fb',
        method: 'PATCH',
        data: { is_active: false },
        skipAuthRedirect: true,
      }),
    );
  });
});
