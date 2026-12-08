import type { ComposeDslContext, ComposeNode } from '../../types/v201/compose-dsl';
import { catalogPath, generationEndpoint, modelEndpoint, normalizeConnectionBase } from '../catalog';
import { defaultImageSize, defaultModel, freshSettings, fromForm, isModelId, LABELS, optionKeys, pixelSize, providerOf, PROVIDERS, replayRequest, STYLES, supportsImageSize, toForm } from '../domain';
import type { Catalog, Entry, Fields, Issue, Kind, Option, Preset, ProviderId, Recipe } from '../domain';
import { studioCall } from '../ui-client';
import type { ConnectionView, ViewState } from '../ipc';
import { design } from './design';

type Page = 'create' | 'gallery' | 'settings';
type Draft = { kind: Kind; provider: ProviderId; model: string | null; prompt: string; fields: Fields; confirmed: boolean };
// Only explicit edits are sent back on save; a displayed key is not a new credential for another address.
type ConnectionForm = { provider: ProviderId; saved: ConnectionView; base: string; key?: string; beeimg?: string };
const connectionForm = (provider: ProviderId, saved: ConnectionView): ConnectionForm => ({ provider, saved, base: saved.localBase });
const EMPTY: ViewState = { assetRoot: '', settings: freshSettings(), presets: [], entries: [], catalogs: {} };
const INITIAL: Draft = { kind: 'image', provider: 'openai', model: null, prompt: '', fields: {}, confirmed: false };
const PAGES: { id: Page; title: string; suffix: string }[] = [
  { id: 'create', title: '创作', suffix: '保存常用模型，专注画面。' },
  { id: 'gallery', title: '图库', suffix: '回看、收藏与复用作品。' },
  { id: 'settings', title: '设置', suffix: '管理接口和默认模型。' },
];
const imageSizeChoices = ['1024x1024', '1536x1024', '1024x1536'];
const galleryFilters = [['all', '全部'], ['favorite', '收藏'], ['image', '图片'], ['video', '视频'], ['failed', '失败']] as const;
const extMime: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', mp4: 'video/mp4' };
const formatTime = (value: number) => new Date(value).toLocaleString();
const fileName = (path: string) => path.split('/').pop() ?? 'studio';

