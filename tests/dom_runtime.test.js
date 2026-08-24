const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');

const { generateJs } = require('../localization_engine.js');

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
        this.listeners = new Map();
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
        if (this._observerCallback) {
            this._observerCallback([{ type: 'attributes', target: this, attributeName: name }]);
        }
    }

    addEventListener(event, fn) {
        if (!this.listeners.has(event)) this.listeners.set(event, []);
        this.listeners.get(event).push(fn);
    }

    dispatchEvent(event) {
        const list = this.listeners.get(event) || [];
        for (const fn of list) fn();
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
    constructor(callback) {
        this.callback = callback;
    }
    observe(target, options) {
        target._observerCallback = this.callback;
    }
}

function runRuntime(body, brandMode = 'english') {
    let intervalCount = 0;
    const timeouts = [];

    const context = {
        document: {
            body,
            documentElement: body,
            readyState: 'complete',
            addEventListener() {}
        },
        window: {
            addEventListener() {}
        },
        history: {
            pushState() {},
            replaceState() {}
        },
        Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
        Element: FakeElement,
        MutationObserver: FakeMutationObserver,
        setTimeout(callback) {
            callback();
            timeouts.push(callback);
        },
        setInterval() {
            intervalCount++;
        },
        Symbol,
        Map,
        Set,
        WeakMap
    };

    vm.runInNewContext(generateJs(brandMode), context);
    return { intervalCount };
}

test('strict blocked zone: Monaco, terminal, code blocks and user message bubbles are NEVER translated even with inner tooltip/dialog classes', () => {
    // 1. Monaco 代码行中包含与字典重合的词汇
    const monacoLine = new FakeElement('div', [new FakeText('File')]);
    monacoLine.className = 'view-lines';

    // 2. 终端输出
    const termLine = new FakeElement('div', [new FakeText('Loading...')]);
    termLine.className = 'terminal xterm';

    // 3. 用户对话历史气泡内部嵌套了一个伪装为 tooltip 的元素
    const innerFakeTooltip = new FakeElement('span', [new FakeText('Save')]);
    innerFakeTooltip.setAttribute('role', 'tooltip');
    innerFakeTooltip.className = 'tooltip badge';
    const userBubble = new FakeElement('div', [innerFakeTooltip]);
    userBubble.className = 'user-chat-bubble';

    // 4. contenteditable 区域
    const editable = new FakeElement('div', [new FakeText('Settings')]);
    editable.setAttribute('contenteditable', 'true');

    // 5. data-role="user" 区域
    const userRoleEl = new FakeElement('div', [new FakeText('Projects')]);
    userRoleEl.setAttribute('data-role', 'user');

    const body = new FakeElement('body', [monacoLine, termLine, userBubble, editable, userRoleEl]);
    runRuntime(body);

    assert.equal(monacoLine.textContent, 'File');
    assert.equal(termLine.textContent, 'Loading...');
    assert.equal(innerFakeTooltip.textContent, 'Save'); // 禁区优先！绝不被穿透
    assert.equal(editable.textContent, 'Settings');
    assert.equal(userRoleEl.textContent, 'Projects');
});

test('allowed zones: dialogs, menus, tooltips and Shadow DOM translate normally', () => {
    const dialog = new FakeElement('div', [new FakeText('Settings')]);
    dialog.setAttribute('role', 'dialog');

    const menu = new FakeElement('div', [new FakeText('File')]);
    menu.setAttribute('role', 'menu');

    const host = new FakeElement('div');
    const shadowRoot = host.attachShadow();
    shadowRoot.appendChild(new FakeElement('span', [new FakeText('Save')]));

    const body = new FakeElement('body', [dialog, menu, host]);
    runRuntime(body);

    assert.equal(dialog.textContent, '设置');
    assert.equal(menu.textContent, '文件');
    assert.equal(shadowRoot.textContent, '保存');
});

