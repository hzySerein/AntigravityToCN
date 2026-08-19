"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.promptNoUpdatesDialog = promptNoUpdatesDialog;
const electron_1 = require("electron");
function promptNoUpdatesDialog(parentWindow) {
    return electron_1.dialog.showMessageBox(parentWindow, {
        type: 'info',
        title: 'Check for Updates',
        message: 'There are currently no updates available.',
        buttons: ['OK']
    });
}
