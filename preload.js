/** preload.js: the only bridge between the screens and the app. Runs sandboxed. */
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (channel, arg) => ipcRenderer.invoke(channel, arg);
const listen = (channel) => (fn) => {
  const h = (_e, v) => fn(v);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
};

contextBridge.exposeInMainWorld('delivery', {
  info: () => call('app:info'),
  pickPicture: (kind) => call('picture:pick', kind),
  dropPicture: (file) => call('picture:drop', webUtils.getPathForFile(file)),
  clearPicture: () => call('picture:clear'),
  preview: (at) => call('picture:preview', at),
  pickSound: (kind) => call('sound:pick', kind),
  pickChannel: (index) => call('sound:channel', index),
  pickOutput: () => call('output:pick'),
  start: (job) => call('job:start', job),
  cancel: () => call('job:cancel'),
  reveal: () => call('job:reveal'),
  check: (kind) => call('check:pick', kind),
  contact: () => call('open:contact'),
  downloads: () => call('open:downloads'),
  onProgress: listen('job:progress'),
  onScan: listen('picture:scan'),
  onCheck: listen('check:progress'),
  onMenu: listen('menu'),
});
