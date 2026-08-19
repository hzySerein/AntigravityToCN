const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');

const { generateJs } = require('../localization_engine.js');

class FakeClassList {
    constructor() {
        this.values = new Set();
    }

    contains(value) {
        return this.values.has(value);
    }

    add(value) {
        this.values.add(value);
    }
}

class FakeText {
    constructor(value) {
        this.nodeType = 3;
        this.nodeValue = value;
        this.parentElement = null;
        this.parentNode = null;
    }
}

class FakeElement {
    constructor(tagName, children = []) {
        this.nodeType = 1;
        this.tagName = tagName.toUpperCase();
        this.childNodes = [];
        this.parentElement = null;
        this.parentNode = null;
        this.className = '';
        this.classList = new FakeClassList();
        this.attributes = new Map();
        this.shadowRoot = null;
        for (const child of children) this.appendChild(child);
    }

    appendChild(child) {
        child.parentElement = this;
        child.parentNode = this;
        this.childNodes.push(child);
        return child;
    }

    getAttribute(name) {
        return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
    }

    get textContent() {
        return this.childNodes.map(child => (
            child.nodeType === 3 ? child.nodeValue : child.textContent
        )).join('');
    }

    set textContent(value) {
        this.childNodes = [];
        if (value !== '') this.appendChild(new FakeText(String(value)));
    }

    attachShadow() {
        const root = new FakeElement('shadow-root');
        root.host = this;
        this.shadowRoot = root;
        return root;
    }
}

class FakeMutationObserver {
    observe() {}
}

function runGeneratedLocalization(body) {
    const context = {
        document: {
            body,
            documentElement: body,
            readyState: 'complete',
            addEventListener() {}
        },
        window: { addEventListener() {} },
        Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
        Element: FakeElement,
        MutationObserver: FakeMutationObserver,
        setTimeout(callback) { callback(); },
        setInterval() {}
    };

    vm.runInNewContext(generateJs(), context);
}

test('translates a scheduled-task hint split across nested text nodes', () => {
    const hint = new FakeElement('div', [
        new FakeText('All '),
        new FakeElement('span', [new FakeText('scheduled tasks run as ')]),
        new FakeElement('strong', [new FakeText('Flash')]),
        new FakeText('.')
    ]);
    const dialog = new FakeElement('div', [
        new FakeElement('h2', [new FakeText('New Scheduled Task')]),
        hint
    ]);
    dialog.setAttribute('role', 'dialog');
    const body = new FakeElement('body', [dialog]);

    runGeneratedLocalization(body);

    assert.equal(hint.textContent, '所有计划任务均以 Flash 模型运行。');
});

test('preserves a dynamic model name in a split scheduled-task hint', () => {
    const hint = new FakeElement('div', [
        new FakeText('All '),
        new FakeElement('span', [new FakeText('scheduled tasks run on ')]),
        new FakeElement('strong', [new FakeText('Gemini 3.7 Flash')]),
        new FakeText('.')
    ]);
    const dialog = new FakeElement('div', [
        new FakeElement('h2', [new FakeText('New Scheduled Task')]),
        hint
    ]);
    dialog.setAttribute('role', 'dialog');
    const body = new FakeElement('body', [dialog]);

    runGeneratedLocalization(body);

    assert.equal(hint.textContent, '所有计划任务均以 Gemini 3.7 Flash 模型运行。');
});

test('does not translate the same sentence inside a blocked user-message region', () => {
    const userMessage = new FakeElement('div', [
        new FakeText('All '),
        new FakeElement('span', [new FakeText('scheduled tasks run as ')]),
        new FakeElement('strong', [new FakeText('Flash')]),
        new FakeText('.')
    ]);
    userMessage.className = 'user-chat-bubble';
    const wrapper = new FakeElement('section', [userMessage]);
    const body = new FakeElement('body', [
        new FakeElement('h2', [new FakeText('Conversation')]),
        wrapper
    ]);

    runGeneratedLocalization(body);

    assert.equal(userMessage.textContent, 'All scheduled tasks run as Flash.');
});

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const {
    computeFileSha256,
    parseCommandLineArgs,
    inspectExtractedDirectory,
    renderConsoleReport,
    exportJsonReport
} = require('../localization_engine.js');

