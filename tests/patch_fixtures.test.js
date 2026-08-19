const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const {
    PATCH_REGISTRY,
    getRegisteredPatches,
    applyAllPatches,
    verifyJsSyntaxCode,
    escapeRegExp
} = require('../src/installer/patch_registry');

const {
    generateJs
} = require('../localization_engine');

const FIXTURES_281_DIR = path.join(__dirname, 'fixtures', '2.8.1');
const FIXTURES_FUTURE_DIR = path.join(__dirname, 'fixtures', 'future_mismatch');

const ADAPTER_FILE_MAP = {
    'preload': 'preload.snippet.js',
    'native-menu': 'menu.snippet.js',
    'tray': 'tray.snippet.js',
    'loading-overlay': 'loadingOverlay.snippet.js',
    'updater': 'updater.snippet.js',
    'main-process': 'main.snippet.js',
    'ipc-handlers': 'ipcHandlers.snippet.js',
    'ide-wizard': 'wizardHtml.snippet.js'
};

const EXPECTED_CHINESE_TRANSLATIONS = {
    'preload': ['ANTIGRAVITY-CN-PATCH:preload', 'translateText'],
    'native-menu': ['新建窗口', '命令面板', '检查更新', '版本'],
    'tray': ['个智能体运行中', '退出', '打开反重力智能编程'],
    'loading-overlay': ['反重力引擎已启动，正在努力摆脱地心引力...'],
    'updater': ['检查更新', '当前已是最新版本，暂无可用更新。', '确定'],
    'main-process': ['关于反重力智能编程', '退出反重力智能编程', '确定要退出反重力智能编程吗？'],
    'ipc-handlers': ['选择工作区目录', '打开工作区'],
    'ide-wizard': ['安装 IDE 插件与扩展', '反重力智能编程插件安装向导', '选择您的 IDE 继续完成配置。']
};

test('fixtures/2.8.1: fingerprint verification asserts all real snippets match recorded SHA-256 hashes', () => {
    const fpPath = path.join(FIXTURES_281_DIR, 'fingerprint.json');
    assert.ok(fs.existsSync(fpPath), 'fingerprint.json must exist in 2.8.1 fixtures directory');
    const fingerprint = JSON.parse(fs.readFileSync(fpPath, 'utf-8'));
    assert.equal(fingerprint.version, '2.8.1');

    for (const [filename, expectedSha] of Object.entries(fingerprint.snippets)) {
        const filePath = path.join(FIXTURES_281_DIR, filename);
        assert.ok(fs.existsSync(filePath), `Snippet file ${filename} must exist`);
        const content = fs.readFileSync(filePath);
        const actualSha = crypto.createHash('sha256').update(content).digest('hex');
        assert.equal(actualSha, expectedSha, `SHA-256 mismatch for ${filename}`);
    }
});