export default function Workbench(ctx: ComposeDslContext): ComposeNode {
  const { UI } = ctx;
  const d = design(ctx), { c, m, body, micro, panel, flow, button, headline, chip, separator } = d;
  const [page, setPage] = ctx.useState<Page>('page', 'create');
  const [state, setState] = ctx.useState('studio_state', EMPTY);
  const [ready, setReady] = ctx.useState('ready', false);
  const [reopen, setReopen] = ctx.useState('recover_state', 0);
  const [draft, setDraft] = ctx.useState<Draft>('draft', INITIAL);
  const [settingsProvider, setSettingsProvider] = ctx.useState<ProviderId>('settings_provider', 'openai');
  const [connection, setConnection] = ctx.useState<ConnectionForm | null>('connection_form', null);
  const [showKeys, setShowKeys] = ctx.useState('show_keys', true);
  const [directory, setDirectory] = ctx.useState('directory_path', '');
  const [confirmClear, setConfirmClear] = ctx.useState<'connection' | 'beeimg' | null>('confirm_clear', null);
  const [advanced, setAdvanced] = ctx.useState('advanced', false);
  const [modelsOpen, setModelsOpen] = ctx.useState('models_open', false);
  const [modelSearch, setModelSearch] = ctx.useState('model_search', '');
  const [onlyRelevant, setOnlyRelevant] = ctx.useState('model_relevant', true);
  const [modelLimit, setModelLimit] = ctx.useState('model_limit', 14);
  const [modelResult, setModelResult] = ctx.useState<{ provider: ProviderId; data: Catalog } | null>('model_result', null);
  const [presetName, setPresetName] = ctx.useState('preset_name', '');
  const [presetId, setPresetId] = ctx.useState('preset_id', '');
  const [presetsOpen, setPresetsOpen] = ctx.useState('presets_open', false);
  const [gallerySearch, setGallerySearch] = ctx.useState('gallery_search', '');
  const [galleryFilter, setGalleryFilter] = ctx.useState('gallery_filter', 'all');
  const [galleryLimit, setGalleryLimit] = ctx.useState('gallery_limit', 8);
  const [expand, setExpand] = ctx.useState('expanded_entry', '');
  const [previewIndex, setPreviewIndex] = ctx.useState('preview_index', 0);
  const [removeId, setRemoveId] = ctx.useState('remove_id', '');
  const [latest, setLatest] = ctx.useState<Entry | null>('latest', null);
  const [status, setStatus] = ctx.useState('status', '');
  const [problem, setProblem] = ctx.useState<Issue | null>('problem', null);
  const [busy, setBusy] = ctx.useState('busy', '');
  const lock = ctx.useRef('studio_lock', false);
  const initializeRun = ctx.useRef('initialize_run', -1);
  const provider = providerOf(draft.provider);
  const confProvider = providerOf(settingsProvider);
  const config = connection?.provider === settingsProvider ? connection : null;
  const modelDefault = defaultModel(state.settings, draft.kind, provider);
  const model = draft.model ?? modelDefault;
  const activeModel = model.trim() || modelDefault;
  const sizeSupported = draft.kind === 'image' && supportsImageSize(provider, activeModel);
  const savedSize = sizeSupported ? defaultImageSize(state.settings, provider, activeModel) : undefined;
  const sizeInput = draft.fields.size?.trim() ?? '';
  let sizeCandidate: string | undefined, sizeError = '';
  if (sizeSupported && sizeInput && sizeInput !== 'auto') {
    try { sizeCandidate = pixelSize(sizeInput, provider, activeModel); }
    catch (cause) { sizeError = cause instanceof Error ? cause.message : '像素尺寸无效。'; }
  }
  const localRefs = (draft.fields.reference_images ?? '').split('\n').some(line => line.trim() && !/^https?:\/\//i.test(line.trim()));

  ctx.useEffect('studio_initial', () => {
    if (initializeRun.current === reopen) return () => {};
    initializeRun.current = reopen;
    let active = true;
    void studioCall('state', null).then(data => {
      if (!active) return;
      setState(data); setDraft({ ...INITIAL, provider: data.settings.imageProvider });
      setSettingsProvider(data.settings.imageProvider); setProblem(null); setReady(true);
    }, () => { if (active) setProblem({ message: '无法读取图像工坊配置。', advice: '返回后重新打开页面，确认插件存储可用。' }); });
    return () => { active = false; };
  }, [reopen]);

  ctx.useEffect('studio_connection', () => {
    setConnection(null); setConfirmClear(null);
    if (!ready || page !== 'settings') return () => {};
    let active = true;
    setDirectory(state.settings.paths[settingsProvider] ?? '');
    void studioCall('connection', { provider: settingsProvider }).then(value => {
      if (active) setConnection(connectionForm(settingsProvider, value));
    }, () => { if (active) setProblem({ message: '无法读取接口设置。' }); });
    return () => { active = false; };
  }, [ready, page, settingsProvider]);

  async function refresh() {
    const data = await studioCall('state', null);
    if (!draft.model?.trim() && sizeInput && defaultModel(data.settings, draft.kind, provider) !== activeModel) {
      const fields = { ...draft.fields };
      delete fields.size;
      setDraft({ ...draft, fields });
    }
    setState(data);
  }
  async function perform(label: string, task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(label); setProblem(null); setStatus('');
    try { await task(); }
    catch (cause) { setProblem({ message: cause instanceof Error ? cause.message : '操作未完成。' }); }
    finally { setBusy(''); lock.current = false; }
  }
  function action(text: string, fn: () => void | Promise<void>, style: 'primary' | 'outline' | 'quiet' | 'danger' = 'outline', enabled = true, full = false) {
    return button(text, fn, { style, enabled: !busy && ready && enabled, full });
  }
  async function changePage(target: Page) {
    if (lock.current || target === page) return;
    setProblem(null); setStatus('');
    if (ready) await perform('正在读取配置…', refresh);
    if (target === 'settings') setSettingsProvider(draft.provider);
    else setConnection(null);
    setPage(target);
  }
  function selectSettingsProvider(id: ProviderId) {
    if (lock.current || id === settingsProvider) return;
    setConnection(null); setConfirmClear(null); setProblem(null); setStatus('');
    setSettingsProvider(id);
  }
  function switchDraft(kind: Kind, id?: ProviderId) {
    const selected = kind === 'video' ? 'xai' : id ?? state.settings.imageProvider;
    if (kind === draft.kind && selected === draft.provider) return;
    setDraft({ ...draft, kind, provider: selected, model: null, fields: {}, confirmed: false });
    setProblem(null); setStatus(''); setModelsOpen(false); setModelSearch(''); setModelResult(null); setOnlyRelevant(true); setModelLimit(14); setPresetId(''); setPresetName('');
  }
  function selectModel(value: string) {
    const fields = { ...draft.fields };
    if ((value.trim() || modelDefault) !== activeModel) delete fields.size;
    setDraft({ ...draft, model: value, fields });
  }
  function field(key: Option, value: string) {
    const fields = { ...draft.fields, [key]: value };
    if (key === 'reference_video' && value.trim()) { delete fields.reference_image; delete fields.aspect_ratio; delete fields.resolution; delete fields.duration; }
    if (key === 'reference_image' && value.trim()) delete fields.reference_video;
    if (key === 'size') delete fields.aspect_ratio;
    if (key === 'aspect_ratio' && value.trim()) delete fields.size;
    setDraft({ ...draft, fields, confirmed: key === 'reference_images' ? false : draft.confirmed });
  }
  function apply(recipe: Recipe) {
    const request = replayRequest(recipe);
    const fields = toForm(request);
    setDraft({ kind: recipe.kind, provider: request.provider, model: request.model, prompt: request.prompt, fields, confirmed: false });
    setAdvanced(Object.keys(fields).some(key => key !== 'size') || !!recipe.reference); setPage('create');
    setModelsOpen(false); setModelSearch(''); setModelLimit(14); setProblem(null);
    setStatus(recipe.reference ? '已载入参数；参考文件没有保存在历史或预设中，请重新选择。' : '已载入描述和参数，可以继续编辑。');
  }
  function applyPreset(preset: Preset) { apply(preset); setPresetId(preset.id); setPresetName(preset.name); }
  function useStyle(text: string) {
    setDraft({ ...draft, prompt: draft.prompt.trim() ? `${draft.prompt.trim()}\n${text}` : text });
  }
  // Bind explicit dimensions to the model shown in this draft, not a default that may change in chat.
  const payload = () => fromForm(draft.kind, draft.provider, activeModel, draft.prompt, draft.fields, draft.confirmed);

  function chooseDefault() {
    return perform('正在保存默认模型…', async () => {
      setState(await studioCall('set_default', { kind: draft.kind, provider: draft.provider, model }));
      setDraft({ ...draft, model: null }); setStatus('已保存为默认模型。之后在工作台或聊天中生图无需重新选。');
    });
  }
  function changeDefaultSize(size: string) {
    if (!sizeSupported || !isModelId(activeModel)) return;
    const clear = size === 'auto';
    return perform(clear ? '正在清除默认尺寸…' : '正在保存默认尺寸…', async () => {
      setState(await studioCall('set_default_size', { provider: draft.provider, model: activeModel, size }));
      if (!clear) field('size', '');
      setStatus(clear ? `已清除 ${activeModel} 的默认尺寸。` : `已为 ${activeModel} 保存默认尺寸 ${size}。`);
    });
  }
  function getModels(id: ProviderId = draft.provider) {
    return perform('正在获取上游模型…', async () => {
      const reply = await studioCall('fetch_models', { provider: id });
      if (page === 'create') { setModelsOpen(true); setModelSearch(''); setModelLimit(14); }
      if (!reply.success) { setProblem(reply.issue); return; }
      setModelResult({ provider: id, data: reply.data }); await refresh(); setStatus(reply.message);
    });
  }
  function generateCurrent() {
    return perform(draft.kind === 'image' ? '正在生成图片…' : '正在生成视频…', async () => {
      const reply = await studioCall('generate', { kind: draft.kind, params: payload() });
      if (!reply.success) { setProblem(reply.issue); if (reply.entry) await refresh(); return; }
      setLatest(reply.data);
      if (sizeInput) field('size', '');
      setStatus(reply.data.warning ?? '生成完成，已存入图库。');
      try { await refresh(); } catch { setStatus('文件已生成，图库读取失败。请先复制结果引用。'); }
    });
  }
  function chooseImage(key: 'reference_images' | 'reference_image') {
    return perform('正在选择参考图…', async () => {
      const pick = await ctx.openFilePicker({ picker: 'image', allowMultiple: key === 'reference_images' });
      if (!pick.cancelled) field(key, pick.files.slice(0, key === 'reference_images' ? 8 : 1).map(item => item.path).join('\n'));
    });
  }
  function hangPreset(replace: boolean) {
    return perform('正在保存预设…', async () => {
      await studioCall('save_preset', { name: presetName, kind: draft.kind, params: payload(), replaceId: replace ? presetId : '' }); await refresh();
      setPresetId(''); setPresetName(''); setStatus('预设已保存。参考文件不会写进预设。');
    });
  }
  function retryEntry(item: Entry) {
    if (item.reference) { apply(item); return; }
    return perform('正在重新提交…', async () => {
      const reply = await studioCall('generate', { kind: item.kind, params: replayRequest(item) });
      if (!reply.success) { setProblem(reply.issue); if (reply.entry) await refresh(); return; }
      setLatest(reply.data); setExpand(reply.data.id); setPreviewIndex(0);
      setStatus(reply.data.warning ?? '重试成功，已保存为一条新记录。');
      try { await refresh(); } catch { setStatus('文件已生成，图库读取失败。'); }
    });
  }
  function copyText(text: string, hint: string) { return perform('正在复制…', async () => { await Tools.System.setClipboardText(text); setStatus(hint); }); }
  function shareAsset(path: string) { return perform('正在分享…', async () => {
    await studioCall('share_asset', { path });
  }); }
  function exportAsset(path: string) { return perform('正在导出…', async () => {
    const file = await studioCall('read_asset', { path }), ext = path.split('.').pop() ?? 'png';
    const saved = await ctx.saveFile({ suggestedName: fileName(path), contentBase64: file.contentBase64, mimeType: extMime[ext] ?? 'application/octet-stream', extensions: [ext] });
    if (!saved.cancelled) setStatus('文件已导出。');
  }); }
  function saveConnection() {
    if (!config) return;
    return perform('正在保存接口配置…', async () => {
      const saved = await studioCall('save_connection', { provider: config.provider, key: config.key ?? '', base: config.base, beeimg: config.beeimg ?? '' });
      setConnection(connectionForm(config.provider, saved));
      if (saved.key !== config.saved.key || saved.localBase !== config.saved.localBase) {
        setModelResult(null);
        await refresh();
      }
      setStatus(saved.localBase !== config.base.trim() ? '接口地址已补齐，配置已保存。' : '接口配置已保存。');
    });
  }
  function clearConnection() {
    if (!confirmClear || !config) return;
    return perform('正在清除配置…', async () => {
      if (confirmClear === 'beeimg') {
        await studioCall('clear_image_host', null);
        setConnection({ ...config, saved: { ...config.saved, beeimg: '' }, beeimg: undefined });
      } else {
        const saved = await studioCall('clear_connection', { provider: config.provider });
        setConnection({ ...connectionForm(config.provider, saved), beeimg: config.beeimg });
        setModelResult(null);
        await refresh();
      }
      setConfirmClear(null);
      setStatus(confirmClear === 'beeimg' ? '图像工坊的 Beeimg 密钥已清除。' : '连接已清除，需要重新配置。');
    });
  }
  function saveDirectory() { return perform('正在保存目录路径…', async () => {
    const path = catalogPath(directory);
    await studioCall('save_catalog_path', { provider: confProvider.id, path });
    setDirectory(path); setModelResult(null); await refresh(); setStatus('上游目录设置已保存。');
  }); }

  function txt(label: string, value: string, onChange: (text: string) => void, opts: { lines?: number; placeholder?: string; password?: boolean; max?: number } = {}) {
    return UI.TextField({ label, value, onValueChange: input => onChange(opts.max ? input.slice(0, opts.max) : input), placeholder: opts.placeholder,
      singleLine: !opts.lines, minLines: opts.lines ?? 1, maxLines: opts.lines ? opts.lines + 3 : 1, isPassword: opts.password ?? false,
      readOnly: !!busy, fillMaxWidth: true, decoration: { filled: true, fillColor: c.page, borderColor: c.line, cornerRadius: 13, focusedBorderColor: c.pine } });
  }
  function choices(key: Option, values: string[], auto = '自动') {
    return flow(values.map(value => action(value || auto, () => field(key, value), (draft.fields[key] ?? '') === value ? 'primary' : 'outline')));
  }
  function imageSizing(): ComposeNode[] {
    const ratio = draft.fields.aspect_ratio?.trim();
    const effective = ratio ? `比例 ${ratio}` : sizeError ? '待修正' : sizeInput === 'auto' ? '自动' : sizeCandidate ?? savedSize ?? '自动';
    return [
      micro('图片尺寸'),
      flow([chip(`模型默认尺寸：${savedSize ?? '未设置'}`), chip(`本次：${effective}`, c.ink)]),
      flow([
        action('用模型默认', () => field('size', ''), !sizeInput && !ratio ? 'primary' : 'outline'),
        action('仅本次自动', () => field('size', 'auto'), sizeInput === 'auto' && !ratio ? 'primary' : 'outline'),
        ...imageSizeChoices.map(size => action(size, () => field('size', size), sizeCandidate === size ? 'primary' : 'outline')),
      ]),
      txt('自定义像素尺寸', sizeInput === 'auto' ? '' : draft.fields.size ?? '', value => field('size', value), { placeholder: '例如 1024x1024', max: 40 }),
      ...(sizeError ? [body(sizeError, c.rust)] : []),
      flow([
        action('保存为该模型默认尺寸', () => sizeCandidate ? changeDefaultSize(sizeCandidate) : undefined, 'outline', !!sizeCandidate && isModelId(activeModel)),
        ...(savedSize ? [action('清除默认尺寸', () => changeDefaultSize('auto'), 'quiet')] : []),
      ]),
      body('默认值只用于此服务商和模型，创作页和聊天共用。临时像素尺寸在生成成功后恢复默认。实际支持的尺寸以上游为准。'),
    ];
  }
  function option(key: Option): ComposeNode {
    if (key === 'optimize_prompt' || key === 'watermark') return UI.Column({ spacing: 4 }, [micro(LABELS[key]), flow([
      action('默认', () => field(key, ''), !draft.fields[key] ? 'primary' : 'outline'),
      action('开启', () => field(key, 'true'), draft.fields[key] === 'true' ? 'primary' : 'outline'),
      action('关闭', () => field(key, 'false'), draft.fields[key] === 'false' ? 'primary' : 'outline'),
    ])]);
    return txt(LABELS[key], draft.fields[key] ?? '', value => field(key, value), { lines: ['negative_prompt', 'reference_images'].includes(key) ? 2 : undefined, max: key === 'reference_images' ? 16500 : 2048, placeholder: key === 'aspect_ratio' ? '例如 16:9' : undefined });
  }
  function modelPicker(): ComposeNode {
    const catalog = modelResult?.provider === draft.provider ? modelResult.data : state.catalogs[draft.provider];
    const query = modelSearch.trim().toLowerCase();
    const relevant = (item: Catalog['models'][number]) => draft.kind === 'image' ? item.image : item.video;
    const all = catalog?.models ?? [];
    const count = all.filter(relevant).length;
    const filtered = all.filter(item => (!onlyRelevant || !count || relevant(item)) && (!query || item.id.toLowerCase().includes(query)));
    return panel([
      headline('02', '模型与服务商'),
      ...(draft.kind === 'video' ? [chip('xAI / Grok · 视频')] : [flow(PROVIDERS.map(item => action(item.title, () => switchDraft('image', item.id), item.id === draft.provider ? 'primary' : 'outline')))]),
      txt('API 模型 ID', model, selectModel, { placeholder: '填 API ID，不填展示名称', max: 160 }),
      body(modelDefault === model && (draft.kind === 'video' || state.settings.imageProvider === draft.provider) ? '正在使用默认模型。' : `已保存的此服务商默认模型：${modelDefault}`),
      flow([action('获取上游模型', () => getModels(), 'primary'), action(modelsOpen ? '收起列表' : '查看列表', () => setModelsOpen(!modelsOpen)), action('设为默认', chooseDefault, 'outline', !!model.trim()), action('接口设置', () => changePage('settings'), 'quiet')]),
      ...(modelsOpen ? [separator(), ...(catalog ? [
        micro(`${all.length} 个模型 · ${formatTime(catalog.fetchedAt)}${catalog.partial ? ' · 非完整目录' : ''}`),
        txt('搜索模型 ID', modelSearch, value => { setModelSearch(value); setModelLimit(14); }, { max: 160 }),
        flow([action(draft.kind === 'image' ? '可能支持生图' : '可能支持视频', () => { setOnlyRelevant(true); setModelLimit(14); }, onlyRelevant ? 'primary' : 'outline'), action('全部模型', () => { setOnlyRelevant(false); setModelLimit(14); }, !onlyRelevant ? 'primary' : 'outline')]),
        body(count ? '按 ID 或能力字段筛选；是否能生成以网关实际路由为准。' : '未识别到明显的图像或视频模型，已显示全部。'),
        ...filtered.slice(0, modelLimit).map(item => action(`${item.id === model ? '✓  ' : ''}${item.id}`, () => { selectModel(item.id); setModelsOpen(false); setStatus(`已选择 ${item.id}，可设为默认。`); }, item.id === model ? 'primary' : 'outline', true, true)),
        ...(!filtered.length ? [body('没有匹配项；尝试切换到全部模型。')] : []),
        ...(filtered.length > modelLimit ? [action(`查看更多（还有 ${filtered.length - modelLimit}）`, () => setModelLimit(modelLimit + 18), 'quiet')] : []),
      ] : [body('还没有缓存。点击「获取上游模型」，或直接填入 API 模型 ID。')])] : []),
    ]);
  }
  function resultPreview(entry: Entry, full = false): ComposeNode[] {
    if (!entry.assets.length) return [];
    const index = full ? Math.min(previewIndex, entry.assets.length - 1) : 0;
    const asset = entry.assets[index];
    if (!state.assetRoot || !asset.uri.startsWith(`${state.assetRoot}/outputs/`)) return [body('该文件不在本插件的产物目录。')];
    return [
      ...(entry.kind === 'image' ? [UI.Image({ uri: asset.uri, contentDescription: '生成图片预览', height: full ? 290 : 205, fillMaxWidth: true, contentScale: 'fit', modifier: m.background(c.leaf, d.rounded(13)).clip(d.rounded(13)) })]
        : [UI.Box({ fillMaxWidth: true, height: 98, contentAlignment: 'center', modifier: m.background(c.leaf, d.rounded(13)) }, chip('MP4  /  视频文件', c.ink))]),
      ...(full && entry.assets.length > 1 ? [flow(entry.assets.map((_, i) => action(`${i + 1} / ${entry.assets.length}`, () => setPreviewIndex(i), i === index ? 'primary' : 'outline')))] : []),
      ...(full ? [flow([
        action(entry.kind === 'video' ? '打开视频' : '打开图片', () => perform('正在打开…', async () => { await studioCall('open_asset', { path: asset.uri }); })),
        action('导出文件', () => exportAsset(asset.uri)), action('分享原文件', () => shareAsset(asset.uri)),
        action('复制引用', () => copyText(asset.markdown, '结果引用已复制。'), 'quiet'),
      ])] : []),
    ];
  }
  function diagnostics(issue: Issue): ComposeNode[] {
    return [body(issue.message, c.rust), ...(issue.request ? [body(`本次请求：${issue.request.method} ${issue.request.url}`)] : []), ...(issue.advice ? [body(issue.advice)] : []), ...(issue.requestId ? [flow([micro(`REQUEST ${issue.requestId}`), action('复制请求 ID', () => copyText(issue.requestId!, '请求 ID 已复制。'), 'quiet')])] : [])];
  }
  function creator(): ComposeNode[] {
    const flags = optionKeys(draft.kind, provider);
    const refs = flags.filter(key => /^reference_/.test(key));
    const extras = flags.filter(key => key !== 'size' && !/^reference_/.test(key));
    const hidden = new Set<Option>();
    if (draft.fields.reference_video) ['duration', 'aspect_ratio', 'resolution'].forEach(k => hidden.add(k as Option));
    return [
      panel([
        headline('01', '描述画面'),
        flow([action('图片', () => switchDraft('image'), draft.kind === 'image' ? 'primary' : 'outline'), action('视频', () => switchDraft('video'), draft.kind === 'video' ? 'primary' : 'outline')]),
        txt('提示词', draft.prompt, value => setDraft({ ...draft, prompt: value }), { lines: 3, max: 12000, placeholder: '例如：一只鹈鹕骑着薄荷绿单车，沿海岸公路迎着晨光。' }),
        micro(`快速风格 · ${draft.prompt.length} / 12000`),
        flow(STYLES.map(style => action(style.name, () => useStyle(style.text)))),
        flow([action(presetsOpen ? '收起预设' : `我的预设 · ${state.presets.length}`, () => setPresetsOpen(!presetsOpen), 'quiet'), action('清空描述', () => setDraft({ ...draft, prompt: '' }), 'quiet', !!draft.prompt)]),
        ...(presetsOpen ? [separator(),
          ...(state.presets.length ? [flow(state.presets.map(preset => action(preset.name, () => applyPreset(preset), presetId === preset.id ? 'primary' : 'outline')))] : [body('把常用描述、模型和参数存起来，下次直接载入。')]),
          txt('预设名称', presetName, setPresetName, { max: 40 }),
          flow([action('保存为新预设', () => hangPreset(false), 'primary', !!presetName.trim() && !!draft.prompt.trim() && !sizeError), ...(presetId ? [action('更新所选预设', () => hangPreset(true), 'outline', !!presetName.trim() && !!draft.prompt.trim() && !sizeError), action('删除所选预设', () => perform('正在删除预设…', async () => { await studioCall('remove_preset', { id: presetId }); setPresetId(''); setPresetName(''); await refresh(); setStatus('预设已删除。'); }), 'danger')] : [])]),
        ] : []),
      ]),
      modelPicker(),
      panel([
        headline('03', '参数与生成'),
        ...(sizeSupported ? imageSizing() : []),
        ...(flags.includes('aspect_ratio') && !hidden.has('aspect_ratio') ? [micro('画面比例'), choices('aspect_ratio', ['', '1:1', '16:9', '9:16'], sizeSupported ? '不指定比例' : '自动')] : []),
        ...(refs.length ? [action(draft.kind === 'image' ? '选取参考图' : '选取图生视频参考图', () => { setAdvanced(true); return chooseImage(draft.kind === 'image' ? 'reference_images' : 'reference_image'); }),
          ...(localRefs ? [body('本地参考图将上传到 Beeimg 后提交给所选服务。', c.rust), action(draft.confirmed ? '✓ 已同意本次上传' : '确认上传本地参考图', () => setDraft({ ...draft, confirmed: !draft.confirmed }), draft.confirmed ? 'primary' : 'outline')] : []),
        ] : []),
        action(advanced ? '收起高级参数' : '展开高级参数', () => setAdvanced(!advanced), 'quiet'),
        ...(advanced ? [...refs.map(option), ...extras.filter(key => !hidden.has(key)).map(option)] : []),
        action(draft.kind === 'image' ? '生成图片' : '生成视频', generateCurrent, 'primary', !!draft.prompt.trim() && !sizeError && (!localRefs || draft.confirmed), true),
        body('每次手动提交一个生成任务。失败不会自动重发。'),
        ...(problem ? [separator(), ...diagnostics(problem)] : []),
      ]),
      ...(latest ? [panel([headline('04', '最新作品'), ...resultPreview(latest), flow([action('查看图库与导出', async () => { setExpand(latest.id); setPreviewIndex(0); setGalleryFilter('all'); setGallerySearch(''); await changePage('gallery'); }, 'primary'), action('复制结果引用', () => copyText(latest.assets.map(asset => asset.markdown).join('\n\n'), '结果引用已复制。'))])], 'latest')] : []),
    ];
  }
  function gallery(): ComposeNode[] {
    const query = gallerySearch.trim().toLowerCase();
    const filtered = state.entries.filter(entry => (galleryFilter === 'all' || galleryFilter === 'favorite' && entry.favorite || galleryFilter === 'failed' && !!entry.error || galleryFilter === entry.kind && !entry.error)
      && (!query || [entry.request.prompt, entry.request.model, providerOf(entry.request.provider).title].some(value => value.toLowerCase().includes(query))));
    return [
      panel([
        headline('01', '作品档案'),
        flow([chip(`${state.entries.length} 条记录`), chip(`${state.entries.filter(entry => entry.favorite).length} 个收藏`, c.rust, c.peach)]),
        txt('搜索提示词、模型或服务商', gallerySearch, value => { setGallerySearch(value); setGalleryLimit(8); }, { max: 200 }),
        flow(galleryFilters.map(([id, title]) => action(title, () => { setGalleryFilter(id); setGalleryLimit(8); }, id === galleryFilter ? 'primary' : 'outline'))),
        body('图库仅归档图像工坊内发起的任务。移除记录不会删除原文件。'),
        ...(problem ? diagnostics(problem) : []),
      ]),
      ...(!filtered.length ? [panel([chip('GALLERY / EMPTY'), d.title(query || galleryFilter !== 'all' ? '没有匹配的作品' : '还没有生成记录'), body('在创作页生成一张图片，或调整图库筛选。'), action('前往创作', () => changePage('create'), 'primary')])] : []),
      ...filtered.slice(0, galleryLimit).map(entry => panel([
        flow([chip(entry.error ? '未完成' : entry.kind === 'image' ? '图片' : '视频', entry.error ? c.rust : c.ink, entry.error ? c.peach : c.leaf), ...(entry.favorite ? [chip('收藏', c.rust, c.peach)] : []), micro(formatTime(entry.createdAt))]),
        UI.Text({ text: entry.request.prompt, color: c.ink, style: 'titleSmall', maxLines: expand === entry.id ? 12 : 2, overflow: 'ellipsis' }),
        body(`${providerOf(entry.request.provider).title}  ·  ${entry.request.model}`),
        ...(expand === entry.id ? [separator(), ...(entry.error ? diagnostics(entry.error) : resultPreview(entry, true)),
          flow([action('复用提示词和参数', () => apply(entry), 'primary'), ...(entry.error ? [action(entry.reference ? '重新选择参考图' : '手动重试（新任务）', () => retryEntry(entry))] : []), action('复制提示词', () => copyText(entry.request.prompt, '提示词已复制。'), 'quiet')]),
        ] : []),
        flow([
          action(expand === entry.id ? '收起详情' : '查看详情', () => { setExpand(expand === entry.id ? '' : entry.id); setPreviewIndex(0); }),
          ...(!entry.error ? [action(entry.favorite ? '取消收藏' : '收藏', () => perform('正在更新收藏…', async () => { setState(await studioCall('toggle_favorite', { id: entry.id })); }), 'quiet')] : []),
          action('移除记录', () => setRemoveId(removeId === entry.id ? '' : entry.id), 'danger'),
        ]),
        ...(removeId === entry.id ? [body('只移除这条图库记录，保留文件。'), flow([action('确认移除', () => perform('正在移除记录…', async () => { setState(await studioCall('remove_entry', { id: entry.id })); setRemoveId(''); setStatus('记录已移除。'); }), 'danger'), action('取消', () => setRemoveId(''))])] : []),
      ], entry.id)),
      ...(filtered.length > galleryLimit ? [action(`查看更多记录（剩余 ${filtered.length - galleryLimit}）`, () => setGalleryLimit(galleryLimit + 8), 'outline', true, true)] : []),
    ];
  }
  function settings(): ComposeNode[] {
    const supportsRefs = confProvider.id === 'minimax' || confProvider.id === 'nanobanana';
    const selected = providerOf(state.settings.imageProvider);
    const imageModel = defaultModel(state.settings, 'image', selected);
    const key = config?.key ?? config?.saved.key ?? '';
    const beeimg = config?.beeimg ?? config?.saved.beeimg ?? '';
    const pendingConnection = !!config && (config.base.trim() !== config.saved.localBase || key.trim() !== config.saved.key);
    const pendingDirectory = directory.trim() !== (state.settings.paths[settingsProvider] ?? '');
    let imageUrl: string | undefined, videoUrl: string | undefined, modelsUrl: string | null = null;
    let addressError = '', directoryError = '';
    if (config) {
      try {
        const base = normalizeConnectionBase(confProvider, config.base.trim() || confProvider.base);
        imageUrl = generationEndpoint(confProvider, base, 'image');
        if (confProvider.id === 'xai') videoUrl = generationEndpoint(confProvider, base, 'video');
        try { modelsUrl = modelEndpoint(confProvider, base, directory); }
        catch (cause) { directoryError = cause instanceof Error ? cause.message : '模型目录路径无效。'; }
      } catch (cause) { addressError = cause instanceof Error ? cause.message : '接口地址无效。'; }
    }
    return [
      panel([
        headline('01', '已保存的默认模型'),
        body(`图片 · ${selected.title}`), UI.SelectionContainer({}, UI.Text({ text: imageModel, color: c.ink, fontWeight: '700', style: 'titleMedium' })),
        ...(supportsImageSize(selected, imageModel) ? [body(`默认像素尺寸：${defaultImageSize(state.settings, selected, imageModel) ?? '未设置（自动）'}`)] : []),
        body(`视频 · xAI · ${defaultModel(state.settings, 'video', providerOf('xai'))}`),
        body('默认模型和尺寸由创作页与聊天共用，可在创作页分别更改。'),
        action('回创作页选模型', () => changePage('create'), 'primary'),
      ]),
      panel([
        headline('02', '上游连接'),
        flow(PROVIDERS.map(item => action(item.title, () => selectSettingsProvider(item.id), item.id === settingsProvider ? 'primary' : 'outline'))),
        flow([
          chip(!config ? (problem ? '连接设置读取失败' : '正在读取连接') : config.saved.mode === 'local' ? '已配置 API Key' : '未配置 API Key'),
          ...(config ? [action(showKeys ? '隐藏密钥' : '显示密钥', () => setShowKeys(!showKeys), 'quiet')] : []),
        ]),
        ...(config ? [
          txt('API Key', key, value => { if (value !== key) setConnection({ ...config, key: value }); }, { password: !showKeys, max: 2048 }),
          ...(confProvider.customEndpoint ? [txt('本扩展接口地址（可选）', config.base, base => setConnection({ ...config, base }), { placeholder: confProvider.base, max: 260 })] : []),
          ...(confProvider.id === 'openai' ? [body('可只填域名，或粘贴 /v1 基址、完整模型目录或生图地址。自动补齐 HTTPS 和 API 路径，保留网关前缀。')] : []),
          ...(addressError ? [body(addressError, c.rust)] : []),
          ...(imageUrl ? [
            micro(pendingConnection || pendingDirectory ? '待保存的请求地址' : '实际请求地址'),
            UI.SelectionContainer({}, UI.Column({ spacing: 4 }, [
              body(modelsUrl ? `模型目录 · GET ${modelsUrl}` : '模型目录 · 未设置'),
              body(`生图 · POST ${imageUrl}`),
              ...(videoUrl ? [body(`视频 · POST ${videoUrl}`)] : []),
            ])),
          ] : []),
          ...(config.saved.mode === 'unset' ? [body('请在图像工坊单独配置连接。使用兼容网关时，请同时填写网关地址和对应的 API Key。')] : []),
          ...(supportsRefs ? [txt('Beeimg API Key', beeimg, value => { if (value !== beeimg) setConnection({ ...config, beeimg: value }); }, { password: !showKeys, max: 2048 }), body(config.saved.beeimg ? '已有 Beeimg 配置；仅在使用本地参考图时上传。' : '只用公开参考图地址时，无需 Beeimg。')] : []),
          flow([
            action('保存接口配置', saveConnection, 'primary', !addressError),
            action('测试连接 / 获取目录', () => getModels(settingsProvider), 'outline', !!modelsUrl && config.saved.mode === 'local' && !pendingConnection && !pendingDirectory),
            ...(config.saved.mode === 'local' ? [action('清除服务商连接', () => setConfirmClear('connection'), 'danger')] : []),
            ...(supportsRefs && config.saved.beeimg ? [action('清除 Beeimg 密钥', () => setConfirmClear('beeimg'), 'danger')] : []),
          ]),
          body('留空保存不会删除密钥。测试只查询模型目录，不提交生成任务。'),
          ...(pendingConnection || pendingDirectory ? [body('先保存改动，再测试连接。', c.rust)] : []),
          ...(confirmClear ? [
            body(confirmClear === 'connection' ? '将清除当前服务商的 API Key、接口地址和模型目录缓存。默认模型与图库不变。' : '仅清除图像工坊的 Beeimg 密钥。再次上传本地参考图前需重新配置。'),
            flow([action('确认清除', clearConnection, 'danger'), action('取消', () => setConfirmClear(null))]),
          ] : []),
        ] : []),
        ...(problem ? diagnostics(problem) : []),
      ]),
      panel([
        headline('03', '上游目录路径'),
        txt('自定义模型目录路径（可选）', directory, setDirectory, { placeholder: '/v1/models', max: 181 }),
        body('默认自动生成目录地址。服务商文档若指定其他路径，可填入以 / 开头的同源路径，原样使用；留空恢复自动补齐。'),
        ...(directoryError ? [body(directoryError, c.rust)] : []),
        action('保存目录路径', saveDirectory, 'primary', !!config && !directoryError),
      ]),
    ];
  }

  const selectedPage = PAGES.find(item => item.id === page)!;
  const nav = UI.Row({ fillMaxWidth: true, spacing: 5, padding: 4, modifier: m.background(c.leaf, d.rounded(16)) }, PAGES.map(item => button(item.title, () => changePage(item.id), { style: item.id === page ? 'primary' : 'quiet', enabled: !busy && ready, weight: 1 })));
  const notices = [...(busy ? [panel([micro(busy), UI.LinearProgressIndicator({ fillMaxWidth: true })], 'progress')] : []),
    ...(status ? [panel([body(status, c.ink)], 'status')] : []),
    ...(!ready && problem ? [panel([...diagnostics(problem), button('重新加载', () => { setProblem(null); setReopen(reopen + 1); }, { style: 'primary' })], 'init-error')] : []),
  ];
  return UI.ScrollArea({ fillMaxSize: true, modifier: m.background(c.page).imePadding() }, UI.Box({ fillMaxWidth: true, contentAlignment: 'topCenter', padding: { horizontal: 14, vertical: 14 } },
    UI.Column({ modifier: m.widthIn(0, 900), fillMaxWidth: true, spacing: 13, horizontalAlignment: 'start' }, [d.hero(selectedPage.suffix), nav, ...notices,
      ...(ready ? page === 'create' ? creator() : page === 'gallery' ? gallery() : settings() : [panel([body('正在加载图像工坊…')])]),
      UI.Box({ fillMaxWidth: true, padding: { vertical: 12 } }, micro('图像工坊  /  STUDIO EDITION'))])));
}
