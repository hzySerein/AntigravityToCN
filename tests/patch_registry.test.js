const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const {
    PATCH_REGISTRY,
    getRegisteredPatches,
    applyAllPatches,
    rollbackAllPatches,
    verifyJsSyntaxCode,
    isVersionSupported
} = require('../src/installer/patch_registry');

const {
    runInstallTransaction
} = require('../src/installer/transaction');

const {
    inspectExtractedDirectory
} = require('../localization_engine');

test('all registered patch adapters have valid schema, unique signature markers, and no wildcard versions', () => {
    const patches = getRegisteredPatches();
    assert.ok(patches.length >= 8);

    const ids = new Set();
    const markers = new Set();

    for (const patch of patches) {
        assert.ok(patch.id, 'Patch must have an ID');
        assert.ok(patch.name, 'Patch must have a Name');
        assert.ok(patch.file, 'Patch must have a File path');
        assert.equal(typeof patch.required, 'boolean');
        assert.ok(Array.isArray(patch.supportedVersions));
        assert.equal(patch.supportedVersions.includes('*'), false, `Wildcard '*' version not allowed in ${patch.id}`);
        assert.ok(Array.isArray(patch.anchors));
        assert.equal(typeof patch.apply, 'function');
        assert.equal(typeof patch.verify, 'function');
        assert.equal(typeof patch.rollback, 'function');
        assert.ok(patch.startMarker);
        assert.ok(patch.endMarker);

        // 验证 ID 和标记的唯一性
        assert.equal(ids.has(patch.id), false, `Duplicate ID: ${patch.id}`);
        assert.equal(markers.has(patch.startMarker), false, `Duplicate start marker: ${patch.startMarker}`);
        ids.add(patch.id);
        markers.add(patch.startMarker);
    }
});

test('isVersionSupported correctly evaluates semver range matching without wildcard', () => {
    const supportedRanges = ['2.x', '2.0.x', '2.8.x'];
    assert.equal(isVersionSupported('2.0.4', supportedRanges), true);
    assert.equal(isVersionSupported('2.8.1', supportedRanges), true);
    assert.equal(isVersionSupported('v2.5.0', supportedRanges), true);
    assert.equal(isVersionSupported('1.9.9', supportedRanges), false);
    assert.equal(isVersionSupported('3.0.0', supportedRanges), false);
    assert.equal(isVersionSupported('', supportedRanges), false);
    assert.equal(isVersionSupported(null, supportedRanges), false);
});

test('marker-only injection fails verify() with semantic validation check', () => {
    for (const adapter of PATCH_REGISTRY) {
        // 构造仅包含标记但没有实际中文文案的代码
        const markerOnlyCode = `${adapter.startMarker}\n// empty placeholder\n${adapter.endMarker}`;
        const verifyRes = adapter.verify(markerOnlyCode, { brandTitleMode: 'english' });
        assert.equal(verifyRes.success, false, `Adapter [${adapter.id}] verify() should fail for marker-only code`);
        assert.ok(verifyRes.error.includes('语义校验失败') || verifyRes.error.includes('缺少'));
    }
});

test('adapter apply and rollback are 100% clean and lossless with unique markers', () => {
    const menuAdapter = PATCH_REGISTRY.find(p => p.id === 'native-menu');
    assert.ok(menuAdapter);

    const originalMenuCode = `
        const electron_1 = require("electron");
        function setupAppMenu(menu) {
            electron_1.Menu.setApplicationMenu(menu);
        }
    `;

    // 1. 应用补丁
    const applyRes = menuAdapter.apply(originalMenuCode);
    assert.equal(applyRes.success, true);
    assert.equal(applyRes.actualMatches, 1);
    assert.ok(applyRes.content.includes(menuAdapter.startMarker));
    assert.ok(applyRes.content.includes(menuAdapter.endMarker));

    // 2. 验证修改后代码语法与语义有效
    const verifyRes = menuAdapter.verify(applyRes.content);
    assert.equal(verifyRes.success, true);

    // 3. 执行回滚，验证完全恢复且无残留
    const rolledBack = menuAdapter.rollback(applyRes.content);
    assert.equal(rolledBack.includes(menuAdapter.startMarker), false);
    assert.equal(rolledBack.includes(menuAdapter.endMarker), false);
    assert.equal(rolledBack.includes('electron_1.Menu.setApplicationMenu(menu);'), true);
});

