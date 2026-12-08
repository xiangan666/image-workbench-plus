const { test } = require('node:test');
const assert = require('node:assert/strict');
const domain = require('../dist/.compiled/domain');
const catalog = require('../dist/.compiled/catalog');
const tools = require('../dist/.compiled/tools');
const ipc = require('../dist/.compiled/ipc');
const host = require('../dist/.compiled/host');
const store = require('../dist/.compiled/store');
const service = require('../dist/.compiled/service');
const adapters = require('../dist/.compiled/generation');
const Workbench = require('../dist/.compiled/ui/workbench.ui').default;
const root = '/operitapp/data/mock/studio';
const persistent = '/operitapp/data/plugin_data/device/mock/studio';
const connection = (id) => `image_workbench_plus:STUDIO_${id.toUpperCase()}_CONNECTION`;
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aR2kAAAAASUVORK5CYII=';

function fake(handler = () => ({ data: [{ b64_json: png }] })) {
  const values = new Map();
  const requests = [];
  const envOperations = [];
  const upload = [];
  const files = new Map();
  const dirs = new Set([root]);
  const preferences = new Map();
  const transport = {};
  let conflicts = 0, closes = 0;
  const clone = (value) => value === undefined ? undefined : structuredClone(value);
  const readonly = () => ({ get: (key) => clone(preferences.get(key)) });
  global.getPluginConfigDir = () => root;
  global.ToolPkg = { getLocalDataDir: () => `${persistent}/`, ipc: { call: (channel, payload, options) => { assert.equal(channel, 'image-workbench-plus.studio'); assert.equal(options.targetRuntime, 'main'); return ipc.handleStudioMessage(payload); } } };
  global.Tools = {
    SoftwareSettings: {
      async readEnvironmentVariable(owner, key) { envOperations.push(['read', owner, key]); return { value: values.get(`${owner}:${key}`) }; },
      async writeEnvironmentVariable(owner, key, value) { envOperations.push(['write', owner, key]); values.set(`${owner}:${key}`, value); return { value, exists: !!value }; },
    },
    Storage: { dataStore: { async open({ path }) {
      assert.equal(path, `${persistent}/studio.preferences.json`);
      return { async data() { return readonly(); }, async edit(edit) {
        if (conflicts > 0) { conflicts--; throw Error('write conflict'); }
        const next = new Map(preferences);
        edit({ get: (key) => clone(next.get(key)), set: (key, value) => next.set(key, clone(value)) });
        preferences.clear(); for (const [key, value] of next) preferences.set(key, value);
        return readonly();
      }, async close() { closes++; } };
    } } },
    System: { async sleep() {}, async setClipboardText() {} },
    Files: {
      async exists(path) { return { exists: dirs.has(path) || files.has(path), isDirectory: dirs.has(path), size: files.has(path) ? Buffer.byteLength(files.get(path), 'base64') : 0 }; },
      async mkdir(path) { dirs.add(path); return { successful: true }; },
      async writeBinary(path, data) { files.set(path, data); return { successful: true }; },
      async download(link, path) { requests.push({ method: 'DOWNLOAD', url: link }); files.set(path, png); return { successful: true }; },
      async deleteFile(path) { files.delete(path); return { successful: true }; },
      async readBinary(path) { return { contentBase64: files.get(path) }; },
    },
    Net: { async uploadFile(input) { upload.push(input); return { statusCode: 200, content: '{"files":{"status":"Success","url":"https://assets.invalid/input.png"}}' }; } },
  };
  global.OkHttp = { newBuilder() {
    const client = {};
    for (const option of ['followRedirects', 'retryOnConnectionFailure', 'connectTimeout', 'readTimeout', 'writeTimeout']) client[option] = (value) => { transport[option] = value; return client; };
    client.build = () => ({ newRequest() {
      const req = {}, builder = {};
      for (const option of ['url', 'method', 'headers', 'body']) builder[option] = (value) => { req[option] = option === 'body' ? JSON.parse(value) : value; return builder; };
      builder.build = () => ({ async execute() {
        requests.push(req);
        const answer = await handler(req);
        const statusCode = answer.__status ?? 200;
        return { statusCode, headers: answer.__headers ?? {}, content: JSON.stringify(answer.__body ?? answer), isSuccessful: () => statusCode >= 200 && statusCode < 300 };
      } });
      return builder;
    } });
    return client;
  } };
  function own(id, key, base = '') { values.set(connection(id), JSON.stringify({ key, base })); }
  return { values, files, requests, envOperations, upload, preferences, transport, own, setConflicts(n) { conflicts = n; }, closes: () => closes };
}

test('accepts real API IDs, rejects display labels, and resolves saved versus explicit models', () => {
  const settings = { imageProvider: 'qwen', models: { 'image:qwen': 'gateway/qwen-image-plus', 'video:xai': 'custom-grok-video' }, paths: {} };
  assert.equal(domain.resolveRequest('image', { prompt: '图像' }, settings).model, 'gateway/qwen-image-plus');
  assert.equal(domain.resolveRequest('image', { prompt: '图像', model: 'qwen-image-2' }, settings).model, 'qwen-image-2');
  assert.equal(domain.resolveRequest('video', { prompt: '视频' }, settings).model, 'custom-grok-video');
  assert.throws(() => domain.modelId('Gpt Image Sunburst'), /API 模型 ID/);
  assert.throws(() => domain.resolveRequest('image', { prompt: 'a', provider: 'openai', count: 2 }, settings), /不支持/);
  assert.throws(() => domain.resolveRequest('image', { prompt: 'a', provider: 'minimax', size: '1024x1024', aspect_ratio: '1:1' }, settings), /请选择其一/);
  assert.throws(() => domain.resolveRequest('video', { prompt: 'a', reference_video: 'https://test.invalid/movie.mp4', duration: 4 }, settings), /编辑参考视频/);
});

