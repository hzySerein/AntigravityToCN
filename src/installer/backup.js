const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const asar = require('@electron/asar');
const { computeFileSha256, createTempWorkspace, cleanupTempWorkspace, extractAsar } = require('./asar');

const BAK_FILE = 'app.asar.bak';
const META_FILE = 'app.asar.bak.meta.json';

/**
 * 读取备份元数据
 * @param {string} resourcesDir
 * @returns {object|null}
 */
function readBackupMetadata(resourcesDir) {
    const metaPath = path.join(resourcesDir, META_FILE);
    if (fs.existsSync(metaPath)) {
        try {
            return JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
        } catch (e) {}
    }
    return null;
}

/**
 * 写入备份元数据
 * @param {string} resourcesDir
 * @param {object} metadata
 */
function writeBackupMetadata(resourcesDir, metadata) {
    const metaPath = path.join(resourcesDir, META_FILE);
    fs.writeFileSync(metaPath, JSON.stringify(metadata, null, 2), 'utf-8');
}

/**
 * 多级容错检查与诊断备份文件
 * （支持历史遗留备份即使存在 .unpacked 路径不完整问题也能精准提取版本与签名）
 * @param {string} resourcesDir
 * @returns {object}
 */
function inspectBackupFile(resourcesDir) {
    const bakPath = path.join(resourcesDir, BAK_FILE);
    if (!fs.existsSync(bakPath)) {
        return {
            exists: false,
            path: bakPath,
            sha256: null,
            sizeBytes: 0,
            version: 'Unknown',
            productName: 'Antigravity',
            isContaminated: false,
            signatureHits: 0,
            source: 'none (未找到备份文件)',
            hasMetadata: false,
            metadata: null
        };
    }

    const stat = fs.statSync(bakPath);
    const sha256 = computeFileSha256(bakPath);
    const existingMeta = readBackupMetadata(resourcesDir);

    let version = existingMeta ? existingMeta.version : 'Unknown';
    let productName = existingMeta ? (existingMeta.productName || 'Antigravity') : 'Antigravity';
    let signatureHits = 0;

    // 1. 尝试使用 @electron/asar 直接单文件提取 package.json
    try {
        const pkgBuf = asar.extractFile(bakPath, 'package.json');
        if (pkgBuf) {
            const pkg = JSON.parse(pkgBuf.toString('utf-8'));
            if (pkg.version) version = pkg.version;
            if (pkg.name) productName = pkg.name;
        }
    } catch (e) {
        // 2. 降级：解包到临时目录尝试读取
        const tempDir = createTempWorkspace('inspect_bak_pkg_');
        try {
            extractAsar(bakPath, tempDir);
            const tempPkgPath = path.join(tempDir, 'package.json');
            if (fs.existsSync(tempPkgPath)) {
                const pkg = JSON.parse(fs.readFileSync(tempPkgPath, 'utf-8'));
                if (pkg.version) version = pkg.version;
                if (pkg.name) productName = pkg.name;
            }
        } catch (extractErr) {
            // 3. 终极容错：直接从 ASAR 二进制 Buffer 扫描 version 字段
            try {
                const headBuf = fs.readFileSync(bakPath, { flag: 'r' });
                const verMatch = headBuf.toString('utf-8', 0, Math.min(headBuf.length, 1024 * 1024)).match(/"version"\s*:\s*"([0-9]+\.[0-9]+\.[0-9]+[a-zA-Z0-9.-]*)"/);
                if (verMatch) {
                    version = verMatch[1];
                }
            } catch (bufErr) {}
        } finally {
            cleanupTempWorkspace(tempDir);
        }
    }

    // 4. 扫描补丁注入标记以判定是否被污染
    const targetCheckFiles = ['dist/preload.js', 'dist/menu.js', 'dist/tray.js'];
    for (const f of targetCheckFiles) {
        try {
            const buf = asar.extractFile(bakPath, f);
            if (buf) {
                const content = buf.toString('utf-8');
                if (content.includes('ANTIGRAVITY-CN-PATCH') ||
                    content.includes('/* --- ANTIGRAVITY CHINESE LOCALIZATION START --- */') ||
                    content.includes('Antigravity Native Menu Chinese Translation') ||
                    content.includes('/* --- TRAY TRANSLATION START --- */')) {
                    signatureHits++;
                }
            }
        } catch (e) {}
    }

    // 若 extractFile 未能命中，进一步做 Buffer 签名扫描
    if (signatureHits === 0) {
        try {
            const headBuf = fs.readFileSync(bakPath, { flag: 'r' });
            const sample = headBuf.toString('utf-8', 0, Math.min(headBuf.length, 2 * 1024 * 1024));
            if (sample.includes('ANTIGRAVITY-CN-PATCH') || sample.includes('ANTIGRAVITY CHINESE LOCALIZATION')) {
                signatureHits++;
            }
        } catch (e) {}
    }

    const isContaminated = signatureHits > 0;
    const source = existingMeta ? existingMeta.source : (isContaminated ? 'untracked_legacy_backup (contaminated)' : 'untracked_legacy_backup (clean_official)');

    return {
        exists: true,
        path: bakPath,
        sha256,
        sizeBytes: stat.size,
        version,
        productName,
        isContaminated,
        signatureHits,
        source,
        hasMetadata: !!existingMeta,
        metadata: existingMeta
    };
}

