const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

let asar = null;
try {
    asar = require('@electron/asar');
} catch (e) {
    // 依赖将在 package.json 中管理
}

/**
 * 计算文件的 SHA-256 哈希值
 * @param {string} filePath
 * @returns {string|null}
 */
function computeFileSha256(filePath) {
    if (!filePath || !fs.existsSync(filePath)) return null;
    try {
        const hash = crypto.createHash('sha256');
        const fileBuffer = fs.readFileSync(filePath);
        hash.update(fileBuffer);
        return hash.digest('hex');
    } catch (e) {
        return null;
    }
}

/**
 * 使用 mkdtempSync 在系统临时目录创建安全隔离的工作区
 * @param {string} [prefix]
 * @returns {string} 绝对路径
 */
function createTempWorkspace(prefix = 'antigravity_tx_') {
    const baseDir = os.tmpdir();
    return fs.mkdtempSync(path.join(baseDir, prefix));
}

/**
 * 安全清理临时工作区
 * @param {string} tempDir
 */
function cleanupTempWorkspace(tempDir) {
    if (tempDir && fs.existsSync(tempDir)) {
        try {
            fs.rmSync(tempDir, { recursive: true, force: true });
        } catch (e) {}
    }
}

/**
 * 解包 ASAR 文件到目标目录（优先本地纯 JS API，100% 离线支持）
 * @param {string} asarPath
 * @param {string} destDir
 * @returns {boolean}
 */
function extractAsar(asarPath, destDir) {
    if (!fs.existsSync(asarPath)) {
        throw new Error(`ASAR 文件不存在: ${asarPath}`);
    }
    if (!fs.existsSync(destDir)) {
        fs.mkdirSync(destDir, { recursive: true });
    }

    if (asar && typeof asar.extractAll === 'function') {
        if (typeof asar.uncache === 'function') asar.uncache(asarPath);
        if (typeof asar.uncacheAll === 'function') asar.uncacheAll();
        asar.extractAll(asarPath, destDir);
        return true;
    }

    // 备用方案：调用本地 node_modules/.bin CLI（禁止联网动态下载）
    const localAsarBin = path.join(__dirname, '..', '..', 'node_modules', '.bin', process.platform === 'win32' ? 'asar.cmd' : 'asar');
    if (fs.existsSync(localAsarBin)) {
        const res = spawnSync(localAsarBin, ['extract', asarPath, destDir], { shell: false, encoding: 'utf-8' });
        if (res.status === 0) return true;
        throw new Error(`本地 asar 解包失败: ${res.stderr || res.stdout}`);
    }

    throw new Error('未检测到 @electron/asar 依赖。为保证离线与确定性安装，请先执行 npm install 安装固定版本依赖。');
}

/**
 * 将目录打包为 ASAR 文件（优先本地纯 JS API，100% 离线支持）
 * @param {string} srcDir
 * @param {string} targetAsarPath
 * @returns {Promise<boolean>}
 */
async function packAsar(srcDir, targetAsarPath) {
    if (!fs.existsSync(srcDir)) {
        throw new Error(`待打包目录不存在: ${srcDir}`);
    }

    // 保证目标目录存在
    const targetDir = path.dirname(targetAsarPath);
    if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
    }

    if (asar && typeof asar.createPackage === 'function') {
        if (typeof asar.uncache === 'function') asar.uncache(targetAsarPath);
        if (typeof asar.uncacheAll === 'function') asar.uncacheAll();
        await asar.createPackage(srcDir, targetAsarPath);
        return true;
    }

    const localAsarBin = path.join(__dirname, '..', '..', 'node_modules', '.bin', process.platform === 'win32' ? 'asar.cmd' : 'asar');
    if (fs.existsSync(localAsarBin)) {
        const res = spawnSync(localAsarBin, ['pack', srcDir, targetAsarPath], { shell: false, encoding: 'utf-8' });
        if (res.status === 0) return true;
        throw new Error(`本地 asar 打包失败: ${res.stderr || res.stdout}`);
    }

    throw new Error('未检测到 @electron/asar 依赖。为保证离线与确定性安装，请先执行 npm install 安装固定版本依赖。');
}

/**
 * macOS 本地 ad-hoc 深度重签名
 * @param {string} anyPath
 * @returns {{ success: boolean, message?: string }}
 */
function resignAppOnMac(anyPath) {
    if (process.platform !== 'darwin') return { success: true };

    let targetApp = "";
    let current = path.resolve(anyPath);
    for (let i = 0; i < 10; i++) {
        if (current.endsWith(".app")) {
            targetApp = current;
            break;
        }
        const parent = path.dirname(current);
        if (parent === current) break;
        current = parent;
    }

    if (targetApp && fs.existsSync(targetApp)) {
        console.log(`[签名] macOS 平台：正在进行本地 ad-hoc 深度重签名: ${targetApp} ...`);
        const signRes = spawnSync('codesign', ['--force', '--deep', '--sign', '-', targetApp], {
            shell: false,
            encoding: 'utf-8'
        });
        if (signRes.status === 0) {
            console.log(`[签名] 重签名成功！`);
            return { success: true };
        } else {
            console.warn(`[警告] 重新签名失败: ${signRes.stderr || signRes.stdout}`);
            return { success: false, message: signRes.stderr || signRes.stdout };
        }
    }
    return { success: true };
}

module.exports = {
    computeFileSha256,
    createTempWorkspace,
    cleanupTempWorkspace,
    extractAsar,
    packAsar,
    resignAppOnMac
};
