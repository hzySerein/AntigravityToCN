const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const asar = require('@electron/asar');
const {
    computeFileSha256,
    createTempWorkspace,
    cleanupTempWorkspace,
    extractAsar,
    packAsar
} = require('../src/installer/asar');

const {
    BAK_FILE,
    META_FILE,
    readBackupMetadata,
    writeBackupMetadata,
    inspectBackupFile,
    adoptOrRepairBackupMetadata,
    ensureBackup,
    restoreBackup
} = require('../src/installer/backup');

const {
    isPathInside
} = require('../src/installer/process');

const {
    runInstallTransaction,
    verifyJsSyntax
} = require('../src/installer/transaction');

const {
    generateJs,
    inspectExtractedDirectory,
    cleanJsContent,
    cleanMenuJsContent,
    cleanTrayJsContent,
    performAudit
} = require('../localization_engine');

/**
 * 辅助函数：创建用于测试的模拟 app.asar 文件
 */
async function createMockAsar(targetDir, version = '2.0.4', isPatched = false) {
    const tempSrc = createTempWorkspace('mock_asar_src_');
    fs.mkdirSync(path.join(tempSrc, 'dist'), { recursive: true });

    fs.writeFileSync(path.join(tempSrc, 'package.json'), JSON.stringify({ name: 'antigravity', version }), 'utf-8');
    fs.writeFileSync(path.join(tempSrc, 'dist', 'preload.js'), isPatched ? '/* --- ANTIGRAVITY CHINESE LOCALIZATION START --- */\n// code\n/* --- ANTIGRAVITY CHINESE LOCALIZATION END --- */' : '// original preload content', 'utf-8');
    fs.writeFileSync(path.join(tempSrc, 'dist', 'menu.js'), 'electron_1.Menu.setApplicationMenu(menu);', 'utf-8');
    fs.writeFileSync(path.join(tempSrc, 'dist', 'tray.js'), "function createTray(actions) {\n countItem.label = (count) + ' running';\n}", 'utf-8');
    fs.writeFileSync(path.join(tempSrc, 'dist', 'loadingOverlay.js'), '<div class="text">Loading Antigravity</div>', 'utf-8');
    fs.writeFileSync(path.join(tempSrc, 'dist', 'updater.js'), "title: 'Check for Updates',\nmessage: 'No updates available',", 'utf-8');

    const asarFile = path.join(targetDir, 'app.asar');
    await packAsar(tempSrc, asarFile);
    cleanupTempWorkspace(tempSrc);
    return asarFile;
}

test('isPathInside correctly checks whether a path belongs to install directory', () => {
    assert.equal(isPathInside('C:\\Programs\\Antigravity\\Antigravity.exe', 'C:\\Programs\\Antigravity'), true);
    assert.equal(isPathInside('C:\\Programs\\Antigravity\\resources\\app.asar', 'C:\\Programs\\Antigravity'), true);
    assert.equal(isPathInside('D:\\OtherApp\\Antigravity.exe', 'C:\\Programs\\Antigravity'), false);
    assert.equal(isPathInside('C:\\Programs\\AntigravityOther\\Antigravity.exe', 'C:\\Programs\\Antigravity'), false);
});

test('verifyJsSyntax detects valid and invalid JavaScript syntax correctly', () => {
    const tempDir = createTempWorkspace('test_syntax_');
    const validJs = path.join(tempDir, 'valid.js');
    const invalidJs = path.join(tempDir, 'invalid.js');

    fs.writeFileSync(validJs, 'function test() { return 1 + 1; }', 'utf-8');
    fs.writeFileSync(invalidJs, 'function test() { return 1 + ; }', 'utf-8');

    assert.doesNotThrow(() => verifyJsSyntax(validJs, 'valid.js'));
    assert.throws(() => verifyJsSyntax(invalidJs, 'invalid.js'), /注入后代码语法校验失败/);

    cleanupTempWorkspace(tempDir);
});