/**
 * 智能接管遗留备份或修复缺失的元数据
 * @param {string} resourcesDir
 * @param {object} [options]
 * @returns {{ success: boolean, metadata: object, inspection: object }}
 */
function adoptOrRepairBackupMetadata(resourcesDir, options = {}) {
    const inspection = inspectBackupFile(resourcesDir);
    if (!inspection.exists) {
        throw new Error(`未找到备份文件: ${path.join(resourcesDir, BAK_FILE)}，无法执行接管`);
    }

    console.log(`[备份接管] 正在诊断并接管遗留备份文件: ${BAK_FILE} ...`);
    console.log(`[备份接管] 备份 SHA-256 : ${inspection.sha256}`);
    console.log(`[备份接管] 探测客户端版本 : ${inspection.version}`);
    console.log(`[备份接管] 补丁污染检测 : ${inspection.isContaminated ? '● 已被污染 (包含汉化标记)' : '○ 纯净官方原版'}`);

    const metadata = {
        version: inspection.version || 'Unknown',
        productName: inspection.productName || 'Antigravity',
        sha256: inspection.sha256,
        createdAt: (inspection.metadata && inspection.metadata.createdAt) || new Date().toISOString(),
        adoptedAt: new Date().toISOString(),
        source: inspection.isContaminated ? 'adopted_legacy_backup (contaminated)' : 'adopted_legacy_backup (clean_official)',
        sizeBytes: inspection.sizeBytes,
        platform: process.platform,
        isContaminated: inspection.isContaminated,
        signatureHits: inspection.signatureHits
    };

    // 仅生成/修复元数据文件，绝不覆盖或修改备份文件本身
    writeBackupMetadata(resourcesDir, metadata);
    console.log(`[备份接管] 元数据已成功生成/修复: ${META_FILE}`);

    return {
        success: true,
        metadata,
        inspection
    };
}

/**
 * 确保安全备份存在，并自动处理官方升级防覆盖逻辑
 * @param {string} resourcesDir
 * @param {{ version: string, sha256: string, isPartiallyLocalized: boolean }} currentInspection
 * @returns {{ action: 'created'|'upgraded'|'kept', metadata: object }}
 */
function ensureBackup(resourcesDir, currentInspection) {
    const asarPath = path.join(resourcesDir, 'app.asar');
    const bakPath = path.join(resourcesDir, BAK_FILE);

    if (!fs.existsSync(asarPath)) {
        throw new Error(`主包不存在，无法创建备份: ${asarPath}`);
    }

    const asarStat = fs.statSync(asarPath);
    const existingMeta = readBackupMetadata(resourcesDir);

    // 1. 首次备份或无元数据时自动接管
    if (!fs.existsSync(bakPath)) {
        console.log(`[备份] 正在创建官方原始包备份与元数据: ${BAK_FILE} ...`);
        fs.copyFileSync(asarPath, bakPath);
        const meta = {
            version: currentInspection.version || 'Unknown',
            productName: currentInspection.productName || 'Antigravity',
            sha256: currentInspection.sha256 || computeFileSha256(asarPath),
            createdAt: new Date().toISOString(),
            source: currentInspection.isPartiallyLocalized ? 'contaminated_backup' : 'official_backup',
            sizeBytes: asarStat.size,
            platform: process.platform,
            isContaminated: !!currentInspection.isPartiallyLocalized,
            signatureHits: currentInspection.signatureHits || 0
        };
        writeBackupMetadata(resourcesDir, meta);
        console.log(`[备份] 备份成功！(版本: ${meta.version}, SHA-256: ${meta.sha256 ? meta.sha256.slice(0, 12) : 'N/A'}...)`);
        return { action: 'created', metadata: meta };
    }

    // 2. 如果存在 bak 但无元数据，先执行安全接管
    if (!existingMeta) {
        console.log(`[备份发现] 检测到未纳管的历史备份文件，正在执行自动诊断与元数据补全...`);
        const adoptRes = adoptOrRepairBackupMetadata(resourcesDir);
        return { action: 'kept', metadata: adoptRes.metadata };
    }

    // 3. 官方升级检测防覆盖 (Version Upgrade Guard)
    // 如果当前 app.asar 是未注入汉化的官方全新版本，且哈希与旧备份不一致，说明官方进行了版本更新
    if (!currentInspection.isPartiallyLocalized && currentInspection.sha256 && existingMeta.sha256 !== currentInspection.sha256) {
        console.log(`[备份升级] 检测到 Antigravity 官方客户端版本更新（旧备份版本: ${existingMeta.version}, 新官方版本: ${currentInspection.version}）`);
        console.log(`[备份升级] 正在安全轮转并更新官方原版备份...`);
        fs.copyFileSync(asarPath, bakPath);
        const updatedMeta = {
            version: currentInspection.version || 'Unknown',
            productName: currentInspection.productName || 'Antigravity',
            sha256: currentInspection.sha256,
            createdAt: new Date().toISOString(),
            previousBackupVersion: existingMeta.version,
            source: 'official_backup',
            sizeBytes: asarStat.size,
            platform: process.platform,
            isContaminated: false,
            signatureHits: 0
        };
        writeBackupMetadata(resourcesDir, updatedMeta);
        console.log(`[备份升级] 备份已无损同步为最新官方版本！`);
        return { action: 'upgraded', metadata: updatedMeta };
    }

    // 4. 保留现有纯净备份
    return { action: 'kept', metadata: existingMeta };
}

