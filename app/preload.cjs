const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('myai', Object.freeze({
  call: (method, params) => ipcRenderer.invoke('myai:rpc', method, params),
  onEvent: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('myai:event', listener);
    return () => ipcRenderer.removeListener('myai:event', listener);
  },
}));