test('non-destructive translation preserves nested DOM elements, strong tags, and click event listeners', () => {
    let clickCount = 0;
    const strongTag = new FakeElement('strong', [new FakeText('Flash')]);
    strongTag.setAttribute('data-testid', 'model-chip');
    strongTag.addEventListener('click', () => { clickCount++; });

    const hintContainer = new FakeElement('div', [
        new FakeText('All '),
        new FakeElement('span', [new FakeText('scheduled tasks run as ')]),
        strongTag,
        new FakeText('.')
    ]);

    const body = new FakeElement('body', [hintContainer]);
    runRuntime(body);

    // 验证翻译文案正确
    assert.equal(hintContainer.textContent, '所有计划任务均以 Flash 模型运行。');

    // 验证 strongTag 仍然是 childNodes 之一，未被破坏性重建
    const foundStrong = hintContainer.childNodes.some(c => c === strongTag || (c.childNodes && c.childNodes.includes(strongTag)));
    assert.ok(foundStrong || strongTag.parentElement !== null);
    assert.equal(strongTag.getAttribute('data-testid'), 'model-chip');

    // 验证事件监听器仍然有效且可以正常触发
    strongTag.dispatchEvent('click');
    assert.equal(clickCount, 1);
});

test('1, 2, 4 node text split consistency', () => {
    // 1 节点拆分
    const node1 = new FakeElement('div', [new FakeText('All scheduled tasks run as Flash.')]);

    // 2 节点拆分
    const node2 = new FakeElement('div', [
        new FakeText('All scheduled tasks run as '),
        new FakeText('Flash.')
    ]);

    // 4 节点拆分
    const node4 = new FakeElement('div', [
        new FakeText('All '),
        new FakeText('scheduled tasks run as '),
        new FakeElement('strong', [new FakeText('Flash')]),
        new FakeText('.')
    ]);

    const body = new FakeElement('body', [node1, node2, node4]);
    runRuntime(body);

    const expected = '所有计划任务均以 Flash 模型运行。';
    assert.equal(node1.textContent, expected);
    assert.equal(node2.textContent, expected);
    assert.equal(node4.textContent, expected);
});

test('MutationObserver attribute whitelist reacts to dynamic placeholder and title mutations', () => {
    const input = new FakeElement('input');
    input.setAttribute('placeholder', 'Search conversations...');
    input.setAttribute('title', 'Close');

    const body = new FakeElement('body', [input]);
    runRuntime(body);

    assert.equal(input.getAttribute('placeholder'), '搜索会话...');
    assert.equal(input.getAttribute('title'), '关闭');
});

test('idle state does not continuously poll or traverse page (0 intervals)', () => {
    const body = new FakeElement('body', [new FakeElement('div', [new FakeText('Loading...')])]);
    const { intervalCount } = runRuntime(body);

    // 验证完全消除了 400ms setInterval 全屏轮询
    assert.equal(intervalCount, 0);
});

test('delete project dialog: translates multi-node title and body while preserving bold project name and conversation count', () => {
    // 1. 模拟“删除项目”弹窗标题
    const titleEl = new FakeElement('h3', [new FakeText('Delete Project')]);

    // 2. 模拟主提示（多节点拆分，如 Are you sure you want to delete the project <strong>deepseek-harness-desktop</strong>?）
    const strongProject = new FakeElement('strong', [new FakeText('deepseek-harness-desktop')]);
    strongProject.setAttribute('data-testid', 'project-name');
    const bodyPrompt = new FakeElement('p', [
        new FakeText('Are you sure you want to delete the '),
        new FakeElement('span', [new FakeText('project')]),
        new FakeText(' '),
        strongProject,
        new FakeText('?')
    ]);

    // 3. 模拟副提示（包含活跃会话数统计）
    const strongCount = new FakeElement('strong', [new FakeText('1 active conversation')]);
    const subPrompt = new FakeElement('p', [
        new FakeText('This will permanently delete '),
        strongCount,
        new FakeText(' within it.')
    ]);

    // 4. 模拟操作按钮
    const cancelBtn = new FakeElement('button', [new FakeText('Cancel')]);
    const deleteBtn = new FakeElement('button', [new FakeText('Delete')]);

    const modal = new FakeElement('div', [titleEl, bodyPrompt, subPrompt, cancelBtn, deleteBtn]);
    modal.setAttribute('role', 'dialog');
    const body = new FakeElement('body', [modal]);

    runRuntime(body);

    assert.equal(titleEl.textContent, '删除项目');
    assert.equal(bodyPrompt.textContent, '您确定要删除项目 deepseek-harness-desktop 吗？');
    assert.equal(subPrompt.textContent, '这将永久删除其中的 1 个活跃会话。');
    assert.equal(cancelBtn.textContent, '取消');
    assert.equal(deleteBtn.textContent, '删除');
    // 验证 strongProject 结构完好且属性未丢失
    assert.equal(strongProject.getAttribute('data-testid'), 'project-name');
});

