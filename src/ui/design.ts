import type { ComposeDslContext, ComposeNode, ComposeShape } from '../../types/v201/compose-dsl';

const day = { page: '#F3EFE5', paper: '#FFFCF5', ink: '#1B2D24', muted: '#4B6054', line: '#DDDCD0', leaf: '#DDE9DB', pine: '#214D3A', onPine: '#FFFFFF', rust: '#9D462F', peach: '#F7E3D7', night: '#152E26', lamp: '#F5CC92', grid: '#436656' };
const dusk = { page: '#131E19', paper: '#1C2A23', ink: '#F4F0E7', muted: '#BCCABF', line: '#41544A', leaf: '#2C473A', pine: '#C7E0CB', onPine: '#143127', rust: '#FFBAA5', peach: '#4A3029', night: '#103127', lamp: '#F5CC92', grid: '#426853' };
const rounded = (cornerRadius: number): ComposeShape => ({ type: 'rounded', cornerRadius });

export function design(ctx: ComposeDslContext) {
  const { UI, Modifier: m } = ctx;
  const [dark, setDark] = ctx.useState('studio_dark', ctx.Theme.getCurrent().brightness === 'dark');
  ctx.useEffect('studio_theme', () => ctx.Theme.subscribe(theme => setDark(theme.brightness === 'dark')), []);
  const c = dark ? dusk : day;
  const flow = (children: ComposeNode[]) => UI.FlowRow({ spacing: 8, runSpacing: 6, fillMaxWidth: true }, children);
  const body = (text: string, tint = c.muted) => UI.Text({ text, color: tint, style: 'bodyMedium', fontSize: 13, softWrap: true });
  const micro = (text: string, tint = c.muted) => UI.Text({ text, color: tint, style: 'labelMedium', fontSize: 11, letterSpacing: 0.9 });
  const title = (text: string) => UI.Text({ text, color: c.ink, style: 'titleMedium', fontSize: 20, fontWeight: '700' });
  const chip = (text: string, tint = c.muted, bg = c.leaf) => UI.Box({ modifier: m.background(bg, rounded(10)), padding: { horizontal: 9, vertical: 5 } }, micro(text, tint));
  const separator = () => UI.Box({ fillMaxWidth: true, height: 1, modifier: m.background(c.line) });
  const button = (text: string, click: () => void | Promise<void>, options: { style?: 'primary' | 'outline' | 'quiet' | 'danger'; enabled?: boolean; full?: boolean; weight?: number } = {}) => {
    const { style = 'outline', enabled = true, full = false, weight } = options;
    const props = { onClick: click, enabled, fillMaxWidth: full, weight, shape: rounded(13), contentPadding: { horizontal: 13, vertical: 10 } };
    if (style === 'primary') return UI.Button({ ...props, text, containerColor: c.pine, contentColor: c.onPine });
    if (style === 'outline') return UI.OutlinedButton({ ...props, contentColor: c.ink }, UI.Text({ text, color: enabled ? c.ink : c.muted, style: 'labelLarge' }));
    return UI.TextButton({ ...props, text, contentColor: style === 'danger' ? c.rust : c.pine });
  };
  const panel = (children: ComposeNode[], key?: string) => UI.Column({ key, modifier: m.background(c.paper, rounded(21)).border(1, c.line, rounded(21)), fillMaxWidth: true, padding: 16, spacing: 11, horizontalAlignment: 'start' }, children);
  const headline = (index: string, text: string) => UI.Row({ verticalAlignment: 'center', spacing: 10 }, [chip(index, c.rust, c.peach), title(text)]);
  const hero = (suffix: string) => UI.Box({ modifier: m.clip(rounded(24)).background({ type: 'VerticalGradient', colors: [c.night, '#204839'] }, rounded(24)), fillMaxWidth: true }, [
    UI.Canvas({ width: 124, height: 122, modifier: m.align('topEnd').offset(-14, 9), commands: [
      ...[18, 40, 62, 84, 106].flatMap(n => [{ type: 'Line' as const, x1: n, y1: 0, x2: n, y2: 112, color: c.grid, unit: 'dp' as const, strokeWidth: 1 }, { type: 'Line' as const, x1: 0, y1: n, x2: 122, y2: n, color: c.grid, unit: 'dp' as const, strokeWidth: 1 }]),
      { type: 'Circle', cx: 65, cy: 57, radius: 37, color: c.grid, filled: false, strokeWidth: 1, unit: 'dp' },
      { type: 'Circle', cx: 65, cy: 57, radius: 26, color: c.lamp, filled: false, strokeWidth: 1, unit: 'dp' },
      { type: 'Circle', cx: 65, cy: 57, radius: 16, color: '#EAA66B', filled: true, unit: 'dp' },
      { type: 'Circle', cx: 93, cy: 28, radius: 4, color: c.lamp, filled: true, unit: 'dp' },
      { type: 'Line', x1: 37, y1: 85, x2: 96, y2: 26, color: c.lamp, strokeWidth: 1, unit: 'dp' },
    ] }),
    UI.Column({ padding: { start: 19, end: 115, top: 20, bottom: 19 }, spacing: 8, horizontalAlignment: 'start', fillMaxWidth: true }, [
      micro('IMAGE STUDIO   /   图像工坊', c.lamp),
      UI.Text({ text: '图像工坊', style: 'headlineMedium', fontSize: 31, fontWeight: '700', letterSpacing: 0.2, color: '#FFFAED' }),
      UI.Text({ text: suffix, style: 'bodySmall', fontSize: 12, color: '#DDE7DC' }),
    ]),
  ]);
  return { c, m, flow, body, micro, title, chip, separator, button, panel, headline, hero, rounded };
}
