import { generationEndpoint, operationEndpoint } from './catalog';
import { providerOf, record } from './domain';
import type { Asset, Kind, Request } from './domain';
import { credentials, jsonRequest, PublicIssue } from './host';
import { newId } from './store';

const MAX_IMAGE_BYTES = 18 * 1024 * 1024;
const imageMime: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif' };
const url = (value: unknown): value is string => typeof value === 'string' && /^https:\/\/[^\s#]+$/i.test(value) && value.length <= 8192;
const remote = (value: string) => /^https?:\/\//i.test(value);

function text(value: unknown, message: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new PublicIssue(message);
  return value;
}

async function poll<T>(call: () => Promise<T>, finished: (value: T) => boolean, interval: number): Promise<T> {
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    const value = await call();
    if (finished(value)) return value;
    if (Date.now() + interval >= deadline) break;
    await Tools.System.sleep(interval);
  }
  throw new Error('等待上游任务超时');
}

function include<T extends Record<string, unknown>>(params: T): Partial<T> {
  return Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined)) as Partial<T>;
}

async function ensureDir(path: string): Promise<void> {
  const info = await Tools.Files.exists(path);
  if (info.exists && info.isDirectory) return;
  const result = await Tools.Files.mkdir(path);
  if (!result.successful && !(await Tools.Files.exists(path)).isDirectory) throw new PublicIssue('无法建立产物目录。', '检查设备存储和权限。');
}

type Output = { data?: string; link?: string; ext: 'png' | 'jpeg' | 'webp' | 'mp4' };

export function isAssetPath(value: unknown, root: string): value is string {
  if (typeof value !== 'string' || !value.startsWith(`${root}/outputs/`)) return false;
  return /^[^/\\\x00-\x1f]+\.(png|jpeg|webp|mp4)$/.test(value.slice(`${root}/outputs/`.length)) && !/[<>()[\]]/.test(value);
}

async function saveAssets(outputs: Output[], kind: Kind, request: Request): Promise<Asset[]> {
  if (!outputs.length) throw new PublicIssue('上游没有返回可保存的文件。');
  const root = getPluginConfigDir();
  await ensureDir(root);
  await ensureDir(`${root}/outputs`);
  const slug = (typeof request.file_name === 'string' ? request.file_name : kind === 'image' ? 'image' : 'video')
    .slice(0, 44).replace(/[^a-z0-9_\-\u3400-\u9fff]/gi, '-').replace(/^-+|-+$/g, '') || 'studio';
  const id = newId();
  const written: string[] = [];
  try {
    for (const [index, output] of outputs.slice(0, 9).entries()) {
      const path = `${root}/outputs/${slug}-${id}-${index + 1}.${output.ext}`;
      written.push(path);
      let saved;
      if (output.data) {
        if (!/^[a-z0-9+/]+={0,2}$/i.test(output.data) || output.data.length > MAX_IMAGE_BYTES * 4 / 3) throw new PublicIssue('上游返回了无效或超限的图片数据。');
        saved = await Tools.Files.writeBinary(path, output.data);
      } else if (url(output.link)) saved = await Tools.Files.download(output.link, path);
      else throw new PublicIssue('上游没有返回有效的 HTTPS 产物地址。');
      if (!saved.successful) throw new PublicIssue('生成文件未能保存。', '检查存储和产物下载状态，不要立刻重复提交。');
    }
  } catch (cause) {
    for (const path of written) { try { if ((await Tools.Files.exists(path)).exists) await Tools.Files.deleteFile(path); } catch { /* Preserve the original failure. */ } }
    throw cause;
  }
  return written.map(uri => ({ uri, markdown: kind === 'image' ? `![图像工坊 · 生成的图片](${uri})` : `<video controls src="${uri}"></video>` }));
}

async function localImage(path: string): Promise<string> {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '';
  const mime = imageMime[ext];
  const stat = await Tools.Files.exists(path);
  if (!mime || !stat.exists || stat.isDirectory || stat.size < 1 || stat.size > MAX_IMAGE_BYTES) throw new PublicIssue('本地参考图不可用。', '请选择仍存在、扩展名受支持且不超过 18 MiB 的图片。');
  return mime;
}

