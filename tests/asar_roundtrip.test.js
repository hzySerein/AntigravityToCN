const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const {
    createTempWorkspace,
    cleanupTempWorkspace,
    extractAsar,
    packAsar,
    computeFileSha256
} = require('../src/installer/asar');

const {
    applyAllPatches,
    rollbackAllPatches
} = require('../src/installer/patch_registry');

const {
    inspectExtractedDirectory
} = require('../localization_engine');

test('ASAR roundtrip: unpack -> apply all patches -> pack -> verify file integrity and AST syntax', async () => {
    const tempDir = createTempWorkspace('test_asar_roundtrip_');
    const mockAppDir = path.join(tempDir, 'mock_app');
    const asarFile = path.join(tempDir, 'app.asar');
    const extractedDir = path.join(tempDir, 'extracted');
    const repackedAsar = path.join(tempDir, 'repacked.asar');
    const repackedExtracted = path.join(tempDir, 'repacked_extracted');

    try {
        // 1. 构造包含多层级与二进制数据的真实 mock 客户端
        fs.mkdirSync(path.join(mockAppDir, 'dist', 'ideInstall'), { recursive: true });
        fs.mkdirSync(path.join(mockAppDir, 'assets'), { recursive: true });

        // package.json
        fs.writeFileSync(path.join(mockAppDir, 'package.json'), JSON.stringify({
            name: 'antigravity',
            version: '2.0.4',
            main: 'dist/main.js'
        }, null, 2), 'utf-8');

        // JS 文件
        fs.writeFileSync(path.join(mockAppDir, 'dist', 'preload.js'), 'console.log("preload ready");', 'utf-8');
        fs.writeFileSync(path.join(mockAppDir, 'dist', 'menu.js'), 'const electron_1 = require("electron");\nfunction setupMenu(menu) { electron_1.Menu.setApplicationMenu(menu); }', 'utf-8');
        fs.writeFileSync(path.join(mockAppDir, 'dist', 'main.js'), 'const { app } = require("electron");\napp.whenReady().then(() => { const title = "About Antigravity"; });', 'utf-8');
        fs.writeFileSync(path.join(mockAppDir, 'dist', 'ipcHandlers.js'), 'const { ipcMain } = require("electron");\nfunction register() { ipcMain.handle("open", () => { return { title: "Open Directory" }; }); }', 'utf-8');
        fs.writeFileSync(path.join(mockAppDir, 'dist', 'ideInstall', 'wizardHtml.js'), 'function getHtml() { return "<div><h2>Install Extension for IDE</h2><p>Antigravity Wizard</p></div>"; }', 'utf-8');
        fs.writeFileSync(path.join(mockAppDir, 'dist', 'tray.js'), 'const actions_1 = require("./actions");\nfunction createTray(actions) { const countItem = { label: (0, actions_1.getRunningGenerationsCount)() + " running" }; return countItem; }', 'utf-8');
        fs.writeFileSync(path.join(mockAppDir, 'dist', 'loadingOverlay.js'), 'function render() { return "<div class=\\"text\\">Loading Antigravity</div>"; }', 'utf-8');
        fs.writeFileSync(path.join(mockAppDir, 'dist', 'updater.js'), 'function checkUpdate() { return { title: "Check for Updates", message: "There are currently no updates available." }; }', 'utf-8');

        // 二进制资源（如 icon.png 虚拟二进制）
        const binaryBuffer = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x01, 0x02, 0x03]);
        fs.writeFileSync(path.join(mockAppDir, 'assets', 'icon.png'), binaryBuffer);

        // 2. 打包生成初始 ASAR
        await packAsar(mockAppDir, asarFile);
        assert.ok(fs.existsSync(asarFile));
        const initialSha256 = computeFileSha256(asarFile);
        assert.ok(initialSha256);

        // 3. 解包到 extractedDir
        extractAsar(asarFile, extractedDir);
        assert.ok(fs.existsSync(path.join(extractedDir, 'dist', 'preload.js')));
        assert.ok(fs.existsSync(path.join(extractedDir, 'assets', 'icon.png')));

        // 验证二进制资源未被损坏
        const extractedBinary = fs.readFileSync(path.join(extractedDir, 'assets', 'icon.png'));
        assert.deepEqual(extractedBinary, binaryBuffer);

        // 4. 执行补丁注册表全量注入
        const { generateJs } = require('../localization_engine');
        const patchSummary = applyAllPatches(extractedDir, {
            brandTitleMode: 'english',
            generateJs
        });

        if (patchSummary.applied < 8) {
            console.error('Failed patch results:', JSON.stringify(patchSummary.patchResults, null, 2));
        }

        assert.equal(patchSummary.requiredPassed, true);
        assert.equal(patchSummary.applied >= 8, true, `Applied patches: ${patchSummary.applied}/8. Failed results: ${JSON.stringify(patchSummary.patchResults.filter(p => !p.applied))}`);

        // 5. 重新打包为 repacked.asar
        await packAsar(extractedDir, repackedAsar);
        assert.ok(fs.existsSync(repackedAsar));
        const repackedSha256 = computeFileSha256(repackedAsar);
        assert.notEqual(repackedSha256, initialSha256);

        // 6. 二次解包验证 repacked.asar
        extractAsar(repackedAsar, repackedExtracted);
        const inspection = inspectExtractedDirectory(repackedExtracted);
        assert.equal(inspection.version, '2.0.4');
        assert.equal(inspection.requiredPassed, true);
        assert.equal(inspection.isFullyLocalized, true);
        assert.equal(inspection.isPartiallyLocalized, true);

        // 二进制完整性再次比对
        const repackedBinary = fs.readFileSync(path.join(repackedExtracted, 'assets', 'icon.png'));
        assert.deepEqual(repackedBinary, binaryBuffer);

        // 7. 回滚测试
        rollbackAllPatches(repackedExtracted);
        const rolledBackInspection = inspectExtractedDirectory(repackedExtracted);
        assert.equal(rolledBackInspection.signatureHits, 0);

    } finally {
        cleanupTempWorkspace(tempDir);
    }
});
