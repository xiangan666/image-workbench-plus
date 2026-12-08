import { TOOL_PACKAGE, record } from './domain';
import type { Provider } from './domain';
import { normalizeConnectionBase, parseEndpoint } from './catalog';

const BEEIMG = 'BEEIMG_API_KEY';
const ROUTE_TAG = /^\s*([a-z0-9_-]{8,100})\s*$/i;

async function readCredential(key: string): Promise<string> {
  try {
    const value = await Tools.SoftwareSettings.readEnvironmentVariable(TOOL_PACKAGE, key);
    return value.value?.trim() ?? '';
  } catch { throw new Error('无法读取图像工坊的本地连接配置。'); }
}

async function writeCredential(key: string, value: string): Promise<void> {
  try { await Tools.SoftwareSettings.writeEnvironmentVariable(TOOL_PACKAGE, key, value); }
  catch { throw new Error('无法保存图像工坊的本地连接配置。'); }
}

const connectionKey = (provider: Provider) => `STUDIO_${provider.id.toUpperCase()}_CONNECTION`;

async function ownConnection(provider: Provider): Promise<{ key: string; base: string }> {
  const encoded = await readCredential(connectionKey(provider));
  if (!encoded) return { key: '', base: '' };
  let parsed: Record<string, unknown>;
  try { parsed = record(JSON.parse(encoded)); } catch { throw new Error('本地接口配置异常，请在设置中清除后重新保存。'); }
  return { key: typeof parsed.key === 'string' ? parsed.key : '', base: typeof parsed.base === 'string' ? parsed.base : '' };
}

export type ConnectionMode = 'local' | 'unset';
const usesImageHost = (provider: Provider) => provider.id === 'minimax' || provider.id === 'nanobanana';

export async function credentials(provider: Provider): Promise<{ key: string; base: string; mode: ConnectionMode; beeimg: string; localBase: string }> {
  const [own, beeimg] = await Promise.all([ownConnection(provider), usesImageHost(provider) ? readCredential(BEEIMG) : '']);
  return { key: own.key, base: own.base || provider.base, mode: own.key ? 'local' : 'unset', beeimg, localBase: own.base };
}

/** Store the key and address together. Return whether the provider connection changed. */
export async function saveCredentials(provider: Provider, keyInput: unknown, baseInput: unknown, beeimgInput: unknown): Promise<boolean> {
  const normalizeKey = (raw: unknown) => {
    const key = typeof raw === 'string' ? raw.trim() : '';
    if (key.length > 2048 || /\s/.test(key)) throw new Error('API Key 不应包含空白字符或超过长度限制。');
    return key;
  };
  const key = normalizeKey(keyInput);
  const beeimg = normalizeKey(beeimgInput);
  const rawBase = typeof baseInput === 'string' ? baseInput.trim() : '';
  if (rawBase && !provider.customEndpoint) throw new Error('此服务商使用固定接口地址。');
  const base = normalizeConnectionBase(provider, rawBase);
  if (beeimg && !usesImageHost(provider)) throw new Error('只有参考图服务需要 Beeimg。');
  const own = await ownConnection(provider);
  let previousTarget: string | undefined;
  try { previousTarget = normalizeConnectionBase(provider, own.base || provider.base); }
  catch { /* Saving a corrected target requires a key, as for other address changes. */ }
  const targetChanged = normalizeConnectionBase(provider, base || provider.base) !== previousTarget;
  if (targetChanged && !key) throw new Error('修改接口地址时，请同时填入该地址对应的 API Key。');
  const savedKey = key || own.key;
  if (savedKey && (savedKey !== own.key || base !== own.base)) {
    await writeCredential(connectionKey(provider), JSON.stringify({ key: savedKey, base }));
  }
  if (beeimg && beeimg !== await readCredential(BEEIMG)) await writeCredential(BEEIMG, beeimg);
  return targetChanged || savedKey !== own.key;
}

export async function clearCredentials(provider: Provider): Promise<void> {
  await writeCredential(connectionKey(provider), '');
}

export async function clearImageHostCredential(): Promise<void> {
  await writeCredential(BEEIMG, '');
}

export class PublicIssue extends Error {
  constructor(message: string, public readonly advice?: string, public readonly requestId?: string) { super(message); }
}

/** Construct only allowlisted diagnostics. A server response body may contain secrets. */
function responseError(status: number, content: string, headers: Record<string, string>, key: string): Error {
  let data: Record<string, unknown> = {};
  try { data = record(JSON.parse(content.slice(0, 12000))); } catch { /* Non-JSON response. */ }
  const error = record(data.error);
  const code = typeof error.code === 'string' && ['no_eligible_routing_group', 'model_not_found'].includes(error.code) ? error.code : '';
  const header = Object.entries(headers ?? {}).find(([name]) => /^(?:x-)?request-id$/i.test(name))?.[1];
  const message = typeof error.message === 'string' ? error.message : '';
  const id = ROUTE_TAG.exec(header ?? '')?.[1] ?? /request[ _-]?id\s*[:：=]\s*([a-z0-9_-]{8,100})/i.exec(message)?.[1];
  const requestId = id && !id.includes(key) && !key.includes(id) ? id : '';
  return new Error(`HTTP ${status}${code ? ` ${code}` : ''}${requestId ? ` request id: ${requestId}` : ''}`);
}

export async function jsonRequest<T = unknown>(url: string, key: string, body?: unknown, headers: Record<string, string> = {}, catalog = false): Promise<T> {
  parseEndpoint(url);
  const client = OkHttp.newBuilder().followRedirects(false).retryOnConnectionFailure(false)
    .connectTimeout(12000).readTimeout(catalog ? 25000 : 240000).writeTimeout(catalog ? 12000 : 45000).build();
  const builder = client.newRequest().url(url).method(body === undefined ? 'GET' : 'POST')
    .headers({ Accept: 'application/json', Authorization: `Bearer ${key}`, ...headers });
  if (body !== undefined) builder.body(JSON.stringify(body), 'json');
  let result;
  try { result = await builder.build().execute(); }
  catch (cause) {
    if (/timeout|timed out|超时/i.test(String(cause))) throw new Error('上游响应超时');
    throw new PublicIssue(catalog ? '连接模型目录失败。' : '连接生成服务失败。', '确认上游地址、网络及服务状态，再手动重试。');
  }
  if (result.statusCode >= 300 && result.statusCode < 400) throw new PublicIssue('上游返回重定向。', '请配置直接接口地址；带密钥的请求不会跟随重定向。');
  if (!result.isSuccessful()) throw responseError(result.statusCode, result.content, result.headers, key);
  if (catalog && result.content.length > 3_000_000) throw new PublicIssue('模型目录超出支持的大小。', '可继续手动填写模型 ID。');
  try { return JSON.parse(result.content) as T; }
  catch { throw new PublicIssue('上游没有返回有效的 JSON。', '检查接口路径。'); }
}
