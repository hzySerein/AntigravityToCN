#!/usr/bin/env node

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runNpm } = require('./npm_command');

const projectRoot = path.join(__dirname, '..');
const releaseDir = path.join(projectRoot, 'release');
const packageJson = require(path.join(projectRoot, 'package.json'));

function sha256File(filePath) {
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function parsePackMetadata(stdout) {
    const parsed = JSON.parse(stdout);
    if (!Array.isArray(parsed) || parsed.length !== 1 || !parsed[0].filename) {
        throw new Error('npm pack 未返回预期的单一发行包元数据');
    }
    return parsed[0];
}

function buildRelease() {
    const bundled = packageJson.bundleDependencies || packageJson.bundledDependencies || [];
    if (!bundled.includes('@electron/asar')) {
        throw new Error('package.json 未将 @electron/asar 声明为内置发行依赖');
    }

    try {
        require.resolve('@electron/asar', { paths: [projectRoot] });
    } catch (error) {
        throw new Error('缺少 @electron/asar，请先执行 npm ci 再构建发行包');
    }

    fs.mkdirSync(releaseDir, { recursive: true });
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'antigravity_release_'));

    try {
        const packResult = runNpm(
            ['pack', '--json', '--pack-destination', tempDir],
            {
                cwd: projectRoot,
                encoding: 'utf-8',
                shell: false
            }
        );

        if (packResult.error || packResult.status !== 0) {
            const reason = packResult.error
                ? packResult.error.message
                : (packResult.stderr || packResult.stdout || `退出码 ${packResult.status}`).trim();
            throw new Error(`npm pack 失败：${reason}`);
        }

        const metadata = parsePackMetadata(packResult.stdout.trim());
        if (!Array.isArray(metadata.bundled) || !metadata.bundled.includes('@electron/asar')) {
            throw new Error('发行包未实际内置 @electron/asar，拒绝生成离线包');
        }

        const tempPackage = path.join(tempDir, metadata.filename);
        const outputPackage = path.join(releaseDir, metadata.filename);
        fs.copyFileSync(tempPackage, outputPackage);

        const hash = sha256File(outputPackage);
        const checksumFile = path.join(releaseDir, 'SHA256SUMS.txt');
        fs.writeFileSync(checksumFile, `${hash}  ${metadata.filename}\n`, 'utf-8');

        console.log(`[发行] 离线包: ${outputPackage}`);
        console.log(`[发行] SHA-256: ${hash}`);
        console.log(`[发行] 校验文件: ${checksumFile}`);
        console.log(`[发行] 内置依赖数量: ${metadata.bundled.length}`);
    } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
}

if (require.main === module) {
    try {
        buildRelease();
    } catch (error) {
        console.error(`[发行错误] ${error.message}`);
        process.exit(1);
    }
}

module.exports = {
    buildRelease,
    parsePackMetadata,
    sha256File
};
