"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
electron_1.app.whenReady().then(() => {
    const aboutTitle = 'About Antigravity';
    const quitPrompt = {
        title: 'Quit Antigravity',
        message: 'Are you sure you want to quit?'
    };
});
electron_1.app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') electron_1.app.quit();
});