test('pixel defaults do not leak into video, explicit ratio, or incompatible image models', () => {
  const settings = domain.freshSettings();
  settings.imageSizes['minimax:image-01'] = '1536x1024';
  settings.imageSizes['xai:grok-2-image-1212'] = '1024x1536';
  const mini = { provider: 'minimax', prompt: 'test' };
  assert.equal(domain.resolveRequest('image', mini, settings).size, '1536x1024');
  const ratio = domain.resolveRequest('image', { ...mini, aspect_ratio: '16:9' }, settings);
  assert.equal(ratio.aspect_ratio, '16:9');
  assert.equal(ratio.size, undefined);
  assert.equal(domain.resolveRequest('image', { ...mini, model: 'image-02' }, settings).size, undefined);
  assert.throws(() => domain.resolveRequest('image', { ...mini, model: 'image-02', size: '1024x1024' }, settings), /限 image-01/);
  assert.throws(() => domain.resolveRequest('image', { ...mini, size: '1024x1024', aspect_ratio: '16:9' }, settings), /请选择其一/);
  assert.equal(domain.resolveRequest('image', { prompt: 'test', provider: 'xai' }, settings).size, '1024x1536');
  assert.equal(domain.resolveRequest('video', { prompt: 'test', provider: 'xai' }, settings).size, undefined);
  assert.throws(() => domain.resolveRequest('video', { prompt: 'test', size: 'auto' }, settings), /不支持/);
});

test('persisted size map accepts valid provider and model IDs and ignores bad entries', async () => {
  const f = fake();
  const settings = {
    imageProvider: 'qwen', models: { 'image:qwen': 'Qwen/Image:plus' }, paths: { openai: '/own/models' },
    imageSizes: { 'qwen:Qwen/Image:plus': '1024 × 768', 'openai:broken': '0x0', 'openai:bad model ID': '1024x1024', 'minimax:image-02': '1024x1024', 'else:image-01': '1024x1024', 'nanobanana:nano-banana-pro': '1024x1024', 'openai:automatic': 'auto' },
  };
  f.preferences.set('settings', settings);
  const result = (await store.readState()).settings;
  assert.deepEqual(result.imageSizes, { 'qwen:Qwen/Image:plus': '1024x768' });
  assert.equal(result.models['image:qwen'], 'Qwen/Image:plus');
  assert.equal(result.paths.openai, '/own/models');
  assert.deepEqual(f.preferences.get('settings'), settings);
  assert.equal(f.requests.length, 0);
});

test('same-origin catalog derivation and catalog path boundary', () => {
  const openai = domain.providerOf('openai');
  const qwen = domain.providerOf('qwen');
  assert.equal(catalog.modelEndpoint(openai, 'https://gateway.invalid/custom/v1/images/generations'), 'https://gateway.invalid/custom/v1/models');
  assert.equal(catalog.operationEndpoint(openai, 'https://gateway.invalid/v1/chat/completions', '/v1/images/generations'), 'https://gateway.invalid/v1/images/generations');
  assert.equal(catalog.modelEndpoint(qwen, 'https://gateway.invalid/api/v1/services/aigc/text2image/image-synthesis'), 'https://gateway.invalid/compatible-mode/v1/models');
  assert.equal(catalog.modelEndpoint(domain.providerOf('minimax'), 'https://test.invalid'), null);
  assert.equal(catalog.modelEndpoint(openai, 'https://gateway.invalid/v1', '/custom/model-list'), 'https://gateway.invalid/custom/model-list');
  for (const path of ['//other.invalid/a','/../../models','https://other.invalid/v1/models','/a?k=x','/a/%2e%2e','/a/./models']) assert.throws(() => catalog.modelEndpoint(openai, 'https://gateway.invalid', path));
  assert.throws(() => catalog.parseEndpoint('https://name:password@gateway.invalid'));
  assert.throws(() => catalog.parseEndpoint('http://gateway.invalid'));
});

test('OpenAI-compatible addresses converge on one API base without changing the gateway prefix', () => {
  const openai = domain.providerOf('openai');
  const fixtures = [
    [' Gateway.INVALID ', 'https://gateway.invalid/v1'],
    ['https://gateway.invalid:443/', 'https://gateway.invalid/v1'],
    ['https://gateway.invalid/v1/', 'https://gateway.invalid/v1'],
    ['gateway.invalid:8443/v1/v1', 'https://gateway.invalid:8443/v1'],
    ['https://gateway.invalid/v1/v1/models', 'https://gateway.invalid/v1'],
    ['https://gateway.invalid/v1/chat/completions', 'https://gateway.invalid/v1'],
    ['https://gateway.invalid/v1/images/generations', 'https://gateway.invalid/v1'],
    ['https://gateway.invalid/v1/images/edits', 'https://gateway.invalid/v1'],
    ['https://gateway.invalid/responses', 'https://gateway.invalid/v1'],
    ['https://gateway.invalid/models', 'https://gateway.invalid/v1'],
    ['https://gateway.invalid/Team/Relay', 'https://gateway.invalid/Team/Relay/v1'],
    ['gateway.invalid/Team/Relay/v2/images/generations', 'https://gateway.invalid/Team/Relay/v2'],
    ['https://gateway.invalid/Team/Relay/V2/models', 'https://gateway.invalid/Team/Relay/V2'],
    ['[2001:db8::1]:8443/v1', 'https://[2001:db8::1]:8443/v1'],
  ];
  for (const [input, base] of fixtures) {
    assert.equal(catalog.normalizeConnectionBase(openai, input), base);
    assert.equal(catalog.normalizeConnectionBase(openai, base), base);
    assert.equal(catalog.modelEndpoint(openai, base), `${base}/models`);
    assert.equal(catalog.generationEndpoint(openai, base, 'image'), `${base}/images/generations`);
    if (/^https:\/\//i.test(input.trim())) {
      assert.equal(catalog.modelEndpoint(openai, input), `${base}/models`);
      assert.equal(catalog.generationEndpoint(openai, input, 'image'), `${base}/images/generations`);
    }
  }
  assert.equal(catalog.normalizeConnectionBase(openai, ''), '');
  for (const input of ['http://gateway.invalid', '//gateway.invalid', '/v1', 'fake-token-only', 'https://user:secret@gateway.invalid', 'https://gateway.invalid:65536', 'https://gateway.invalid/v1/../models', 'https://gateway.invalid/v1/models?token=fake', 'https://gateway.invalid/v1#models']) {
    assert.throws(() => catalog.normalizeConnectionBase(openai, input), /接口地址/);
  }
  assert.throws(() => catalog.parseEndpoint('gateway.invalid'));
});

