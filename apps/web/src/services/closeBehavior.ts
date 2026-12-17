import { localDb } from './db';

export type CloseAction = 'hide' | 'quit';
export type ClosePreference = 'ask' | CloseAction;
const KEY = 'desktopCloseBehavior';

export async function readClosePreference(): Promise<ClosePreference> {
  const saved = await localDb.getKv<unknown>(KEY).catch(() => undefined);
  return saved === 'hide' || saved === 'quit' ? saved : 'ask';
}

export function saveClosePreference(value: ClosePreference) {
  return localDb.setKv(KEY, value);
}
