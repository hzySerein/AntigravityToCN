const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');
const os = require('node:os');

const {
    normalizeText,
    readAndValidateJson,
    detectDictionaryConflicts,
    loadDeclarativeDictionaries
} = require('../src/installer/dictionary');

const {
    generateJs,
    loadDictionary
} = require('../localization_engine');

class FakeClassList {
    constructor() {
        this.values = new Set();
    }
    contains(value) { return this.values.has(value); }
    add(value) { this.values.add(value); }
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

function runLocalization(body, brandMode = 'english', options = {}) {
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

    vm.runInNewContext(generateJs(brandMode, options), context);
}

test('declarative dictionaries manifest loads in order and has zero conflicts', () => {
    const res = loadDeclarativeDictionaries({
        baseDir: path.join(__dirname, '..'),
        brandTitleMode: 'english',
        strictConflictCheck: true
    });

    assert.ok(res.manifest);
    assert.equal(res.manifest.version, '2.0.0');
    assert.ok(Array.isArray(res.manifest.loadingOrder));
    assert.equal(res.manifest.loadingOrder.length >= 6, true);
    assert.ok(res.exactMap);
    assert.ok(Object.keys(res.exactMap).length > 1000);
});

test('detectDictionaryConflicts correctly flags duplicate and normalization conflicts', () => {
    const mockDicts = [
        {
            filePath: '/mock/a.json',
            relativePath: 'dicts/exact/a.json',
            data: {
                "Hello World": "你好世界",
                "Worktree": "工作区树"
            }
        },
        {
            filePath: '/mock/b.json',
            relativePath: 'dicts/exact/b.json',
            data: {
                "Worktree": "工作区树 (Worktree)", // 精确冲突
                "Hello World ": "你好世界2"        // 标准化冲突
            }
        }
    ];

    const result = detectDictionaryConflicts(mockDicts);
    assert.equal(result.hasConflicts, true);
    assert.equal(result.exactConflicts.length, 1);
    assert.equal(result.normConflicts.length, 2);
});

test('readAndValidateJson strictly throws on malformed JSON', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'test_json_err_'));
    const badJson = path.join(tempDir, 'bad.json');
    fs.writeFileSync(badJson, '{\n  "key": "unclosed string\n}', 'utf-8');

    assert.throws(() => {
        readAndValidateJson(badJson);
    }, /词典语法错误/);

    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (e) {}
});

test('runtime DOM translation correctly handles three-state returns (including hidden brand empty string)', () => {
    const brandNode = new FakeElement('div', [new FakeText('Antigravity')]);
    const textNode = new FakeElement('div', [new FakeText('Loading...')]);
    const body = new FakeElement('body', [brandNode, textNode]);

    // 运行 hidden 模式
    runLocalization(body, 'hidden');

    // 验证 hidden 模式下 Antigravity 文本节点被正确赋值为空字符串 ""
    assert.equal(brandNode.textContent, '');
    // 验证常规词条正常翻译
    assert.equal(textNode.textContent, '加载中...');
});

test('runtime DOM translation preserves English for undeclared sentences (no 18-char heuristic guessing)', () => {
    // 构造一个前 18 字符与某个已知字典条目相似，但后半部分完全不同的未收录英文长句
    const unknownSentence = "Allow Agent to view and edit files outside of the workspace for special testing reasons only.";
    const testNode = new FakeElement('div', [new FakeText(unknownSentence)]);
    const body = new FakeElement('body', [testNode]);

    runLocalization(body, 'english');

    // 验证未声明长句绝不被猜测替换，必须完整保留原始英文
    assert.equal(testNode.textContent, unknownSentence);
});

