const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

/**
 * 检查指定目录是否包含有效的 Antigravity 资源文件
 * @param {string} candidate
 * @returns {boolean}
 */
function hasAntigravityResources(candidate) {
    if (!candidate) return false;
    return fs.existsSync(path.join(candidate, "resources", "app.asar")) ||
        fs.existsSync(path.join(candidate, "app.asar")) ||
        fs.existsSync(path.join(candidate, "Contents", "Resources", "app.asar"));
}

/**
 * 解析客户端的实际 resources 目录路径
 * @param {string} installDir
 * @returns {string}
 */
function resolveResourcesDir(installDir) {
    if (!installDir) return "";
    let resourcesDir = "";
    if (fs.existsSync(path.join(installDir, "resources"))) {
        resourcesDir = path.join(installDir, "resources");
    } else if (fs.existsSync(path.join(installDir, "Contents", "Resources"))) {
        resourcesDir = path.join(installDir, "Contents", "Resources");
    } else if (installDir.replace(/\\/g, "/").replace(/\/$/, "").toLowerCase().endsWith("/resources")) {
        resourcesDir = installDir;
    } else {
        if (fs.existsSync(path.join(installDir, "app.asar"))) {
            resourcesDir = installDir;
        } else {
            resourcesDir = path.join(installDir, "resources");
        }
    }
    return path.resolve(resourcesDir);
}

/**
 * 自动或手动探测 Antigravity 安装目录
 * @param {string} [manualDir]
 * @returns {string} 绝对路径
 */
function detectInstallationDir(manualDir) {
    if (manualDir) {
        if (fs.existsSync(manualDir)) {
            let resolved = path.resolve(manualDir);
            if (fs.statSync(resolved).isFile() && resolved.endsWith('app.asar')) {
                resolved = path.dirname(resolved);
            }
            return resolved;
        } else {
            throw new Error(`手动指定的安装路径不存在: ${manualDir}`);
        }
    }

    const candidates = [];
    const seenCandidates = new Set();
    const addCandidate = (candidate) => {
        if (!candidate) return;
        const normalized = path.resolve(candidate);
        const key = normalized.toLowerCase();
        if (!seenCandidates.has(key)) {
            candidates.push(normalized);
            seenCandidates.add(key);
        }
    };

    if (process.platform === 'win32') {
        addCandidate(process.env.ANTIGRAVITY_INSTALL_DIR);
        addCandidate(process.env.ANTIGRAVITY_HOME);

        const registryRoots = [
            'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
            'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
            'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
        ];

        for (const root of registryRoots) {
            try {
                const res = spawnSync('reg.exe', ['query', root, '/s', '/f', 'Antigravity', '/d'], {
                    encoding: 'utf-8',
                    shell: false,
                    stdio: ['ignore', 'pipe', 'ignore']
                });
                if (res.stdout) {
                    for (const line of res.stdout.split(/\r?\n/)) {
                        const match = line.match(/^\s*(InstallLocation|DisplayIcon)\s+REG_\w+\s+(.+)$/i);
                        if (!match) continue;
                        let value = match[2].trim().replace(/^"|"$/g, '');
                        if (/Antigravity\.exe/i.test(value)) {
                            value = path.dirname(value);
                        }
                        addCandidate(value);
                    }
                }
            } catch (e) {
                // 忽略注册表查询失败
            }
        }

        const driveLetters = ['C', 'D', 'E', 'F'];
        for (const drive of driveLetters) {
            addCandidate(`${drive}:\\Programs\\Antigravity`);
            addCandidate(`${drive}:\\Antigravity`);
        }
        addCandidate("C:\\Program Files\\Antigravity");

        const localAppdata = process.env.LOCALAPPDATA;
        if (localAppdata) {
            addCandidate(path.join(localAppdata, 'Programs', 'antigravity'));
        }
    } else if (process.platform === 'darwin') {
        addCandidate("/Applications/Antigravity.app");
        addCandidate(path.join(process.env.HOME || '', 'Applications', 'Antigravity.app'));
    }

    for (const p of candidates) {
        if (fs.existsSync(p) && hasAntigravityResources(p)) {
            return path.resolve(p);
        }
    }

    throw new Error("未找到 Antigravity 默认安装目录，请使用 --install-dir 手动指定安装路径！");
}

module.exports = {
    detectInstallationDir,
    resolveResourcesDir,
    hasAntigravityResources
};