test('endpoint completion leaves native provider routes unchanged', () => {
  const fixtures = [
    ['qwen', 'gw.invalid/relay/api/v1/services/aigc/text2image/image-synthesis', '/relay/compatible-mode/v1/models', '/relay/api/v1/services/aigc/text2image/image-synthesis'],
    ['zhipu', 'https://gw.invalid/relay/api/paas/v4', null, '/relay/api/paas/v4/images/generations'],
    ['xai', 'https://gw.invalid/relay/v1', '/relay/v1/models', '/relay/v1/images/generations'],
    ['minimax', 'gw.invalid/relay/v1/image_generation', null, '/relay/v1/image_generation'],
    ['nanobanana', 'gw.invalid/relay/v1/draw/nano-banana', null, '/relay/v1/draw/nano-banana'],
  ];
  const origin = 'https://gw.invalid';
  for (const [id, input, models, image] of fixtures) {
    const provider = domain.providerOf(id);
    const base = catalog.normalizeConnectionBase(provider, input);
    assert.equal(catalog.modelEndpoint(provider, base), models && origin + models);
    assert.equal(catalog.generationEndpoint(provider, base, 'image'), origin + image);
  }
  assert.equal(catalog.generationEndpoint(domain.providerOf('xai'), origin + '/relay/v1', 'video'), origin + '/relay/v1/videos/generations');
});

test('catalog parses, filters, deduplicates and bounds upstream responses', () => {
  const list = { models: [{ id: 'gpt-image-2.5-sunburst' }, { name: 'qwen-image-plus' }, { id: 'chat-1' }, { id: 'qwen-image-plus' }, { id: 'Display Label' }, { id: 'model-x', output_modalities: ['video'] }], has_more: true };
  const values = catalog.parseCatalog(list);
  assert.equal(values.models.length, 4);
  assert.equal(values.models[0].image, true);
  assert.equal(values.models.at(-1).id, 'chat-1');
  assert.equal(values.models.find(m => m.id === 'model-x').video, true);
  assert.equal(values.partial, true);
  assert.equal(catalog.parseCatalog(Array.from({ length: 40 }, (_, i) => `image-${i}`), 8).models.length, 8);
  assert.throws(() => catalog.parseCatalog({ nope: 'unsupported' }));
});

test('old workbench settings never configure the studio or authorize a request', async () => {
  const f = fake();
  f.values.set('image_workbench:OPENAI_API_KEY', 'fake-other-product-key');
  f.values.set('image_workbench:OPENAI_API_BASE_URL', 'https://other-product.invalid/v1');
  f.values.set('image_workbench:BEEIMG_API_KEY', 'fake-other-product-beeimg');
  const openai = domain.providerOf('openai');
  assert.deepEqual(await host.credentials(openai), { key: '', base: openai.base, mode: 'unset', beeimg: '', localBase: '' });
  const statuses = (await tools.get_settings()).data.providers;
  assert.ok(statuses.every(p => !p.configured && p.mode === 'unset'));
  assert.equal((await tools.fetch_models({ provider: openai.id })).success, false);
  assert.equal((await tools.generate_image({ prompt: '波浪', provider: openai.id })).success, false);
  f.own('minimax', 'fake-studio-minimax');
  f.files.set('/mock/input.png', png);
  const ref = await tools.generate_image({ prompt: 'test reference', provider: 'minimax', reference_images: ['/mock/input.png'], allow_reference_upload: true });
  assert.equal(ref.success, false);
  assert.match(ref.issue.message, /Beeimg API Key/);
  assert.equal(f.requests.length, 0);
  assert.equal(f.upload.length, 0);
  assert.ok(f.envOperations.length > 0);
  assert.ok(f.envOperations.every(([, owner]) => owner === 'image_workbench_plus'));
});

test('studio save and clear affect only its own connection and keep default model', async () => {
  const f = fake();
  const provider = domain.providerOf('openai');
  f.values.set('image_workbench:OPENAI_API_KEY', 'fake-other-product-key');
  f.values.set('image_workbench:OPENAI_API_BASE_URL', 'https://other-product.invalid/v1');
  await tools.set_default({ provider: 'openai', model: 'test-image-model' });
  await assert.rejects(host.saveCredentials(provider, '', 'https://studio.invalid', ''), /同时填入/);
  await ipc.handleStudioMessage({ command: 'save_connection', params: { provider: 'openai', key: 'fake-studio-token', base: 'https://studio.invalid/v1', beeimg: '' } });
  const config = await ipc.handleStudioMessage({ command: 'connection', params: { provider: 'openai' } });
  assert.deepEqual(config, { base: 'https://studio.invalid/v1', localBase: 'https://studio.invalid/v1', mode: 'local', key: 'fake-studio-token', beeimg: '' });
  const reply = await tools.get_settings();
  const state = await ipc.handleStudioMessage({ command: 'state' });
  assert.equal(reply.data.providers[0].mode, 'local');
  assert.doesNotMatch(JSON.stringify({ state, reply }), /fake-studio-token|fake-other-product-key/);
  await tools.fetch_models({ provider: 'openai' });
  const cached = (await store.readState()).catalogs.openai;
  const writes = f.envOperations.filter(([op]) => op === 'write').length;
  const again = await ipc.handleStudioMessage({ command: 'save_connection', params: { provider: 'openai', key: 'fake-studio-token', base: 'https://studio.invalid/v1', beeimg: '' } });
  assert.deepEqual(again, config);
  assert.equal(f.envOperations.filter(([op]) => op === 'write').length, writes);
  assert.deepEqual((await store.readState()).catalogs.openai, cached);
  const cleared = await ipc.handleStudioMessage({ command: 'clear_connection', params: { provider: 'openai' } });
  assert.equal(cleared.key, '');
  assert.equal((await host.credentials(provider)).mode, 'unset');
  assert.equal((await host.credentials(provider)).base, provider.base);
  assert.equal((await tools.preview_request({ prompt: 'test' })).data.model, 'test-image-model');
  assert.equal(f.values.get('image_workbench:OPENAI_API_KEY'), 'fake-other-product-key');
  assert.equal(f.values.get('image_workbench:OPENAI_API_BASE_URL'), 'https://other-product.invalid/v1');
  assert.ok(f.envOperations.every(([, owner]) => owner === 'image_workbench_plus'));
});