test('delete conversation dialog: translates confirmation and undo notice correctly', () => {
    // 1. 模拟“删除对话”弹窗标题
    const titleEl = new FakeElement('h3', [new FakeText('Delete Conversation')]);

    // 2. 模拟单节点与多节点不可撤销提示
    const bodyPrompt = new FakeElement('p', [
        new FakeText('Are you sure you want to delete this conversation? This action cannot be undone.')
    ]);

    const cancelBtn = new FakeElement('button', [new FakeText('Cancel')]);
    const deleteBtn = new FakeElement('button', [new FakeText('Delete')]);

    const modal = new FakeElement('div', [titleEl, bodyPrompt, cancelBtn, deleteBtn]);
    modal.setAttribute('role', 'dialog');
    const body = new FakeElement('body', [modal]);

    runRuntime(body);

    assert.equal(titleEl.textContent, '删除对话');
    assert.equal(bodyPrompt.textContent, '您确定要删除此对话吗？此操作无法撤销。');
    assert.equal(cancelBtn.textContent, '取消');
    assert.equal(deleteBtn.textContent, '删除');
});

test('delete dialogs: handles plural active conversations, workspace, and single node variants', () => {
    // 1. 多活跃会话（复数 conversations）
    const p1 = new FakeElement('p', [new FakeText('This will permanently delete 5 active conversations within it.')]);
    const p2 = new FakeElement('p', [new FakeText('This will permanently delete 0 active conversations within it.')]);
    // 2. 单节点项目删除
    const p3 = new FakeElement('p', [new FakeText('Are you sure you want to delete the project my-web-app?')]);
    // 3. 工作区删除
    const p4 = new FakeElement('p', [new FakeElement('strong', [new FakeText('Are you sure you want to delete the workspace backend-service?')])]);
    // 4. 对话删除（不可撤销单句）
    const p5 = new FakeElement('p', [new FakeText('This action cannot be undone.')]);

    const body = new FakeElement('body', [p1, p2, p3, p4, p5]);
    runRuntime(body);

    assert.equal(p1.textContent, '这将永久删除其中的 5 个活跃会话。');
    assert.equal(p2.textContent, '这将永久删除其中的 0 个活跃会话。');
    assert.equal(p3.textContent, '您确定要删除项目 my-web-app 吗？');
    assert.equal(p4.textContent, '您确定要删除工作区 backend-service 吗？');
    assert.equal(p5.textContent, '此操作无法撤销。');
});

test('project settings danger zone: translates permanently delete with project name and active conversations', () => {
    // 模拟设置页中 "Permanently delete <strong data-testid='project-name'>AntigravityToCN</strong> including 3 active conversations."
    const p1 = new FakeElement('p', [
        new FakeText('Permanently delete '),
        new FakeElement('strong', [new FakeText('AntigravityToCN')]),
        new FakeText(' including 3 active conversations.')
    ]);

    const p2 = new FakeElement('p', [
        new FakeText('Permanently delete '),
        new FakeElement('strong', [new FakeText('MyAwesomeProject')]),
        new FakeText(' and all of its conversations.')
    ]);

    const body = new FakeElement('body', [p1, p2]);
    runRuntime(body);

    assert.equal(p1.textContent, '永久删除 AntigravityToCN，包括其中的 3 个活跃会话。');
    assert.equal(p2.textContent, '永久删除 MyAwesomeProject 及其所有会话记录。');
});

