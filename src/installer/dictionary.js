const fs = require('fs');
const path = require('path');

const BRAND_TITLE_ALIASES = {
    english: 'english',
    en: 'english',
    default: 'english',
    hidden: 'hidden',
    hide: 'hidden',
    none: 'hidden',
    translated: 'translated',
    chinese: 'translated',
    cn: 'translated',
    zh: 'translated'
};

/**
 * 文本标准化处理函数
 * @param {string} text
 * @returns {string}
 */
function normalizeText(text) {
    if (!text) return '';
    return text.replace(/\s+/g, ' ')
               .trim()
               .replace(/[\u2018\u2019]/g, "'")
               .replace(/[\u201C\u201D]/g, '"')
               .replace(/\u2026/g, '...');
}

/**
 * 严格 JSON 文件校验与解析
 * 若格式损坏或存在语法错误，立即抛出明确异常终止构建
 * @param {string} filePath
 * @returns {any}
 */
function readAndValidateJson(filePath) {
    if (!fs.existsSync(filePath)) {
        throw new Error(`[词典错误] 指定的字典文件不存在: ${filePath}`);
    }
    const content = fs.readFileSync(filePath, 'utf-8');
    try {
        return JSON.parse(content);
    } catch (e) {
        throw new Error(`[词典语法错误] JSON 解析失败 [${path.basename(filePath)}]: ${e.message}`);
    }
}

/**
 * 检测字典集合中的精确冲突与标准化冲突
 * @param {Array<{ filePath: string, relativePath: string, data: object }>} dictFiles
 * @returns {{ exactConflicts: Array, normConflicts: Array, hasConflicts: boolean }}
 */
function detectDictionaryConflicts(dictFiles) {
    const exactMap = new Map();
    const normMap = new Map();
    const exactConflicts = [];
    const normConflicts = [];

    for (const dict of dictFiles) {
        for (const [key, val] of Object.entries(dict.data)) {
            // 1. 精确冲突检查（完全相同的 key 映射到不同的译文）
            if (exactMap.has(key)) {
                const prev = exactMap.get(key);
                if (prev.val !== val) {
                    exactConflicts.push({
                        key,
                        file1: prev.file,
                        val1: prev.val,
                        file2: dict.relativePath,
                        val2: val
                    });
                }
            } else {
                exactMap.set(key, { file: dict.relativePath, val });
            }

            // 2. 标准化冲突检查（去除多余空格/单双引号差异后映射到不同译文）
            const normKey = normalizeText(key);
            if (normMap.has(normKey)) {
                const prev = normMap.get(normKey);
                if (prev.val !== val) {
                    normConflicts.push({
                        normKey,
                        key1: prev.key,
                        file1: prev.file,
                        val1: prev.val,
                        key2: key,
                        file2: dict.relativePath,
                        val2: val
                    });
                }
            } else {
                normMap.set(normKey, { key, file: dict.relativePath, val });
            }
        }
    }

    return {
        exactConflicts,
        normConflicts,
        hasConflicts: exactConflicts.length > 0 || normConflicts.length > 0
    };
}

/**
 * 加载并验证声明式词典系统
 * @param {object} options
 * @param {string} [options.baseDir] 项目根目录或 dicts 所在根目录
 * @param {string} [options.brandTitleMode] 'english' | 'hidden' | 'translated'
 * @param {boolean} [options.strictConflictCheck] 是否在发现冲突时阻断执行
 * @returns {{
 *   manifest: object,
 *   exactMap: Record<string, string>,
 *   longEntries: Array<[string, string]>,
 *   templates: object,
 *   allowlist: object
 * }}
 */