test('fixture roundtrip test: all 8 native patch adapters execute on real 2.8.1 compiled snippets with byte-for-byte rollback', () => {
    const context = {
        brandTitleMode: 'english',
        generateJs
    };

    for (const adapter of PATCH_REGISTRY) {
        const snippetFileName = ADAPTER_FILE_MAP[adapter.id];
        assert.ok(snippetFileName, `Missing snippet mapping for adapter: ${adapter.id}`);

        const snippetPath = path.join(FIXTURES_281_DIR, snippetFileName);
        assert.ok(fs.existsSync(snippetPath), `Snippet file does not exist: ${snippetPath}`);

        const originalCode = fs.readFileSync(snippetPath, 'utf-8').trim();

        // 1. 初始状态检查 (Initial Inspection)
        const initialInspect = adapter.inspect(originalCode);
        assert.equal(initialInspect.hasSignature, false, `Adapter [${adapter.id}] initial state should not have signature`);
        assert.equal(initialInspect.actualMatches >= 1, true, `Adapter [${adapter.id}] should match anchor on real 2.8.1 snippet`);

        // 2. 补丁应用 (Patch Apply)
        const applyRes = adapter.apply(originalCode, context);
        assert.equal(applyRes.success, true, `Adapter [${adapter.id}] apply failed: ${applyRes.error}`);
        assert.equal(applyRes.actualMatches >= 1, true, `Adapter [${adapter.id}] should report actualMatches >= 1`);
        assert.ok(applyRes.content.includes(adapter.startMarker), `Adapter [${adapter.id}] should contain startMarker`);
        assert.ok(applyRes.content.includes(adapter.endMarker), `Adapter [${adapter.id}] should contain endMarker`);

        // 验证实际中文文案变化 (Actual Chinese Text Mutation Assertion)
        assert.notEqual(applyRes.content, originalCode, `Adapter [${adapter.id}] must modify original code with Chinese translations`);
        const expectedTerms = EXPECTED_CHINESE_TRANSLATIONS[adapter.id];
        for (const term of expectedTerms) {
            assert.ok(
                applyRes.content.includes(term),
                `Adapter [${adapter.id}] patched content must contain Chinese term: "${term}"`
            );
        }

        // 3. 语法与语义完整性校验 (Syntax & Semantic Verification)
        const verifyRes = adapter.verify(applyRes.content, context);
        assert.equal(verifyRes.success, true, `Adapter [${adapter.id}] verify failed: ${verifyRes.error}`);

        // 4. 应用后状态检查 (Patched State Inspection)
        const patchedInspect = adapter.inspect(applyRes.content);
        assert.equal(patchedInspect.hasSignature, true, `Adapter [${adapter.id}] patched state should have signature`);

        // 5. 幂等性测试：再次应用补丁不应产生重复嵌套 (Idempotent re-apply)
        const reapplyRes = adapter.apply(applyRes.content, context);
        assert.equal(reapplyRes.success, true, `Adapter [${adapter.id}] re-apply failed: ${reapplyRes.error}`);
        const startMarkerCount = (reapplyRes.content.match(new RegExp(escapeRegExp(adapter.startMarker), 'g')) || []).length;
        assert.equal(startMarkerCount, 1, `Adapter [${adapter.id}] startMarker must appear exactly once on re-apply`);

        // 6. 逐字节精准无损回滚 (Byte-for-byte Rollback Fidelity)
        const rolledBackCode = adapter.rollback(reapplyRes.content, context).trim();
        assert.equal(
            rolledBackCode,
            originalCode,
            `Adapter [${adapter.id}] rollback must restore original code byte-for-byte!`
        );

        // 7. 回滚后语法有效性
        const syntaxCheck = verifyJsSyntaxCode(rolledBackCode, adapter.file);
        assert.equal(syntaxCheck.valid, true, `Adapter [${adapter.id}] rolled back syntax must be valid: ${syntaxCheck.error}`);
    }
});

test('negative fixtures: future mismatch snippets gracefully fail with explicit anchor error and zero matches', () => {
    const context = {
        brandTitleMode: 'english',
        generateJs
    };

    // 1. 未来版本菜单架构改变测试
    const menuFuturePath = path.join(FIXTURES_FUTURE_DIR, 'menu.future.snippet.js');
    assert.ok(fs.existsSync(menuFuturePath));
    const menuFutureCode = fs.readFileSync(menuFuturePath, 'utf-8');

    const menuAdapter = PATCH_REGISTRY.find(p => p.id === 'native-menu');
    const menuInspect = menuAdapter.inspect(menuFutureCode);
    assert.equal(menuInspect.actualMatches, 0, 'Future mismatched menu must yield 0 actual matches');
    assert.equal(menuInspect.anchors[0].matched, false);

    const menuApplyRes = menuAdapter.apply(menuFutureCode, context);
    assert.equal(menuApplyRes.success, false);
    assert.equal(menuApplyRes.actualMatches, 0);
    assert.match(menuApplyRes.error, /未找到 Menu.setApplicationMenu 注入锚点/);

    // 2. 未来版本更新检测弹窗重构测试
    const updaterFuturePath = path.join(FIXTURES_FUTURE_DIR, 'updater.future.snippet.js');
    assert.ok(fs.existsSync(updaterFuturePath));
    const updaterFutureCode = fs.readFileSync(updaterFuturePath, 'utf-8');

    const updaterAdapter = PATCH_REGISTRY.find(p => p.id === 'updater');
    const updaterInspect = updaterAdapter.inspect(updaterFutureCode);
    assert.equal(updaterInspect.actualMatches, 0, 'Future mismatched updater must yield 0 actual matches');

    const updaterApplyRes = updaterAdapter.apply(updaterFutureCode, context);
    assert.equal(updaterApplyRes.success, false);
    assert.equal(updaterApplyRes.actualMatches, 0);
    assert.match(updaterApplyRes.error, /未命中更新弹窗目标文案/);
});