test('ensureBackup creates metadata and prevents stale backup from overwriting official upgrades', async () => {
    const envDir = createTempWorkspace('test_backup_env_');
    const asarPath = await createMockAsar(envDir, '2.0.4', false);
    const initialSha = computeFileSha256(asarPath);

    // 1. 首次备份
    const res1 = ensureBackup(envDir, { version: '2.0.4', sha256: initialSha, isPartiallyLocalized: false });
    assert.equal(res1.action, 'created');
    assert.equal(fs.existsSync(path.join(envDir, BAK_FILE)), true);
    assert.equal(fs.existsSync(path.join(envDir, META_FILE)), true);

    const meta1 = readBackupMetadata(envDir);
    assert.equal(meta1.version, '2.0.4');
    assert.equal(meta1.sha256, initialSha);
    assert.equal(meta1.source, 'official_backup');

    // 2. 模拟官方升级：更新 app.asar 为 2.1.0 未汉化版本
    await createMockAsar(envDir, '2.1.0', false);
    const upgradedSha = computeFileSha256(asarPath);
    assert.notEqual(upgradedSha, initialSha);

    // 再次调用 ensureBackup，触发官方升级检测防覆盖 (Upgrade Guard)
    const res2 = ensureBackup(envDir, { version: '2.1.0', sha256: upgradedSha, isPartiallyLocalized: false });
    assert.equal(res2.action, 'upgraded');

    const meta2 = readBackupMetadata(envDir);
    assert.equal(meta2.version, '2.1.0');
    assert.equal(meta2.sha256, upgradedSha);

    cleanupTempWorkspace(envDir);
});

test('runInstallTransaction executes successful installation and is idempotent on repeat', async () => {
    const envDir = createTempWorkspace('test_tx_success_');
    await createMockAsar(envDir, '2.0.4', false);

    // 首次安装事务
    const res1 = await runInstallTransaction({
        resourcesDir: envDir,
        brandTitleMode: 'english',
        generateJs,
        inspectExtractedDirectory,
        cleanJsContent,
        cleanMenuJsContent,
        cleanTrayJsContent
    });
    assert.equal(res1.success, true);
    assert.notEqual(res1.originalSha256, res1.newSha256);

    // 重复安装事务 (幂等性测试)
    const res2 = await runInstallTransaction({
        resourcesDir: envDir,
        brandTitleMode: 'english',
        generateJs,
        inspectExtractedDirectory,
        cleanJsContent,
        cleanMenuJsContent,
        cleanTrayJsContent
    });
    assert.equal(res2.success, true);

    // 还原测试
    const restoreRes = restoreBackup(envDir);
    assert.equal(restoreRes.success, true);
    const restoredSha = computeFileSha256(path.join(envDir, 'app.asar'));
    assert.equal(restoredSha, res1.originalSha256);

    cleanupTempWorkspace(envDir);
});

test('rollback guarantee: simulated failure at extract stage preserves original app.asar', async () => {
    const envDir = createTempWorkspace('test_rb_extract_');
    await createMockAsar(envDir, '2.0.4', false);
    const originSha = computeFileSha256(path.join(envDir, 'app.asar'));

    await assert.rejects(async () => {
        await runInstallTransaction({
            resourcesDir: envDir,
            brandTitleMode: 'english',
            generateJs,
            inspectExtractedDirectory,
            cleanJsContent,
            cleanMenuJsContent,
            cleanTrayJsContent,
            testHooks: { failAtStage: 'extract' }
        });
    }, /测试钩子：模拟解包阶段异常/);

    const currentSha = computeFileSha256(path.join(envDir, 'app.asar'));
    assert.equal(currentSha, originSha);
    cleanupTempWorkspace(envDir);
});

test('rollback guarantee: simulated failure at patch stage preserves original app.asar', async () => {
    const envDir = createTempWorkspace('test_rb_patch_');
    await createMockAsar(envDir, '2.0.4', false);
    const originSha = computeFileSha256(path.join(envDir, 'app.asar'));

    await assert.rejects(async () => {
        await runInstallTransaction({
            resourcesDir: envDir,
            brandTitleMode: 'english',
            generateJs,
            inspectExtractedDirectory,
            cleanJsContent,
            cleanMenuJsContent,
            cleanTrayJsContent,
            testHooks: { failAtStage: 'patch' }
        });
    }, /测试钩子：模拟补丁注入阶段异常/);

    const currentSha = computeFileSha256(path.join(envDir, 'app.asar'));
    assert.equal(currentSha, originSha);
    cleanupTempWorkspace(envDir);
});

