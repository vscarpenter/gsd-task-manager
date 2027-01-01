import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SYNC_CONFIG } from '@/lib/constants/sync';
import { fetchBoundedEncryptedTasks, fetchEncryptedTaskIndex } from '@/lib/sync/e2ee/vault-api';
import type { EncryptedTaskWireRecord } from '@/lib/sync/e2ee';

const { getListMock } = vi.hoisted(() => ({
  getListMock: vi.fn(),
}));

vi.mock('@/lib/sync/pocketbase-client', () => ({
  forgetRefusedToken: vi.fn(),
  getPocketBase: () => ({
    authStore: {
      token: 'token',
      record: { id: 'owner_1' },
      save: vi.fn(),
    },
    collection: (name: string) => {
      expect(name).toBe('encrypted_tasks');
      return { getList: getListMock };
    },
    send: vi.fn(),
  }),
}));

function encryptedTask(overrides: Partial<EncryptedTaskWireRecord>): EncryptedTaskWireRecord {
  return {
    id: 'rec_1',
    owner: 'owner_1',
    task_id: 'task_1',
    client_updated_at: '2026-12-31T10:00:00.000Z',
    device_id: 'device_1',
    enc_version: 1,
    key_version: 1,
    ciphertext: 'ciphertext',
    ...overrides,
  };
}

describe('encrypted task vault API helpers', () => {
  beforeEach(() => {
    getListMock.mockReset();
  });

  it('fails the encrypted task index closed when remote rows duplicate a task id', async () => {
    getListMock.mockResolvedValueOnce({
      page: 1,
      perPage: SYNC_CONFIG.REMOTE_TASK_PAGE_SIZE,
      totalPages: 1,
      totalItems: 2,
      items: [
        encryptedTask({ id: 'rec_a', task_id: 'task_dup' }),
        encryptedTask({ id: 'rec_b', task_id: 'task_dup', client_updated_at: '2026-12-31T10:01:00.000Z' }),
      ],
    });

    const result = await fetchEncryptedTaskIndex('owner_1');

    expect(result.fetchSucceeded).toBe(false);
    expect(result.index.size).toBe(0);
  });

  it('rejects encrypted task pagination when the collection changes between pages', async () => {
    getListMock
      .mockResolvedValueOnce({
        page: 1,
        perPage: SYNC_CONFIG.REMOTE_TASK_PAGE_SIZE,
        totalPages: 2,
        totalItems: 2,
        items: [encryptedTask({ id: 'rec_a', task_id: 'task_a' })],
      })
      .mockResolvedValueOnce({
        page: 2,
        perPage: SYNC_CONFIG.REMOTE_TASK_PAGE_SIZE,
        totalPages: 2,
        totalItems: 3,
        items: [encryptedTask({ id: 'rec_b', task_id: 'task_b' })],
      });

    await expect(
      fetchBoundedEncryptedTasks({ filter: 'owner = "owner_1"', sort: 'task_id,id' }),
    ).rejects.toThrow('Encrypted task collection changed during pagination');
  });
});