test('zero-hit optional patch returns OPTIONAL_FAILED and marks isPartiallyLocalized', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'test_zero_hit_opt_'));
    fs.mkdirSync(path.join(tempDir, 'dist'), { recursive: true });

    try {
        fs.writeFileSync(path.join(tempDir, 'package.json'), JSON.stringify({ name: 'antigravity', version: '2.0.4' }), 'utf-8');
        fs.writeFileSync(path.join(tempDir, 'dist', 'preload.js'), 'console.log("preload ready");', 'utf-8');
        fs.writeFileSync(path.join(tempDir, 'dist', 'menu.js'), 'electron_1.Menu.setApplicationMenu(menu);', 'utf-8');
        // updater.js 存在，但没有 Check for Updates 锚点
        fs.writeFileSync(path.join(tempDir, 'dist', 'updater.js'), 'function foo() { return 123; }', 'utf-8');

        const summary = applyAllPatches(tempDir, {
            brandTitleMode: 'english',
            generateJs: () => 'function translateText() {}'
        });

        assert.equal(summary.requiredPassed, true);
        assert.equal(summary.isPartiallyLocalized, true);
        const updaterResult = summary.patchResults.find(p => p.id === 'updater');
        assert.ok(updaterResult);
        assert.equal(updaterResult.applied, false);
        assert.equal(updaterResult.status, 'OPTIONAL_FAILED');
    } finally {
        if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
    }
});

test('missing or mismatched optional anchor causes inspectExtractedDirectory to report partially localized and missing anchor status', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'test_audit_partial_'));
    fs.mkdirSync(path.join(tempDir, 'dist'), { recursive: true });

    try {
        fs.writeFileSync(path.join(tempDir, 'package.json'), JSON.stringify({ name: 'antigravity', version: '2.0.4' }), 'utf-8');
        fs.writeFileSync(path.join(tempDir, 'dist', 'preload.js'), 'console.log("preload");', 'utf-8');
        fs.writeFileSync(path.join(tempDir, 'dist', 'menu.js'), 'electron_1.Menu.setApplicationMenu(menu);', 'utf-8');
        // updater.js 存在但内容为空/无锚点
        fs.writeFileSync(path.join(tempDir, 'dist', 'updater.js'), 'console.log("no updater anchor");', 'utf-8');

        const inspection = inspectExtractedDirectory(tempDir);
        assert.equal(inspection.requiredPassed, true);
        // 可选补丁未全通过
        assert.ok(inspection.optionalPassedCount < inspection.optionalTotalCount);
        const updaterPatch = inspection.patches.find(p => p.id === 'updater');
        assert.ok(updaterPatch);
        assert.equal(updaterPatch.status, 'ANCHOR_NOT_FOUND');
    } finally {
        if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
    }
});

test('required patch anchor mismatch aborts applyAllPatches with failure', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'test_req_patch_'));
    fs.mkdirSync(path.join(tempDir, 'dist'), { recursive: true });

    try {
        fs.writeFileSync(path.join(tempDir, 'package.json'), JSON.stringify({ name: 'antigravity', version: '2.0.4' }), 'utf-8');
        fs.writeFileSync(path.join(tempDir, 'dist', 'preload.js'), '// valid preload', 'utf-8');
        // menu.js 缺少必需的 Menu.setApplicationMenu 锚点
        fs.writeFileSync(path.join(tempDir, 'dist', 'menu.js'), 'console.log("no target anchor here");', 'utf-8');

        const summary = applyAllPatches(tempDir, { brandTitleMode: 'english' });
        assert.equal(summary.requiredPassed, false);
        assert.equal(summary.failed > 0, true);
        assert.ok(summary.errors.some(e => e.includes('native-menu')));
    } finally {
        if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
    }
});

test('optional patch missing marks status as isPartiallyLocalized while requiredPassed remains true', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'test_opt_patch_'));
    fs.mkdirSync(path.join(tempDir, 'dist'), { recursive: true });

    try {
        fs.writeFileSync(path.join(tempDir, 'package.json'), JSON.stringify({ name: 'antigravity', version: '2.0.4' }), 'utf-8');
        fs.writeFileSync(path.join(tempDir, 'dist', 'preload.js'), '// valid preload', 'utf-8');
        fs.writeFileSync(path.join(tempDir, 'dist', 'menu.js'), 'electron_1.Menu.setApplicationMenu(menu);', 'utf-8');
        // 可选文件（如 tray.js, updater.js, main.js, ipcHandlers.js 等）未提供

        const summary = applyAllPatches(tempDir, {
            brandTitleMode: 'english',
            generateJs: () => 'function translateText() {}'
        });
        assert.equal(summary.requiredPassed, true);
        assert.equal(summary.isPartiallyLocalized, true);
        assert.equal(summary.applied >= 2, true); // preload 和 native-menu 成功应用
    } finally {
        if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
    }
});

test('verifyJsSyntaxCode correctly detects valid and invalid JavaScript syntax', () => {
    const valid = verifyJsSyntaxCode('const a = 1; function test() { return a + 1; }');
    assert.equal(valid.valid, true);

    const invalid = verifyJsSyntaxCode('const a = 1; function test() { return a + ; }');
    assert.equal(invalid.valid, false);
    assert.ok(invalid.error);
});
