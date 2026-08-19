"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// Future version simulation: Menu.setApplicationMenu is completely replaced by a custom NativeMenuBarController class
const modern_menu = require("electron-custom-menu");
function initModernMenuBar(win) {
    modern_menu.NativeMenuBarController.attachToWindow(win, { theme: 'dark' });
}
exports.initModernMenuBar = initModernMenuBar;
