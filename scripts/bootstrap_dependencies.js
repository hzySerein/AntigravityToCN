#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { runNpm } = require('./npm_command');

const projectRoot = path.join(__dirname, '..');
const lockFile = path.join(projectRoot, 'package-lock.json');

function hasRuntimeDependency() {
    try {
        require.resolve('@electron/asar', { paths: [projectRoot] });
        return true;
    } catch (error) {
        return false;
    }
}

if (hasRuntimeDependency()) {
    console.log('[依赖] 已检测到固定版本 @electron/asar，跳过安装。');
    process.exit(0);
}

if (!fs.existsSync(lockFile)) {
    console.error('[依赖错误] 未找到 @electron/asar，也没有 package-lock.json。');
    console.error('请重新下载完整发行包，或从完整源码仓库运行。');
    process.exit(1);
}

console.log('[依赖] 首次从源码运行，正在依据 package-lock.json 安装固定依赖...');
console.log('[依赖] 此步骤需要访问 npm；安装完成后，汉化与还原过程均在本地执行。');

const installResult = runNpm(
    ['ci', '--omit=dev', '--no-audit', '--no-fund'],
    {
        cwd: projectRoot,
        stdio: 'inherit',
        shell: false
    }
);

if (installResult.error || installResult.status !== 0 || !hasRuntimeDependency()) {
    const reason = installResult.error ? installResult.error.message : `npm ci 退出码 ${installResult.status}`;
    console.error(`[依赖错误] 固定依赖安装失败：${reason}`);
    process.exit(1);
}

console.log('[依赖] 固定依赖安装完成。');