async function hostedReferences(refs: string[] = [], key: string): Promise<string[]> {
  const locals = refs.filter(item => !remote(item));
  if (locals.length && !key) throw new PublicIssue('本地参考图需要 Beeimg API Key。', '在设置中配置，或直接填写参考图 URL。');
  const mimeTypes = await Promise.all(locals.map(localImage));
  const output: string[] = [];
  let index = 0;
  for (const source of refs) {
    if (remote(source)) { output.push(source); continue; }
    const response = await Tools.Net.uploadFile({ url: 'https://beeimg.com/api/upload/file/json/', method: 'POST', form_data: { apikey: key }, files: [{ field_name: 'file', file_path: source, content_type: mimeTypes[index++] }] });
    if (response.statusCode < 200 || response.statusCode >= 300) throw new PublicIssue('Beeimg 未能上传参考图。', '检查上传额度和密钥。');
    let files: Record<string, unknown> = {};
    try { files = record(record(JSON.parse(response.content)).files); } catch { /* Non-JSON response. */ }
    if (files.status !== 'Success' || !url(files.url)) throw new PublicIssue('Beeimg 没有返回可用的图片地址。');
    output.push(files.url);
  }
  return output;
}

function results(value: unknown, ext: Output['ext']): Output[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 9).map(item => {
    const result = record(item);
    const data = typeof result.b64_json === 'string' ? result.b64_json : undefined;
    return { data, link: typeof result.url === 'string' ? result.url : undefined, ext };
  });
}