test('runtime dynamic templates preserve models, versions, quotas, and numbers', () => {
    const t1 = new FakeElement('div', [new FakeText('Worked for 2 hours 15 minutes')]);
    const t2 = new FakeElement('div', [new FakeText('Thought for 45s')]);
    const t3 = new FakeElement('div', [new FakeText('Refreshes in 3 days')]);
    const t4 = new FakeElement('div', [new FakeText('All scheduled tasks run as gemini-2.5-pro.')]);
    const t5 = new FakeElement('div', [new FakeText('Available AI Credits: 500')]);
    const t6 = new FakeElement('div', [new FakeText('Version 2.0.4')]);

    const body = new FakeElement('body', [t1, t2, t3, t4, t5, t6]);

    runLocalization(body, 'english');

    assert.equal(t1.textContent, '运行耗时 2 小时 15 分钟');
    assert.equal(t2.textContent, '思考耗时 45 秒');
    assert.equal(t3.textContent, '3 天 后刷新');
    assert.equal(t4.textContent, '所有计划任务均以 gemini-2.5-pro 模型运行。');
    assert.equal(t5.textContent, '可用 AI 额度: 500');
    assert.equal(t6.textContent, '版本 2.0.4');
});

test('allowlist strictly preserves models, slash commands, and technical terms', () => {
    const m1 = new FakeElement('div', [new FakeText('gemini-2.5-flash')]);
    const m2 = new FakeElement('div', [new FakeText('/goal')]);
    const m3 = new FakeElement('div', [new FakeText('JSON-RPC')]);
    const body = new FakeElement('body', [m1, m2, m3]);

    runLocalization(body, 'english');

    assert.equal(m1.textContent, 'gemini-2.5-flash');
    assert.equal(m2.textContent, '/goal');
    assert.equal(m3.textContent, 'JSON-RPC');
});

test('mixed paths, project names, and dynamic capture content are preserved without distortion', () => {
    const p1 = new FakeElement('div', [new FakeText('Project worktree: D:\\Code\\AntigravityToCN')]);
    const p2 = new FakeElement('div', [new FakeText('Error ID: err_9921_alpha_beta')]);
    const p3 = new FakeElement('div', [new FakeText('Also includes @electron/asar when working in this project.')]);
    const p4 = new FakeElement('div', [new FakeText('Last message: Hello from custom agent')]);
    const body = new FakeElement('body', [p1, p2, p3, p4]);

    runLocalization(body, 'english');

    assert.equal(p1.textContent, '项目工作区树: D:\\Code\\AntigravityToCN');
    assert.equal(p2.textContent, '错误 ID: err_9921_alpha_beta');
    assert.equal(p3.textContent, '在此项目中工作时，同时包含 @electron/asar。');
    assert.equal(p4.textContent, '最后一条消息: Hello from custom agent');
});

test('adding new dynamic template only requires JSON modification with zero code changes', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'test_custom_template_'));
    const tempDictsDir = path.join(tempDir, 'dicts');
    fs.cpSync(path.join(__dirname, '..', 'dicts'), tempDictsDir, { recursive: true });

    const tempTemplatesPath = path.join(tempDictsDir, 'templates.json');
    const templatesJson = JSON.parse(fs.readFileSync(tempTemplatesPath, 'utf-8'));
    
    // 仅修改 JSON 文件：增加一条全新的动态规则
    templatesJson.templates.push({
        id: 'test_new_quota_rule',
        type: 'template',
        pattern: '^Daily quota remaining:\\s*(\\d+)\\s+units$',
        flags: 'i',
        captures: [
            { name: 'units', index: 1, transform: 'preserve' }
        ],
        template: '今日剩余额度: {units} 单位'
    });
    fs.writeFileSync(tempTemplatesPath, JSON.stringify(templatesJson, null, 2), 'utf-8');

    try {
        const testNode = new FakeElement('div', [new FakeText('Daily quota remaining: 4200 units')]);
        const body = new FakeElement('body', [testNode]);

        // 运行基于新目录编译的汉化引擎（localization_engine.js 代码完全无需任何修改）
        runLocalization(body, 'english', { baseDir: tempDir });

        // 验证无需修改 localization_engine.js，直接由声明式模板引擎编译并消费
        assert.equal(testNode.textContent, '今日剩余额度: 4200 单位');
    } finally {
        try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (e) {}
    }
});

test('login dialog business account button is localized accurately', () => {
    const btn = new FakeElement('button', [new FakeText('Use business account')]);
    const body = new FakeElement('body', [btn]);

    runLocalization(body, 'english');

    assert.equal(btn.textContent, '使用企业账号');
});
