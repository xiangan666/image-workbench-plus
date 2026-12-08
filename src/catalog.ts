import { isModelId, record } from './domain';
import type { Kind, Model, Provider, ProviderId } from './domain';

// A custom catalog path never changes the origin that receives the provider credential.
export function catalogPath(value: unknown): string {
  const path = typeof value === 'string' ? value.trim() : '';
  if (path && (!/^\/[a-z0-9._~/-]{1,180}$/i.test(path) || /\/\/|(?:^|\/)\.{1,2}(?:\/|$)/.test(path))) {
    throw new Error('模型目录路径须以 / 开头，不可包含域名、查询参数或上级目录。');
  }
  return path;
}

export function parseEndpoint(value: string): { origin: string; path: string } {
  const text = value.trim().replace(/\/+$/, '');
  const match = /^https:\/\/([a-z0-9.-]+|\[[a-f0-9:]+\])(?::([1-9]\d{0,4}))?(\/[a-z0-9._~/-]*)?$/i.exec(text);
  if (!match || Number(match[2]) > 65535 || (match[3] && /\/\/|(?:^|\/)\.{1,2}(?:\/|$)/.test(match[3]))) {
    throw new Error('接口地址需要有效的 HTTPS 地址，不含账户、查询参数或片段。');
  }
  const [, host, port, path = ''] = match;
  return { origin: `https://${host.toLowerCase()}${port && port !== '443' ? `:${port}` : ''}`, path };
}

const OPENAI_OPERATION = /\/(?:chat\/completions|images\/(?:generations|edits|variations)|models|responses|embeddings|completions)$/i;

function openAiMount(path: string): { prefix: string; version: string } {
  let prefix = path.replace(OPENAI_OPERATION, '');
  const version = /\/v\d{1,3}$/i.exec(prefix)?.[0] ?? '/v1';
  // Repair adjacent duplicate version segments without changing explicit path casing.
  while (prefix.toLowerCase().endsWith(version.toLowerCase())) prefix = prefix.slice(0, -version.length);
  return { prefix, version };
}

/** Complete only user-entered addresses. Final network URLs must already be HTTPS. */
export function normalizeConnectionBase(provider: Provider, value: string): string {
  const text = value.trim();
  if (!text) return '';
  const explicit = /^https:\/\//i.test(text);
  const { origin, path } = parseEndpoint(explicit ? text : `https://${text}`);
  const host = origin.slice('https://'.length);
  if (!explicit && !host.includes('.') && !/^localhost(?::\d+)?$/.test(host) && !host.startsWith('[')) {
    throw new Error('接口地址需要完整域名；内部单段主机名请写成 https://主机名。');
  }
  if (provider.id !== 'openai') return origin + path;
  const { prefix, version } = openAiMount(path);
  return origin + prefix + version;
}

type EndpointBase = { origin: string; prefix: string; version?: string };

function endpointBase(provider: Provider, value: string): EndpointBase {
  const { origin, path } = parseEndpoint(value);
  if (provider.id === 'openai') return { origin, ...openAiMount(path) };
  const suffix = provider.id === 'qwen'
    ? /\/(?:api\/v1(?:\/services\/aigc\/text2image\/image-synthesis)?|compatible-mode\/v1(?:\/(?:chat\/completions|models))?)$/i
    : provider.id === 'zhipu'
      ? /\/api\/paas\/v4(?:\/(?:images\/generations|chat\/completions|models))?$/i
      : /\/(?:v1)(?:\/(?:images\/generations|chat\/completions|videos\/generations|image_generation|draw\/nano-banana|responses|models))?$/i;
  return { origin, prefix: path.replace(suffix, '') };
}

function routeUrl(base: EndpointBase, path: string): string {
  return base.origin + base.prefix + (base.version && path.startsWith('/v1/') ? base.version + path.slice(3) : path);
}

export function modelEndpoint(provider: Provider, base: string, override = ''): string | null {
  const mount = endpointBase(provider, base);
  const path = catalogPath(override);
  if (path) return mount.origin + path;
  if (provider.id === 'openai' || provider.id === 'xai') return routeUrl(mount, '/v1/models');
  if (provider.id === 'qwen') return routeUrl(mount, '/compatible-mode/v1/models');
  return null;
}

export function operationEndpoint(provider: Provider, base: string, path: string): string {
  return routeUrl(endpointBase(provider, base), path);
}

const IMAGE_GENERATION: Record<ProviderId, string> = {
  openai: '/v1/images/generations',
  qwen: '/api/v1/services/aigc/text2image/image-synthesis',
  zhipu: '/api/paas/v4/images/generations',
  xai: '/v1/images/generations',
  minimax: '/v1/image_generation',
  nanobanana: '/v1/draw/nano-banana',
};

export function generationEndpoint(provider: Provider, base: string, kind: Kind): string {
  if (kind === 'video' && provider.id !== 'xai') throw new Error('视频生成由 xAI 提供。');
  return operationEndpoint(provider, base, kind === 'video' ? '/v1/videos/generations' : IMAGE_GENERATION[provider.id]);
}

function flags(data: Record<string, unknown>, id: string): { image: boolean; video: boolean } {
  const capabilities = record(data.capabilities);
  const modalities = [data.output_modalities, record(data.architecture).output_modalities, data.supported_generation_methods, data.type].flatMap(item => Array.isArray(item) ? item : [item]);
  const image = capabilities.image_generation === true || capabilities.text_to_image === true || modalities.some(s => typeof s === 'string' && /^(image|text-to-image|image_generation|generateImages)$/i.test(s))
    || /gpt-image|dall[-_.]?e|(?:^|[\/._-])(?:image[-_.]?(?:gen|generation|01)|imagen|stable[-_.]?diffusion|flux|ideogram|wanx|cogview|seedream|nano[-_.]?banana|glm[-_.]?image|qwen[-_.]?image|recraft|grok[-_.]?2[-_.]?image)(?:$|[\/._-])|(?:^|[\/._-])image$/i.test(id);
  const video = capabilities.video_generation === true || modalities.some(s => typeof s === 'string' && /^(video|generateVideos|video_generation)$/i.test(s)) || /sora|veo[-_.]?\d|kling|vidu|imagine[-_.]?video|(?:^|[\/._-])video(?:$|[\/._-])/i.test(id);
  return { image, video };
}

/** Supports several catalog wrappers without trusting their display labels or next URLs. */
export function parseCatalog(value: unknown, cap = 1200): { models: Model[]; partial: boolean } {
  const root = record(value);
  const list = [value, root.data, root.models, record(root.data).data, record(root.data).models].find(Array.isArray);
  if (!list) throw new Error('上游没有返回可识别的模型目录。可以继续手动填写 API ID。');
  const models = new Map<string, Model>();
  for (const item of list.slice(0, 10000)) {
    const data = record(item);
    const id = typeof item === 'string' ? item : data.id ?? data.model ?? data.name;
    if (!isModelId(id)) continue;
    const previous = models.get(id);
    if (!previous && models.size >= cap) continue;
    const capability = flags(data, id);
    models.set(id, { id, image: capability.image || !!previous?.image, video: capability.video || !!previous?.video });
  }
  const output = [...models.values()].sort((a, b) => Number(b.image) - Number(a.image) || Number(b.video) - Number(a.video) || a.id.localeCompare(b.id));
  return { models: output, partial: list.length > Math.min(cap, 10000) || root.has_more === true || typeof root.next_page === 'string' || record(root.data).has_more === true };
}

