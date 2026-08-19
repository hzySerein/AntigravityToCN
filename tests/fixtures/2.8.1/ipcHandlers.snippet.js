"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerIpcHandlers = registerIpcHandlers;
const electron_1 = require("electron");
function registerIpcHandlers() {
    electron_1.ipcMain.handle('dialog:open-directory', async (event) => {
        return electron_1.dialog.showOpenDialog({
            title: 'Open Directory',
            properties: ['openDirectory']
        });
    });
    electron_1.ipcMain.handle('dialog:open-workspace', async (event) => {
        return electron_1.dialog.showOpenDialog({
            title: 'Open Workspace',
            properties: ['openFile']
        });
    });
}