function loadDeclarativeDictionaries(options = {}) {
    const baseDir = options.baseDir || path.join(__dirname, '..', '..');
    const dictsDir = path.join(baseDir, 'dicts');
    const manifestPath = path.join(dictsDir, 'manifest.json');

    if (!fs.existsSync(manifestPath)) {
        throw new Error(`[词典错误] 未找到词典清单配置文件: ${manifestPath}`);
    }

    const manifest = readAndValidateJson(manifestPath);
    const loadingOrder = Array.isArray(manifest.loadingOrder) ? manifest.loadingOrder : [];
    if (loadingOrder.length === 0) {
        throw new Error(`[词典错误] manifest.json 中未配置有效的 loadingOrder 词典加载清单`);
    }

    const loadedDictFiles = [];
    for (const relPath of loadingOrder) {
        const fullPath = path.isAbsolute(relPath) ? relPath : path.join(baseDir, relPath);
        const data = readAndValidateJson(fullPath);
        loadedDictFiles.push({
            filePath: fullPath,
            relativePath: relPath,
            data
        });
    }

    // 冲突检查
    const conflictResult = detectDictionaryConflicts(loadedDictFiles);
    if (options.strictConflictCheck && conflictResult.hasConflicts) {
        let errDetails = '';
        if (conflictResult.exactConflicts.length > 0) {
            errDetails += `\n- 发现 ${conflictResult.exactConflicts.length} 个精确冲突:\n` +
                conflictResult.exactConflicts.map(c => `  [${c.file1} -> ${c.file2}] "${c.key}": "${c.val1}" vs "${c.val2}"`).join('\n');
        }
        if (conflictResult.normConflicts.length > 0) {
            errDetails += `\n- 发现 ${conflictResult.normConflicts.length} 个标准化冲突:\n` +
                conflictResult.normConflicts.map(c => `  [${c.file1} -> ${c.file2}] 标准化键 "${c.normKey}": "${c.val1}" vs "${c.val2}"`).join('\n');
        }
        throw new Error(`[词典冲突阻断] 词典存在未解决的冲突配置:${errDetails}`);
    }

    // 合并 exactMap
    const exactMap = {};
    for (const dict of loadedDictFiles) {
        for (const [k, v] of Object.entries(dict.data)) {
            const normK = normalizeText(k);
            if (normK) {
                exactMap[normK] = v;
            }
        }
    }

    // 处理品牌词（Antigravity）的三态行为
    const brandMode = BRAND_TITLE_ALIASES[String(options.brandTitleMode || 'english').toLowerCase()] || 'english';
    const brandKey = normalizeText('Antigravity');
    if (brandMode === 'english') {
        delete exactMap[brandKey];
    } else if (brandMode === 'hidden') {
        exactMap[brandKey] = ''; // 三态之 empty string
    } else if (brandMode === 'translated') {
        if (!exactMap[brandKey]) {
            exactMap[brandKey] = '反重力智能编程';
        }
    }

    // 读取 templates.json
    let templates = { templates: [] };
    const templatesRel = manifest.templatesFile || 'dicts/templates.json';
    const templatesPath = path.isAbsolute(templatesRel) ? templatesRel : path.join(baseDir, templatesRel);
    if (fs.existsSync(templatesPath)) {
        templates = readAndValidateJson(templatesPath);
    }

    // 读取 allowlist.json
    let allowlist = { models: [], slashCommands: [], preservedTerms: [] };
    const allowlistRel = manifest.allowlistFile || 'dicts/allowlist.json';
    const allowlistPath = path.isAbsolute(allowlistRel) ? allowlistRel : path.join(baseDir, allowlistRel);
    if (fs.existsSync(allowlistPath)) {
        allowlist = readAndValidateJson(allowlistPath);
    }

    // 生成按字符长度降序排序的长词条列表
    const longEntries = Object.entries(exactMap).sort((a, b) => b[0].length - a[0].length);

    return {
        manifest,
        exactMap,
        longEntries,
        templates,
        allowlist,
        loadedDictFiles
    };
}

module.exports = {
    normalizeText,
    readAndValidateJson,
    detectDictionaryConflicts,
    loadDeclarativeDictionaries,
    BRAND_TITLE_ALIASES
};