test('an equivalent API address can be normalized without reentering the key or clearing the catalog', async () => {
  const f = fake(() => ({ data: [{ id: 'image-model' }] }));
  f.own('openai', 'fake-own-token', 'https://gateway.invalid/Team/v1');
  const params = { provider: 'openai', base: 'gateway.invalid/Team/v1/v1/models/', key: '', beeimg: '' };
  assert.equal((await tools.fetch_models({ provider: 'openai' })).success, true);
  const cached = (await store.readState()).catalogs.openai;
  const result = await ipc.handleStudioMessage({ command: 'save_connection', params });
  assert.equal(result.base, 'https://gateway.invalid/Team/v1');
  assert.equal(result.key, 'fake-own-token');
  assert.deepEqual((await store.readState()).catalogs.openai, cached);
  await assert.rejects(ipc.handleStudioMessage({ command: 'save_connection', params: { ...params, base: 'other.invalid/Team/v1' } }), /同时填入/);
  assert.equal((await host.credentials(domain.providerOf('openai'))).base, result.base);
  await ipc.handleStudioMessage({ command: 'save_connection', params: { ...params, key: 'fake-new-token', base: 'other.invalid/Team/v2/images/generations' } });
  assert.equal((await host.credentials(domain.providerOf('openai'))).base, 'https://other.invalid/Team/v2');
  assert.deepEqual((await store.readState()).catalogs, {});
  assert.equal(f.requests.length, 1);
});

test('saved dimensions are scoped by model and provider and applied by both preview and submission', async () => {
  const f = fake();
  const provider = 'openai', model = 'relay/Image:Main';
  f.own(provider, 'fake-image-token', 'https://gateway.invalid/v1');
  f.preferences.set('settings', { imageProvider: provider, models: { 'image:openai': model }, paths: {} });
  const prompt = 'draw a coastline';
  assert.equal((await tools.preview_request({ prompt })).data.size, null);
  assert.equal(f.preferences.get('settings').imageSizes, undefined);
  assert.equal((await tools.get_settings()).data.default_size, null);
  assert.deepEqual((await tools.set_default_size({ provider, model, size: ' 1536 × 1024 ' })).data, { provider, model, size: '1536x1024' });
  await ipc.handleStudioMessage({ command: 'set_default_size', params: { provider: 'qwen', model, size: '1024x768' } });
  await tools.set_default_size({ provider, model: 'another-image', size: '1024x1536' });
  const statuses = (await tools.get_settings()).data;
  assert.equal(statuses.default_model, model);
  assert.equal(statuses.default_size, '1536x1024');
  assert.equal((await tools.preview_request({ prompt })).data.size, '1536x1024');
  assert.equal((await tools.preview_request({ prompt, model: 'another-image' })).data.size, '1024x1536');
  assert.equal((await tools.preview_request({ prompt, model: 'relay/image:main' })).data.size, null);
  assert.equal((await tools.preview_request({ prompt, provider: 'qwen', model })).data.size, '1024x768');
  assert.equal((await tools.preview_request({ prompt, size: 'auto' })).data.size, null);
  assert.equal((await tools.preview_request({ prompt, size: '1024X1024' })).data.size, '1024x1024');
  assert.equal(f.requests.length, 0);
  assert.equal((await tools.generate_image({ prompt })).success, true);
  assert.equal((await tools.generate_image({ prompt, size: '1024x1024' })).success, true);
  assert.equal((await tools.generate_image({ prompt, size: 'auto' })).success, true);
  assert.deepEqual(f.requests.map(req => [req.method, req.body.model, req.body.size]), [
    ['POST', model, '1536x1024'], ['POST', model, '1024x1024'], ['POST', model, undefined],
  ]);
  assert.deepEqual((await store.readState()).entries.map(entry => entry.request.size).sort(), ['1024x1024', '1536x1024', 'auto']);
  assert.equal((await tools.get_settings()).data.default_size, '1536x1024');
  assert.deepEqual((await tools.set_default_size({ provider, model, size: 'auto' })).data, { provider, model, size: null });
  assert.equal((await tools.preview_request({ prompt })).data.size, null);
  assert.equal((await tools.preview_request({ prompt, model: 'another-image' })).data.size, '1024x1536');
  assert.equal((await tools.preview_request({ prompt, provider: 'qwen', model })).data.size, '1024x768');
  assert.ok(f.envOperations.every(([op]) => op === 'read'));
});

test('invalid default image sizes fail without overwriting preferences or sending any request', async () => {
  const f = fake();
  const provider = 'openai', model = 'test-image';
  await tools.set_default_size({ provider, model, size: '1024x1024' });
  const original = structuredClone(f.preferences.get('settings'));
  for (const size of ['', '0x1024', '100000x1024', '1024x1024x1024', '16:9', null, 1024, undefined]) {
    await assert.rejects(tools.set_default_size({ provider, model, size }), /像素尺寸格式/);
  }
  await assert.rejects(tools.set_default_size({ provider: 'nanobanana', model: 'nano-banana-pro', size: '1024x1024' }), /不支持/);
  await assert.rejects(tools.set_default_size({ provider: 'minimax', model: 'image-01', size: '513x1024' }), /512–2048/);
  await assert.rejects(tools.set_default_size({ provider: 'minimax', model: 'image-02', size: '1024x1024' }), /不支持/);
  assert.deepEqual(f.preferences.get('settings'), original);
  assert.equal((await tools.generate_image({ provider, model, prompt: 'test', size: 'bad' })).success, false);
  assert.equal(f.requests.length, 0);
});