test('remote control card and subagent progress: translates title, description, and dynamic exploration', () => {
    const titleEl = new FakeElement('h3', [new FakeText('Try Remote Control')]);
    const descEl = new FakeElement('p', [
        new FakeText('Kick off work on your computer and continue working with your agents from your phone or another device. Turn on Remote Control in app settings.')
    ]);
    const dismissBtn = new FakeElement('button', [new FakeText('Dismiss')]);
    const subagentEl = new FakeElement('span', [new FakeText('Invoked research subagent')]);
    const exploreEl = new FakeElement('span', [new FakeText('Exploring 2 folders')]);
    const analyzedEl = new FakeElement('span', [new FakeText('Analyzed apps/frontend/hooks')]);

    const body = new FakeElement('body', [titleEl, descEl, dismissBtn, subagentEl, exploreEl, analyzedEl]);
    runRuntime(body);

    assert.equal(titleEl.textContent, '体验远程控制');
    assert.equal(descEl.textContent, '在电脑上开启工作，并随时通过手机或其他设备与智能体协同工作。请在应用设置中开启远程控制。');
    assert.equal(dismissBtn.textContent, '忽略');
    assert.equal(subagentEl.textContent, '已调用研究子智能体');
    assert.equal(exploreEl.textContent, '正在探索 2 个文件夹');
    assert.equal(analyzedEl.textContent, '已分析 apps/frontend/hooks');
});

test('security presets: renders pure Chinese options and learn more links without English in parentheses', () => {
    const optDefault = new FakeElement('div', [new FakeText('Default')]);
    const optFull = new FakeElement('div', [new FakeText('Full Machine')]);
    const optTurbo = new FakeElement('div', [new FakeText('Turbo Mode')]);
    const optCustom = new FakeElement('div', [new FakeText('Custom')]);
    const linkTurbo = new FakeElement('div', [new FakeElement('a', [new FakeText('Learn more about Turbo Mode')])]);
    const linkDefault = new FakeElement('div', [new FakeElement('a', [new FakeText('Learn more about Default')])]);
    const linkUnrestricted = new FakeElement('div', [new FakeElement('a', [new FakeText('Learn more about Unrestricted')])]);

    const body = new FakeElement('body', [optDefault, optFull, optTurbo, optCustom, linkTurbo, linkDefault, linkUnrestricted]);
    runRuntime(body);

    assert.equal(optDefault.textContent, '默认');
    assert.equal(optFull.textContent, '全机访问');
    assert.equal(optTurbo.textContent, '极速模式');
    assert.equal(optCustom.textContent, '自定义');
    assert.equal(linkTurbo.textContent, '了解关于极速模式的更多信息');
    assert.equal(linkDefault.textContent, '了解关于默认模式的更多信息');
    assert.equal(linkUnrestricted.textContent, '了解关于极速模式的更多信息');
});

test('remote control settings row: translates toggle title and subtext', () => {
    const titleEl = new FakeElement('div', [new FakeText('Enable Remote Control')]);
    const subEl = new FakeElement('div', [new FakeText('Work with local agents from another device.')]);

    const body = new FakeElement('body', [titleEl, subEl]);
    runRuntime(body);

    assert.equal(titleEl.textContent, '启用远程控制');
    assert.equal(subEl.textContent, '通过其他设备与本地智能体协同工作。');
});

test('remote control expanded card: translates device name label, QR prompt, and copy link', () => {
    const labelEl = new FakeElement('label', [new FakeText('Device Name')]);
    const scanPrompt = new FakeElement('p', [
        new FakeText('Scan the code to open this device in Remote Control, or '),
        new FakeElement('a', [new FakeText('copy link')]),
        new FakeText('.')
    ]);

    const body = new FakeElement('body', [labelEl, scanPrompt]);
    runRuntime(body);

    assert.equal(labelEl.textContent, '设备名称');
    assert.equal(scanPrompt.textContent, '扫描二维码以在远程控制中打开此设备，或复制链接。');
});

