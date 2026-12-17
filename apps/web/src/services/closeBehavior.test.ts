import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { localDb } from './db';
import { readClosePreference, saveClosePreference } from './closeBehavior';
import { createBlockRecord } from '../utils/flatTree';

afterEach(async () => {
  vi.restoreAllMocks();
  await localDb.close();
});

describe('desktop close preference', () => {
  it('asks on first use and never silently exits for an invalid preference', async () => {
    expect(await readClosePreference()).toBe('ask');
    await localDb.setKv('desktopCloseBehavior', 'exit');
    expect(await readClosePreference()).toBe('ask');
    vi.spyOn(localDb, 'getKv').mockRejectedValueOnce(new Error('DB unavailable'));
    expect(await readClosePreference()).toBe('ask');
  });

  it('remembers hide or quit across sessions and allows switching back to ask', async () => {
    for (const value of ['hide', 'quit', 'ask'] as const) {
      await saveClosePreference(value);
      await localDb.close();
      expect(await readClosePreference()).toBe(value);
    }
    expect(await localDb.getOutbox()).toHaveLength(0);
  });

  it('waits for pending local journal and outbox writes before exit', async () => {
    const block = createBlockRecord({
      id: 'last', space: 'work', dateKey: '2026-12-17', sortKey: 'a0', content: 'Last edit',
    });
    const write = localDb.applyLocalChanges([block]);
    await localDb.waitForLocalWrites();
    await localDb.close();
    expect((await localDb.getAllBlocks('work'))[0].content).toBe('Last edit');
    expect((await localDb.getOutbox())[0].record.id).toBe('last');
    await write;
  });
});