export async function runGeneration(kind: Kind, input: Request): Promise<Asset[]> {
  const provider = providerOf(input.provider);
  const config = await credentials(provider);
  if (!config.key) throw new PublicIssue('当前服务商尚未配置 API Key。', '在「图像工坊 → 设置 → 上游连接」填写此服务商的 API Key。');
  const endpoint = generationEndpoint(provider, config.base, kind);
  const submit = (body: unknown, headers?: Record<string, string>) => jsonRequest(endpoint, config.key, body, headers);
  const ask = (path: string, body?: unknown) => jsonRequest(operationEndpoint(provider, config.base, path), config.key, body);
  const common = { model: input.model, prompt: input.prompt };
  const { aspect_ratio, resolution, count, negative_prompt, optimize_prompt, watermark, seed, duration } = input;
  // "auto" skips the saved preference; keep each adapter's original fallback.
  const size = typeof input.size === 'string' && input.size !== 'auto' ? input.size : undefined;
  let output: Output[];
  if (kind === 'video') {
    const referenceImage = typeof input.reference_image === 'string' ? input.reference_image : '';
    let image: { url: string } | undefined;
    if (referenceImage) {
      const link = remote(referenceImage) ? referenceImage : `data:${await localImage(referenceImage)};base64,${(await Tools.Files.readBinary(referenceImage)).contentBase64}`;
      image = { url: link };
    }
    const created = record(await submit({ ...common, ...(image ? { image } : {}), ...(input.reference_video ? { video_url: input.reference_video } : { aspect_ratio: aspect_ratio ?? '16:9', resolution: resolution ?? '480p', duration: duration ?? 5 }) }));
    const id = text(created.request_id, 'xAI 没有返回任务 ID。');
    if (!/^[a-z0-9_-]{1,150}$/i.test(id)) throw new PublicIssue('xAI 返回了无效的任务 ID。');
    const value = await poll(async () => record(await ask(`/v1/videos/${id}`)), state => {
      if (state.status === 'done') return true;
      if (state.status === 'pending' || state.status === 'processing') return false;
      throw new PublicIssue('xAI 视频任务未成功。');
    }, 3500);
    output = [{ link: text(record(value.video).url, 'xAI 没有返回视频文件。'), ext: 'mp4' }];
  } else if (provider.id === 'openai' || provider.id === 'xai' || provider.id === 'zhipu') {
    // The official GPT Image API already returns Base64; some compatible relays require an explicit format.
    const base64 = provider.id === 'openai' && (!/^https:\/\/api\.openai\.com(?:\/|$)/i.test(endpoint) || /^dall[-.]?e/i.test(input.model));
    const data = record(await submit({ ...common, ...include({ size: size ?? (provider.id === 'zhipu' ? '1024x1024' : undefined) }), ...(base64 ? { response_format: 'b64_json' } : {}) }));
    output = results(data.data, provider.id === 'xai' ? 'jpeg' : 'png');
  } else if (provider.id === 'qwen') {
    const parameters = include({ n: count ?? 1, size: typeof size === 'string' ? size.replace('x', '*') : undefined, negative_prompt, prompt_extend: optimize_prompt, watermark });
    const created = record(record(await submit({ model: input.model, input: { prompt: input.prompt }, parameters }, { 'X-DashScope-Async': 'enable' })).output);
    const id = text(created.task_id, '通义千问没有返回任务 ID。');
    if (!/^[a-z0-9_-]{1,150}$/i.test(id)) throw new PublicIssue('通义千问返回了无效的任务 ID。');
    const done = await poll(async () => record(record(await ask(`/api/v1/tasks/${id}`)).output), state => {
      if (state.task_status === 'SUCCEEDED') return true;
      if (state.task_status === 'PENDING' || state.task_status === 'RUNNING') return false;
      throw new PublicIssue('通义千问任务未成功。');
    }, 2000);
    output = results(done.results, 'png');
  } else {
    const rawRefs = Array.isArray(input.reference_images) ? input.reference_images : [];
    if (provider.id === 'minimax') {
      const dimensions = size ? size.split('x').map(Number) : [];
      if (aspect_ratio && !['1:1', '16:9', '4:3', '3:2', '2:3', '3:4', '9:16', ...(input.model === 'image-01' ? ['21:9'] : [])].includes(String(aspect_ratio))) throw new PublicIssue('MiniMax 不支持这个画面比例。');
      const urls = await hostedReferences(rawRefs, config.beeimg);
      const data = record(await submit({ ...common, n: count ?? 1, response_format: 'base64', ...include({ width: dimensions[0], height: dimensions[1], aspect_ratio, seed, prompt_optimizer: optimize_prompt, aigc_watermark: watermark }), ...(urls.length ? { subject_reference: urls.map(link => ({ type: 'character', image_file: link })) } : {}) }));
      const status = record(data.base_resp).status_code;
      if (status !== undefined && status !== 0) throw new PublicIssue('MiniMax 生成任务未成功。');
      const images = record(data.data).image_base64;
      output = Array.isArray(images) ? images.filter((value): value is string => typeof value === 'string').map(data => ({ data, ext: 'jpeg' })) : [];
    } else {
      if (resolution && input.model !== 'nano-banana-pro') throw new PublicIssue('1K、2K、4K 分辨率设置适用于 nano-banana-pro。');
      const urls = await hostedReferences(rawRefs, config.beeimg);
      const created = record(await submit({ ...common, webHook: '-1', shutProgress: false, ...include({ aspectRatio: aspect_ratio, imageSize: resolution }), ...(urls.length ? { urls } : {}) }));
      if (created.code !== 0) throw new PublicIssue('Nano Banana 未接受生成任务。');
      const id = text(record(created.data).id, 'Nano Banana 没有返回任务 ID。');
      const done = await poll(async () => record(await ask('/v1/draw/result', { id })), state => {
        if (state.code === -22) return false;
        const status = record(state.data).status;
        if (state.code === 0 && status === 'succeeded') return true;
        if (state.code === 0 && (status === 'running' || status === 'queued')) return false;
        throw new PublicIssue('Nano Banana 任务未成功。');
      }, 3500);
      output = results(record(done.data).results, 'png');
    }
  }
  return saveAssets(output, kind, input);
}