test('prior automatic presets and history keep automatic sizing when replayed', async () => {
  const f = fake();
  const request = { provider: 'openai', model: 'gpt-image-1', prompt: 'test' };
  f.own('openai', 'fake-token');
  await service.savePreset('legacy automatic', 'image', request);
  await tools.generate_image(request);
  await tools.set_default_size({ ...request, size: '1536x1024' });
  const snapshot = await store.readState();
  assert.equal(snapshot.presets[0].request.size, undefined);
  assert.equal(snapshot.entries[0].request.size, undefined);
  for (const recipe of [snapshot.presets[0], snapshot.entries[0]]) {
    const result = await tools.generate_image(domain.replayRequest(recipe));
    assert.equal(result.success, true);
    assert.equal(f.requests.at(-1).body.size, undefined);
  }
  await service.savePreset('inherits at save time', 'image', request);
  await tools.set_default_size({ ...request, size: '1024x1536' });
  const saved = (await store.readState()).presets[0];
  assert.equal(saved.request.size, '1536x1024');
  assert.equal((await tools.generate_image(domain.replayRequest(saved))).success, true);
  assert.equal(f.requests.at(-1).body.size, '1536x1024');
});

test('a catalog cached before separation is not reused; fresh results are cached locally', async () => {
  const f = fake(() => ({ data: [{ id: 'studio-image-model' }] }));
  const stale = { models: [{ id: 'other-product-model', image: true, video: false }], fetchedAt: 1, partial: false };
  f.preferences.set('catalogs', { openai: stale });
  assert.deepEqual((await store.readState()).catalogs, {});
  f.own('openai', 'fake-studio-token', 'https://studio.invalid/v1');
  assert.equal((await tools.fetch_models({ provider: 'openai' })).success, true);
  assert.equal((await store.readState()).catalogs.openai.models[0].id, 'studio-image-model');
  await ipc.handleStudioMessage({ command: 'clear_connection', params: { provider: 'openai' } });
  assert.deepEqual((await store.readState()).catalogs, {});
});

test('mocked workflow: fetch once, save default, two independent tool calls use it', async () => {
  const f = fake(req => req.method === 'GET' ? { data: [{ id: 'gpt-image-2.5-sunburst' }, { id: 'chat-model' }] } : { data: [{ b64_json: png }] });
  f.own('openai', 'fake-token', 'https://gateway.invalid/v1/chat/completions');
  const list = await tools.fetch_models({ provider: 'openai' });
  assert.equal(list.data.models[0].id, 'gpt-image-2.5-sunburst');
  assert.equal(f.requests[0].url, 'https://gateway.invalid/v1/models');
  assert.equal(f.transport.followRedirects, false);
  f.setConflicts(2);
  await tools.set_default({ provider: 'openai', model: list.data.models[0].id });
  assert.equal((await tools.preview_request({ prompt: '测试' })).data.model, list.data.models[0].id);
  const result = await tools.generate_image({ prompt: '海岸，鹈鹕与单车' });
  assert.equal(result.success, true); assert.equal(result.data.assets.length, 1);
  assert.match(result.data.markdown, /^!\[/);
  assert.equal(f.requests.filter(r => r.method === 'POST').length, 1);
  assert.equal(f.requests.at(-1).body.model, list.data.models[0].id);
  assert.equal(f.requests.at(-1).url, 'https://gateway.invalid/v1/images/generations');
  const state = await store.readState();
  assert.equal(state.entries[0].id, result.data.id);
  assert.equal(state.catalogs.openai.models.length, 2);
  assert.ok(f.closes() >= 6);
});

test('offline preview, custom directory and live request builders agree on the same routes', async () => {
  const f = fake(req => req.method === 'GET' ? { data: [{ id: 'fixture-image' }] } : { data: [{ b64_json: png }] });
  f.own('openai', 'fake-connection-key', 'https://gateway.invalid/Team/v2/images/generations');
  const params = { provider: 'openai', prompt: 'test prompt' };
  const image = 'https://gateway.invalid/Team/v2/images/generations';
  const auto = await tools.preview_request(params);
  assert.equal(auto.data.catalog_endpoint, 'https://gateway.invalid/Team/v2/models');
  assert.equal(auto.data.generation_endpoint, image);
  await service.saveCatalogPath('openai', '/directory/available/');
  const preview = await tools.preview_request(params);
  assert.equal(preview.data.catalog_endpoint, 'https://gateway.invalid/directory/available/');
  assert.equal(preview.data.generation_endpoint, image);
  assert.doesNotMatch(JSON.stringify(preview), /fake-connection-key|test prompt/);
  assert.equal(f.requests.length, 0);
  assert.equal((await tools.fetch_models(params)).success, true);
  assert.equal((await tools.generate_image(params)).success, true);
  assert.deepEqual(f.requests.map(({ method, url }) => ({ method, url })), [
    { method: 'GET', url: preview.data.catalog_endpoint }, { method: 'POST', url: preview.data.generation_endpoint },
  ]);
});

test('catalog 401 uses the saved key once and leaves that connection intact', async () => {
  const key = 'fake-test-credential';
  const f = fake(() => ({ __status: 401, __headers: { 'X-Request-ID': key }, __body: { error: { message: `invalid token: ${key}` } } }));
  f.own('openai', key, 'https://gateway.invalid/v1');
  const reply = await tools.fetch_models({ provider: 'openai' });
  assert.equal(reply.success, false);
  assert.match(reply.issue.message, /HTTP 401/);
  assert.deepEqual(reply.issue.request, { method: 'GET', url: 'https://gateway.invalid/v1/models' });
  assert.equal(reply.issue.requestId, undefined);
  assert.doesNotMatch(JSON.stringify(reply), /fake-test-credential/);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].method, 'GET');
  assert.equal(f.requests[0].url, 'https://gateway.invalid/v1/models');
  assert.equal(f.requests[0].headers.Authorization, `Bearer ${key}`);
  assert.equal((await host.credentials(domain.providerOf('openai'))).key, key);
  assert.deepEqual((await store.readState()).catalogs, {});
  assert.ok(f.envOperations.every(([op]) => op === 'read'));
});

