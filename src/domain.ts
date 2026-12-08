export const PACKAGE_ID = 'com.xiangan.image_workbench_plus';
export const TOOL_PACKAGE = 'image_workbench_plus';

export const PROVIDERS = [
  { id: 'openai', title: 'OpenAI / 兼容接口', model: 'gpt-image-1', customEndpoint: true, base: 'https://api.openai.com', options: ['size'] },
  { id: 'qwen', title: '通义千问', model: 'qwen-image-plus', customEndpoint: true, base: 'https://dashscope.aliyuncs.com', options: ['size', 'count', 'negative_prompt', 'optimize_prompt', 'watermark'] },
  { id: 'zhipu', title: '智谱', model: 'glm-image', customEndpoint: false, base: 'https://open.bigmodel.cn', options: ['size'] },
  { id: 'xai', title: 'xAI / Grok', model: 'grok-2-image-1212', customEndpoint: false, base: 'https://api.x.ai', options: ['size'] },
  { id: 'minimax', title: 'MiniMax', model: 'image-01', customEndpoint: true, base: 'https://api.minimaxi.com', options: ['size', 'aspect_ratio', 'count', 'optimize_prompt', 'watermark', 'seed', 'reference_images'] },
  { id: 'nanobanana', title: 'Nano Banana', model: 'nano-banana-pro', customEndpoint: true, base: 'https://grsai.dakka.com.cn', options: ['aspect_ratio', 'resolution', 'reference_images'] },
] as const;

export type Provider = (typeof PROVIDERS)[number];
export type ProviderId = Provider['id'];
export type Kind = 'image' | 'video';
export const LABELS = {
  size: '像素尺寸', aspect_ratio: '画面比例', resolution: '分辨率', count: '数量',
  negative_prompt: '负面提示词', optimize_prompt: '提示词优化', watermark: '水印',
  seed: '随机种子', reference_images: '参考图（每行一张）', duration: '时长（秒）',
  reference_image: '参考图', reference_video: '参考视频地址', file_name: '文件名前缀',
};
export type Option = keyof typeof LABELS;
export type OptionValue = string | number | boolean | string[];
export type Fields = Partial<Record<Option, string>>;
export type ReferenceField = 'reference_images' | 'reference_image' | 'reference_video';
export type Request = { provider: ProviderId; model: string; prompt: string } & Partial<Record<Option, OptionValue>>;
export type Recipe = { kind: Kind; request: Request; reference?: ReferenceField };
export type Preset = Recipe & { id: string; name: string };
export type Asset = { uri: string; markdown: string };
export type Entry = Recipe & { id: string; createdAt: number; favorite: boolean; assets: Asset[]; error?: Issue };
export type Issue = { message: string; advice?: string; requestId?: string; request?: { method: 'GET'; url: string } };
export type Model = { id: string; image: boolean; video: boolean };
export type Catalog = { models: Model[]; fetchedAt: number; partial: boolean };
export type Settings = { imageProvider: ProviderId; models: Record<string, string>; paths: Partial<Record<ProviderId, string>>; imageSizes: Partial<Record<string, string>> };
export const STYLES = [
  { name: '胶片纪实', text: '35mm 胶片摄影，自然光，柔和阴影，细腻颗粒，克制的色调。' },
  { name: '绘本插画', text: '手绘绘本插画，纸张肌理，清透的色块，有呼吸感的留白。' },
  { name: '品牌静物', text: '杂志静物摄影，干净的背景，精确布光，强调材质与比例。' },
  { name: '电影剧照', text: '电影剧照，层次分明的布光，适度景深，沉浸式构图。' },
] as const;

export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function providerOf(value: unknown): Provider {
  const provider = PROVIDERS.find(item => item.id === value);
  if (!provider) throw new Error('请选择支持的服务商。');
  return provider;
}

export function kindOf(value: unknown): Kind {
  if (value !== 'image' && value !== 'video') throw new Error('类型须为 image 或 video。');
  return value;
}

export function freshSettings(): Settings {
  return { imageProvider: 'openai', models: {}, paths: {}, imageSizes: {} };
}

export function modelKey(kind: Kind, provider: ProviderId): string {
  return `${kind}:${provider}`;
}

export function defaultModel(settings: Settings, kind: Kind, provider: Provider): string {
  return settings.models[modelKey(kind, provider.id)] ?? (kind === 'video' ? 'grok-imagine-video' : provider.model);
}

export function isModelId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9_][a-z0-9._:/@+~-]{0,159}$/i.test(value);
}

export function modelId(value: unknown): string {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!isModelId(id)) throw new Error('请填写准确的 API 模型 ID，例如 gpt-image-1。模型 ID 不能包含空格。');
  return id;
}

