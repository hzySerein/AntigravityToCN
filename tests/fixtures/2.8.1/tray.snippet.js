"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createSystemTray = createSystemTray;
const electron_1 = require("electron");
const actions_1 = require("./actions");
function createSystemTray(mainWindow) {
    const tray = new electron_1.Tray('icon.png');
    const countItem = { label: (0, actions_1.getRunningGenerationsCount)() + " running" };
    const contextMenu = electron_1.Menu.buildFromTemplate([
        countItem,
        { label: 'Open Antigravity', click: () => mainWindow.show() },
        { label: 'Quit', click: () => electron_1.app.quit() }
    ]);
    tray.setContextMenu(contextMenu);
    return tray;
}