test('route diagnostics do not echo an API key accidentally included in a path', async () => {
  const f = fake(() => ({ __status: 401 }));
  const key = 'fake-secret-path';
  f.own('openai', key, `https://gateway.invalid/${key}/v1`);
  const preview = await tools.preview_request({ prompt: 'test prompt' });
  assert.doesNotMatch(JSON.stringify(preview), /fake-secret-path/);
  assert.match(preview.data.generation_endpoint, /\[已隐藏\]/);
  assert.equal(f.requests.length, 0);
  const reply = await tools.fetch_models({});
  assert.doesNotMatch(JSON.stringify(reply), /fake-secret-path/);
  assert.match(reply.issue.request.url, /\[已隐藏\]/);
});

test('catalog path errors show the actual URL without trying a second route', async () => {
  for (const code of [404, 405]) {
    const f = fake(() => ({ __status: code }));
    f.own('openai', 'fake-route-token');
    await service.saveCatalogPath('openai', '/gateway/catalog');
    const reply = await tools.fetch_models({ provider: 'openai' });
    assert.equal(reply.success, false);
    assert.match(reply.issue.message, new RegExp(`HTTP ${code}`));
    assert.deepEqual(reply.issue.request, { method: 'GET', url: 'https://api.openai.com/gateway/catalog' });
    assert.equal(f.requests.length, 1);
  }
});

test('route failure is sanitized and only one request is billed; gallery removal preserves files', async () => {
  const secret = 'fake-internal-secret';
  let good = false;
  const f = fake(() => good ? { data: [{ b64_json: png }] } : { __status: 503, __body: { error: { code: 'no_eligible_routing_group', message: `${secret}, request id: abcdefghi12345` } } });
  f.own('openai', 'fake-token');
  const result = await tools.generate_image({ prompt: 'draw a bike' });
  assert.equal(result.success, false);
  assert.match(result.issue.message, /路由/);
  assert.equal(result.issue.requestId, 'abcdefghi12345');
  assert.doesNotMatch(JSON.stringify(result), /fake-internal-secret/);
  assert.equal(f.requests.length, 1);
  assert.equal((await store.readState()).entries[0].assets.length, 0);
  good = true;
  const second = await tools.generate_image({ prompt: 'try again' });
  await service.toggleFavorite(second.data.id);
  assert.equal((await store.readState()).entries.find(item => item.id === second.data.id).favorite, true);
  await service.removeEntry(second.data.id);
  assert.equal(f.files.has(second.data.assets[0].uri), true);
  assert.equal((await store.readState()).entries.some(item => item.id === second.data.id), false);
});

test('presets lose reference addresses, but local uploads require affirmative confirmation', async () => {
  const f = fake(() => ({ base_resp: { status_code: 0 }, data: { image_base64: [png, png] } }));
  f.own('minimax', 'fake-token');
  f.values.set('image_workbench_plus:BEEIMG_API_KEY', 'fake-beeimg');
  const path = '/mock/input.png'; f.files.set(path, png);
  const input = { provider: 'minimax', prompt: 'paint my reference', reference_images: [path], count: 2 };
  await service.savePreset('参考插画', 'image', input);
  const before = await store.readState();
  assert.equal(before.presets[0].reference, 'reference_images');
  assert.equal(before.presets[0].request.reference_images, undefined);
  assert.equal((await tools.generate_image(input)).success, false);
  assert.equal(f.requests.length, 0); assert.equal(f.upload.length, 0);
  const outcome = await tools.generate_image({ ...input, allow_reference_upload: true });
  assert.equal(outcome.success, true); assert.equal(outcome.data.assets.length, 2); assert.equal(f.upload.length, 1);
  const after = await store.readState();
  assert.doesNotMatch(JSON.stringify(after), /\/mock\/input\.png|https:\/\/assets\.invalid\/input/);
  assert.equal(after.entries[0].request.count, 2);
  assert.deepEqual(f.requests[0].body.subject_reference, [{ type: 'character', image_file: 'https://assets.invalid/input.png' }]);
});

test('partial save cleans up files; export path validation prevents escaping outputs', async () => {
  const f = fake(() => ({ data: [{ b64_json: png }, { b64_json: 'not valid!' }] }));
  f.own('openai', 'fake-token');
  const reply = await tools.generate_image({ prompt: 'failed local save' });
  assert.equal(reply.success, false); assert.equal(f.files.size, 0);
  assert.equal(adapters.isAssetPath(`${root}/outputs/../config.png`, root), false);
  await assert.rejects(service.outputBytes('/other/file.png'));
});