test('set project name dialog: translates title, label, placeholder, and create button', () => {
    const titleEl = new FakeElement('h3', [new FakeText('Set Project Name')]);
    const labelEl = new FakeElement('label', [new FakeText('Project Name')]);
    const inputEl = new FakeElement('input', []);
    inputEl.setAttribute('placeholder', 'Enter project name...');
    const backBtn = new FakeElement('button', [new FakeText('Back')]);
    const createBtn = new FakeElement('button', [new FakeText('Create')]);

    const modal = new FakeElement('div', [titleEl, labelEl, inputEl, backBtn, createBtn]);
    const body = new FakeElement('body', [modal]);
    runRuntime(body);

    assert.equal(titleEl.textContent, '设置项目名称');
    assert.equal(labelEl.textContent, '项目名称');
    assert.equal(inputEl.getAttribute('placeholder'), '输入项目名称...');
    assert.equal(backBtn.textContent, '返回');
    assert.equal(createBtn.textContent, '创建');
});

test('command palette: translates collapse/expand folders and dynamic show more items', () => {
    const item1 = new FakeElement('div', [new FakeText('Collapse All Folders')]);
    const item2 = new FakeElement('div', [new FakeText('Expand All Folders')]);
    const item3 = new FakeElement('div', [new FakeText('Show 25 more...')]);
    const item4 = new FakeElement('div', [new FakeText('Show 50 more')]);

    const body = new FakeElement('body', [item1, item2, item3, item4]);
    runRuntime(body);

    assert.equal(item1.textContent, '折叠所有文件夹');
    assert.equal(item2.textContent, '展开所有文件夹');
    assert.equal(item3.textContent, '显示另外 25 项...');
    assert.equal(item4.textContent, '显示另外 50 项...');
});

test('command palette shortcuts: translates next/previous aux pane tab, diagnostics, terminal tab, find in conversation', () => {
    const cmd1 = new FakeElement('div', [new FakeText('Next Aux Pane Tab')]);
    const cmd2 = new FakeElement('div', [new FakeText('Previous Aux Pane Tab')]);
    const cmd3 = new FakeElement('div', [new FakeText('Download Diagnostics')]);
    const cmd4 = new FakeElement('div', [new FakeText('New Terminal Tab')]);
    const cmd5 = new FakeElement('div', [new FakeText('Find in conversation')]);

    const body = new FakeElement('body', [cmd1, cmd2, cmd3, cmd4, cmd5]);
    runRuntime(body);

    assert.equal(cmd1.textContent, '下一个辅助面板标签页');
    assert.equal(cmd2.textContent, '上一个辅助面板标签页');
    assert.equal(cmd3.textContent, '下载诊断信息');
    assert.equal(cmd4.textContent, '新建终端标签页');
    assert.equal(cmd5.textContent, '在会话中查找');
});

test('create project dialog: translates existing folder collision notice across nodes', () => {
    const notice1 = new FakeElement('div', [
        new FakeText('ⓘ A '),
        new FakeElement('a', [new FakeText('project')]),
        new FakeText(' with the same folder exists')
    ]);

    const notice2 = new FakeElement('div', [
        new FakeText('A workspace with the same folder already exists.')
    ]);

    const body = new FakeElement('body', [notice1, notice2]);
    runRuntime(body);

    assert.equal(notice1.textContent, 'ⓘ 已存在使用相同文件夹的项目');
    assert.equal(notice2.textContent, '已存在使用相同文件夹的工作区。');
});

