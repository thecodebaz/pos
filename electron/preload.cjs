const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("posPrinter", {
  isAvailable: true,
  getConfig: () => ipcRenderer.invoke("printer:getConfig"),
  saveConfig: (config) => ipcRenderer.invoke("printer:saveConfig", config),
  listPrinters: () => ipcRenderer.invoke("printer:listPrinters"),
  print: (payload) => ipcRenderer.invoke("printer:printReceipt", payload),
  test: () => ipcRenderer.invoke("printer:test"),
});
