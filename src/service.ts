import { catalogPath, generationEndpoint, modelEndpoint, parseCatalog } from './catalog';
import { defaultImageSize, defaultModel, imageSizeKey, kindOf, modelId, modelKey, pixelSize, providerOf, PROVIDERS, record, resolveRequest, supportsImageSize, summarizeError, toRecipe } from './domain';
import type { Catalog, Entry, Issue, Kind, Preset, ProviderId, Recipe } from './domain';
import { isAssetPath, runGeneration } from './generation';
import { credentials, jsonRequest, PublicIssue } from './host';
import { appendEntry, CATALOG_CACHE_KEY, editState, newId, readState } from './store';

export type Reply<T> = { success: true; data: T; message: string } | { success: false; message: string; issue: Issue; entry?: Entry };
export const success = <T>(data: T, message = '完成'): Reply<T> => ({ success: true, data, message });
const failure = <T>(issue: Issue, entry?: Entry): Reply<T> => ({ success: false, message: issue.message, issue, ...(entry ? { entry } : {}) });

// Paths are user-entered; do not echo a key that was accidentally pasted into one.
const publicUrl = (url: string, key: string) => key ? url.split(key).join('[已隐藏]') : url;

function publicFailure(value: unknown): Issue {
  if (value instanceof PublicIssue) return { message: value.message, ...(value.advice ? { advice: value.advice } : {}), ...(value.requestId ? { requestId: value.requestId } : {}) };
  return summarizeError(value);
}

export async function getSettings() {
  const { settings } = await readState();
  const providers = await Promise.all(PROVIDERS.map(async provider => {
    const state = await credentials(provider);
    const model = defaultModel(settings, 'image', provider);
    return { id: provider.id, title: provider.title, configured: !!state.key, mode: state.mode, default_model: model, default_size: defaultImageSize(settings, provider, model) ?? null, options: provider.options };
  }));
  const selected = providers.find(item => item.id === settings.imageProvider)!;
  return { default_provider: selected.id, default_model: selected.default_model, default_size: selected.default_size, default_video_model: defaultModel(settings, 'video', providerOf('xai')), providers };
}

export async function setDefault(value: unknown) {
  const input = record(value);
  const kind = kindOf(input.kind ?? 'image');
  const provider = providerOf(input.provider ?? (kind === 'video' ? 'xai' : undefined));
  if (kind === 'video' && provider.id !== 'xai') throw new Error('视频生成由 xAI 提供。');
  const model = modelId(input.model);
  return editState((state, prefs) => {
    const settings = { ...state.settings, models: { ...state.settings.models, [modelKey(kind, provider.id)]: model } };
    if (kind === 'image') settings.imageProvider = provider.id;
    prefs.set('settings', settings);
  });
}

export async function setDefaultSize(value: unknown) {
  const input = record(value);
  const provider = providerOf(input.provider);
  const model = modelId(input.model);
  if (!supportsImageSize(provider, model)) throw new Error('当前模型不支持设置默认像素尺寸。');
  const size = typeof input.size === 'string' && input.size.trim() === 'auto' ? null : pixelSize(input.size, provider, model);
  const key = imageSizeKey(provider.id, model);
  const state = await editState((current, prefs) => {
    if ((current.settings.imageSizes[key] ?? null) === size) return;
    const imageSizes = { ...current.settings.imageSizes };
    if (size === null) delete imageSizes[key]; else imageSizes[key] = size;
    prefs.set('settings', { ...current.settings, imageSizes });
  });
  return { state, provider: provider.id, model, size };
}

export async function saveCatalogPath(provider: ProviderId, value: unknown): Promise<void> {
  const path = catalogPath(value);
  await editState((state, prefs) => {
    if ((state.settings.paths[provider] ?? '') === path) return;
    const paths = { ...state.settings.paths };
    if (path) paths[provider] = path; else delete paths[provider];
    prefs.set('settings', { ...state.settings, paths });
    const catalogs = { ...state.catalogs }; delete catalogs[provider]; prefs.set(CATALOG_CACHE_KEY, catalogs);
  });
}

export async function clearCatalog(provider: ProviderId): Promise<void> {
  await editState((state, prefs) => { const cache = { ...state.catalogs }; delete cache[provider]; prefs.set(CATALOG_CACHE_KEY, cache); });
}

