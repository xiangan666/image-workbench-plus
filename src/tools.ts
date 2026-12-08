import { kindOf, record } from './domain';
import { fetchModels, generate, getSettings, previewRoutes, setDefault, setDefaultSize, success } from './service';

export async function get_settings() { return success(await getSettings()); }
export function fetch_models(input: unknown = {}) { return fetchModels(record(input).provider); }
export async function set_default(input: unknown) {
  await setDefault(input);
  return success(await getSettings(), '默认模型已保存。');
}
export async function set_default_size(input: unknown) {
  const { provider, model, size } = await setDefaultSize(input);
  return success({ provider, model, size }, size === null ? '已清除该模型的默认尺寸。' : '已保存该模型的默认尺寸。');
}
export async function preview_request(input: unknown) {
  const { kind, ...params } = record(input);
  return success(await previewRoutes(kindOf(kind ?? 'image'), params), '已解析模型、请求参数和接口地址，未发送网络请求。');
}
export function generate_image(input: unknown) { return generate('image', input); }
export function generate_video(input: unknown) { return generate('video', input); }
