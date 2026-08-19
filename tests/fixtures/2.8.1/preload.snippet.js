"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
electron_1.contextBridge.exposeInMainWorld('antigravityAPI', {
    sendMessage: (msg) => electron_1.ipcRenderer.send('antigravity:message', msg),
    onResponse: (cb) => electron_1.ipcRenderer.on('antigravity:response', (e, val) => cb(val)),
    getVersion: () => '2.8.1'
});
console.log('[Preload] Antigravity client bridge initialized');