test('computeFileSha256 computes accurate sha256 of file', () => {
    const tempFile = path.join(os.tmpdir(), `test_sha_${crypto.randomUUID()}.txt`);
    try {
        fs.writeFileSync(tempFile, 'Hello Antigravity 2.0 Audit', 'utf-8');
        const expectedHash = crypto.createHash('sha256').update('Hello Antigravity 2.0 Audit').digest('hex');
        const actualHash = computeFileSha256(tempFile);
        assert.equal(actualHash, expectedHash);
    } finally {
        if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
    }
});

test('parseCommandLineArgs parses audit, dry-run, and json-report options correctly', () => {
    const opts1 = parseCommandLineArgs(['--audit', '--install-dir', 'D:\\Antigravity']);
    assert.equal(opts1.audit, true);
    assert.equal(opts1.installDir, 'D:\\Antigravity');

    const opts2 = parseCommandLineArgs(['--dry-run', '--json-report', 'my_report.json']);
    assert.equal(opts2.dryRun, true);
    assert.equal(opts2.jsonReport, 'my_report.json');

    const opts3 = parseCommandLineArgs(['--json-report=custom.json']);
    assert.equal(opts3.jsonReport, 'custom.json');

    const opts4 = parseCommandLineArgs(['--json-report']);
    assert.equal(opts4.jsonReport, 'report.json');
});

test('inspectExtractedDirectory recognizes supported and compatible Antigravity structure', () => {
    const tempDir = path.join(os.tmpdir(), `mock_app_${crypto.randomUUID()}`);
    fs.mkdirSync(path.join(tempDir, 'dist'), { recursive: true });
    try {
        fs.writeFileSync(path.join(tempDir, 'package.json'), JSON.stringify({ name: 'antigravity', version: '2.0.4' }), 'utf-8');
        fs.writeFileSync(path.join(tempDir, 'dist', 'preload.js'), '// original preload content', 'utf-8');
        fs.writeFileSync(path.join(tempDir, 'dist', 'menu.js'), 'electron_1.Menu.setApplicationMenu(menu);', 'utf-8');
        fs.writeFileSync(path.join(tempDir, 'dist', 'tray.js'), "function createTray(actions) {\n countItem.label = (count) + ' running';\n}", 'utf-8');
        fs.writeFileSync(path.join(tempDir, 'dist', 'loadingOverlay.js'), '<div class="text">Loading Antigravity</div>', 'utf-8');
        fs.writeFileSync(path.join(tempDir, 'dist', 'updater.js'), "title: 'Check for Updates',\nmessage: 'No updates available',", 'utf-8');

        const inspection = inspectExtractedDirectory(tempDir);
        assert.equal(inspection.version, '2.0.4');
        assert.equal(inspection.requiredPassed, true);
        assert.equal(inspection.isPartiallyLocalized, false);
        assert.equal(inspection.unsupportedReasons.length, 0);

        const preloadPatch = inspection.patches.find(p => p.id === 'preload');
        assert.equal(preloadPatch.exists, true);
        assert.equal(preloadPatch.anchors[0].hits, 1);

        const menuPatch = inspection.patches.find(p => p.id === 'menu' || p.id === 'native-menu');
        assert.equal(menuPatch.exists, true);
        assert.equal(menuPatch.anchors[0].hits, 1);
    } finally {
        if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
    }
});

test('inspectExtractedDirectory flags missing required anchors as unsupported', () => {
    const tempDir = path.join(os.tmpdir(), `mock_incompat_app_${crypto.randomUUID()}`);
    fs.mkdirSync(path.join(tempDir, 'dist'), { recursive: true });
    try {
        fs.writeFileSync(path.join(tempDir, 'package.json'), JSON.stringify({ name: 'antigravity', version: '2.0.4' }), 'utf-8');
        fs.writeFileSync(path.join(tempDir, 'dist', 'preload.js'), '// some unexpected preload', 'utf-8');
        // menu.js is missing Menu.setApplicationMenu anchor
        fs.writeFileSync(path.join(tempDir, 'dist', 'menu.js'), 'console.log("completely different menu architecture");', 'utf-8');

        const inspection = inspectExtractedDirectory(tempDir);
        assert.equal(inspection.requiredPassed, false);
        assert.equal(inspection.unsupportedReasons.length > 0, true);
        assert.match(inspection.unsupportedReasons[0], /必需补丁锚点缺失/);
    } finally {
        if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
    }
});

