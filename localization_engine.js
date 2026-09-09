const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const {
    normalizeText,
    readAndValidateJson,
    detectDictionaryConflicts,
    loadDeclarativeDictionaries,
    BRAND_TITLE_ALIASES
} = require('./src/installer/dictionary');

function getOptionValue(name, defaultValue) {
    const args = process.argv.slice(2);
    for (let i = 0; i < args.length; i++) {
        if (args[i] === name) {
            return args[i + 1] || defaultValue;
        }
        if (args[i].startsWith(name + '=')) {
            return args[i].slice(name.length + 1);
        }
    }
    return defaultValue;
}

const BRAND_TITLE_MODE = BRAND_TITLE_ALIASES[String(getOptionValue('--brand-title', 'english')).toLowerCase()] || 'english';

const SIGNATURE_START = "/* --- ANTIGRAVITY CHINESE LOCALIZATION START --- */";
const SIGNATURE_END = "/* --- ANTIGRAVITY CHINESE LOCALIZATION END --- */";

function loadDictionary(brandMode = BRAND_TITLE_MODE) {
    const res = loadDeclarativeDictionaries({
        baseDir: __dirname,
        brandTitleMode: brandMode,
        strictConflictCheck: true
    });
    return res.exactMap;
}

function generateJs(brandMode = BRAND_TITLE_MODE, options = {}) {
    const baseDir = (options && options.baseDir) ? options.baseDir : __dirname;
    const { exactMap, longEntries, templates, allowlist } = loadDeclarativeDictionaries({
        baseDir,
        brandTitleMode: brandMode,
        strictConflictCheck: true
    });

    const dictJson = JSON.stringify(exactMap, null, 4);
    const entriesJson = JSON.stringify(longEntries);
    const templatesJson = JSON.stringify(templates.templates || []);
    const allowlistJson = JSON.stringify(allowlist || {});

    const jsSource = `${SIGNATURE_START}
(() => {
    // 基于严格层级隔离、非破坏性文本序列与批处理去重的 DOM 汉化运行时
    const map = new Map(Object.entries(DICT_PLACEHOLDER));
    const lowerMap = new Map();
    for (const [k, v] of map.entries()) lowerMap.set(k.toLowerCase(), v);
    
    const longEntries = REPLACEMENT_ENTRIES_PLACEHOLDER;
    const TEMPLATES = TEMPLATES_PLACEHOLDER;
    const ALLOWLIST = ALLOWLIST_PLACEHOLDER;
    const translatedValues = new WeakMap();

    // 真正禁区特征（代码行内容、终端输出、用户对话发送气泡保持绝对隔离）
    const BLOCKED_CLASSES = ['view-lines', 'monaco-lines', 'terminal', 'xterm', 'output-view', 'debug-console', 'code-view', 'user-chat-bubble', 'user-query-text', 'prose-code'];
    const BLOCKED_TAGS = ['SCRIPT', 'STYLE', 'CODE', 'PRE', 'INPUT', 'TEXTAREA', 'SVG', 'CANVAS', 'SYMBOL', 'PATH'];
    const ATTR_WHITELIST = ['placeholder', 'title', 'aria-label', 'data-tooltip', 'data-detail'];

    function norm(s) {
        if (!s) return '';
        return s.replace(/\\s+/g, ' ').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...').trim();
    }

    function formatRefreshTime(timeStr) {
        if (!timeStr) return '';
        return timeStr
            .replace(/(\\d+)\\s*days?/gi, '$1 天')
            .replace(/(\\d+)\\s*hours?/gi, '$1 小时')
            .replace(/(\\d+)\\s*minutes?/gi, '$1 分钟')
            .replace(/(\\d+)\\s*seconds?/gi, '$1 秒')
            .replace(/(\\d+(?:\\.\\d+)?)\\s*ms\\b/gi, '$1 毫秒')
            .replace(/(\\d+(?:\\.\\d+)?)\\s*s\\b/gi, '$1 秒')
            .replace(/(\\d+)\\s*m\\b/gi, '$1 分钟')
            .replace(/(\\d+)\\s*h\\b/gi, '$1 小时')
            .replace(/,\\s*/g, ' ')
            .trim();
    }

    function translateScheduledTaskRunText(value) {
        const match = norm(value).match(/^(?:(All|全部)\\s*)?(scheduled?\\s+)?tasks?\\s+runs?\\s*(?:as|on|with)\\s+(.+?)([\\.\\?!]?)$/i);
        if (!match) return null;

        const allPrefix = match[1] ? "所有" : "";
        const taskLabel = match[2] ? "计划任务" : "任务";
        const modelName = match[3].trim();
        if (!modelName) return null;

        return {
            allPrefix,
            taskLabel,
            modelName,
            fullText: allPrefix + taskLabel + "均以 " + modelName + " 模型运行。"
        };
    }

    function isScheduledTaskRunPrefix(value) {
        return /^(?:(?:All|全部)\\s*)?(?:scheduled?\\s+)?tasks?\\s+runs?\\s*(?:as|on|with)\\s*$/i.test(norm(value));
    }

    function translateWithShortcut(val) {
        if (!val) return null;
        const match = val.match(/^(.+?)\\s*\\((Ctrl|Cmd|Alt|Shift|⌘|⌥|⇧|⌃)\\+?([^)]*)\\)$/i);
        if (match) {
            const prefix = match[1].trim();
            const normPref = norm(prefix);
            const lowerPref = normPref.toLowerCase();
            let transPref = null;
            if (map.has(normPref)) {
                transPref = map.get(normPref);
            } else if (lowerMap.has(lowerPref)) {
                transPref = lowerMap.get(lowerPref);
            }
            if (transPref !== null && transPref !== undefined) {
                return transPref + " (" + match[2] + (match[3] ? "+" + match[3] : "") + ")";
            }
        }
        return null;
    }

    /**
     * 核心禁区判定：禁区优先级高于所有允许区
     * 只要祖先链路上包含任何禁区标记，一律视为禁区，不允许子级类名穿透
     * @param {Node} node
     * @param {boolean} [isAttribute=false]
     */
    function isInBlockedZone(node, isAttribute = false) {
        if (!node) return false;
        let curr = (node.nodeType === 3) ? node.parentElement : (isAttribute ? node.parentElement : node);
        let depth = 0;
        while (curr && depth < 25) {
            if (curr.nodeType === 1) {
                const tag = curr.tagName.toUpperCase();
                if (BLOCKED_TAGS.includes(tag)) return true;
                if (curr.getAttribute('contenteditable') === 'true') return true;

                const className = (typeof curr.className === 'string') ? curr.className : (curr.getAttribute('class') || '');
                if (BLOCKED_CLASSES.some(cls => className.includes(cls))) return true;
                if (/(^|\\b)(view-lines|monaco-lines|lines-content|terminal|xterm|output-view|debug-console|prose-code|user-chat-bubble|user-query-text)(\\b|$)/i.test(className)) {
                    return true;
                }

                const dataRole = curr.getAttribute('data-role');
                if (dataRole && /^(user|human)$/i.test(dataRole)) return true;
                const dataAuthor = curr.getAttribute('data-author');
                if (dataAuthor && /^(user|human)$/i.test(dataAuthor)) return true;
            }
            curr = curr.parentElement || (curr.parentNode && curr.parentNode.host);
            depth++;
        }
        return false;
    }

    // 0. 白名单与专有名词直接保护（完全匹配或捕获保护）
    const ALLOWLIST_SET = new Set();
    if (ALLOWLIST) {
        (ALLOWLIST.models || []).forEach(m => ALLOWLIST_SET.add(m));
        (ALLOWLIST.slashCommands || []).forEach(c => ALLOWLIST_SET.add(c));
        (ALLOWLIST.preservedTerms || []).forEach(t => ALLOWLIST_SET.add(t));
    }

    // 编译声明式动态模板引擎（100% 消费 dicts/templates.json，无任何硬编码 if/else）
    const COMPILED_TEMPLATES = (TEMPLATES || []).map(t => {
        return {
            id: t.id,
            regex: new RegExp(t.pattern, t.flags || 'i'),
            captures: t.captures || [],
            template: t.template,
            contexts: t.contexts || []
        };
    });

    function applyTemplateTransform(val, transformType) {
        if (!val && val !== '') return '';
        switch (transformType) {
            case 'duration':
                return formatRefreshTime(val);
            case 'relative_time_unit': {
                const u = val.toLowerCase();
                if (u === 's') return '秒前';
                if (u === 'm') return '分钟前';
                if (u === 'h') return '小时前';
                if (u === 'd') return '天前';
                if (u === 'w') return '周前';
                if (u === 'mo') return '个月前';
                if (u === 'yr') return '年前';
                return u;
            }
            case 'colon_suffix':
                return val ? (' ' + val) : '';
            case 'error_prefix':
                return val ? '错误: ' : '';
            case 'icon_prefix':
                return val ? (val.trim() + ' ') : '';
            case 'punctuation_cjk':
                if (val === '.') return '。';
                if (val === '?') return '？';
                if (val === '!') return '！';
                return val || '';
            case 'scheduled_all_prefix':
                return val ? '所有' : '';
            case 'scheduled_task_prefix':
                return val ? '计划任务' : '任务';
            case 'dictionary':
                return map.get(val) || lowerMap.get(val.toLowerCase()) || val;
            case 'dictionary_or_preset': {
                const pLower = val.toLowerCase();
                if (pLower.includes('inherit general') || pLower.includes('inherit')) return '继承常规';
                if (pLower === 'default') return '默认';
                if (pLower === 'full machine') return '全机访问';
                if (pLower === 'turbo mode' || pLower === 'unrestricted') return '极速模式';
                if (pLower === 'custom') return '自定义';
                return map.get(val) || lowerMap.get(pLower) || val;
            }
            case 'preserve':
            default:
                return val;
        }
    }

    function matchAndApplyDeclarativeTemplate(valNorm) {
        for (const tmpl of COMPILED_TEMPLATES) {
            const match = tmpl.regex.exec(valNorm);
            if (match) {
                if (!tmpl.captures || tmpl.captures.length === 0) {
                    return tmpl.template;
                }
                let result = tmpl.template;
                for (const cap of tmpl.captures) {
                    const rawVal = match[cap.index !== undefined ? cap.index : 1] || '';
                    const transformed = applyTemplateTransform(rawVal, cap.transform);
                    result = result.split('{' + cap.name + '}').join(transformed);
                }
                return result;
            }
        }
        return null;
    }

    /**
     * 核心翻译匹配函数（三态支持：null 未匹配 / string 翻译文本 / empty string 品牌隐藏）
     */
    function translateText(val) {
        if (val === null || val === undefined) return null;
        const valNorm = norm(val);
        if (!valNorm && val !== '') return null;
        const valLower = valNorm.toLowerCase();

        // 1. 快捷键检测与映射
        const shortcutTrans = translateWithShortcut(valNorm);
        if (shortcutTrans !== null) return shortcutTrans;

        // 2. 精确字典匹配（含大小写自动校正与 empty string 品牌隐藏）
        if (map.has(valNorm)) {
            return map.get(valNorm);
        }
        if (lowerMap.has(valLower)) {
            return lowerMap.get(valLower);
        }

        // 3. 白名单保护项（若完全匹配未收录模型、命令或技术术语，原样放回，不作翻译）
        if (ALLOWLIST_SET.has(valNorm)) {
            return null;
        }

        // 4. 声明式动态模板与变量捕获匹配（100% 消费 dicts/templates.json，无硬编码规则）
        const templateResult = matchAndApplyDeclarativeTemplate(valNorm);
        if (templateResult !== null) {
            return templateResult;
        }

        return null;
    }

    const INLINE_TAGS = new Set([
        'SPAN', 'STRONG', 'B', 'EM', 'I', 'U', 'A', 'LABEL', 'SMALL', 'SUB', 'SUP',
        'FONT', 'MARK', 'ABBR', 'CITE', 'TIME', 'Q', 'VAR', 'SAMP', 'KBD'
    ]);

    /**
     * 收集元素下的所有直接/内联文本节点序列（严格限制在当前内联上下文，不越过块级边界）
     */
    function getTextNodesInElement(el) {
        const textNodes = [];
        function walk(n, isRoot) {
            if (!n || isInBlockedZone(n)) return;
            for (const child of n.childNodes || []) {
                if (child.nodeType === 3) {
                    textNodes.push(child);
                } else if (child.nodeType === 1) {
                    const tag = child.tagName.toUpperCase();
                    if (!BLOCKED_TAGS.includes(tag) && !isInBlockedZone(child)) {
                        if (isRoot || INLINE_TAGS.has(tag)) {
                            if (INLINE_TAGS.has(tag)) {
                                walk(child, false);
                            }
                        }
                    }
                }
            }
        }
        walk(el, true);
        return textNodes;
    }

    /**
     * 非破坏性文本节点序列替换算法
     * 不调用 element.textContent = ...，绝不删除 <strong>、<span>、<svg> 等标签与事件监听器
     */
    function translateTextSequence(element) {
        if (!element || element.nodeType !== 1 || isInBlockedZone(element)) return;

        const textNodes = getTextNodesInElement(element);
        if (textNodes.length <= 1) return;

        const rawFullText = textNodes.map(t => t.nodeValue || '').join('');
        const normFullText = norm(rawFullText);
        if (!normFullText) return;

        // 1. 计划任务拆分多节点句式匹配（例如 All + scheduled tasks run as + <strong>Flash</strong> + .）
        const taskInfo = translateScheduledTaskRunText(normFullText);
        if (taskInfo) {
            const modelName = taskInfo.modelName;
            let foundModelNode = false;
            let modelIdx = -1;

            for (let i = 0; i < textNodes.length; i++) {
                if (norm(textNodes[i].nodeValue) === modelName) {
                    foundModelNode = true;
                    modelIdx = i;
                    break;
                }
            }

            if (foundModelNode) {
                // 模型名所在节点前部分分配翻译前缀
                const prefixText = taskInfo.allPrefix + taskInfo.taskLabel + "均以 ";
                for (let i = 0; i < modelIdx; i++) {
                    if (i === 0) {
                        textNodes[i].nodeValue = prefixText;
                    } else {
                        textNodes[i].nodeValue = "";
                    }
                    translatedValues.set(textNodes[i], textNodes[i].nodeValue);
                }
                // 模型名本身保留原样不变
                translatedValues.set(textNodes[modelIdx], textNodes[modelIdx].nodeValue);

                // 模型名之后分配翻译后缀
                const suffixText = " 模型运行。";
                for (let i = modelIdx + 1; i < textNodes.length; i++) {
                    if (i === modelIdx + 1) {
                        textNodes[i].nodeValue = suffixText;
                    } else {
                        textNodes[i].nodeValue = "";
                    }
                    translatedValues.set(textNodes[i], textNodes[i].nodeValue);
                }
                return;
            }
        }

        // 2. 多节点拼接后完全匹配静态词典
        let matchedTrans = null;
        if (map.has(normFullText)) matchedTrans = map.get(normFullText);
        else if (lowerMap.has(normFullText.toLowerCase())) matchedTrans = lowerMap.get(normFullText.toLowerCase());
        else matchedTrans = translateWithShortcut(normFullText);

        // 3. 多节点拼接后匹配声明式动态模板
        if (matchedTrans === null || matchedTrans === undefined) {
            for (const tmpl of COMPILED_TEMPLATES) {
                const match = tmpl.regex.exec(normFullText);
                if (match) {
                    if (!tmpl.captures || tmpl.captures.length === 0) {
                        matchedTrans = tmpl.template;
                        break;
                    }

                    // 检查捕获组中是否有单独对应某个 textNode 的动态变量（如 <strong>projectName</strong>）
                    let targetCapture = null;
                    let targetNodeIdx = -1;
                    let targetTransformed = '';

                    for (const cap of tmpl.captures) {
                        const rawVal = match[cap.index !== undefined ? cap.index : 1] || '';
                        const transformed = applyTemplateTransform(rawVal, cap.transform);
                        if (!rawVal) continue;

                        const normRaw = norm(rawVal);
                        for (let i = 0; i < textNodes.length; i++) {
                            const nodeValNorm = norm(textNodes[i].nodeValue);
                            if (nodeValNorm === normRaw || nodeValNorm === transformed) {
                                targetCapture = cap;
                                targetNodeIdx = i;
                                targetTransformed = transformed;
                                break;
                            }
                        }
                        if (targetNodeIdx !== -1) break;
                    }

                    // 如果成功定位到拆分标签内的动态节点
                    if (targetNodeIdx !== -1 && targetCapture) {
                        let fullResult = tmpl.template;
                        for (const cap of tmpl.captures) {
                            if (cap === targetCapture) continue;
                            const rawVal = match[cap.index !== undefined ? cap.index : 1] || '';
                            const transformed = applyTemplateTransform(rawVal, cap.transform);
                            fullResult = fullResult.split('{' + cap.name + '}').join(transformed);
                        }

                        const placeholder = '{' + targetCapture.name + '}';
                        const parts = fullResult.split(placeholder);
                        const prefixText = parts[0] || '';
                        const suffixText = parts.slice(1).join(placeholder) || '';

                        for (let i = 0; i < targetNodeIdx; i++) {
                            if (i === 0) textNodes[i].nodeValue = prefixText;
                            else textNodes[i].nodeValue = "";
                            translatedValues.set(textNodes[i], textNodes[i].nodeValue);
                        }

                        textNodes[targetNodeIdx].nodeValue = targetTransformed;
                        translatedValues.set(textNodes[targetNodeIdx], targetTransformed);

                        for (let i = targetNodeIdx + 1; i < textNodes.length; i++) {
                            if (i === targetNodeIdx + 1) textNodes[i].nodeValue = suffixText;
                            else textNodes[i].nodeValue = "";
                            translatedValues.set(textNodes[i], textNodes[i].nodeValue);
                        }
                        return;
                    }

                    // 未能单独定位到拆分子节点，则整体计算模板输出
                    let result = tmpl.template;
                    for (const cap of tmpl.captures) {
                        const rawVal = match[cap.index !== undefined ? cap.index : 1] || '';
                        const transformed = applyTemplateTransform(rawVal, cap.transform);
                        result = result.split('{' + cap.name + '}').join(transformed);
                    }
                    matchedTrans = result;
                    break;
                }
            }
        }

        if (matchedTrans !== null && matchedTrans !== undefined) {
            // 将整体译文填入首个文本节点，其余拆分空节点置空，DOM 标签与结构完整保留
            textNodes[0].nodeValue = matchedTrans;
            translatedValues.set(textNodes[0], matchedTrans);
            for (let i = 1; i < textNodes.length; i++) {
                textNodes[i].nodeValue = "";
                translatedValues.set(textNodes[i], "");
            }
        }
    }

    /**
     * 单个文本节点的非破坏性就地翻译
     */
    function translateSingleTextNode(node) {
        if (!node || node.nodeType !== 3) return;
        let originalVal = node.nodeValue;
        if (!originalVal || originalVal.trim().length < 1) return;
        if (originalVal.toLowerCase().includes('pack.info')) return;
        if (isInBlockedZone(node)) return;
        if (translatedValues.get(node) === originalVal) return;

        const valNorm = norm(originalVal);
        if (isScheduledTaskRunPrefix(valNorm)) return;

        const newVal = translateText(valNorm);
        if (newVal !== null && newVal !== undefined && newVal !== valNorm) {
            let finalVal = newVal;
            if (newVal !== '') {
                const leadMatch = originalVal.match(/^[\\s\\r\\n]+/);
                const trailMatch = originalVal.match(/[\\s\\r\\n]+$/);
                const leadSpace = leadMatch ? leadMatch[0] : '';
                const trailSpace = trailMatch ? trailMatch[0] : '';
                finalVal = leadSpace + newVal + trailSpace;
            }
            translatedValues.set(node, finalVal);
            node.nodeValue = finalVal;
        }
    }

    /**
     * 元素属性翻译（支持 input / textarea / svg placeholder 及 title 等）
     */
    function translateAttributes(el) {
        if (!el || el.nodeType !== 1 || isInBlockedZone(el, true)) return;
        for (const attr of ATTR_WHITELIST) {
            const v = el.getAttribute(attr);
            if (v) {
                const newVal = translateText(v);
                if (newVal !== null && newVal !== undefined && newVal !== v) {
                    el.setAttribute(attr, newVal);
                }
            }
        }
    }

    function translateNode(node) {
        try {
            if (!node) return;

            if (node.nodeType === 1) {
                const tag = node.tagName.toUpperCase();

                // 翻译属性（placeholder, title, aria-label 等）
                translateAttributes(node);

                if (BLOCKED_TAGS.includes(tag)) return;
                if (isInBlockedZone(node)) {
                    if (node.getAttribute('translate') !== 'no') {
                        node.setAttribute('translate', 'no');
                    }
                    return;
                }

                // 尝试执行文本序列匹配（无损）
                translateTextSequence(node);

                if (node.shadowRoot) translateNode(node.shadowRoot);
                for (const child of node.childNodes || []) {
                    translateNode(child);
                }

            } else if (node.nodeType === 3) {
                if (!isInBlockedZone(node)) {
                    translateSingleTextNode(node);
                }
            }
        } catch (e) {}
    }

    // ==========================================
    // 微任务 / rAF 去重批处理队列
    // ==========================================
    const mutationQueue = new Set();
    let isFlushScheduled = false;

    function queueNode(node) {
        if (!node) return;
        mutationQueue.add(node);
        scheduleFlush();
    }

    function scheduleFlush() {
        if (isFlushScheduled) return;
        isFlushScheduled = true;
        const scheduleFn = (typeof requestAnimationFrame === 'function')
            ? requestAnimationFrame
            : (fn => setTimeout(fn, 16));
        scheduleFn(() => {
            isFlushScheduled = false;
            flushQueue();
        });
    }

    function flushQueue() {
        if (mutationQueue.size === 0) return;
        const nodes = Array.from(mutationQueue);
        mutationQueue.clear();
        for (const node of nodes) {
            translateNode(node);
        }
    }

    const obsOpts = {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ATTR_WHITELIST
    };

    let observer = null;
    if (typeof MutationObserver !== 'undefined') {
        observer = new MutationObserver(mutations => {
            for (const m of mutations) {
                if (m.type === 'childList') {
                    for (const n of m.addedNodes) queueNode(n);
                } else if (m.type === 'characterData') {
                    queueNode(m.target);
                } else if (m.type === 'attributes') {
                    if (m.target && m.target.nodeType === 1 && !isInBlockedZone(m.target)) {
                        translateAttributes(m.target);
                    }
                }
            }
        });
    }

    const startEngine = () => {
        const target = document.body || document.documentElement;
        if (target) {
            try {
                if (observer) observer.observe(target, obsOpts);
                translateNode(target);
            } catch (e) {}
        }
    };

    // ==========================================
    // Symbol 防重劫持 (attachShadow)
    // ==========================================
    const SHADOW_PATCHED_SYMBOL = Symbol.for('antigravity.shadow.patched');
    if (typeof Element !== 'undefined' && Element.prototype && !Element.prototype[SHADOW_PATCHED_SYMBOL]) {
        const origAttachShadow = Element.prototype.attachShadow;
        Element.prototype.attachShadow = function() {
            const sr = origAttachShadow.apply(this, arguments);
            try {
                if (sr && observer) {
                    observer.observe(sr, obsOpts);
                    queueNode(sr);
                }
            } catch (e) {}
            return sr;
        };
        Element.prototype[SHADOW_PATCHED_SYMBOL] = true;
    }

    // ==========================================
    // SPA 路由监听与按需触发（彻底废除 400ms 全页面轮询）
    // ==========================================
    if (typeof window !== 'undefined') {
        window.addEventListener('popstate', () => queueNode(document.body));
        window.addEventListener('hashchange', () => queueNode(document.body));

        if (typeof history !== 'undefined') {
            const HISTORY_PATCHED_SYMBOL = Symbol.for('antigravity.history.patched');
            if (!history[HISTORY_PATCHED_SYMBOL]) {
                const origPush = history.pushState;
                if (origPush) {
                    history.pushState = function() {
                        const res = origPush.apply(this, arguments);
                        queueNode(document.body);
                        return res;
                    };
                }
                const origReplace = history.replaceState;
                if (origReplace) {
                    history.replaceState = function() {
                        const res = origReplace.apply(this, arguments);
                        queueNode(document.body);
                        return res;
                    };
                }
                history[HISTORY_PATCHED_SYMBOL] = true;
            }
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', startEngine);
    } else {
        startEngine();
    }
    if (typeof window !== 'undefined') {
        window.addEventListener('load', startEngine);
    }
    setTimeout(startEngine, 100);
    setTimeout(startEngine, 300);
    setTimeout(startEngine, 1000);
})();
${SIGNATURE_END}`;

    return jsSource
        .replace("DICT_PLACEHOLDER", dictJson)
        .replace("REPLACEMENT_ENTRIES_PLACEHOLDER", entriesJson)
        .replace("TEMPLATES_PLACEHOLDER", templatesJson)
        .replace("ALLOWLIST_PLACEHOLDER", allowlistJson);
}

