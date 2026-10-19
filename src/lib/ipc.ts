export const IPC = {
  SERVER_START: 'server:start',
  SERVER_STOP: 'server:stop',
  SERVER_STATUS: 'server:status',
  SYSTEM_INFO: 'system:info',
  SHELL_REVEAL: 'shell:showItemInFolder',
  DIALOG_OPEN: 'dialog:open',
  DIALOG_SAVE: 'dialog:save',
  RENDER_START: 'render:start',
  RENDER_CANCEL: 'render:cancel',
  WINDOW_MINIMIZE: 'window:minimize',
  WINDOW_MAXIMIZE: 'window:maximize',
  WINDOW_CLOSE: 'window:close',
  WINDOW_IS_MAXIMIZED: 'window:isMaximized',
} as const;

export const IPC_EVENTS = {
  RENDER_PROGRESS: 'render:progress',
  RENDER_LOG: 'render:log',
  RENDER_COMPLETE: 'render:complete',
  RENDER_ERROR: 'render:error',
  SERVER_EVENT: 'server:event',
} as const;

export const invoke = (channel: string, ...args: any[]) =>
  window.electronAPI.invoke(channel, ...args);

export const on = (channel: string, callback: (...args: any[]) => void) =>
  window.electronAPI.on(channel, callback);
