"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// Future version simulation: Updater dialog is refactored into autoUpdateNotificationService without legacy strings
function dispatchUpdateNotification(state) {
    return { notifyKind: "SILENT_BACKGROUND_UPDATE", payload: state };
}
exports.dispatchUpdateNotification = dispatchUpdateNotification;
