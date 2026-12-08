import Workbench from './ui/workbench.ui.js';
import { PACKAGE_ID } from './domain';
import { handleStudioMessage } from './ipc';
import { STUDIO_CHANNEL } from './ui-client';

const title = { zh: '图像工坊', en: 'Image Workbench Plus' };
const route = `toolpkg:${PACKAGE_ID}:ui:studio`;

// Native UI calls execute in a main-runtime evaluation separate from registration.
ToolPkg.ipc.on(STUDIO_CHANNEL, handleStudioMessage);

export function registerToolPkg(): boolean {
  ToolPkg.registerUiRoute({ id: 'studio', route, runtime: 'compose_dsl', screen: Workbench, title, keepAlive: true });
  ToolPkg.registerNavigationEntry({ id: 'studio', route, surface: 'main_sidebar_plugins', title, icon: 'palette', order: 41 });
  ToolPkg.registerNavigationEntry({ id: 'studio_toolbox', route, surface: 'toolbox', title, icon: 'palette', order: 41 });
  return true;
}