test('inspectExtractedDirectory identifies already localized package signatures', () => {
    const tempDir = path.join(os.tmpdir(), `mock_localized_${crypto.randomUUID()}`);
    fs.mkdirSync(path.join(tempDir, 'dist'), { recursive: true });
    try {
        fs.writeFileSync(path.join(tempDir, 'package.json'), JSON.stringify({ name: 'antigravity', version: '2.0.4' }), 'utf-8');
        fs.writeFileSync(path.join(tempDir, 'dist', 'preload.js'), '/* --- ANTIGRAVITY CHINESE LOCALIZATION START --- */\n// code\n/* --- ANTIGRAVITY CHINESE LOCALIZATION END --- */', 'utf-8');
        fs.writeFileSync(path.join(tempDir, 'dist', 'menu.js'), '// Antigravity Native Menu Chinese Translation\nelectron_1.Menu.setApplicationMenu(menu);', 'utf-8');
        fs.writeFileSync(path.join(tempDir, 'dist', 'tray.js'), '/* --- TRAY TRANSLATION START --- */\nfunction createTray(actions) {}', 'utf-8');

        const inspection = inspectExtractedDirectory(tempDir);
        assert.equal(inspection.requiredPassed, true);
        assert.equal(inspection.isPartiallyLocalized, true);
        assert.equal(inspection.isFullyLocalized, false);
        assert.equal(inspection.signatureHits, 3);
    } finally {
        if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
    }
});

test('exportJsonReport and renderConsoleReport function properly', () => {
    const mockReport = {
        timestamp: new Date().toISOString(),
        platform: 'win32',
        arch: 'x64',
        nodeVersion: 'v20.0.0',
        isAppRunning: false,
        installDir: 'C:\\Mock\\Antigravity',
        resourcesDir: 'C:\\Mock\\Antigravity\\resources',
        currentAsar: {
            path: 'C:\\Mock\\Antigravity\\resources\\app.asar',
            sha256: 'mocksha256',
            version: '2.0.4',
            productName: 'Antigravity',
            isLocalized: false,
            isFullyLocalized: false,
            signatureHits: 0,
            patches: [
                {
                    id: 'preload',
                    name: '前端主汉化引擎 (preload.js)',
                    targetPath: 'dist/preload.js',
                    required: true,
                    description: 'test',
                    exists: true,
                    hasSignature: false,
                    anchors: [{ name: 'Preload', pattern: 'test', hits: 1 }],
                    status: 'OK'
                }
            ]
        },
        backup: {
            exists: false,
            path: 'C:\\Mock\\Antigravity\\resources\\app.asar.bak',
            sha256: null,
            version: null,
            isContaminated: false,
            source: 'none'
        },
        compatibility: {
            status: 'Supported',
            isSupported: true,
            unsupportedReasons: [],
            requiredPassed: true,
            optionalPassedCount: 0,
            optionalTotalCount: 0
        }
    };

    const tempJson = path.join(os.tmpdir(), `test_report_${crypto.randomUUID()}.json`);
    try {
        exportJsonReport(mockReport, tempJson);
        assert.equal(fs.existsSync(tempJson), true);
        const parsed = JSON.parse(fs.readFileSync(tempJson, 'utf-8'));
        assert.equal(parsed.currentAsar.version, '2.0.4');
        assert.equal(parsed.compatibility.isSupported, true);

        // Test render without crashing
        renderConsoleReport(mockReport);
    } finally {
        if (fs.existsSync(tempJson)) fs.unlinkSync(tempJson);
    }
});
