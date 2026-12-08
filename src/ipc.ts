import { kindOf, providerOf, record } from './domain';
import type { Catalog, Entry, Kind, Provider, ProviderId } from './domain';
import { isAssetPath } from './generation';
import { clearCredentials, clearImageHostCredential, credentials, saveCredentials } from './host';
import type { ConnectionMode } from './host';
import { clearCatalog, fetchModels, generate, outputBytes, removeEntry, removePreset, saveCatalogPath, savePreset, setDefault, setDefaultSize, toggleFavorite } from './service';
import type { Reply } from './service';
import { readState } from './store';
import type { Snapshot } from './store';

export type ViewState = Snapshot & { assetRoot: string };
// Private to the ToolPkg's settings page. Never include this view in chatbot replies or other snapshots.
export type ConnectionView = { mode: ConnectionMode; key: string; base: string; localBase: string; beeimg: string };
export type StudioIpc = {
  state: [null, ViewState];
  connection: [{ provider: ProviderId }, ConnectionView];
  save_connection: [{ provider: ProviderId; key: string; base: string; beeimg: string }, ConnectionView];
  clear_connection: [{ provider: ProviderId }, ConnectionView];
  clear_image_host: [null, null];
  save_catalog_path: [{ provider: ProviderId; path: string }, null];
  fetch_models: [{ provider: ProviderId }, Reply<Catalog>];
  set_default: [{ kind: Kind; provider: ProviderId; model: string }, ViewState];
  set_default_size: [{ provider: ProviderId; model: string; size: string }, ViewState];
  generate: [{ kind: Kind; params: Record<string, unknown> }, Reply<Entry & { markdown: string; provider: string; model: string; warning?: string }>];
  save_preset: [{ name: string; kind: Kind; params: Record<string, unknown>; replaceId: string }, null];
  remove_preset: [{ id: string }, null];
  toggle_favorite: [{ id: string }, ViewState];
  remove_entry: [{ id: string }, ViewState];
  read_asset: [{ path: string }, { contentBase64: string }];
  open_asset: [{ path: string }, null];
  share_asset: [{ path: string }, null];
};
export type StudioCommand = keyof StudioIpc;
const view = (state: Snapshot): ViewState => ({ ...state, assetRoot: getPluginConfigDir() });
const required = (value: unknown) => { if (typeof value !== 'string') throw new Error('请求参数有误。'); return value; };
const forSettings = (provider: Provider): Promise<ConnectionView> => credentials(provider);

/** The native screen uses its owner's main runtime for authenticated persistent storage. */
export async function handleStudioMessage(value: unknown): Promise<unknown> {
  const message = record(value), p = record(message.params);
  switch (message.command) {
    case 'state': return view(await readState());
    case 'connection': return forSettings(providerOf(p.provider));
    case 'save_connection': {
      const provider = providerOf(p.provider);
      if (await saveCredentials(provider, p.key, p.base, p.beeimg)) await clearCatalog(provider.id);
      return forSettings(provider);
    }
    case 'clear_connection': {
      const provider = providerOf(p.provider);
      await clearCredentials(provider); await clearCatalog(provider.id); return forSettings(provider);
    }
    case 'clear_image_host': await clearImageHostCredential(); return null;
    case 'save_catalog_path': await saveCatalogPath(providerOf(p.provider).id, p.path); return null;
    case 'fetch_models': return fetchModels(p.provider);
    case 'set_default': return view(await setDefault(p));
    case 'set_default_size': return view((await setDefaultSize(p)).state);
    case 'generate': return generate(kindOf(p.kind), p.params);
    case 'save_preset': await savePreset(required(p.name), kindOf(p.kind), p.params, required(p.replaceId)); return null;
    case 'remove_preset': await removePreset(required(p.id)); return null;
    case 'toggle_favorite': return view(await toggleFavorite(required(p.id)));
    case 'remove_entry': return view(await removeEntry(required(p.id)));
    case 'read_asset': return { contentBase64: (await outputBytes(required(p.path))).contentBase64 };
    case 'open_asset': case 'share_asset': {
      const path = required(p.path);
      if (!isAssetPath(path, getPluginConfigDir())) throw new Error('这不是图像工坊管理的文件。');
      const result = message.command === 'open_asset' ? await Tools.Files.open(path) : await Tools.Files.share(path, '图像工坊');
      if (!result.successful) throw new Error('文件不可用，请确认它仍存在。');
      return null;
    }
    default: throw new Error('不支持的图像工坊操作。');
  }
}