test('rollback guarantee: simulated failure at syntax_check stage preserves original app.asar', async () => {
    const envDir = createTempWorkspace('test_rb_syntax_');
    await createMockAsar(envDir, '2.0.4', false);
    const originSha = computeFileSha256(path.join(envDir, 'app.asar'));

    await assert.rejects(async () => {
        await runInstallTransaction({
            resourcesDir: envDir,
            brandTitleMode: 'english',
            generateJs,
            inspectExtractedDirectory,
            cleanJsContent,
            cleanMenuJsContent,
            cleanTrayJsContent,
            testHooks: { failAtStage: 'syntax_check' }
        });
    }, /测试钩子：模拟语法校验阶段异常/);

    const currentSha = computeFileSha256(path.join(envDir, 'app.asar'));
    assert.equal(currentSha, originSha);
    cleanupTempWorkspace(envDir);
});

test('rollback guarantee: simulated failure at pack stage preserves original app.asar', async () => {
    const envDir = createTempWorkspace('test_rb_pack_');
    await createMockAsar(envDir, '2.0.4', false);
    const originSha = computeFileSha256(path.join(envDir, 'app.asar'));

    await assert.rejects(async () => {
        await runInstallTransaction({
            resourcesDir: envDir,
            brandTitleMode: 'english',
            generateJs,
            inspectExtractedDirectory,
            cleanJsContent,
            cleanMenuJsContent,
            cleanTrayJsContent,
            testHooks: { failAtStage: 'pack' }
        });
    }, /测试钩子：模拟 ASAR 打包阶段异常/);

    const currentSha = computeFileSha256(path.join(envDir, 'app.asar'));
    assert.equal(currentSha, originSha);
    cleanupTempWorkspace(envDir);
});

test('rollback guarantee: simulated failure at atomic_swap stage recovers original app.asar', async () => {
    const envDir = createTempWorkspace('test_rb_swap_');
    await createMockAsar(envDir, '2.0.4', false);
    const originSha = computeFileSha256(path.join(envDir, 'app.asar'));

    await assert.rejects(async () => {
        await runInstallTransaction({
            resourcesDir: envDir,
            brandTitleMode: 'english',
            generateJs,
            inspectExtractedDirectory,
            cleanJsContent,
            cleanMenuJsContent,
            cleanTrayJsContent,
            testHooks: { failAtStage: 'atomic_swap' }
        });
    }, /测试钩子：模拟原子替换阶段异常/);

    const currentSha = computeFileSha256(path.join(envDir, 'app.asar'));
    assert.equal(currentSha, originSha);
    cleanupTempWorkspace(envDir);
});

test('inspectBackupFile accurately diagnoses untracked legacy backup, version, and contamination state', async () => {
    const envDir = createTempWorkspace('test_inspect_bak_');
    
    // 1. 无备份场景
    const noneRes = inspectBackupFile(envDir);
    assert.equal(noneRes.exists, false);
    assert.equal(noneRes.sha256, null);

    // 2. 纯净未纳管官方备份
    const asarFile = await createMockAsar(envDir, '2.0.4', false);
    const originSha = computeFileSha256(asarFile);
    fs.renameSync(asarFile, path.join(envDir, BAK_FILE));

    const cleanRes = inspectBackupFile(envDir);
    assert.equal(cleanRes.exists, true);
    assert.equal(cleanRes.sha256, originSha);
    assert.equal(cleanRes.version, '2.0.4');
    assert.equal(cleanRes.isContaminated, false);
    assert.equal(cleanRes.signatureHits, 0);
    assert.equal(cleanRes.hasMetadata, false);
    assert.match(cleanRes.source, /untracked_legacy_backup/);

    // 3. 污染的历史备份 (包含汉化注入标记)
    const envDir2 = createTempWorkspace('test_inspect_bak_contam_');
    const asarFile2 = await createMockAsar(envDir2, '2.0.4', true);
    fs.renameSync(asarFile2, path.join(envDir2, BAK_FILE));

    const contamRes = inspectBackupFile(envDir2);
    assert.equal(contamRes.exists, true);
    assert.equal(contamRes.isContaminated, true);
    assert.equal(contamRes.signatureHits > 0, true);
    assert.match(contamRes.source, /contaminated/);

    cleanupTempWorkspace(envDir);
    cleanupTempWorkspace(envDir2);
});