test('provider adapters submit one job and poll existing tasks', async () => {
  const f = fake(req => {
    if (req.url.endsWith('/image-synthesis')) return { output: { task_id: 'qwen-task' } };
    if (req.url.endsWith('/tasks/qwen-task')) return { output: { task_status: 'SUCCEEDED', results: [{ url: 'https://assets.invalid/q.png' }] } };
    if (req.url.endsWith('/draw/nano-banana')) return { code: 0, data: { id: 'grsai-task' } };
    if (req.url.endsWith('/draw/result')) return { code: 0, data: { status: 'succeeded', results: [{ url: 'https://assets.invalid/n.png' }] } };
    if (req.url.endsWith('/videos/generations')) return { request_id: 'xai-task' };
    if (req.url.endsWith('/videos/xai-task')) return { status: 'done', video: { url: 'https://assets.invalid/x.mp4' } };
    if (req.url.endsWith('/v4/images/generations')) return { data: [{ url: 'https://assets.invalid/z.png' }] };
    throw Error('unexpected route');
  });
  for (const id of ['qwen', 'nanobanana', 'xai', 'zhipu']) f.own(id, 'fake-token');
  assert.equal((await tools.generate_image({ provider: 'qwen', prompt: 'qwen', size: '1024x768' })).success, true);
  assert.equal((await tools.generate_image({ provider: 'nanobanana', prompt: 'nano', resolution: '2K' })).success, true);
  assert.equal((await tools.generate_image({ provider: 'zhipu', prompt: 'glm' })).success, true);
  assert.equal((await tools.generate_video({ prompt: 'xai', duration: 5 })).success, true);
  assert.equal(f.requests.find(r => r.url.endsWith('/image-synthesis')).body.parameters.size, '1024*768');
  assert.equal(f.requests.filter(r => r.url.endsWith('/videos/generations')).length, 1);
  assert.equal(f.requests.filter(r => r.method === 'DOWNLOAD').length, 4);
});

function fakeScreen() {
  const values = new Map(), refs = new Map(), effects = new Map();
  const modifier = new Proxy({}, { get: () => () => modifier });
  const ctx = {
    UI: new Proxy({}, { get: (_, type) => (props, children) => ({ type, props, children }) }), Modifier: modifier,
    Theme: { getCurrent: () => ({ brightness: 'light' }), subscribe: () => () => {} },
    useState(key, fallback) { if (!values.has(key)) values.set(key, fallback); return [values.get(key), value => values.set(key, value)]; },
    useRef(key, fallback) { if (!refs.has(key)) refs.set(key, { current: fallback }); return refs.get(key); },
    useEffect(key, setup, deps) {
      const previous = effects.get(key), next = JSON.stringify(deps);
      if (previous?.deps === next) return;
      previous?.cleanup?.(); effects.set(key, { deps: next, cleanup: setup() });
    },
  };
  function find(node, label) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const child of node) { const found = find(child, label); if (found) return found; } return; }
    if (node.props?.label === label || node.props?.text === label || node.props?.onClick && node.children?.props?.text === label) return node;
    return find(node.children, label);
  }
  return { values, find: label => find(Workbench(ctx), label) };
}

test('compose page switches, discovers models and saves the chosen model', async () => {
  const f = fake(() => ({ data: [{ id: 'gpt-image-2.5-sunburst' }] }));
  f.own('openai', 'fake-token');
  const screen = fakeScreen();
  screen.find('创作'); await new Promise(resolve => setImmediate(resolve));
  await screen.find('获取上游模型').props.onClick();
  screen.find('gpt-image-2.5-sunburst').props.onClick();
  await screen.find('设为默认').props.onClick();
  assert.equal((await tools.preview_request({ prompt: 'check' })).data.model, 'gpt-image-2.5-sunburst');
  await screen.find('图库').props.onClick(); assert.ok(screen.find('搜索提示词、模型或服务商'));
  await openSettings(screen);
  assert.equal(screen.find('API Key').props.value, 'fake-token');
});

const settle = () => new Promise(resolve => setImmediate(resolve));
async function openSettings(screen) {
  await screen.find('设置').props.onClick();
  screen.find('API Key'); await settle();
}

async function newSettingsScreen() {
  const screen = fakeScreen();
  screen.find('创作'); await settle();
  await openSettings(screen);
  return screen;
}

test('creator saves and clears model size locally and resets one-off overrides on success', async () => {
  const f = fake();
  f.own('openai', 'fake-token');
  const newCreator = async () => {
    const screen = fakeScreen();
    screen.find('创作'); await settle();
    return screen;
  };
  const screen = await newCreator();
  assert.ok(screen.find('模型默认尺寸：未设置'));
  const save = () => screen.find('保存为该模型默认尺寸').props;
  assert.equal(save().enabled, false);
  screen.find('自定义像素尺寸').props.onValueChange('bad');
  assert.equal(save().enabled, false);
  assert.ok(screen.find('像素尺寸格式为 1024x1024。'));
  screen.find('1536x1024').props.onClick();
  await save().onClick();
  assert.ok(screen.find('模型默认尺寸：1536x1024'));
  assert.ok(screen.find('本次：1536x1024'));
  assert.equal((await tools.preview_request({ prompt: 'check' })).data.size, '1536x1024');
  assert.equal(f.requests.length, 0);
  screen.find('1024x1536').props.onClick();
  screen.find('API 模型 ID').props.onValueChange('other-image');
  assert.ok(screen.find('模型默认尺寸：未设置'));
  assert.ok(screen.find('本次：自动'));
  screen.find('API 模型 ID').props.onValueChange('gpt-image-1');
  assert.ok(screen.find('本次：1536x1024'));
  screen.find('提示词').props.onValueChange('test');
  screen.find('仅本次自动').props.onClick();
  assert.ok(screen.find('本次：自动'));
  await screen.find('生成图片').props.onClick();
  assert.equal(f.requests[0].body.size, undefined);
  assert.ok(screen.find('本次：1536x1024'));
  screen.find('1024x1536').props.onClick();
  await screen.find('生成图片').props.onClick();
  assert.equal(f.requests[1].body.size, '1024x1536');
  assert.ok(screen.find('本次：1536x1024'));
  const reopened = await newCreator();
  assert.ok(reopened.find('本次：1536x1024'));
  await reopened.find('清除默认尺寸').props.onClick();
  assert.ok(reopened.find('模型默认尺寸：未设置'));
  assert.equal((await tools.preview_request({ prompt: 'check' })).data.size, null);
  assert.equal(f.requests.length, 2);
  reopened.find('视频').props.onClick();
  assert.equal(reopened.find('保存为该模型默认尺寸'), undefined);
});

