const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("helper", { pair: (code) => ipcRenderer.invoke("pair", code) });
