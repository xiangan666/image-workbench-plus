import { freshSettings, isModelId, modelKey, pixelSize, PROVIDERS, record } from './domain';
import { catalogPath } from './catalog';
import type { Catalog, Entry, Preset, ProviderId, Settings } from './domain';
import type { Storage } from '../types/v201/storage';

// Older caches cannot distinguish directly configured from inherited connections.
export const CATALOG_CACHE_KEY = 'local_catalogs';

export type Snapshot = { settings: Settings; presets: Preset[]; entries: Entry[]; catalogs: Partial<Record<ProviderId, Catalog>> };

function snapshot(prefs: Pick<Storage.Preferences, 'get'>): Snapshot {
  const data = record(prefs.get('settings'));
  const validProviders = PROVIDERS.map(provider => provider.id);
  const settings = freshSettings();
  if (validProviders.some(id => data.imageProvider === id)) settings.imageProvider = data.imageProvider as ProviderId;
  for (const provider of validProviders) {
    for (const kind of ['image', 'video'] as const) {
      const key = modelKey(kind, provider);
      const id = record(data.models)[key];
      if (isModelId(id)) settings.models[key] = id;
    }
    try {
      const path = catalogPath(record(data.paths)[provider]);
      if (path) settings.paths[provider] = path;
    } catch { /* Ignore a stale invalid path until the user resaves it. */ }
  }
  for (const [key, rawSize] of Object.entries(record(data.imageSizes))) {
    const split = key.indexOf(':');
    if (split < 0) continue;
    const provider = PROVIDERS.find(item => item.id === key.slice(0, split));
    const model = key.slice(split + 1);
    if (!provider || !isModelId(model)) continue;
    try { settings.imageSizes[key] = pixelSize(rawSize, provider, model); }
    catch { /* Ignore invalid legacy or manually edited data. */ }
  }
  const presets = prefs.get<Preset[]>('presets');
  const entries = prefs.get<Entry[]>('entries');
  const catalogs = prefs.get<Snapshot['catalogs']>(CATALOG_CACHE_KEY);
  return { settings, presets: Array.isArray(presets) ? presets : [], entries: Array.isArray(entries) ? entries : [], catalogs: catalogs && typeof catalogs === 'object' ? catalogs : {} };
}

async function withStore<T>(run: (store: Storage.DataStore) => Promise<T>): Promise<T> {
  const directory = ToolPkg.getLocalDataDir();
  if (typeof directory !== 'string' || !directory.trim()) throw new Error('插件本机数据目录不可用。');
  const path = `${directory.replace(/[/\\]+$/, '')}/studio.preferences.json`;
  const store = await Tools.Storage.dataStore.open({ path });
  try { return await run(store); } finally { await store.close(); }
}

export function readState(): Promise<Snapshot> { return withStore(async store => snapshot(await store.data())); }

// The callback never performs IO; only local transaction conflicts may be retried.
export async function editState(edit: (state: Snapshot, prefs: Storage.MutablePreferences) => void): Promise<Snapshot> {
  return withStore(async store => {
    for (let attempt = 0; ; attempt++) {
      try { return snapshot(await store.edit(prefs => edit(snapshot(prefs), prefs))); }
      catch (cause) {
        if (attempt >= 2 || !/conflict|expected.version|precondition|concurrent/i.test(String(cause))) throw cause;
        await Tools.System.sleep(25 * (attempt + 1));
      }
    }
  });
}

export const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
export const HISTORY_LIMIT = 120;

export function appendEntry(entry: Entry): Promise<Snapshot> {
  return editState((state, prefs) => {
    const next = [entry, ...state.entries.filter(old => old.id !== entry.id)];
    const favorites = next.filter(item => item.favorite);
    const others = next.filter(item => !item.favorite);
    prefs.set('entries', [...favorites, ...others.slice(0, Math.max(0, HISTORY_LIMIT - favorites.length))].sort((a, b) => b.createdAt - a.createdAt));
  });
}