test('external default changes clear a prior draft size instead of applying it to a different model', async () => {
  const f = fake();
  const screen = fakeScreen();
  screen.find('创作'); await settle();
  screen.find('1024x1536').props.onClick();
  await screen.find('图库').props.onClick();
  await tools.set_default({ provider: 'openai', model: 'a-different-model' });
  await screen.find('创作').props.onClick();
  assert.equal(screen.find('API 模型 ID').props.value, 'a-different-model');
  assert.ok(screen.find('本次：自动'));
  assert.equal(f.requests.length, 0);
});

test('settings displays the saved key, keeps it on save and reentry, and hides only on request', async () => {
  const f = fake();
  f.own('openai', 'fake-old', 'https://original.invalid/v1');
  f.own('qwen', 'fake-qwen');
  const screen = await newSettingsScreen();
  const key = () => screen.find('API Key').props;
  assert.equal(key().value, 'fake-old');
  assert.equal(key().isPassword, false);
  screen.find('隐藏密钥').props.onClick();
  assert.equal(key().isPassword, true);
  screen.find('显示密钥').props.onClick();
  assert.equal(key().isPassword, false);

  // A loaded value is not a new credential for an edited address.
  screen.find('本扩展接口地址（可选）').props.onValueChange('https://next.invalid/v1/');
  await screen.find('保存接口配置').props.onClick();
  assert.match(screen.values.get('problem').message, /同时填入/);
  assert.equal(key().value, 'fake-old');
  assert.equal((await host.credentials(domain.providerOf('openai'))).base, 'https://original.invalid/v1');
  assert.ok(f.envOperations.every(([op]) => op === 'read'));

  key().onValueChange('  fake-new  ');
  await screen.find('保存接口配置').props.onClick();
  assert.equal(key().value, 'fake-new');
  assert.equal(screen.find('本扩展接口地址（可选）').props.value, 'https://next.invalid/v1');
  assert.equal(key().isPassword, false);
  key().onValueChange('');
  await screen.find('保存接口配置').props.onClick();
  assert.equal(key().value, 'fake-new');

  screen.find('通义千问').props.onClick();
  assert.equal(screen.find('API Key'), undefined);
  await settle();
  assert.equal(key().value, 'fake-qwen');
  screen.find('OpenAI / 兼容接口').props.onClick(); screen.find('API Key'); await settle();
  assert.equal(key().value, 'fake-new');
  const reopened = await newSettingsScreen();
  assert.equal(reopened.find('API Key').props.value, 'fake-new');
  reopened.find('清除服务商连接').props.onClick();
  await reopened.find('确认清除').props.onClick();
  assert.equal(reopened.find('API Key').props.value, '');
});

test('settings previews completed URLs and tests only saved settings', async () => {
  const f = fake(() => ({ __status: 401 }));
  f.own('openai', 'fake-keep-visible', 'https://gateway.invalid/API/v1');
  const screen = await newSettingsScreen();
  const testButton = () => screen.find('测试连接 / 获取目录').props;
  const base = () => screen.find('本扩展接口地址（可选）').props;
  assert.ok(screen.find('模型目录 · GET https://gateway.invalid/API/v1/models'));
  assert.ok(screen.find('生图 · POST https://gateway.invalid/API/v1/images/generations'));
  assert.equal(testButton().enabled, true);
  base().onValueChange('gateway.invalid/API/v1/v1/images/generations/');
  assert.ok(screen.find('待保存的请求地址'));
  assert.equal(testButton().enabled, false);
  await screen.find('保存接口配置').props.onClick();
  assert.equal(base().value, 'https://gateway.invalid/API/v1');
  assert.equal(screen.find('API Key').props.value, 'fake-keep-visible');
  assert.ok(screen.find('实际请求地址'));
  assert.equal(testButton().enabled, true);

  screen.find('自定义模型目录路径（可选）').props.onValueChange('/alt/models');
  assert.ok(screen.find('模型目录 · GET https://gateway.invalid/alt/models'));
  assert.equal(testButton().enabled, false);
  await screen.find('保存目录路径').props.onClick();
  assert.equal(testButton().enabled, true);
  assert.equal(f.requests.length, 0);
  await testButton().onClick();
  assert.ok(screen.find('本次请求：GET https://gateway.invalid/alt/models'));
  assert.ok(screen.find('模型目录拒绝鉴权（HTTP 401）。'));
  assert.equal(f.requests.length, 1);
  assert.equal(screen.find('API Key').props.value, 'fake-keep-visible');
});

test('Beeimg key is reloaded only for supported services and cleared independently', async () => {
  const f = fake();
  f.own('minimax', 'fake-minimax');
  f.own('nanobanana', 'fake-nano');
  f.values.set('image_workbench_plus:BEEIMG_API_KEY', 'fake-image-host');
  const screen = await newSettingsScreen();
  assert.equal(screen.find('Beeimg API Key'), undefined);
  screen.find('MiniMax').props.onClick(); screen.find('API Key'); await settle();
  assert.equal(screen.find('Beeimg API Key').props.value, 'fake-image-host');
  assert.equal(screen.find('Beeimg API Key').props.isPassword, false);
  screen.find('Beeimg API Key').props.onValueChange('fake-image-host2');
  await screen.find('保存接口配置').props.onClick();
  assert.equal(screen.find('Beeimg API Key').props.value, 'fake-image-host2');
  screen.find('Nano Banana').props.onClick(); screen.find('API Key'); await settle();
  assert.equal(screen.find('Beeimg API Key').props.value, 'fake-image-host2');
  screen.find('清除 Beeimg 密钥').props.onClick();
  await screen.find('确认清除').props.onClick();
  assert.equal(screen.find('Beeimg API Key').props.value, '');
  assert.equal(screen.find('API Key').props.value, 'fake-nano');
});

test('main runtime registers IPC during module evaluation, not only during manifest registration', () => {
  const channels = new Map();
  global.ToolPkg = { ipc: { on: (name, handler) => channels.set(name, handler) } };
  const registered = require('../dist/.compiled/main');
  assert.equal(typeof registered.registerToolPkg, 'function');
  assert.equal(channels.get('image-workbench-plus.studio'), ipc.handleStudioMessage);
});