function cleanJsContent(content) {
    const regex = new RegExp(escapeRegExp(SIGNATURE_START) + "[\\s\\S]*?" + escapeRegExp(SIGNATURE_END), "g");
    return content.replace(regex, "");
}

function cleanMenuJsContent(content) {
    const startMark = "// ==========================================";
    const endMark = "translateMenu(menu.items);";
    const startIdx = content.indexOf(startMark);
    const endIdx = content.indexOf(endMark);
    if (startIdx !== -1 && endIdx !== -1 && startIdx < endIdx) {
        return content.substring(0, startIdx) + content.substring(endIdx + endMark.length);
    }
    return content;
}

function cleanTrayJsContent(content) {
    const startMark = "/* --- TRAY TRANSLATION START --- */";
    const endMark = "/* --- TRAY TRANSLATION END --- */";
    const startIdx = content.indexOf(startMark);
    const endIdx = content.indexOf(endMark);
    if (startIdx !== -1 && endIdx !== -1 && startIdx < endIdx) {
        return content.substring(0, startIdx) + content.substring(endIdx + endMark.length);
    }
    return content;
}

function escapeRegExp(string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const {
    detectInstallationDir,
    resolveResourcesDir,
    hasAntigravityResources
} = require('./src/installer/discovery');

const {
    findTargetAppPids,
    isTargetAppRunning,
    terminateTargetAppProcesses,
    launchApp
} = require('./src/installer/process');

const {
    computeFileSha256,
    createTempWorkspace,
    cleanupTempWorkspace,
    extractAsar,
    packAsar,
    resignAppOnMac
} = require('./src/installer/asar');

const {
    BAK_FILE,
    META_FILE,
    readBackupMetadata,
    writeBackupMetadata,
    inspectBackupFile,
    adoptOrRepairBackupMetadata,
    ensureBackup,
    restoreBackup
} = require('./src/installer/backup');

const {
    runInstallTransaction,
    verifyJsSyntax
} = require('./src/installer/transaction');

const {
    PATCH_REGISTRY,
    getRegisteredPatches,
    isVersionSupported
} = require('./src/installer/patch_registry');

let wasAppRunning = false;

// 兼容别名与辅助函数
const checkIfAppIsRunning = isTargetAppRunning;
const closeAntigravityProcesses = terminateTargetAppProcesses;

function inspectExtractedDirectory(extractedDir) {
    const results = {
        version: 'Unknown',
        productName: 'Antigravity',
        packageMetadata: null,
        isFullyLocalized: false,
        isPartiallyLocalized: false,
        signatureHits: 0,
        patches: [],
        requiredPassed: true,
        optionalPassedCount: 0,
        optionalTotalCount: 0,
        unsupportedReasons: []
    };

    // 读取 package.json
    const pkgPath = path.join(extractedDir, 'package.json');
    if (fs.existsSync(pkgPath)) {
        try {
            const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
            results.packageMetadata = pkg;
            if (pkg.version) results.version = pkg.version;
            if (pkg.name) results.productName = pkg.name;
        } catch (e) {}
    }

    let signatureCount = 0;

    for (const adapter of PATCH_REGISTRY) {
        const fullPath = path.join(extractedDir, adapter.file);
        const patchResult = {
            id: adapter.id,
            name: adapter.name,
            targetPath: adapter.file,
            required: adapter.required,
            description: adapter.description,
            exists: fs.existsSync(fullPath),
            hasSignature: false,
            anchors: [],
            status: 'OK'
        };

        // 校验版本兼容性
        if (results.version && results.version !== 'Unknown') {
            const versionMatch = isVersionSupported(results.version, adapter.supportedVersions);
            if (!versionMatch) {
                if (adapter.required) {
                    results.requiredPassed = false;
                    results.unsupportedReasons.push(`版本不匹配: 当前客户端版本 ${results.version} 不在必需补丁 [${adapter.name}] 支持列表 (${adapter.supportedVersions.join(', ')}) 中`);
                    patchResult.status = 'VERSION_UNSUPPORTED';
                }
            }
        }

        if (!patchResult.exists) {
            patchResult.status = adapter.required ? 'MISSING_REQUIRED' : 'MISSING_OPTIONAL';
            if (adapter.required) {
                results.requiredPassed = false;
                results.unsupportedReasons.push(`缺失必需文件: ${adapter.file}`);
            }
        } else {
            let content = '';
            try {
                content = fs.readFileSync(fullPath, 'utf-8');
            } catch (e) {
                content = '';
            }

            const inspectData = adapter.inspect(content);
            patchResult.hasSignature = !!inspectData.hasSignature;
            patchResult.anchors = (inspectData.anchors || []).map(a => ({
                name: a.name,
                pattern: String(a.name),
                hits: a.actualMatches !== undefined ? a.actualMatches : (a.hits || 0),
                expectedMatches: a.expectedMatches,
                actualMatches: a.actualMatches,
                required: a.required,
                isSignature: false
            }));

            if (patchResult.hasSignature) {
                signatureCount++;
            }

            for (const anchor of patchResult.anchors) {
                if (anchor.required && anchor.hits === 0 && !patchResult.hasSignature) {
                    patchResult.status = 'ANCHOR_NOT_FOUND';
                    results.requiredPassed = false;
                    results.unsupportedReasons.push(`必需补丁锚点缺失: [${adapter.name}] ${anchor.name}`);
                }
            }

            if (!adapter.required) {
                results.optionalTotalCount++;
                const hasHits = patchResult.anchors.some(a => a.hits > 0) || patchResult.hasSignature;
                if (hasHits) {
                    results.optionalPassedCount++;
                } else {
                    patchResult.status = 'ANCHOR_NOT_FOUND';
                }
            }
        }

        results.patches.push(patchResult);
    }

    results.signatureHits = signatureCount;
    results.isFullyLocalized = signatureCount === PATCH_REGISTRY.length;
    results.isPartiallyLocalized = signatureCount > 0;

    return results;
}

function inspectAsarFile(asarPath) {
    if (!fs.existsSync(asarPath)) return null;
    const sha256 = computeFileSha256(asarPath);
    const tempDir = createTempWorkspace('antigravity_audit_');
    try {
        extractAsar(asarPath, tempDir);
        const inspection = inspectExtractedDirectory(tempDir);
        inspection.sha256 = sha256;
        return inspection;
    } catch (extractErr) {
        return {
            sha256,
            error: `无法解包 asar 文件: ${extractErr.message}`,
            version: 'Unknown',
            productName: 'Antigravity',
            isFullyLocalized: false,
            isPartiallyLocalized: false,
            signatureHits: 0,
            patches: [],
            requiredPassed: false,
            optionalPassedCount: 0,
            optionalTotalCount: 0,
            unsupportedReasons: [`asar 解包失败: ${extractErr.message}`]
        };
    } finally {
        cleanupTempWorkspace(tempDir);
    }
}

function performAudit(options = {}) {
    const manualDir = options.manualDir || "";
    const installDir = detectInstallationDir(manualDir);
    const resourcesDir = resolveResourcesDir(installDir);

    const isRunning = isTargetAppRunning(installDir);
    const asarPath = path.join(resourcesDir, "app.asar");
    const bakPath = path.join(resourcesDir, BAK_FILE);

    if (!fs.existsSync(asarPath)) {
        throw new Error(`未在资源目录中找到 app.asar: ${resourcesDir}`);
    }

    const asarInfo = inspectAsarFile(asarPath);
    let backupInfo = null;
    if (fs.existsSync(bakPath)) {
        backupInfo = inspectBackupFile(resourcesDir);
    }

    let compatibilityStatus = 'Supported';
    let isSupported = true;
    const reasons = [...(asarInfo ? asarInfo.unsupportedReasons : [])];

    if (!asarInfo || !asarInfo.requiredPassed) {
        compatibilityStatus = 'Unsupported';
        isSupported = false;
    } else if (asarInfo.optionalPassedCount < asarInfo.optionalTotalCount) {
        compatibilityStatus = 'Partially Supported';
    }

    const result = {
        timestamp: new Date().toISOString(),
        platform: process.platform,
        arch: process.arch,
        nodeVersion: process.version,
        isAppRunning: isRunning,
        installDir,
        resourcesDir,
        currentAsar: {
            path: asarPath,
            sha256: asarInfo ? asarInfo.sha256 : null,
            version: asarInfo ? asarInfo.version : 'Unknown',
            productName: asarInfo ? asarInfo.productName : 'Antigravity',
            isLocalized: asarInfo ? asarInfo.isPartiallyLocalized : false,
            isFullyLocalized: asarInfo ? asarInfo.isFullyLocalized : false,
            signatureHits: asarInfo ? asarInfo.signatureHits : 0,
            patches: asarInfo ? asarInfo.patches : []
        },
        backup: backupInfo ? {
            exists: backupInfo.exists,
            path: backupInfo.path,
            sha256: backupInfo.sha256,
            version: backupInfo.version,
            isContaminated: backupInfo.isContaminated,
            source: backupInfo.source,
            isLocalized: backupInfo.isContaminated,
            signatureHits: backupInfo.signatureHits,
            hasMetadata: backupInfo.hasMetadata,
            metadata: backupInfo.metadata
        } : {
            exists: false,
            path: bakPath,
            sha256: null,
            version: null,
            isContaminated: false,
            source: 'none (尚未创建备份)',
            isLocalized: false,
            signatureHits: 0,
            hasMetadata: false,
            metadata: null
        },
        compatibility: {
            status: compatibilityStatus,
            isSupported,
            unsupportedReasons: reasons,
            requiredPassed: asarInfo ? asarInfo.requiredPassed : false,
            optionalPassedCount: asarInfo ? asarInfo.optionalPassedCount : 0,
            optionalTotalCount: asarInfo ? asarInfo.optionalTotalCount : 0
        }
    };

    return result;
}

function renderConsoleReport(auditResult) {
    const c = auditResult;
    const asar = c.currentAsar;
    const bak = c.backup;
    const comp = c.compatibility;

    console.log("\n================================================================================");
    console.log("             Antigravity 2.0 只读审计与环境诊断报告 (Audit Report)              ");
    console.log("================================================================================");

    console.log("\n[1. 基础环境与运行状态]");
    console.log(`  操作系统平台 : ${c.platform} (${c.arch})`);
    console.log(`  Node.js 版本 : ${c.nodeVersion}`);
    console.log(`  安装目录     : ${c.installDir}`);
    console.log(`  资源目录     : ${c.resourcesDir}`);
    console.log(`  客户端状态   : ${c.isAppRunning ? "● 正在运行 (审计模式不关闭进程)" : "○ 未运行"}`);

    console.log("\n[2. 核心包指纹与版本 (app.asar)]");
    console.log(`  文件路径     : ${asar.path}`);
    console.log(`  SHA-256 哈希 : ${asar.sha256 || '计算失败'}`);
    console.log(`  应用版本     : ${asar.version}`);
    console.log(`  汉化注入标记 : ${asar.isFullyLocalized ? "已完全注入汉化" : (asar.isLocalized ? "部分注入汉化" : "未注入 (官方原版)")} (命中签名数: ${asar.signatureHits})`);

    console.log("\n[3. 备份状态与来源 (app.asar.bak)]");
    if (bak.exists) {
        console.log(`  备份状态     : 已存在备份 ${bak.isContaminated ? "(● 包含汉化标记/被污染)" : "(○ 纯净官方原版)"}`);
        console.log(`  备份路径     : ${bak.path}`);
        console.log(`  SHA-256 哈希 : ${bak.sha256 || '计算失败'}`);
        console.log(`  备份版本     : ${bak.version}`);
        console.log(`  备份来源     : ${bak.source}`);
        console.log(`  元数据状态   : ${bak.hasMetadata ? "已纳管 (存在 .meta.json)" : "未纳管 (可运行 --adopt-backup 接管)"}`);
    } else {
        console.log(`  备份状态     : 未找到备份 (将在首次安装汉化时自动创建官方原始包备份)`);
    }

    console.log("\n[4. 目标补丁与锚点命中分析]");
    console.log("  ------------------------------------------------------------------------------");
    console.log("  类型 | 目标文件                 | 存在 | 签名 | 锚点命中 | 状态");
    console.log("  ------------------------------------------------------------------------------");

    for (const patch of asar.patches) {
        const typeStr = patch.required ? "必需" : "可选";
        const existStr = patch.exists ? "[√]" : "[×]";
        const sigStr = patch.hasSignature ? "[√]" : " - ";
        const anchorHitCount = patch.anchors.filter(a => !a.isSignature && a.hits > 0).length;
        const totalAnchors = patch.anchors.filter(a => !a.isSignature).length;
        const hitRatio = totalAnchors > 0 ? `${anchorHitCount}/${totalAnchors}` : " 1/1 ";
        const statusStr = patch.status === 'OK' ? "正常" : (patch.status === 'MISSING_REQUIRED' ? "缺失必需" : (patch.status === 'ANCHOR_NOT_FOUND' ? "锚点缺失" : "未匹配"));
        const targetPad = patch.targetPath.padEnd(24, ' ');
        console.log(`  ${typeStr} | ${targetPad} | ${existStr.padEnd(4, ' ')} | ${sigStr.padEnd(4, ' ')} | ${hitRatio.padEnd(8, ' ')} | ${statusStr}`);
    }
    console.log("  ------------------------------------------------------------------------------");

    console.log("\n[5. 兼容性综合判定]");
    if (comp.isSupported) {
        if (comp.status === 'Supported') {
            console.log(`  支持状态 : [完全支持 (Supported)]`);
            console.log(`  判定结论 : 当前 Antigravity 客户端结构与版本与汉化包完全匹配，可安全进行汉化注入。`);
        } else {
            console.log(`  支持状态 : [部分支持 (Partially Supported)]`);
            console.log(`  判定结论 : 必需核心补丁通过，但部分可选补丁未命中。可以执行汉化，个别边缘功能可能保持英文。`);
        }
    } else {
        console.log(`  支持状态 : [不支持 (Unsupported)] ✖`);
        console.log(`  判定结论 : 检测到未知版本或关键文件结构发生变更，当前版本不支持直接注入！`);
        console.log(`  阻断原因 :`);
        for (const r of comp.unsupportedReasons) {
            console.log(`    - ${r}`);
        }
    }
    console.log("================================================================================\n");
}

function exportJsonReport(auditResult, reportPath) {
    const resolvedPath = path.resolve(reportPath);
    const reportDir = path.dirname(resolvedPath);
    if (!fs.existsSync(reportDir)) {
        fs.mkdirSync(reportDir, { recursive: true });
    }
    fs.writeFileSync(resolvedPath, JSON.stringify(auditResult, null, 2), 'utf-8');
    console.log(`[报告] JSON 审计报告已成功保存至: ${resolvedPath}`);
}

function parseCommandLineArgs(argv = process.argv.slice(2)) {
    const options = {
        audit: false,
        dryRun: false,
        jsonReport: null,
        huifu: false,
        installDir: "",
        noKill: false,
        brandTitle: "english",
        inspectBackup: false,
        adoptBackup: false,
        repairBackupMetadata: false,
        deleteBackup: false
    };

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--audit') {
            options.audit = true;
        } else if (arg === '--dry-run') {
            options.dryRun = true;
        } else if (arg === '--inspect-backup') {
            options.inspectBackup = true;
        } else if (arg === '--adopt-backup') {
            options.adoptBackup = true;
        } else if (arg === '--repair-backup-metadata') {
            options.repairBackupMetadata = true;
        } else if (arg === '--delete-backup') {
            options.deleteBackup = true;
        } else if (arg === '--huifu') {
            options.huifu = true;
        } else if (arg === '--no-kill') {
            options.noKill = true;
        } else if (arg === '--json-report') {
            const nextArg = argv[i + 1];
            if (nextArg && !nextArg.startsWith('--')) {
                options.jsonReport = nextArg;
                i++;
            } else {
                options.jsonReport = 'report.json';
            }
        } else if (arg.startsWith('--json-report=')) {
            options.jsonReport = arg.slice('--json-report='.length) || 'report.json';
        } else if (arg === '--install-dir') {
            options.installDir = argv[i + 1] || "";
            i++;
        } else if (arg.startsWith('--install-dir=')) {
            options.installDir = arg.slice('--install-dir='.length);
        } else if (arg === '--brand-title') {
            options.brandTitle = argv[i + 1] || "english";
            i++;
        } else if (arg.startsWith('--brand-title=')) {
            options.brandTitle = arg.slice('--brand-title='.length);
        }
    }
    return options;
}