export async function fetchModels(providerId: unknown): Promise<Reply<Catalog>> {
  let request: Issue['request'];
  try {
    const state = await readState();
    const provider = providerOf(providerId ?? state.settings.imageProvider);
    const config = await credentials(provider);
    if (!config.key) throw new PublicIssue('请先在图像工坊配置当前服务商的 API Key。');
    const endpoint = modelEndpoint(provider, config.base, state.settings.paths[provider.id]);
    if (!endpoint) throw new PublicIssue('此服务商没有内置的模型目录接口。', '在设置中填写上游提供的同源目录路径，或者直接填入模型 ID。');
    request = { method: 'GET', url: publicUrl(endpoint, config.key) };
    const { models, partial } = parseCatalog(await jsonRequest(endpoint, config.key, undefined, {}, true));
    if (!models.length) throw new PublicIssue('上游目录没有返回可用的模型 ID。', '检查该令牌的模型权限或手动输入。');
    const data = { models, partial, fetchedAt: Date.now() };
    // Do not cache a result if another surface changed its connection or catalog path meanwhile.
    const latest = await credentials(provider);
    if (latest.key === config.key && latest.base === config.base) {
      await editState((current, prefs) => {
        if ((current.settings.paths[provider.id] ?? '') === (state.settings.paths[provider.id] ?? '')) {
          prefs.set(CATALOG_CACHE_KEY, { ...current.catalogs, [provider.id]: data });
        }
      });
    }
    return success(data, `从上游获取 ${models.length} 个模型。`);
  } catch (cause) {
    const issue = { ...publicFailure(cause), ...(request ? { request } : {}) };
    if (cause instanceof Error && /目录路径|接口地址需要|模型目录|模型 ID/.test(cause.message) && !/HTTP/.test(cause.message)) return failure({ ...issue, message: cause.message });
    const status = cause instanceof Error ? /HTTP (401|404|405)\b/.exec(cause.message)?.[1] : undefined;
    if (status === '401') return failure({ ...issue, message: '模型目录拒绝鉴权（HTTP 401）。', advice: '核对令牌是否可访问下方目录地址。若服务商文档另有目录路径，可在设置里指定；不会自动换路径重试。' });
    if (status) return failure({ ...issue, message: `该地址没有返回模型目录（HTTP ${status}）。`, advice: '按上游文档检查目录路径，或继续手动输入模型 ID。' });
    return failure(issue);
  }
}

export async function previewRoutes(kind: Kind, input: unknown) {
  const { settings } = await readState();
  const { provider: id, model, size, aspect_ratio } = resolveRequest(kind, input, settings);
  const provider = providerOf(id);
  const { base, key } = await credentials(provider);
  const catalog = modelEndpoint(provider, base, settings.paths[id]);
  return { provider: id, model, kind, ...(kind === 'image' ? { size: size === 'auto' ? null : size ?? null } : {}), ...(aspect_ratio ? { aspect_ratio } : {}), generation_endpoint: publicUrl(generationEndpoint(provider, base, kind), key), catalog_endpoint: catalog ? publicUrl(catalog, key) : null };
}

export async function previewRequest(kind: Kind, input: unknown) {
  const { settings } = await readState();
  return resolveRequest(kind, input, settings);
}

export async function generate(kind: Kind, input: unknown): Promise<Reply<Entry & { markdown: string; provider: string; model: string; warning?: string }>> {
  let recipe: Recipe;
  let request;
  try { request = await previewRequest(kind, input); recipe = toRecipe(kind, request); }
  catch (cause) { return failure({ message: cause instanceof Error ? cause.message : '无法读取生成配置。' }); }
  const entry: Entry = { ...recipe, id: newId(), createdAt: Date.now(), favorite: false, assets: [] };
  try { entry.assets = await runGeneration(kind, request); }
  catch (cause) {
    entry.error = publicFailure(cause);
    try { await appendEntry(entry); } catch { /* A history failure must not hide the original outcome. */ }
    return failure(entry.error, entry);
  }
  let warning: string | undefined;
  try { await appendEntry(entry); } catch { warning = '文件已保存，但未能写入图库；请先保留结果引用，不必重试生成。'; }
  return success({ ...entry, model: request.model, provider: request.provider, markdown: entry.assets.map(asset => asset.markdown).join('\n\n'), ...(warning ? { warning } : {}) }, '生成完成。');
}

export async function savePreset(name: string, kind: Kind, input: unknown, replaceId = ''): Promise<void> {
  const title = name.trim();
  if (title.length < 1 || title.length > 40) throw new Error('预设名称须为 1–40 字符。');
  const request = await previewRequest(kind, { ...record(input), allow_reference_upload: true });
  const preset: Preset = { ...toRecipe(kind, request), name: title, id: replaceId || newId() };
  await editState((state, prefs) => {
    const previous = state.presets.find(item => item.id === preset.id);
    if (replaceId && !previous) throw new Error('该预设已不存在，请刷新后重试。');
    if (state.presets.some(item => item.id !== preset.id && item.name === title)) throw new Error('已有同名预设。');
    if (!previous && state.presets.length >= 40) throw new Error('最多保存 40 个预设，请先清理旧预设。');
    prefs.set('presets', [preset, ...state.presets.filter(item => item.id !== preset.id)]);
  });
}

export function removePreset(id: string) { return editState((state, prefs) => prefs.set('presets', state.presets.filter(item => item.id !== id))); }
export function toggleFavorite(id: string) { return editState((state, prefs) => prefs.set('entries', state.entries.map(item => item.id === id && item.assets.length ? { ...item, favorite: !item.favorite } : item))); }
export function removeEntry(id: string) { return editState((state, prefs) => prefs.set('entries', state.entries.filter(item => item.id !== id))); }

export async function outputBytes(path: string) {
  if (!isAssetPath(path, getPluginConfigDir())) throw new Error('这不是图像工坊管理的文件。');
  const stat = await Tools.Files.exists(path);
  if (!stat.exists || stat.isDirectory) throw new Error('文件已被移动或删除。');
  if (stat.size > 20 * 1024 * 1024) throw new Error('文件超过 20 MiB，请使用「分享原文件」。');
  return Tools.Files.readBinary(path);
}