export function optionKeys(kind: Kind, provider: Provider): Option[] {
  return kind === 'video'
    ? ['aspect_ratio', 'resolution', 'duration', 'reference_image', 'reference_video', 'file_name']
    : [...provider.options, 'file_name'];
}

const referenceKeys: ReferenceField[] = ['reference_images', 'reference_image', 'reference_video'];
const asText = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const remote = (value: string) => /^https?:\/\/[^\s]+$/i.test(value);

function referenceUri(value: unknown): string {
  const text = asText(value);
  if (!text || text.length > 2048 || !(remote(text) || /^(?:(?:core-[\w-]+):\/\/)?\/(?!\/)[^\r\n\x00]+$/.test(text))) {
    throw new Error('请用文件选择器选择参考图，或填入完整的 HTTP(S) 图片地址。');
  }
  return text;
}

export function supportsImageSize(provider: Provider, model: string): boolean {
  return optionKeys('image', provider).includes('size') && (provider.id !== 'minimax' || model === 'image-01');
}

export function imageSizeKey(provider: ProviderId, model: string): string {
  return `${provider}:${model}`;
}

export function defaultImageSize(settings: Settings, provider: Provider, model: string): string | undefined {
  return supportsImageSize(provider, model) ? settings.imageSizes?.[imageSizeKey(provider.id, model)] : undefined;
}

export function pixelSize(value: unknown, provider: Provider, model: string): string {
  const text = asText(value);
  const size = text.length <= 40 ? /^([1-9]\d{0,4})\s*[xX×*]\s*([1-9]\d{0,4})$/.exec(text) : null;
  if (!size) throw new Error('像素尺寸格式为 1024x1024。');
  const [, width, height] = size;
  if (provider.id === 'minimax' && (!supportsImageSize(provider, model) || [width, height].map(Number).some(n => n < 512 || n > 2048 || n % 8))) {
    throw new Error('MiniMax 像素尺寸限 image-01，宽高须为 512–2048 内的 8 的倍数。');
  }
  if (!supportsImageSize(provider, model)) throw new Error('当前模型不支持设置像素尺寸。');
  return `${width}x${height}`;
}

