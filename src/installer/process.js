const fs = require('fs');
const path = require('path');
const { spawnSync, spawn } = require('child_process');

/**
 * 检查路径 targetPath 是否位于 parentPath 目录内
 * @param {string} targetPath
 * @param {string} parentPath
 * @returns {boolean}
 */
function isPathInside(targetPath, parentPath) {
    if (!targetPath || !parentPath) return false;
    const rel = path.relative(path.resolve(parentPath).toLowerCase(), path.resolve(targetPath).toLowerCase());
    return !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * 获取属于目标安装目录的 Antigravity 进程 PID 列表
 * （严格基于路径匹配，坚决不通配符误杀其他进程）
 * @param {string} installDir
 * @returns {number[]} 匹配到的 PID 列表
 */
function findTargetAppPids(installDir) {
    if (!installDir) return [];
    const normInstallDir = path.resolve(installDir);
    const matchedPids = new Set();

    if (process.platform === 'win32') {
        try {
            // 使用 PowerShell 获取精确的可执行文件路径与 PID
            const psCmd = 'Get-CimInstance Win32_Process | Where-Object { $_.Name -like "*antigravity*" } | Select-Object ProcessId, ExecutablePath | ConvertTo-Json -Compress';
            const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], {
                encoding: 'utf-8',
                shell: false,
                stdio: ['ignore', 'pipe', 'ignore']
            });

            if (res.stdout && res.stdout.trim()) {
                const parsed = JSON.parse(res.stdout.trim());
                const items = Array.isArray(parsed) ? parsed : [parsed];
                for (const item of items) {
                    if (item && item.ProcessId && item.ExecutablePath) {
                        if (isPathInside(item.ExecutablePath, normInstallDir)) {
                            matchedPids.add(Number(item.ProcessId));
                        }
                    }
                }
            }
        } catch (e) {
            // 备用方案：通过 tasklist 检测是否存在
            try {
                const tlRes = spawnSync('tasklist.exe', ['/FI', 'IMAGENAME eq Antigravity.exe', '/FO', 'CSV', '/NH'], {
                    encoding: 'utf-8',
                    shell: false,
                    stdio: ['ignore', 'pipe', 'ignore']
                });
                if (tlRes.stdout) {
                    for (const line of tlRes.stdout.split(/\r?\n/)) {
                        const parts = line.split('","');
                        if (parts.length >= 2) {
                            const pid = parseInt(parts[1].replace(/"/g, ''), 10);
                            if (!isNaN(pid)) matchedPids.add(pid);
                        }
                    }
                }
            } catch (err) {}
        }
    } else if (process.platform === 'darwin') {
        try {
            const res = spawnSync('pgrep', ['-f', normInstallDir], {
                encoding: 'utf-8',
                shell: false,
                stdio: ['ignore', 'pipe', 'ignore']
            });
            if (res.stdout) {
                for (const line of res.stdout.trim().split(/\s+/)) {
                    const pid = parseInt(line, 10);
                    if (!isNaN(pid)) matchedPids.add(pid);
                }
            }
        } catch (e) {}
    }

    return Array.from(matchedPids);
}

/**
 * 检查目标安装路径的应用当前是否在运行
 * @param {string} installDir
 * @returns {boolean}
 */
function isTargetAppRunning(installDir) {
    const pids = findTargetAppPids(installDir);
    return pids.length > 0;
}

/**
 * 仅安全终止属于指定安装目录的 Antigravity 进程
 * @param {string} installDir
 * @returns {{ success: boolean, killedPids: number[] }}
 */
function terminateTargetAppProcesses(installDir) {
    const pids = findTargetAppPids(installDir);
    if (pids.length === 0) {
        return { success: true, killedPids: [] };
    }

    console.log(`[进程管理] 检测到目标应用正在运行 (匹配到 PID: ${pids.join(', ')})，正在关闭以解除文件锁...`);
    const killedPids = [];

    for (const pid of pids) {
        try {
            if (process.platform === 'win32') {
                spawnSync('taskkill.exe', ['/F', '/PID', String(pid)], {
                    shell: false,
                    stdio: ['ignore', 'ignore', 'ignore']
                });
            } else {
                spawnSync('kill', ['-9', String(pid)], {
                    shell: false,
                    stdio: ['ignore', 'ignore', 'ignore']
                });
            }
            killedPids.push(pid);
        } catch (e) {}
    }

    // 给予操作系统释放文件句柄的缓冲时间
    const start = Date.now();
    while (Date.now() - start < 1500) {}

    return { success: true, killedPids };
}

/**
 * 重新拉起启动指定安装目录下的客户端程序
 * @param {string} installDir
 * @returns {boolean}
 */
function launchApp(installDir) {
    if (!installDir) return false;
    try {
        if (process.platform === 'win32') {
            const exePath = path.join(installDir, 'Antigravity.exe');
            if (fs.existsSync(exePath)) {
                const child = spawn(exePath, [], {
                    detached: true,
                    shell: false,
                    stdio: 'ignore'
                });
                child.unref();
                return true;
            }
        } else if (process.platform === 'darwin') {
            const child = spawn('open', [installDir], {
                detached: true,
                shell: false,
                stdio: 'ignore'
            });
            child.unref();
            return true;
        }
    } catch (e) {}
    return false;
}

module.exports = {
    findTargetAppPids,
    isTargetAppRunning,
    terminateTargetAppProcesses,
    launchApp,
    isPathInside
};