test('adoptOrRepairBackupMetadata generates formal metadata without altering original backup file', async () => {
    const envDir = createTempWorkspace('test_adopt_bak_');
    const asarFile = await createMockAsar(envDir, '2.0.4', false);
    const initialSha = computeFileSha256(asarFile);
    const bakFile = path.join(envDir, BAK_FILE);
    fs.renameSync(asarFile, bakFile);

    assert.equal(fs.existsSync(path.join(envDir, META_FILE)), false);

    // 执行接管与元数据修复
    const adoptRes = adoptOrRepairBackupMetadata(envDir);
    assert.equal(adoptRes.success, true);
    assert.equal(adoptRes.metadata.version, '2.0.4');
    assert.equal(adoptRes.metadata.sha256, initialSha);
    assert.equal(adoptRes.metadata.isContaminated, false);
    assert.equal(adoptRes.metadata.source, 'adopted_legacy_backup (clean_official)');

    // 验证 .meta.json 文件已生成
    assert.equal(fs.existsSync(path.join(envDir, META_FILE)), true);
    const readMeta = readBackupMetadata(envDir);
    assert.equal(readMeta.version, '2.0.4');
    assert.equal(readMeta.sha256, initialSha);

    // 验证原始备份文件绝对未被修改或覆盖
    const postSha = computeFileSha256(bakFile);
    assert.equal(postSha, initialSha);

    cleanupTempWorkspace(envDir);
});

test('restoreBackup executes atomic same-volume swap and preserves backup by default unless deleteBackup is true', async () => {
    const envDir = createTempWorkspace('test_atomic_restore_');
    const asarFile = await createMockAsar(envDir, '2.0.4', false);
    const officialSha = computeFileSha256(asarFile);

    // 模拟安装注入汉化
    await runInstallTransaction({
        resourcesDir: envDir,
        brandTitleMode: 'english',
        generateJs,
        inspectExtractedDirectory,
        cleanJsContent,
        cleanMenuJsContent,
        cleanTrayJsContent
    });

    const patchedSha = computeFileSha256(path.join(envDir, 'app.asar'));
    assert.notEqual(patchedSha, officialSha);
    assert.equal(fs.existsSync(path.join(envDir, BAK_FILE)), true);

    // 1. 默认还原 (保留备份)
    const restoreRes = restoreBackup(envDir);
    assert.equal(restoreRes.success, true);
    const restoredSha = computeFileSha256(path.join(envDir, 'app.asar'));
    assert.equal(restoredSha, officialSha);
    assert.equal(fs.existsSync(path.join(envDir, BAK_FILE)), true, 'app.asar.bak 默认必须保留');
    assert.equal(fs.existsSync(path.join(envDir, META_FILE)), true, 'app.asar.bak.meta.json 默认必须保留');

    // 2. 显式 deleteBackup: true 还原并删除备份
    const restoreDelRes = restoreBackup(envDir, { deleteBackup: true });
    assert.equal(restoreDelRes.success, true);
    assert.equal(fs.existsSync(path.join(envDir, BAK_FILE)), false, '显式参数时应删除备份文件');
    assert.equal(fs.existsSync(path.join(envDir, META_FILE)), false, '显式参数时应删除元数据文件');

    cleanupTempWorkspace(envDir);
});

test('restoring clean backup results in 0 signature hits in subsequent audit', async () => {
    const envDir = createTempWorkspace('test_audit_after_restore_');
    const resourcesDir = path.join(envDir, 'resources');
    fs.mkdirSync(resourcesDir, { recursive: true });

    // 创建安装目录结构
    fs.writeFileSync(path.join(envDir, 'Antigravity.exe'), 'mock binary');
    await createMockAsar(resourcesDir, '2.0.4', false);

    // 安装汉化
    await runInstallTransaction({
        resourcesDir,
        brandTitleMode: 'english',
        generateJs,
        inspectExtractedDirectory,
        cleanJsContent,
        cleanMenuJsContent,
        cleanTrayJsContent
    });

    // 还原官方备份
    restoreBackup(resourcesDir);

    // 再次执行审计
    const auditRes = performAudit({ manualDir: envDir });
    assert.equal(auditRes.currentAsar.signatureHits, 0, '还原后命中签名数必须为 0');
    assert.equal(auditRes.currentAsar.isLocalized, false, '还原后必须显示为未注入官方原版');
    assert.equal(auditRes.currentAsar.isFullyLocalized, false);
    assert.equal(auditRes.compatibility.status, 'Supported');

    cleanupTempWorkspace(envDir);
});
