import type { StudioCommand, StudioIpc } from './ipc';
export const STUDIO_CHANNEL = 'image-workbench-plus.studio';
export function studioCall<K extends StudioCommand>(command: K, params: StudioIpc[K][0]): Promise<StudioIpc[K][1]> {
  return ToolPkg.ipc.call<{ command: K; params: StudioIpc[K][0] }, StudioIpc[K][1]>(STUDIO_CHANNEL, { command, params }, { targetRuntime: 'main' });
}
