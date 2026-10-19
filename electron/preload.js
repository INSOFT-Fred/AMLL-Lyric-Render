const { contextBridge, ipcRenderer } = require('electron');

const VALID_INVOKE_CHANNELS = [
  'server:start',
  'server:stop',
  'server:status',
  'system:info',
  'shell:showItemInFolder',
  'dialog:open',
  'dialog:save',
  'render:start',
  'render:cancel',
  'window:minimize',
  'window:maximize',
  'window:close',
  'window:isMaximized',
];

const VALID_ON_CHANNELS = [
  'render:progress',
  'render:log',
  'render:complete',
  'render:error',
  'server:event',
];

contextBridge.exposeInMainWorld('electronAPI', {
  invoke: (channel, ...args) => {
    if (VALID_INVOKE_CHANNELS.includes(channel)) {
      return ipcRenderer.invoke(channel, ...args);
    }
    return Promise.reject(new Error(`Invalid invoke channel: ${channel}`));
  },

  on: (channel, callback) => {
    if (VALID_ON_CHANNELS.includes(channel) && typeof callback === 'function') {
      const subscription = (_event, ...args) => callback(...args);
      ipcRenderer.on(channel, subscription);
      return () => {
        ipcRenderer.removeListener(channel, subscription);
      };
    }
    return () => {};
  },
});
