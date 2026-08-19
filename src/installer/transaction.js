const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const vm = require('vm');
const {
    computeFileSha256,
    createTempWorkspace,
    cleanupTempWorkspace,
    extractAsar,
    packAsar,
    resignAppOnMac
} = require('./asar');
const { ensureBackup } = require('./backup');
const { applyAllPatches, rollbackAllPatches } = require('./patch_registry');

/**
 * 校验 JavaScript 文件语法的合法性
 * @param {string} filePath
 * @param {string} relativeName
 */
function verifyJsSyntax(filePath, relativeName) {
    if (!fs.existsSync(filePath)) return;
    const code = fs.readFileSync(filePath, 'utf-8');
    try {
        new vm.Script(code, { filename: relativeName });
    } catch (e) {
        throw new Error(`注入后代码语法校验失败 [${relativeName}]: ${e.message}`);
    }
}

/**
 * 执行完整的事务化安装流程
 * @param {object} options
 * @param {string} options.resourcesDir
 * @param {string} options.brandTitleMode
 * @param {Function} options.generateJs
 * @param {Function} options.inspectExtractedDirectory
 * @param {Function} options.cleanJsContent
 * @param {Function} options.cleanMenuJsContent
 * @param {Function} options.cleanTrayJsContent
 * @param {object} [options.testHooks]
 * @returns {Promise<{ success: boolean, originalSha256: string, newSha256: string, backupAction: string }>}
 */