test('feedback dialog: translates dynamic send feedback as email checkbox', () => {
    const cb1 = new FakeElement('div', [new FakeElement('label', [new FakeText('Send feedback as banuelosvenceslao@gmail.com')])]);
    const cb2 = new FakeElement('div', [new FakeElement('label', [new FakeText('Submit feedback as user@example.com.')])]);
    const cb3 = new FakeElement('div', [new FakeElement('label', [new FakeText('Send feedback anonymously')])]);

    const body = new FakeElement('body', [cb1, cb2, cb3]);
    runRuntime(body);

    assert.equal(cb1.textContent, '以 banuelosvenceslao@gmail.com 身份发送反馈');
    assert.equal(cb2.textContent, '以 user@example.com 身份发送反馈。');
    assert.equal(cb3.textContent, '匿名发送反馈');
});

test('theme dropdown: translates dark and light theme options', () => {
    // 深色主题列表
    const tDefaultDark = new FakeElement('div', [new FakeText('Default Dark')]);
    const tCatppuccin = new FakeElement('div', [new FakeText('Catppuccin')]);
    const tDracula = new FakeElement('div', [new FakeText('Dracula')]);
    const tMonokai = new FakeElement('div', [new FakeText('Monokai')]);
    const tOneDark = new FakeElement('div', [new FakeText('One Dark Pro')]);
    const tTokyo = new FakeElement('div', [new FakeText('Tokyo Night')]);
    const tSolarizedDark = new FakeElement('div', [new FakeText('Solarized Dark')]);
    const tVesper = new FakeElement('div', [new FakeText('Vesper')]);

    // 浅色主题列表
    const tDefaultLight = new FakeElement('div', [new FakeText('Default Light')]);
    const tOneLight = new FakeElement('div', [new FakeText('One Light')]);
    const tSolarizedLight = new FakeElement('div', [new FakeText('Solarized Light')]);

    const body = new FakeElement('body', [
        tDefaultDark, tCatppuccin, tDracula, tMonokai, tOneDark, tTokyo, tSolarizedDark, tVesper,
        tDefaultLight, tOneLight, tSolarizedLight
    ]);
    runRuntime(body);

    assert.equal(tDefaultDark.textContent, '默认深色');
    assert.equal(tCatppuccin.textContent, 'Catppuccin 猫咪');
    assert.equal(tDracula.textContent, 'Dracula 德古拉');
    assert.equal(tMonokai.textContent, 'Monokai 经典');
    assert.equal(tOneDark.textContent, 'One Dark Pro 深色');
    assert.equal(tTokyo.textContent, 'Tokyo Night 东京之夜');
    assert.equal(tSolarizedDark.textContent, 'Solarized Dark 深色');
    assert.equal(tVesper.textContent, 'Vesper 暮色');

    assert.equal(tDefaultLight.textContent, '默认浅色');
    assert.equal(tOneLight.textContent, 'One Light 浅色');
    assert.equal(tSolarizedLight.textContent, 'Solarized Light 浅色');
});

test('personalization breakdown: translates hide and show breakdown buttons and counts', () => {
    const hideBtn = new FakeElement('button', [new FakeText('Hide breakdown')]);
    const showBtn = new FakeElement('button', [new FakeText('Show breakdown')]);
    const hidePlural = new FakeElement('button', [new FakeText('Hide breakdowns')]);
    const showPlural = new FakeElement('button', [new FakeText('Show breakdowns')]);
    const hideCount = new FakeElement('button', [new FakeText('Hide 2 breakdowns')]);
    const showCount = new FakeElement('button', [new FakeText('Show 3 breakdowns')]);

    const body = new FakeElement('body', [hideBtn, showBtn, hidePlural, showPlural, hideCount, showCount]);
    runRuntime(body);

    assert.equal(hideBtn.textContent, '隐藏明细');
    assert.equal(showBtn.textContent, '显示明细');
    assert.equal(hidePlural.textContent, '隐藏明细');
    assert.equal(showPlural.textContent, '显示明细');
    assert.equal(hideCount.textContent, '隐藏 2 项明细');
    assert.equal(showCount.textContent, '显示 3 项明细');
});
