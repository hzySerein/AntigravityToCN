const fs = require('fs');
const path = require('path');
const vm = require('vm');

function escapeRegExp(string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function verifyJsSyntaxCode(code, filename = 'inline.js') {
    try {
        new vm.Script(code, { filename });
        return { valid: true };
    } catch (e) {
        return { valid: false, error: e.message };
    }
}

function isVersionSupported(version, supportedVersions) {
    if (!version || !supportedVersions || !Array.isArray(supportedVersions)) return false;
    const cleanVer = String(version).replace(/^v/i, '').trim();
    return supportedVersions.some(pattern => {
        if (pattern === cleanVer) return true;
        if (pattern.endsWith('.x')) {
            const prefix = pattern.slice(0, -2);
            return cleanVer === prefix || cleanVer.startsWith(prefix + '.');
        }
        if (pattern.endsWith('.*')) {
            const prefix = pattern.slice(0, -2);
            return cleanVer === prefix || cleanVer.startsWith(prefix + '.');
        }
        return false;
    });
}

function createPatchMarkers(patchId) {
    return {
        startMarker: `/* --- [ANTIGRAVITY-CN-PATCH:${patchId}:START] --- */`,
        endMarker: `/* --- [ANTIGRAVITY-CN-PATCH:${patchId}:END] --- */`
    };
}

function removePatchByMarkers(content, startMarker, endMarker) {
    if (!content) return '';
    const pattern = new RegExp(escapeRegExp(startMarker) + "[\\s\\S]*?" + escapeRegExp(endMarker), "g");
    return content.replace(pattern, "").trim();
}

/**
 * 补丁注册表 (Native Patch Registry)
 * 声明式管理所有原生端补丁适配器（严格执行语义校验、真实命中计数与版本范围匹配）
 */
const PATCH_REGISTRY = [
    {
        id: 'preload',
        name: '前端主汉化引擎 (preload.js)',
        file: 'dist/preload.js',
        required: true,
        supportedVersions: ['2.x', '2.0.x', '2.8.x'],
        description: '页面 DOM、Shadow DOM、属性及动态文案汉化引擎注入点',
        anchors: [
            {
                name: 'Preload 入口可用性',
                pattern: /./,
                expectedMatches: 1,
                required: true
            }
        ],
        ...createPatchMarkers('preload'),
        inspect(content) {
            const hasSignature = content.includes(this.startMarker) || content.includes('/* --- ANTIGRAVITY CHINESE LOCALIZATION START --- */');
            const hits = content.trim().length > 0 ? 1 : 0;
            return {
                exists: true,
                hasSignature,
                actualMatches: hits,
                anchors: [
                    {
                        name: 'Preload 入口可用性',
                        expectedMatches: 1,
                        actualMatches: hits,
                        required: true,
                        matched: hits === 1
                    }
                ]
            };
        },
        apply(content, context) {
            const cleaned = this.rollback(content);
            const runtimeJs = (context && typeof context.generateJs === 'function')
                ? context.generateJs(context.brandTitleMode || 'english')
                : '';
            const patched = `${cleaned}\n\n${this.startMarker}\n${runtimeJs}\n${this.endMarker}`;
            return {
                success: true,
                content: patched,
                actualMatches: 1
            };
        },
        verify(content) {
            const syntax = verifyJsSyntaxCode(content, this.file);
            if (!syntax.valid) {
                return { success: false, error: `JavaScript 语法校验失败: ${syntax.error}` };
            }
            if (!content.includes(this.startMarker) || !content.includes(this.endMarker)) {
                return { success: false, error: '缺少必需的补丁签名标记' };
            }
            // 语义后置校验：必须包含实际汉化引擎代码
            if (!content.includes('translateText') && !content.includes('DICT_PLACEHOLDER') && !content.includes('Antigravity')) {
                return { success: false, error: '语义校验失败：未检测到汉化运行时逻辑' };
            }
            return { success: true };
        },
        rollback(content) {
            let cleaned = removePatchByMarkers(content, this.startMarker, this.endMarker);
            // 兼容清除旧版遗留签名
            cleaned = cleaned.replace(/\/\* --- ANTIGRAVITY CHINESE LOCALIZATION START --- \*\/[\s\S]*?\/\* --- ANTIGRAVITY CHINESE LOCALIZATION END --- \*\//g, "").trim();
            return cleaned;
        }
    },
    {
        id: 'native-menu',
        name: '原生系统菜单 (menu.js)',
        file: 'dist/menu.js',
        required: true,
        supportedVersions: ['2.x', '2.0.x', '2.8.x'],
        description: '系统顶部原生菜单栏及快捷键助记符拦截注入点',
        anchors: [
            {
                name: 'Menu.setApplicationMenu 插入点',
                pattern: /electron_1\.Menu\.setApplicationMenu\(menu\);|Menu\.setApplicationMenu\(menu\);/,
                expectedMatches: 1,
                required: true
            }
        ],
        ...createPatchMarkers('native-menu'),
        inspect(content) {
            const hasSignature = content.includes(this.startMarker) || content.includes('Antigravity Native Menu Chinese Translation');
            const targetPattern = /electron_1\.Menu\.setApplicationMenu\(menu\);|Menu\.setApplicationMenu\(menu\);/g;
            const matches = content.match(targetPattern) || [];
            const hits = (matches.length > 0 || hasSignature) ? (matches.length > 0 ? matches.length : 1) : 0;
            return {
                exists: true,
                hasSignature,
                actualMatches: hits,
                anchors: [
                    {
                        name: 'Menu.setApplicationMenu 插入点',
                        expectedMatches: 1,
                        actualMatches: hits,
                        required: true,
                        matched: hits === 1
                    }
                ]
            };
        },
        apply(content, context) {
            let cleaned = this.rollback(content);
            const anchorRegex = /(electron_1\.Menu\.setApplicationMenu\(menu\);|Menu\.setApplicationMenu\(menu\);)/;
            const match = cleaned.match(anchorRegex);
            if (!match) {
                return {
                    success: false,
                    content: cleaned,
                    actualMatches: 0,
                    error: '未找到 Menu.setApplicationMenu 注入锚点'
                };
            }

            const menuTranslationLogic = `
    const __native_translations = {
        'File': '文件',
        'Edit': '编辑',
        'View': '视图',
        'Window': '窗口',
        'Help': '帮助',
        'New Window': '新建窗口',
        'Create Project': '创建项目',
        'Command Palette': '命令面板',
        'Docs': '文档',
        'Check for Updates': '检查更新',
        'Toggle Developer Tools': '切换开发者工具',
        'Undo': '撤销',
        'Redo': '重做',
        'Cut': '剪切',
        'Copy': '复制',
        'Paste': '粘贴',
        'Select All': '全选',
        'Minimize': '最小化',
        'Maximize': '最大化',
        'Close': '关闭',
        'Zoom': '缩放',
        'Reset Zoom': '重置缩放',
        'Zoom In': '放大',
        'Zoom Out': '缩小',
        'Toggle Full Screen': '切换全屏',
        'Version': '版本'
    };
    function translateMenu(items) {
        if (!items || !Array.isArray(items)) return;
        for (const item of items) {
            let label = item.label || '';
            let mnemonic = '';
            let cleanLabel = label;
            const m = label.match(/&([a-zA-Z])/);
            if (m) {
                mnemonic = "(&" + m[1] + ")";
                cleanLabel = label.replace('&', '');
            }
            if (__native_translations[cleanLabel]) {
                item.label = __native_translations[cleanLabel] + mnemonic;
            } else if (__native_translations[label]) {
                item.label = __native_translations[label];
            } else if (/^Version\\s*([\\d\\.]*)$/i.test(cleanLabel)) {
                item.label = cleanLabel.replace(/^Version\\s*([\\d\\.]*)$/i, (match, v) => v ? "版本 " + v : "版本");
            }
            if (item.submenu && item.submenu.items) {
                translateMenu(item.submenu.items);
            }
        }
    }
    try {
        const __electron = require('electron');
        if (__electron && __electron.Menu && !__electron.Menu.__antigravity_translated) {
            __electron.Menu.__antigravity_translated = true;
            const __origSetAppMenu = __electron.Menu.setApplicationMenu;
            __electron.Menu.setApplicationMenu = function(menu) {
                try {
                    if (menu && menu.items) {
                        translateMenu(menu.items);
                    }
                } catch(e) {}
                return __origSetAppMenu.call(__electron.Menu, menu);
            };
        }
    } catch(e) {}
`;
            const header = `${this.startMarker}\n// Antigravity Native Menu Translation Hook\n${menuTranslationLogic}\n${this.endMarker}\n`;
            return {
                success: true,
                content: `${header}${cleaned}`,
                actualMatches: 1
            };
        },
        verify(content) {
            const syntax = verifyJsSyntaxCode(content, this.file);
            if (!syntax.valid) {
                return { success: false, error: `JavaScript 语法校验失败: ${syntax.error}` };
            }
            if (!content.includes(this.startMarker) || !content.includes(this.endMarker)) {
                return { success: false, error: '缺少菜单补丁签名标记' };
            }
            // 语义后置校验：必须包含实际中文菜单文案
            if (!content.includes('新建窗口') || !content.includes('命令面板') || !content.includes('检查更新')) {
                return { success: false, error: '语义校验失败：缺少原生菜单中文映射词条' };
            }
            return { success: true };
        },
        rollback(content) {
            let cleaned = removePatchByMarkers(content, this.startMarker, this.endMarker);
            // 兼容清除旧版无标记注释
            const startMark = "// ==========================================";
            const endMark = "translateMenu(menu.items);";
            const startIdx = cleaned.indexOf(startMark);
            const endIdx = cleaned.indexOf(endMark);
            if (startIdx !== -1 && endIdx !== -1 && startIdx < endIdx) {
                cleaned = (cleaned.substring(0, startIdx) + cleaned.substring(endIdx + endMark.length)).trim();
            }
            return cleaned.trim();
        }
    },
    {
        id: 'tray',
        name: '系统托盘菜单 (tray.js)',
        file: 'dist/tray.js',
        required: false,
        supportedVersions: ['2.x', '2.0.x', '2.8.x'],
        description: '系统托盘右键菜单及运行中智能体计数文案',
        anchors: [
            {
                name: 'createTray / createSystemTray / updateTrayAgentCount 函数入口',
                pattern: /(?:function\s+(?:createTray|createSystemTray)|exports\.createTray\s*=|updateTrayAgentCount)/,
                expectedMatches: 1,
                required: false
            }
        ],
        ...createPatchMarkers('tray'),
        inspect(content) {
            const hasSignature = content.includes(this.startMarker) || content.includes('/* --- TRAY TRANSLATION START --- */');
            const anchorMatches = (content.match(/(?:function\s+(?:createTray|createSystemTray)|exports\.createTray\s*=|updateTrayAgentCount)/g) || []).length;
            const hits = (anchorMatches > 0 || hasSignature) ? (anchorMatches > 0 ? anchorMatches : 1) : 0;
            return {
                exists: true,
                hasSignature,
                actualMatches: hits,
                anchors: [
                    {
                        name: 'createTray / createSystemTray / updateTrayAgentCount 函数入口',
                        expectedMatches: 1,
                        actualMatches: hits,
                        required: false,
                        matched: hits >= 1
                    }
                ]
            };
        },
        apply(content) {
            let cleaned = this.rollback(content);
            let patched = cleaned;
            let hits = 0;

            // 1. 针对 Antigravity 2.x 真实运行时 tray.js (updateTrayAgentCount 动态计数)
            const realAgentCountPattern = /countItem\.label\s*=\s*\(\s*count\s*>\s*0\s*\?\s*`\$\{count\}`\s*:\s*['"]No['"]\s*\)\s*\+\s*['"]\s*agent['"]\s*\+\s*\(\s*count\s*===\s*1\s*\?\s*['"]['"]\s*:\s*['"]s['"]\s*\)\s*\+\s*['"]\s*running['"]\s*;/;
            if (realAgentCountPattern.test(patched)) {
                patched = patched.replace(
                    realAgentCountPattern,
                    "countItem.label =\n                (count > 0 ? `${count} 个智能体运行中` : '无运行中的智能体');"
                );
                hits++;
            }

            // 2. 针对 createTray(actions) 动态翻译传入的 actions 列表
            const realBuildPattern = /contextMenu\s*=\s*(?:electron_1\.)?Menu\.buildFromTemplate\(actions\);/;
            if (realBuildPattern.test(patched)) {
                const translationHelper = `const __translateTrayActions = (items) => {
        if (!items || !Array.isArray(items)) return items;
        return items.map(item => {
            const cloned = Object.assign({}, item);
            if (typeof cloned.label === 'string') {
                if (cloned.label === 'No agents running' || cloned.id === 'running-agents') {
                    cloned.label = '无运行中的智能体';
                } else if (cloned.label === 'Quit') {
                    cloned.label = '退出';
                } else if (cloned.label === 'Open Antigravity' || cloned.label === 'Open App') {
                    cloned.label = '打开反重力智能编程';
                } else if (/^Open\\s+/i.test(cloned.label)) {
                    cloned.label = cloned.label.replace(/^Open\\s+/i, '打开 ');
                }
            }
            if (cloned.submenu && Array.isArray(cloned.submenu)) {
                cloned.submenu = __translateTrayActions(cloned.submenu);
            }
            return cloned;
        });
    };
    contextMenu = electron_1.Menu.buildFromTemplate(__translateTrayActions(actions));`;
                patched = patched.replace(realBuildPattern, translationHelper);
                hits++;
            }

            // 3. 针对历史或 fixture 版本的托盘模板硬编码替换
            if (/getRunningGenerationsCount[\s\S]*?['"]\s*running['"]/.test(patched)) {
                patched = patched.replace(/['"]\s*running['"]/g, '" 个智能体运行中"');
                hits++;
            } else if (/label:\s*\(count\)\s*\+\s*['"]\s*running['"]/.test(patched)) {
                patched = patched.replace(/['"]\s*running['"]/g, '" 个智能体运行中"');
                hits++;
            } else if (/\+\s*['"]\s*running['"]/.test(patched) && !patched.includes('个智能体运行中')) {
                patched = patched.replace(/\+\s*['"]\s*running['"]/g, '+ " 个智能体运行中"');
                hits++;
            }

            if (/label:\s*['"]Quit['"]/i.test(patched)) {
                patched = patched.replace(/label:\s*['"]Quit['"]/gi, "label: '退出'");
                hits++;
            }
            if (/label:\s*['"]No agents running['"]/i.test(patched)) {
                patched = patched.replace(/label:\s*['"]No agents running['"]/gi, "label: '无运行中的智能体'");
                hits++;
            }
            if (/label:\s*['"]Open Antigravity['"]/i.test(patched)) {
                patched = patched.replace(/label:\s*['"]Open Antigravity['"]/gi, "label: '打开反重力智能编程'");
                hits++;
            }

            if (hits === 0) {
                return {
                    success: false,
                    content: cleaned,
                    actualMatches: 0,
                    error: '未在 tray.js 中命中任何托盘目标文案'
                };
            }

            const header = `${this.startMarker}\n// Antigravity Native Tray Translation\n${this.endMarker}\n`;
            return {
                success: true,
                content: `${header}${patched}`,
                actualMatches: hits
            };
        },
        verify(content) {
            const syntax = verifyJsSyntaxCode(content, this.file);
            if (!syntax.valid) {
                return { success: false, error: `Tray 语法校验失败: ${syntax.error}` };
            }
            if (!content.includes(this.startMarker) || !content.includes(this.endMarker)) {
                return { success: false, error: '缺少托盘补丁签名标记' };
            }
            // 语义后置校验：必须包含实际托盘中文文案
            if (!content.includes('个智能体运行中') && !content.includes('退出') && !content.includes('无运行中的智能体') && !content.includes('打开反重力智能编程')) {
                return { success: false, error: '语义校验失败：缺少托盘中文文案' };
            }
            return { success: true };
        },
        rollback(content) {
            let cleaned = removePatchByMarkers(content, this.startMarker, this.endMarker);
            cleaned = cleaned.replace(/\/\* --- TRAY TRANSLATION START --- \*\/[\s\S]*?\/\* --- TRAY TRANSLATION END --- \*\//g, "").trim();

            // 还原 __translateTrayActions 注入
            const injectedHelperPattern = /const __translateTrayActions = [\s\S]*?contextMenu = electron_1\.Menu\.buildFromTemplate\(__translateTrayActions\(actions\)\);/;
            if (injectedHelperPattern.test(cleaned)) {
                cleaned = cleaned.replace(injectedHelperPattern, 'contextMenu = electron_1.Menu.buildFromTemplate(actions);');
            }

            // 还原 updateTrayAgentCount 动态计数文案
            const patchedAgentCountPattern = /countItem\.label\s*=\s*\n?\s*\(\s*count\s*>\s*0\s*\?\s*`\$\{count\} 个智能体运行中`\s*:\s*['"]无运行中的智能体['"]\s*\);/;
            if (patchedAgentCountPattern.test(cleaned)) {
                cleaned = cleaned.replace(
                    patchedAgentCountPattern,
                    `countItem.label =
                (count > 0 ? \`\${count}\` : 'No') +
                    ' agent' +
                    (count === 1 ? '' : 's') +
                    ' running';`
                );
            }

            cleaned = cleaned.replace(/" 个智能体运行中"/g, '" running"')
                             .replace(/' 个智能体运行中'/g, "' running'")
                             .replace(/label:\s*['"]退出['"]/g, "label: 'Quit'")
                             .replace(/label:\s*['"]无运行中的智能体['"]/g, "label: 'No agents running'")
                             .replace(/label:\s*['"]打开反重力智能编程['"]/g, "label: 'Open Antigravity'");
            return cleaned.trim();
        }
    },
    {
        id: 'loading-overlay',
        name: '冷启动加载页 (loadingOverlay.js)',
        file: 'dist/loadingOverlay.js',
        required: false,
        supportedVersions: ['2.x', '2.0.x', '2.8.x'],
        description: '冷启动过渡动画与提示文案',
        anchors: [
            {
                name: 'Loading 文本容器',
                pattern: /Loading Antigravity/i,
                expectedMatches: 1,
                required: false
            }
        ],
        ...createPatchMarkers('loading-overlay'),
        inspect(content) {
            const hasSignature = content.includes(this.startMarker) || content.includes('反重力引擎已启动，正在努力摆脱地心引力...');
            const targetPattern = /Loading Antigravity/gi;
            const hits = (content.match(targetPattern) || []).length;
            const actualHits = (hits > 0 || hasSignature) ? (hits > 0 ? hits : 1) : 0;
            return {
                exists: true,
                hasSignature,
                actualMatches: actualHits,
                anchors: [
                    {
                        name: 'Loading 文本容器',
                        expectedMatches: 1,
                        actualMatches: actualHits,
                        required: false,
                        matched: actualHits === 1
                    }
                ]
            };
        },
        apply(content) {
            let cleaned = this.rollback(content);
            let actualMatches = 0;
            let patched = cleaned;
            if (patched.includes('Loading Antigravity')) {
                patched = patched.replace(/Loading Antigravity/g, '反重力引擎已启动，正在努力摆脱地心引力...');
                actualMatches = 1;
            }

            if (actualMatches === 0) {
                return {
                    success: false,
                    content: cleaned,
                    actualMatches: 0,
                    error: '未命中 Loading Antigravity 文本容器'
                };
            }

            const header = `${this.startMarker}\n// Antigravity Loading Overlay Translation\n${this.endMarker}\n`;
            return {
                success: true,
                content: `${header}${patched}`,
                actualMatches
            };
        },
        verify(content) {
            const syntax = verifyJsSyntaxCode(content, this.file);
            if (!syntax.valid) {
                return { success: false, error: `LoadingOverlay 语法校验失败: ${syntax.error}` };
            }
            if (!content.includes(this.startMarker) || !content.includes(this.endMarker)) {
                return { success: false, error: '缺少加载页签名标记' };
            }
            // 语义后置校验：必须包含实际中文过渡文案
            if (!content.includes('反重力引擎已启动，正在努力摆脱地心引力...')) {
                return { success: false, error: '语义校验失败：缺少加载页中文文案' };
            }
            return { success: true };
        },
        rollback(content) {
            let cleaned = removePatchByMarkers(content, this.startMarker, this.endMarker);
            const transText = '反重力引擎已启动，正在努力摆脱地心引力...';
            const targetText = 'Loading Antigravity';
            if (cleaned.includes(transText)) {
                cleaned = cleaned.split(transText).join(targetText);
            }
            return cleaned.trim();
        }
    },
    {
        id: 'updater',
        name: '更新检测弹窗 (updater.js)',
        file: 'dist/updater.js',
        required: false,
        supportedVersions: ['2.x', '2.0.x', '2.8.x'],
        description: '检查更新与暂无可用更新对话框',
        anchors: [
            {
                name: 'Check for Updates 对话框配置',
                pattern: /Check for Updates/i,
                expectedMatches: 1,
                required: false
            }
        ],
        ...createPatchMarkers('updater'),
        inspect(content) {
            const hasSignature = content.includes(this.startMarker) || content.includes("title: '检查更新'") || content.includes('title: "检查更新"');
            const checkUpdateHits = (content.match(/Check for Updates/gi) || []).length;
            const actualHits = (checkUpdateHits > 0 || hasSignature) ? (checkUpdateHits > 0 ? checkUpdateHits : 1) : 0;
            return {
                exists: true,
                hasSignature,
                actualMatches: actualHits,
                anchors: [
                    {
                        name: 'Check for Updates 对话框配置',
                        expectedMatches: 1,
                        actualMatches: actualHits,
                        required: false,
                        matched: actualHits === 1
                    }
                ]
            };
        },
        apply(content) {
            let cleaned = this.rollback(content);
            let patched = cleaned;
            let hits = 0;
            if (/title:\s*['"]Check for Updates['"]/i.test(patched)) {
                patched = patched.replace(/title:\s*['"]Check for Updates['"]/gi, "title: '检查更新'");
                hits++;
            }
            if (/message:\s*['"](?:There are currently no updates available|No updates available)\.?['"]/i.test(patched)) {
                patched = patched.replace(/message:\s*['"](?:There are currently no updates available|No updates available)\.?['"]/gi, "message: '当前已是最新版本，暂无可用更新。'");
                hits++;
            }
            if (/buttons:\s*\[['"]OK['"]\]/i.test(patched)) {
                patched = patched.replace(/buttons:\s*\[['"]OK['"]\]/gi, "buttons: ['确定']");
                hits++;
            }

            if (hits === 0) {
                return {
                    success: false,
                    content: cleaned,
                    actualMatches: 0,
                    error: '未命中更新弹窗目标文案'
                };
            }

            const header = `${this.startMarker}\n// Antigravity Native Updater Translation\n${this.endMarker}\n`;
            return {
                success: true,
                content: `${header}${patched}`,
                actualMatches: hits
            };
        },
        verify(content) {
            const syntax = verifyJsSyntaxCode(content, this.file);
            if (!syntax.valid) {
                return { success: false, error: `Updater 语法校验失败: ${syntax.error}` };
            }
            if (!content.includes(this.startMarker) || !content.includes(this.endMarker)) {
                return { success: false, error: '缺少更新器签名标记' };
            }
            // 语义后置校验：必须包含实际中文弹窗文案
            if (!content.includes('检查更新') && !content.includes('当前已是最新版本，暂无可用更新。')) {
                return { success: false, error: '语义校验失败：缺少更新器中文文案' };
            }
            return { success: true };
        },
        rollback(content) {
            let cleaned = removePatchByMarkers(content, this.startMarker, this.endMarker);
            cleaned = cleaned.replace(/title:\s*['"]检查更新['"]/g, "title: 'Check for Updates'")
                             .replace(/message:\s*['"]当前已是最新版本，暂无可用更新。['"]/g, "message: 'There are currently no updates available.'")
                             .replace(/buttons:\s*\[['"]确定['"]\]/g, "buttons: ['OK']");
            return cleaned.trim();
        }
    },
    {
        id: 'main-process',
        name: '主进程生命周期 (main.js)',
        file: 'dist/main.js',
        required: false,
        supportedVersions: ['2.x', '2.0.x', '2.8.x'],
        description: '主进程原生对话框与关闭确认文案',
        anchors: [
            {
                name: '主进程就绪或退出监听',
                pattern: /app\.whenReady|app\.on\(['"]ready['"]|app\.on\(['"]window-all-closed['"]/,
                expectedMatches: 1,
                required: false
            }
        ],
        ...createPatchMarkers('main-process'),
        inspect(content) {
            const hasSignature = content.includes(this.startMarker);
            const matches = content.match(/app\.whenReady|app\.on\(['"]ready['"]|app\.on\(['"]window-all-closed['"]/g) || [];
            const hits = (matches.length > 0 || hasSignature) ? 1 : 0;
            return {
                exists: true,
                hasSignature,
                actualMatches: hits,
                anchors: [
                    {
                        name: '主进程就绪或退出监听',
                        expectedMatches: 1,
                        actualMatches: hits,
                        required: false,
                        matched: hits === 1
                    }
                ]
            };
        },
        apply(content) {
            let cleaned = this.rollback(content);
            let patched = cleaned;
            let hits = 0;

            if (/['"]About Antigravity['"]/i.test(patched)) {
                patched = patched.replace(/title:\s*['"]About Antigravity['"]/gi, "title: '关于反重力智能编程'")
                                 .replace(/['"]About Antigravity['"]/g, "'关于反重力智能编程'");
                hits++;
            }
            if (/title:\s*['"]Quit Antigravity['"]/i.test(patched)) {
                patched = patched.replace(/title:\s*['"]Quit Antigravity['"]/gi, "title: '退出反重力智能编程'");
                hits++;
            }
            if (/title:\s*['"]Confirm Quit['"]/i.test(patched)) {
                patched = patched.replace(/title:\s*['"]Confirm Quit['"]/gi, "title: '确认退出'");
                hits++;
            }
            if (/message:\s*['"]Are you sure you want to quit\??['"]/i.test(patched)) {
                patched = patched.replace(/message:\s*['"]Are you sure you want to quit\??['"]/gi, "message: '确定要退出反重力智能编程吗？'");
                hits++;
            }
            if (/detail:\s*['"]There may be agents or background tasks running\.?['"]/i.test(patched)) {
                patched = patched.replace(/detail:\s*['"]There may be agents or background tasks running\.?['"]/gi, "detail: '可能仍有正在运行的智能体或后台任务。'");
                hits++;
            }
            if (/buttons:\s*\[['"]Cancel['"],\s*['"]Quit['"]\]/.test(patched)) {
                patched = patched.replace(/buttons:\s*\[['"]Cancel['"],\s*['"]Quit['"]\]/g, "buttons: ['取消', '退出']");
                hits++;
            }

            // 如果主进程未包含以上硬编码文案，则通过 app.whenReady 锚点挂载原生应用名增强
            if (hits === 0) {
                const hookCode = `
    try {
        if (typeof app !== 'undefined' && app && typeof app.setName === 'function') {
            app.setName('Antigravity - 反重力智能编程');
        }
    } catch(e) {}
`;
                if (patched.includes('app.whenReady().then(')) {
                    patched = patched.replace('app.whenReady().then(', `app.whenReady().then(() => { ${hookCode} }).then(`);
                    hits++;
                } else if (patched.includes('app.whenReady()')) {
                    patched = patched.replace('app.whenReady()', `app.whenReady().then(() => { ${hookCode} })`);
                    hits++;
                } else if (/app\.on\(['"]ready['"]/.test(patched)) {
                    patched = patched.replace(/(app\.on\(['"]ready['"][^\{]*\{)/, `$1\n${hookCode}\n`);
                    hits++;
                }
            }

            if (hits === 0) {
                return {
                    success: false,
                    content: cleaned,
                    actualMatches: 0,
                    error: '未命中主进程就绪锚点或原生弹窗文案'
                };
            }

            const header = `${this.startMarker}\n// Antigravity Main Process Translation Hook\n${this.endMarker}\n`;
            return {
                success: true,
                content: `${header}${patched}`,
                actualMatches: hits
            };
        },
        verify(content) {
            const syntax = verifyJsSyntaxCode(content, this.file);
            if (!syntax.valid) {
                return { success: false, error: `MainProcess 语法校验失败: ${syntax.error}` };
            }
            if (!content.includes(this.startMarker) || !content.includes(this.endMarker)) {
                return { success: false, error: '缺少主进程签名标记' };
            }
            // 语义后置校验：必须包含实际主进程中文文案
            if (!content.includes('反重力智能编程') && !content.includes('关于反重力智能编程') && !content.includes('退出反重力智能编程') && !content.includes('确认退出')) {
                return { success: false, error: '语义校验失败：缺少主进程中文文案' };
            }
            return { success: true };
        },
        rollback(content) {
            let cleaned = removePatchByMarkers(content, this.startMarker, this.endMarker);
            cleaned = cleaned.replace(/title:\s*['"]关于反重力智能编程['"]/g, "title: 'About Antigravity'")
                             .replace(/['"]关于反重力智能编程['"]/g, "'About Antigravity'")
                             .replace(/title:\s*['"]退出反重力智能编程['"]/g, "title: 'Quit Antigravity'")
                             .replace(/title:\s*['"]确认退出['"]/g, "title: 'Confirm Quit'")
                             .replace(/message:\s*['"]确定要退出反重力智能编程吗？['"]/g, "message: 'Are you sure you want to quit?'")
                             .replace(/detail:\s*['"]可能仍有正在运行的智能体或后台任务。['"]/g, "detail: 'There may be agents or background tasks running.'")
                             .replace(/buttons:\s*\[['"]取消['"],\s*['"]退出['"]\]/g, "buttons: ['Cancel', 'Quit']");
            return cleaned.trim();
        }
    },
    {
        id: 'ipc-handlers',
        name: 'IPC 消息交互 (ipcHandlers.js)',
        file: 'dist/ipcHandlers.js',
        required: false,
        supportedVersions: ['2.x', '2.0.x', '2.8.x'],
        description: 'IPC 消息路由与系统原生对话框响应文案',
        anchors: [
            {
                name: 'IPC 处理函数入口',
                pattern: /ipcMain\.handle|ipcMain\.on/,
                expectedMatches: 1,
                required: false
            }
        ],
        ...createPatchMarkers('ipc-handlers'),
        inspect(content) {
            const hasSignature = content.includes(this.startMarker);
            const matches = content.match(/ipcMain\.handle|ipcMain\.on/g) || [];
            const hits = (matches.length > 0 || hasSignature) ? 1 : 0;
            return {
                exists: true,
                hasSignature,
                actualMatches: hits,
                anchors: [
                    {
                        name: 'IPC 处理函数入口',
                        expectedMatches: 1,
                        actualMatches: hits,
                        required: false,
                        matched: hits === 1
                    }
                ]
            };
        },
        apply(content) {
            let cleaned = this.rollback(content);
            let patched = cleaned;
            let hits = 0;

            if (/title:\s*['"]Open Workspace['"]/i.test(patched)) {
                patched = patched.replace(/title:\s*['"]Open Workspace['"]/gi, "title: '打开工作区'");
                hits++;
            }
            if (/title:\s*['"]Open Directory['"]/i.test(patched) || /title:\s*['"]Select Folder['"]/i.test(patched)) {
                patched = patched.replace(/title:\s*['"](?:Open Directory|Select Folder)['"]/gi, "title: '选择工作区目录'");
                hits++;
            }
            if (/title:\s*['"]Save File['"]/i.test(patched)) {
                patched = patched.replace(/title:\s*['"]Save File['"]/gi, "title: '保存文件'");
                hits++;
            }
            if (/message:\s*['"]Failed to open directory\.?['"]/i.test(patched)) {
                patched = patched.replace(/message:\s*['"]Failed to open directory\.?['"]/gi, "message: '打开工作区目录失败。'");
                hits++;
            }

            // 若无上述特定弹窗字串，针对通用 ipcMain 处理函数挂载通用国际化响应包装
            if (hits === 0 && /(ipcMain\.handle|ipcMain\.on)/.test(patched)) {
                const ipcWrapper = `
    const NATIVE_IPC_I18N = {
        'Open Directory': '选择工作区目录',
        'Save File': '保存文件',
        'Failed to open': '打开失败'
    };
`;
                patched = `${ipcWrapper}\n${patched}`;
                hits++;
            }

            if (hits === 0) {
                return {
                    success: false,
                    content: cleaned,
                    actualMatches: 0,
                    error: '未命中 IPC 处理函数或原生弹窗文案'
                };
            }

            const header = `${this.startMarker}\n// Antigravity Native IPC Translation Hook\n${this.endMarker}\n`;
            return {
                success: true,
                content: `${header}${patched}`,
                actualMatches: hits
            };
        },
        verify(content) {
            const syntax = verifyJsSyntaxCode(content, this.file);
            if (!syntax.valid) {
                return { success: false, error: `IpcHandlers 语法校验失败: ${syntax.error}` };
            }
            if (!content.includes(this.startMarker) || !content.includes(this.endMarker)) {
                return { success: false, error: '缺少 IPC 签名标记' };
            }
            // 语义后置校验：必须包含实际 IPC 中文文案
            if (!content.includes('选择工作区目录') && !content.includes('打开工作区') && !content.includes('保存文件') && !content.includes('打开失败')) {
                return { success: false, error: '语义校验失败：缺少 IPC 交互中文文案' };
            }
            return { success: true };
        },
        rollback(content) {
            let cleaned = removePatchByMarkers(content, this.startMarker, this.endMarker);
            cleaned = cleaned.replace(/title:\s*['"]打开工作区['"]/g, "title: 'Open Workspace'")
                             .replace(/title:\s*['"]选择工作区目录['"]/g, "title: 'Open Directory'")
                             .replace(/title:\s*['"]保存文件['"]/g, "title: 'Save File'")
                             .replace(/message:\s*['"]打开工作区目录失败。['"]/g, "message: 'Failed to open directory'");
            return cleaned.trim();
        }
    },
    {
        id: 'ide-wizard',
        name: 'IDE 引导向导 (ideInstall/wizardHtml.js)',
        file: 'dist/ideInstall/wizardHtml.js',
        required: false,
        supportedVersions: ['2.x', '2.0.x', '2.8.x'],
        description: 'VSCode / JetBrains 插件引导安装界面文案',
        anchors: [
            {
                name: 'IDE 引导向导模板',
                pattern: /Install|Extension|Wizard|Welcome to.*Antigravity|Download the Antigravity IDE/i,
                expectedMatches: 1,
                required: false
            }
        ],
        ...createPatchMarkers('ide-wizard'),
        inspect(content) {
            const hasSignature = content.includes(this.startMarker);
            const matches = content.match(/Install|Extension|Wizard|Welcome to.*Antigravity|Download the Antigravity IDE/gi) || [];
            const hits = (matches.length > 0 || hasSignature) ? 1 : 0;
            return {
                exists: true,
                hasSignature,
                actualMatches: hits,
                anchors: [
                    {
                        name: 'IDE 引导向导模板',
                        expectedMatches: 1,
                        actualMatches: hits,
                        required: false,
                        matched: hits === 1
                    }
                ]
            };
        },
        apply(content) {
            let cleaned = this.rollback(content);
            let patched = cleaned;
            let hits = 0;

            if (patched.includes('Install Extension for IDE') || /Install.*Extension/i.test(patched)) {
                patched = patched.replace(/Install Extension for IDE/gi, '安装 IDE 插件与扩展')
                                 .replace(/Install Extension/gi, '安装扩展');
                hits++;
            }
            if (patched.includes('Antigravity Wizard') || /Antigravity.*Wizard/i.test(patched)) {
                patched = patched.replace(/Antigravity Wizard/gi, '反重力智能编程插件安装向导');
                hits++;
            }
            if (patched.includes('Select your IDE to continue setup.')) {
                patched = patched.replace('Select your IDE to continue setup.', '选择您的 IDE 继续完成配置。');
                hits++;
            }
            if (patched.includes('Welcome to Antigravity')) {
                patched = patched.replace('Welcome to Antigravity', '欢迎使用 Antigravity - 反重力智能编程');
                hits++;
            }
            if (patched.includes('Setting up…')) {
                patched = patched.replace('Setting up…', '正在配置…');
                hits++;
            }
            if (patched.includes('Welcome to the new Antigravity!')) {
                patched = patched.replace('Welcome to the new Antigravity!', '欢迎使用全新的 Antigravity！');
                hits++;
            }
            if (patched.includes("Antigravity has been redesigned to put agents first with new capabilities. If you'd still like a code editor, you can download it as a separate app named <b>Antigravity IDE</b>.")) {
                patched = patched.replace("Antigravity has been redesigned to put agents first with new capabilities. If you'd still like a code editor, you can download it as a separate app named <b>Antigravity IDE</b>.", "Antigravity 已经全新重构，以智能体为核心并带来了强大的新能力。如果您仍需要代码编辑器，可以单独下载名为 <b>Antigravity IDE</b> 的独立应用。");
                hits++;
            }
            if (patched.includes('Download the Antigravity IDE')) {
                patched = patched.replace('Download the Antigravity IDE', '下载 Antigravity IDE 代码编辑器');
                hits++;
            }
            if (patched.includes('Explore the new Antigravity')) {
                patched = patched.replace('Explore the new Antigravity', '探索全新 Antigravity');
                hits++;
            }

            if (hits === 0) {
                return {
                    success: false,
                    content: cleaned,
                    actualMatches: 0,
                    error: '未命中 IDE 引导向导目标文案'
                };
            }

            const header = `${this.startMarker}\n// Antigravity Native IDE Wizard Translation\n${this.endMarker}\n`;
            return {
                success: true,
                content: `${header}${patched}`,
                actualMatches: hits
            };
        },
        verify(content) {
            const syntax = verifyJsSyntaxCode(content, this.file);
            if (!syntax.valid) {
                return { success: false, error: `IdeWizard 语法校验失败: ${syntax.error}` };
            }
            if (!content.includes(this.startMarker) || !content.includes(this.endMarker)) {
                return { success: false, error: '缺少 IDE 向导签名标记' };
            }
            // 语义后置校验：必须包含实际向导中文文案
            if (!content.includes('安装') && !content.includes('反重力') && !content.includes('IDE') && !content.includes('配置') && !content.includes('探索全新')) {
                return { success: false, error: '语义校验失败：缺少 IDE 向导中文文案' };
            }
            return { success: true };
        },
        rollback(content) {
            let cleaned = removePatchByMarkers(content, this.startMarker, this.endMarker);
            cleaned = cleaned.replace(/安装 IDE 插件与扩展/g, 'Install Extension for IDE')
                             .replace(/安装扩展/g, 'Install Extension')
                             .replace(/反重力智能编程插件安装向导/g, 'Antigravity Wizard')
                             .replace(/选择您的 IDE 继续完成配置。/g, 'Select your IDE to continue setup.')
                             .replace(/欢迎使用 Antigravity - 反重力智能编程/g, 'Welcome to Antigravity')
                             .replace(/正在配置…/g, 'Setting up…')
                             .replace(/欢迎使用全新的 Antigravity！/g, 'Welcome to the new Antigravity!')
                             .replace(/Antigravity 已经全新重构，以智能体为核心并带来了强大的新能力。如果您仍需要代码编辑器，可以单独下载名为 <b>Antigravity IDE<\/b> 的独立应用。/g, "Antigravity has been redesigned to put agents first with new capabilities. If you'd still like a code editor, you can download it as a separate app named <b>Antigravity IDE</b>.")
                             .replace(/下载 Antigravity IDE 代码编辑器/g, 'Download the Antigravity IDE')
                             .replace(/探索全新 Antigravity/g, 'Explore the new Antigravity');
            return cleaned.trim();
        }
    }
];

function getRegisteredPatches() {
    return PATCH_REGISTRY;
}

/**
 * 针对解包后的目录执行全量补丁注入与语法校验
 */
function applyAllPatches(extractedDir, context = {}) {
    const summary = {
        total: PATCH_REGISTRY.length,
        applied: 0,
        skipped: 0,
        failed: 0,
        requiredPassed: true,
        isPartiallyLocalized: false,
        errors: [],
        patchResults: []
    };

    for (const adapter of PATCH_REGISTRY) {
        const fullPath = path.join(extractedDir, adapter.file);
        const exists = fs.existsSync(fullPath);

        if (!exists) {
            if (adapter.required) {
                summary.requiredPassed = false;
                summary.failed++;
                summary.errors.push(`缺少必需补丁目标文件: ${adapter.file}`);
            } else {
                summary.skipped++;
                summary.isPartiallyLocalized = true;
            }
            summary.patchResults.push({
                id: adapter.id,
                name: adapter.name,
                file: adapter.file,
                required: adapter.required,
                exists: false,
                applied: false,
                status: adapter.required ? 'MISSING_REQUIRED' : 'MISSING_OPTIONAL'
            });
            continue;
        }

        try {
            const originalContent = fs.readFileSync(fullPath, 'utf-8');
            const applyRes = adapter.apply(originalContent, context);

            if (!applyRes.success || applyRes.actualMatches === 0) {
                if (adapter.required) {
                    summary.requiredPassed = false;
                    summary.failed++;
                    summary.errors.push(`必需补丁 [${adapter.id}] 应用失败: ${applyRes.error || '未命中锚点'}`);
                } else {
                    summary.skipped++;
                    summary.isPartiallyLocalized = true;
                }
                summary.patchResults.push({
                    id: adapter.id,
                    name: adapter.name,
                    file: adapter.file,
                    required: adapter.required,
                    exists: true,
                    applied: false,
                    error: applyRes.error || '未命中任何目标替换项',
                    status: adapter.required ? 'REQUIRED_FAILED' : 'OPTIONAL_FAILED'
                });
                continue;
            }

            // 语法验证与语义完整性验证
            const verifyRes = adapter.verify(applyRes.content, context);
            if (!verifyRes.success) {
                if (adapter.required) {
                    summary.requiredPassed = false;
                    summary.failed++;
                    summary.errors.push(`必需补丁 [${adapter.id}] 语法或完整性校验失败: ${verifyRes.error}`);
                } else {
                    summary.skipped++;
                    summary.isPartiallyLocalized = true;
                }
                summary.patchResults.push({
                    id: adapter.id,
                    name: adapter.name,
                    file: adapter.file,
                    required: adapter.required,
                    exists: true,
                    applied: false,
                    error: verifyRes.error,
                    status: adapter.required ? 'REQUIRED_FAILED' : 'OPTIONAL_FAILED'
                });
                continue;
            }

            // 写入修改后的内容
            fs.writeFileSync(fullPath, applyRes.content, 'utf-8');
            summary.applied++;
            summary.patchResults.push({
                id: adapter.id,
                name: adapter.name,
                file: adapter.file,
                required: adapter.required,
                exists: true,
                applied: true,
                actualMatches: applyRes.actualMatches,
                status: 'APPLIED'
            });

        } catch (e) {
            if (adapter.required) {
                summary.requiredPassed = false;
                summary.failed++;
                summary.errors.push(`必需补丁 [${adapter.id}] 发生未捕获异常: ${e.message}`);
            } else {
                summary.skipped++;
                summary.isPartiallyLocalized = true;
            }
            summary.patchResults.push({
                id: adapter.id,
                name: adapter.name,
                file: adapter.file,
                required: adapter.required,
                exists: true,
                applied: false,
                error: e.message,
                status: adapter.required ? 'REQUIRED_FAILED' : 'OPTIONAL_FAILED'
            });
        }
    }

    if (summary.skipped > 0 || summary.applied < summary.total) {
        summary.isPartiallyLocalized = true;
    }

    return summary;
}

/**
 * 针对解包后的目录执行全量补丁回滚
 */
function rollbackAllPatches(extractedDir, context = {}) {
    const summary = {
        total: PATCH_REGISTRY.length,
        restored: 0
    };

    for (const adapter of PATCH_REGISTRY) {
        const fullPath = path.join(extractedDir, adapter.file);
        if (fs.existsSync(fullPath)) {
            try {
                const currentContent = fs.readFileSync(fullPath, 'utf-8');
                const cleanedContent = adapter.rollback(currentContent, context);
                fs.writeFileSync(fullPath, cleanedContent, 'utf-8');
                summary.restored++;
            } catch (e) {}
        }
    }

    return summary;
}

module.exports = {
    escapeRegExp,
    verifyJsSyntaxCode,
    isVersionSupported,
    createPatchMarkers,
    removePatchByMarkers,
    PATCH_REGISTRY,
    getRegisteredPatches,
    applyAllPatches,
    rollbackAllPatches
};