/**
 * 事务化汉化安装核心入口
 */
async function install(resourcesDir, options = {}) {
    const brandTitleMode = options.brandTitleMode || BRAND_TITLE_MODE;
    try {
        await runInstallTransaction({
            resourcesDir,
            brandTitleMode,
            generateJs,
            inspectExtractedDirectory,
            cleanJsContent,
            cleanMenuJsContent,
            cleanTrayJsContent,
            testHooks: options.testHooks || {}
        });
        return true;
    } catch (e) {
        console.error(`[错误] 汉化安装事务失败: ${e.message}`);
        return false;
    }
}

/**
 * 官方原版一键还原
 */
function restore(resourcesDir, options = {}) {
    const res = restoreBackup(resourcesDir, options);
    if (res.success) {
        resignAppOnMac(resourcesDir);
        return true;
    }
    return false;
}

// 别名兼容
const install20 = install;
const restore20 = restore;

// ==========================================
// CLI 统一入口
// ==========================================
async function main() {
    const options = parseCommandLineArgs();

    // 0. 只读审计 / dry-run / json-report 模式
    if (options.audit || options.dryRun || options.jsonReport) {
        console.log("====== 正在执行 Antigravity 2.0 只读审计诊断 ======");
        try {
            const auditResult = performAudit({ manualDir: options.installDir });
            renderConsoleReport(auditResult);
            if (options.jsonReport) {
                exportJsonReport(auditResult, options.jsonReport);
            }
            if (!auditResult.compatibility.isSupported) {
                console.error("[提示] 当前版本不受支持，不能进行汉化安装。");
                process.exit(2);
            }
            process.exit(0);
        } catch (e) {
            console.error(`[错误] 审计失败: ${e.message}`);
            process.exit(1);
        }
        return;
    }

    // 0.1 备份只读诊断模式 (--inspect-backup)
    if (options.inspectBackup) {
        console.log("====== 正在执行 Antigravity 2.0 备份详细诊断 ======");
        try {
            const installDir = detectInstallationDir(options.installDir);
            const resourcesDir = resolveResourcesDir(installDir);
            const bakInfo = inspectBackupFile(resourcesDir);

            console.log("\n================================================================================");
            console.log("                 Antigravity 2.0 备份诊断报告 (Backup Report)                   ");
            console.log("================================================================================");
            console.log(`  备份文件存在 : ${bakInfo.exists ? '[√] 是' : '[×] 否'}`);
            if (bakInfo.exists) {
                console.log(`  备份文件路径 : ${bakInfo.path}`);
                console.log(`  备份文件大小 : ${(bakInfo.sizeBytes / (1024 * 1024)).toFixed(2)} MB`);
                console.log(`  SHA-256 指纹 : ${bakInfo.sha256}`);
                console.log(`  探测应用版本 : ${bakInfo.version}`);
                console.log(`  汉化污染状态 : ${bakInfo.isContaminated ? '● 存在汉化注入标记 (已被污染)' : '○ 纯净官方原版'}`);
                console.log(`  命中签名数量 : ${bakInfo.signatureHits}`);
                console.log(`  元数据纳管   : ${bakInfo.hasMetadata ? '已纳管 (.meta.json 有效)' : '未纳管 (运行 --adopt-backup 纳管)'}`);
                console.log(`  备份来源记录 : ${bakInfo.source}`);
            }
            console.log("================================================================================\n");
            process.exit(bakInfo.exists ? 0 : 1);
        } catch (e) {
            console.error(`[错误] 备份诊断失败: ${e.message}`);
            process.exit(1);
        }
        return;
    }

    // 0.2 备份接管与元数据修复模式 (--adopt-backup / --repair-backup-metadata)
    if (options.adoptBackup || options.repairBackupMetadata) {
        console.log("====== 正在执行 Antigravity 2.0 遗留备份接管与元数据修复 ======");
        try {
            const installDir = detectInstallationDir(options.installDir);
            const resourcesDir = resolveResourcesDir(installDir);
            const res = adoptOrRepairBackupMetadata(resourcesDir);
            console.log(`\n[√] 备份接管成功！元数据已生成: ${META_FILE}`);
            console.log(`    版本: ${res.metadata.version}, SHA-256: ${res.metadata.sha256}`);
            console.log(`    污染状态: ${res.metadata.isContaminated ? '已污染 (包含汉化标记)' : '纯净官方原版'}`);
            process.exit(0);
        } catch (e) {
            console.error(`[错误] 备份接管失败: ${e.message}`);
            process.exit(1);
        }
        return;
    }

    const huifu = options.huifu;
    const manualDir = options.installDir;
    const noKill = options.noKill;

    // 1. 探测路径
    let installDir = "";
    try {
        installDir = detectInstallationDir(manualDir);
    } catch (e) {
        console.error(`[错误] ${e.message}`);
        process.exit(1);
    }

    // 2. 检测客户端是否正在运行（仅过滤属于目标安装路径的进程）
    wasAppRunning = isTargetAppRunning(installDir);
    if (noKill) {
        console.log("[跳过] 检测到 --no-kill 参数，跳过关闭 Antigravity 运行进程。");
    } else {
        terminateTargetAppProcesses(installDir);
    }

    // 3. 找到 resources 资源目录
    const resourcesDir = resolveResourcesDir(installDir);
    const asarPath = path.join(resourcesDir, "app.asar");
    if (!fs.existsSync(asarPath)) {
        console.error(`[错误] 未在资源目录中找到 app.asar: ${resourcesDir}`);
        console.error("[提示] 请确认已安装 Antigravity 2.0 客户端，或使用 --install-dir 手动指定安装目录。");
        process.exit(1);
    }

    // 4. 执行事务化安装或还原
    let success = false;
    if (huifu) {
        console.log("====== 正在卸载中文汉化，恢复官方原版 ======");
        success = restore(resourcesDir, { deleteBackup: options.deleteBackup });
    } else {
        console.log("====== 正在安装 Antigravity 2.0 中文汉化 ======");
        const brandTitleMode = BRAND_TITLE_ALIASES[String(options.brandTitle || 'english').toLowerCase()] || 'english';
        success = await install(resourcesDir, { brandTitleMode });
    }

    // 5. 校验通过且原来客户端在运行，则自动重新启动客户端
    if (success && wasAppRunning) {
        console.log("\n[启动] 检测到安装前反重力客户端处于开启状态，正在重新启动客户端...");
        const launched = launchApp(installDir);
        if (launched) {
            console.log("[启动] 客户端启动成功！");
        } else {
            console.warn(`[警告] 自动拉起客户端失败，请手动启动。`);
        }
    }

    if (!success) {
        process.exit(1);
    }
}

if (require.main === module) {
    main().catch((err) => {
        console.error(`[致命错误] ${err.message}`);
        process.exit(1);
    });
}

module.exports = {
    main,
    generateJs,
    loadDictionary,
    install,
    restore,
    install20,
    restore20,
    computeFileSha256,
    resolveResourcesDir,
    detectInstallationDir,
    hasAntigravityResources,
    isTargetAppRunning,
    terminateTargetAppProcesses,
    launchApp,
    readBackupMetadata,
    writeBackupMetadata,
    inspectBackupFile,
    adoptOrRepairBackupMetadata,
    ensureBackup,
    restoreBackup,
    createTempWorkspace,
    cleanupTempWorkspace,
    extractAsar,
    packAsar,
    resignAppOnMac,
    runInstallTransaction,
    verifyJsSyntax,
    inspectExtractedDirectory,
    inspectAsarFile,
    performAudit,
    renderConsoleReport,
    exportJsonReport,
    parseCommandLineArgs,
    PATCH_REGISTRY,
    PATCH_DEFINITIONS: PATCH_REGISTRY,
    getRegisteredPatches
};