function optionValue(key: Option, value: unknown, kind: Kind, provider: Provider): OptionValue {
  if (key === 'reference_images') {
    if (!Array.isArray(value) || value.length < 1 || value.length > 8) throw new Error('请提供 1–8 张参考图。');
    return value.map(referenceUri);
  }
  if (key === 'reference_image') return referenceUri(value);
  if (key === 'optimize_prompt' || key === 'watermark') {
    if (typeof value !== 'boolean') throw new Error(`${LABELS[key]}需要开启或关闭。`);
    return value;
  }
  if (key === 'count' || key === 'seed' || key === 'duration') {
    const upper = key === 'count' ? (provider.id === 'minimax' ? 9 : 4) : key === 'duration' ? 15 : Number.MAX_SAFE_INTEGER;
    const lower = key === 'seed' ? 0 : 1;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < lower || value > upper) {
      throw new Error(`${LABELS[key]}需要 ${lower}–${upper} 的整数。`);
    }
    return value;
  }
  const text = asText(value);
  if (!text || text.length > (key === 'negative_prompt' ? 2000 : key === 'reference_video' ? 2048 : 80)) throw new Error(`${LABELS[key]}为空或过长。`);
  if (key === 'aspect_ratio' && !/^[1-9]\d{0,2}:[1-9]\d{0,2}$/.test(text)) throw new Error('画面比例格式为 16:9。');
  if (key === 'resolution' && !(kind === 'video' ? /^(480p|720p)$/ : /^(1K|2K|4K)$/).test(text)) throw new Error('请选择支持的分辨率。');
  if (key === 'reference_video' && !remote(text)) throw new Error('参考视频需要完整的 HTTP(S) 地址。');
  if (key === 'file_name' && (/[/\\:*?"<>|\x00-\x1f]/.test(text) || text === '.' || text === '..')) throw new Error('文件名前缀不能包含路径或特殊字符。');
  return text;
}

export function resolveRequest(kind: Kind, value: unknown, settings: Settings): Request {
  const input = record(value);
  const provider = providerOf(input.provider ?? (kind === 'video' ? 'xai' : settings.imageProvider));
  if (kind === 'video' && provider.id !== 'xai') throw new Error('视频生成由 xAI 提供。');
  const prompt = asText(input.prompt);
  if (!prompt || prompt.length > 12000) throw new Error('提示词须为 1–12000 字符。');
  const request: Request = { provider: provider.id, model: input.model === undefined ? defaultModel(settings, kind, provider) : modelId(input.model), prompt };
  const options = optionKeys(kind, provider);
  for (const [key, val] of Object.entries(input)) {
    if (val === undefined || ['provider', 'prompt', 'model', 'allow_reference_upload'].includes(key)) continue;
    if (!options.includes(key as Option)) throw new Error(`${provider.title} 不支持该参数。`);
    request[key as Option] = key === 'size' ? (asText(val) === 'auto' ? 'auto' : pixelSize(val, provider, request.model)) : optionValue(key as Option, val, kind, provider);
  }
  if (request.size && request.size !== 'auto' && request.aspect_ratio) throw new Error('像素尺寸和画面比例请选择其一。');
  if (kind === 'image' && request.size === undefined && request.aspect_ratio === undefined) {
    const size = defaultImageSize(settings, provider, request.model);
    if (size) request.size = size;
  }
  if (kind === 'video' && request.aspect_ratio && !['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'].includes(String(request.aspect_ratio))) throw new Error('xAI 不支持这个视频比例。');
  if (request.reference_video && (request.reference_image || request.aspect_ratio || request.duration || request.resolution)) {
    throw new Error('编辑参考视频时，请清空参考图、画面比例、分辨率和时长。');
  }
  if (Array.isArray(request.reference_images) && request.reference_images.some(uri => !remote(uri)) && input.allow_reference_upload !== true) {
    throw new Error('本地参考图会上传到 Beeimg。请确认后再提交。');
  }
  return request;
}

export function toRecipe(kind: Kind, request: Request): Recipe {
  const clean = { ...request };
  const reference = referenceKeys.find(key => clean[key] !== undefined);
  for (const key of referenceKeys) delete clean[key];
  return { kind, request: clean, ...(reference ? { reference } : {}) };
}

/** A saved recipe with no pixel size used automatic sizing at the time it was created. */
export function replayRequest({ kind, request }: Recipe): Request {
  if (kind !== 'image' || request.size !== undefined || request.aspect_ratio !== undefined || !supportsImageSize(providerOf(request.provider), request.model)) return request;
  return { ...request, size: 'auto' };
}

export function fromForm(kind: Kind, provider: ProviderId, model: string, prompt: string, fields: Fields, confirmed: boolean): Record<string, unknown> {
  const input: Record<string, unknown> = { provider, prompt, ...(model.trim() ? { model: model.trim() } : {}) };
  for (const key of optionKeys(kind, providerOf(provider))) {
    const value = fields[key]?.trim();
    if (!value) continue;
    if (key === 'reference_images') input[key] = value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    else if (key === 'count' || key === 'duration' || key === 'seed') input[key] = Number(value);
    else if (key === 'optimize_prompt' || key === 'watermark') input[key] = value === 'true';
    else input[key] = value;
  }
  if (confirmed) input.allow_reference_upload = true;
  return input;
}

export function toForm(request: Request): Fields {
  const fields: Fields = {};
  for (const key of Object.keys(LABELS) as Option[]) {
    const value = request[key];
    if (value !== undefined) fields[key] = Array.isArray(value) ? value.join('\n') : String(value);
  }
  return fields;
}

export function summarizeError(value: unknown): Issue {
  const text = (value instanceof Error ? value.message : typeof value === 'string' ? value : '').slice(0, 4000);
  const http = /HTTP\s*(\d{3})/i.exec(text)?.[1];
  const requestId = /request[ _-]?id\s*[：:=]\s*["']?([a-z0-9_-]{8,100})/i.exec(text)?.[1];
  const issue = (message: string, advice?: string): Issue => ({ message, ...(advice ? { advice } : {}), ...(requestId ? { requestId } : {}) });
  if (/no_eligible_routing_group/i.test(text)) return issue('上游网关没有可用的模型路由。', '从模型列表选择准确的 API ID。若仍失败，请检查当前令牌分组是否开放该生图模型。');
  if (/model_not_found/i.test(text)) return issue('上游找不到这个模型。', '重新获取模型，或填入上游后台的准确 API ID。');
  if (http === '401') return issue('上游未接受当前凭据（HTTP 401）。', '检查图像工坊所填的 API Key 是否有效，并确认它对应当前接口地址。');
  if (http === '403') return issue('当前凭据无权访问上游接口（HTTP 403）。', '检查图像工坊使用的令牌权限、模型分组和上游访问限制。');
  if (http === '429') return issue('上游限流或额度不足（HTTP 429）。', '检查额度和并发限制，稍后手动重试。');
  if (http) return issue(`上游请求失败（HTTP ${http}）。`, http === '400' ? '核对模型与所填参数。' : '检查上游服务状态，确认任务状态后再重试。');
  if (/timeout|超时|等待超过/i.test(text)) return issue('等待上游响应超时。', '上游可能还在处理，请确认任务状态后再重试。');
  return issue('生图服务未完成本次请求。', '检查图像工坊的上游连接和服务端任务状态。');
}