/**
 * 还原官方原版备份（同卷临时文件原子校验替换，默认保留备份）
 * @param {string} resourcesDir
 * @param {{ deleteBackup?: boolean }} [options]
 * @returns {{ success: boolean, metadata: object|null }}
 */
function restoreBackup(resourcesDir, options = {}) {
    const asarPath = path.join(resourcesDir, 'app.asar');
    const bakPath = path.join(resourcesDir, BAK_FILE);
    const metaPath = path.join(resourcesDir, META_FILE);

    if (!fs.existsSync(bakPath)) {
        console.log(`[!] 未找到备份文件 ${BAK_FILE}，可能尚未安装过汉化或备份被删除。`);
        return { success: false, metadata: null, error: '未找到备份文件' };
    }

    const inspection = inspectBackupFile(resourcesDir);
    console.log(`[还原] 正在准备从备份还原官方原版文件 (版本: ${inspection.version}, SHA-256: ${inspection.sha256 ? inspection.sha256.slice(0, 12) : 'N/A'})...`);
    if (inspection.isContaminated) {
        console.log(`[!] 警告: 当前备份包含汉化注入标记 (${inspection.signatureHits} 项)，还原后可能仍为汉化状态。`);
    }

    // 1. 在同卷目录下创建临时恢复文件
    const tmpRestorePath = path.join(resourcesDir, `app.asar.restore_tmp_${crypto.randomUUID()}`);
    try {
        fs.copyFileSync(bakPath, tmpRestorePath);

        // 2. 校验临时恢复文件哈希与原始备份一致
        const tmpSha256 = computeFileSha256(tmpRestorePath);
        if (tmpSha256 !== inspection.sha256) {
            throw new Error(`恢复临时包哈希 (${tmpSha256}) 与备份哈希 (${inspection.sha256}) 不匹配，已阻断替换！`);
        }

        // 3. 原子替换主 app.asar
        try {
            fs.renameSync(tmpRestorePath, asarPath);
        } catch (renameErr) {
            // Windows 跨进程占用降级处理
            fs.copyFileSync(tmpRestorePath, asarPath);
            try { fs.unlinkSync(tmpRestorePath); } catch (e) {}
        }
    } catch (e) {
        try { if (fs.existsSync(tmpRestorePath)) fs.unlinkSync(tmpRestorePath); } catch (cleanErr) {}
        console.error(`[还原失败] ${e.message}`);
        throw e;
    }

    // 4. 默认保留备份，只有显式传入 deleteBackup: true 时才删除
    if (options.deleteBackup) {
        try { fs.unlinkSync(bakPath); } catch (e) {}
        try { if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath); } catch (e) {}
        console.log(`[还原] 备份文件已按指令彻底清理。`);
    } else {
        console.log(`[还原] 官方备份文件 ${BAK_FILE} 已保留。`);
    }

    console.log(`[√] 官方 app.asar 已成功恢复！`);
    return { success: true, metadata: inspection.metadata || inspection };
}

module.exports = {
    BAK_FILE,
    META_FILE,
    readBackupMetadata,
    writeBackupMetadata,
    inspectBackupFile,
    adoptOrRepairBackupMetadata,
    ensureBackup,
    restoreBackup
};