async function runInstallTransaction(options) {
    const {
        resourcesDir,
        brandTitleMode = 'english',
        generateJs,
        inspectExtractedDirectory,
        cleanJsContent,
        cleanMenuJsContent,
        cleanTrayJsContent,
        testHooks = {}
    } = options;

    const asarPath = path.join(resourcesDir, 'app.asar');
    if (!fs.existsSync(asarPath)) {
        throw new Error(`未在资源目录中找到 app.asar: ${resourcesDir}`);
    }

    const originalSha256 = computeFileSha256(asarPath);
    let tempDir = null;
    let tempAsarPath = null;
    let rollbackOldPath = null;
    let swapTmpPath = null;

    try {
        // Stage 1: 创建隔离工作区
        tempDir = createTempWorkspace('antigravity_tx_');

        // Stage 2: 解包 ASAR 到临时工作区
        if (testHooks.failAtStage === 'extract') {
            throw new Error('测试钩子：模拟解包阶段异常');
        }
        console.log(`[1/5 事务解包] 正在将 app.asar 安全提取到临时工作区...`);
        extractAsar(asarPath, tempDir);

        // Stage 3: 兼容性预检与备份保护
        const inspection = inspectExtractedDirectory(tempDir);
        if (!inspection.requiredPassed) {
            const reasons = inspection.unsupportedReasons.join('; ');
            throw new Error(`版本兼容性校验失败（不支持）: ${reasons}`);
        }

        const backupResult = ensureBackup(resourcesDir, {
            version: inspection.version,
            sha256: originalSha256,
            isPartiallyLocalized: inspection.isPartiallyLocalized
        });

        // Stage 4: 代码注入与修改
        if (testHooks.failAtStage === 'patch') {
            throw new Error('测试钩子：模拟补丁注入阶段异常');
        }
        console.log(`[2/5 补丁注入] 正在向组件注入汉化逻辑...`);

        const patchSummary = applyAllPatches(tempDir, {
            brandTitleMode,
            generateJs
        });

        if (!patchSummary.requiredPassed) {
            const errs = patchSummary.errors.join('; ');
            throw new Error(`必需补丁注入失败: ${errs}`);
        }

        if (patchSummary.isPartiallyLocalized) {
            console.log(`[补丁提示] 部分可选补丁未命中或缺失，本次安装将以 [部分汉化 (Partial Localization)] 模式完成。`);
        }

        // Stage 5: 语法完整性前置校验 (Syntax Verification)
        if (testHooks.failAtStage === 'syntax_check') {
            throw new Error('测试钩子：模拟语法校验阶段异常');
        }
        console.log(`[3/5 语法校验] 正在校验修改后 JS 代码的语法完整性...`);
        for (const pr of patchSummary.patchResults) {
            if (pr.exists && pr.applied) {
                const targetFile = path.join(tempDir, pr.file);
                verifyJsSyntax(targetFile, pr.file);
            }
        }

        // Stage 6: 打包到临时 ASAR (Temp Packaging)
        if (testHooks.failAtStage === 'pack') {
            throw new Error('测试钩子：模拟 ASAR 打包阶段异常');
        }
        tempAsarPath = path.join(os.tmpdir(), `antigravity_pkg_${Date.now()}_${crypto.randomUUID()}.asar`);
        console.log(`[4/5 预打包] 正在将工作区打包为临时 ASAR 包...`);
        await packAsar(tempDir, tempAsarPath);

        if (!fs.existsSync(tempAsarPath) || fs.statSync(tempAsarPath).size < 100) {
            throw new Error(`打包生成的临时 ASAR 包无效或为空: ${tempAsarPath}`);
        }

        // Stage 7: 原子替换与安全回滚保障 (Atomic Replacement & Rollback)
        if (testHooks.failAtStage === 'atomic_swap') {
            throw new Error('测试钩子：模拟原子替换阶段异常');
        }
        console.log(`[5/5 原子替换] 正在安全替换目标 app.asar 文件...`);
        swapTmpPath = path.join(resourcesDir, `app.asar.tx_tmp_${Date.now()}`);
        rollbackOldPath = path.join(resourcesDir, `app.asar.tx_old_${Date.now()}`);

        // 将临时 ASAR 复制到目标磁盘卷的同级临时文件（确保同卷 rename 为真正原子操作）
        fs.copyFileSync(tempAsarPath, swapTmpPath);

        // 原子重命名轮转
        fs.renameSync(asarPath, rollbackOldPath);
        try {
            fs.renameSync(swapTmpPath, asarPath);
            swapTmpPath = null;
        } catch (renameErr) {
            // 发生异常立即回滚
            if (fs.existsSync(rollbackOldPath) && !fs.existsSync(asarPath)) {
                fs.renameSync(rollbackOldPath, asarPath);
            }
            throw renameErr;
        }

        // 替换成功，安全清理暂存原文件
        if (rollbackOldPath && fs.existsSync(rollbackOldPath)) {
            try { fs.unlinkSync(rollbackOldPath); } catch (e) {}
            rollbackOldPath = null;
        }

        // Stage 8: macOS 本地签名
        resignAppOnMac(resourcesDir);

        const newSha256 = computeFileSha256(asarPath);
        console.log(`[√] 事务提交成功！新包 SHA-256: ${newSha256 ? newSha256.slice(0, 12) : 'N/A'}...`);

        return {
            success: true,
            originalSha256,
            newSha256,
            backupAction: backupResult.action
        };

    } catch (err) {
        console.error(`\n[事务回滚] 部署过程中发生错误，正在执行自动回滚保障...`);
        console.error(`[回滚原因] ${err.message}`);

        // 执行故障恢复
        try {
            if (rollbackOldPath && fs.existsSync(rollbackOldPath)) {
                if (fs.existsSync(asarPath)) {
                    try { fs.unlinkSync(asarPath); } catch (e) {}
                }
                fs.renameSync(rollbackOldPath, asarPath);
                console.log(`[回滚完成] 已将原始 app.asar 完整恢复。`);
            }
        } catch (rbErr) {
            console.error(`[回滚严重警告] 恢复原始文件失败: ${rbErr.message}`);
        }

        if (swapTmpPath && fs.existsSync(swapTmpPath)) {
            try { fs.unlinkSync(swapTmpPath); } catch (e) {}
        }

        throw err;
    } finally {
        cleanupTempWorkspace(tempDir);
        if (tempAsarPath && fs.existsSync(tempAsarPath)) {
            try { fs.unlinkSync(tempAsarPath); } catch (e) {}
        }
    }
}

module.exports = {
    runInstallTransaction,
    verifyJsSyntax
};
