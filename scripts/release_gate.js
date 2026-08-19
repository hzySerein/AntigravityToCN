#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const {
    loadDeclarativeDictionaries,
    detectDictionaryConflicts,
    readAndValidateJson
} = require('../src/installer/dictionary');

const {
    getRegisteredPatches
} = require('../src/installer/patch_registry');

console.log(`\n` + `=`.repeat(80));
console.log(`         Antigravity 2.0 汉化包发布质量门禁 (Release Quality Gate)`);
console.log(`=`.repeat(80) + `\n`);

const checks = [];

function recordCheck(name, pass, detail = '') {
    checks.push({ name, pass, detail });
    const mark = pass ? `[√ 通过]` : `[× 失败]`;
    console.log(`  ${mark} ${name}${detail ? ` (${detail})` : ''}`);
    if (!pass) {
        console.error(`       ↳ 错误详情: ${detail}`);
    }
}

// -------------------------------------------------------------
// Gate 1: Git 版本控制与干净工作区基线检查
// -------------------------------------------------------------
console.log(`[Gate 1: 版本控制与工作树基线]`);
try {
    const gitRes = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], {
        cwd: path.join(__dirname, '..'),
        encoding: 'utf-8',
        shell: false
    });
    if (gitRes.status === 0 && gitRes.stdout.trim() === 'true') {
        const branchRes = spawnSync('git', ['branch', '--show-current'], {
            cwd: path.join(__dirname, '..'),
            encoding: 'utf-8',
            shell: false
        });
        const branch = branchRes.stdout ? branchRes.stdout.trim() : 'HEAD';
        recordCheck('Git 版本控制状态', true, `分支: ${branch}`);

        // 检查工作树是否干净 (Working Tree Cleanliness)
        const statusRes = spawnSync('git', ['status', '--porcelain'], {
            cwd: path.join(__dirname, '..'),
            encoding: 'utf-8',
            shell: false
        });
        const statusOut = statusRes.stdout ? statusRes.stdout.trim() : '';
        const isClean = statusOut.length === 0;
        recordCheck(
            '工作区干净检查 (Clean Working Tree)',
            isClean,
            isClean ? '工作区完全干净，无未提交修改' : `存在未暂存/未提交的文件 (${statusOut.split('\n').length} 项)`
        );

        // 检查 git diff --check 格式与冲突
        const diffCheck = spawnSync('git', ['diff', '--check'], {
            cwd: path.join(__dirname, '..'),
            encoding: 'utf-8',
            shell: false
        });
        recordCheck('Git 冲突与空白检查 (git diff --check)', diffCheck.status === 0, diffCheck.status === 0 ? '无冲突与空白异常' : diffCheck.stdout.trim());
    } else {
        recordCheck('Git 版本控制状态', false, '未检测到有效的 Git 仓库');
    }
} catch (e) {
    recordCheck('Git 版本控制状态', false, e.message);
}

// 检查许可证、依赖锁定与可复现发行配置
const pkgLockPath = path.join(__dirname, '..', 'package-lock.json');
const pkgPath = path.join(__dirname, '..', 'package.json');
const hasLock = fs.existsSync(pkgLockPath) && fs.existsSync(pkgPath);
recordCheck('package-lock 锁文件', hasLock, hasLock ? '锁文件存在' : '缺少 package.json 或 package-lock.json');

if (hasLock) {
    try {
        const pkg = readAndValidateJson(pkgPath, 'package.json');
        const lock = readAndValidateJson(pkgLockPath, 'package-lock.json');
        const asarVersion = pkg.dependencies && pkg.dependencies['@electron/asar'];
        const lockedAsarVersion = lock.packages
            && lock.packages['node_modules/@electron/asar']
            && lock.packages['node_modules/@electron/asar'].version;
        const exactVersion = /^\d+\.\d+\.\d+$/.test(asarVersion || '') && asarVersion === lockedAsarVersion;
        recordCheck(
            '@electron/asar 精确锁定',
            exactVersion,
            exactVersion ? `版本: ${asarVersion}` : `声明版本: ${asarVersion || '缺失'}, 锁定版本: ${lockedAsarVersion || '缺失'}`
        );

        const bundleDependencies = pkg.bundleDependencies || pkg.bundledDependencies || [];
        const bundlesAsar = Array.isArray(bundleDependencies) && bundleDependencies.includes('@electron/asar');
        recordCheck(
            '离线发行包内置依赖配置',
            bundlesAsar,
            bundlesAsar ? '已内置 @electron/asar' : 'bundleDependencies 未包含 @electron/asar'
        );

        const licenseFiles = ['LICENSE', 'LICENSE.md', 'LICENSE.txt']
            .filter(name => fs.existsSync(path.join(__dirname, '..', name)));
        const hasLicense = pkg.license === 'MIT' && licenseFiles.length > 0;
        recordCheck(
            '许可证声明',
            hasLicense,
            hasLicense ? `MIT License (已声明并包含 ${licenseFiles.join(', ')})` : `package license: ${pkg.license || '缺失'}, LICENSE 文件: ${licenseFiles.join(', ') || '无'}`
        );
    } catch (e) {
        recordCheck('包元数据与依赖策略', false, e.message);
    }
}

const bootstrapPath = path.join(__dirname, 'bootstrap_dependencies.js');
const entrypointPaths = ['install.bat', 'restore.bat', 'install.command', 'restore.command']
    .map(name => path.join(__dirname, '..', name));
const bootstrapWired = fs.existsSync(bootstrapPath)
    && entrypointPaths.every(filePath => fs.existsSync(filePath)
        && fs.readFileSync(filePath, 'utf-8').includes('bootstrap_dependencies.js'));
recordCheck(
    '源码首次运行依赖引导',
    bootstrapWired,
    bootstrapWired ? '四个安装/还原入口均已接入' : '存在未接入依赖引导的入口脚本'
);

const releaseBuilderPath = path.join(__dirname, 'build_release.js');
const readmePath = path.join(__dirname, '..', 'README.md');
const readmeText = fs.existsSync(readmePath) ? fs.readFileSync(readmePath, 'utf-8') : '';
const hasChecksumWorkflow = fs.existsSync(releaseBuilderPath)
    && readmeText.includes('SHA256SUMS.txt')
    && !/SHA-256\s*哈希[^\n]*[a-f0-9]{64}/i.test(readmeText);
recordCheck(
    '发行包动态校验和流程',
    hasChecksumWorkflow,
    hasChecksumWorkflow ? '构建时生成 SHA256SUMS.txt，README 无写死哈希' : '缺少构建脚本、校验文件说明或仍存在写死哈希'
);

// -------------------------------------------------------------
// Gate 2: 声明式词典与语法冲突严格检测
// -------------------------------------------------------------
console.log(`\n[Gate 2: 声明式词典完整性与冲突检测]`);
try {
    const dictRes = loadDeclarativeDictionaries({
        baseDir: path.join(__dirname, '..'),
        brandTitleMode: 'english',
        strictConflictCheck: true
    });

    const manifest = dictRes.manifest;
    recordCheck('清单配置加载与版本', !!manifest, `版本: ${manifest.version}, 文件数: ${manifest.loadingOrder.length}`);

    const conflictRes = detectDictionaryConflicts(dictRes.loadedDictFiles);
    recordCheck('精确词条冲突检测 (Exact Conflicts)', conflictRes.exactConflicts.length === 0, `冲突数: ${conflictRes.exactConflicts.length}`);
    recordCheck('标准化词条冲突检测 (Normalized Conflicts)', conflictRes.normConflicts.length === 0, `冲突数: ${conflictRes.normConflicts.length}`);

    const exactCount = Object.keys(dictRes.exactMap).length;
    recordCheck('静态词典词条总容量', exactCount > 1000, `总计: ${exactCount} 条`);
} catch (e) {
    recordCheck('词典加载与冲突检测', false, e.message);
}

// -------------------------------------------------------------
// Gate 3: 原生补丁注册表规范与语义版本
// -------------------------------------------------------------
console.log(`\n[Gate 3: 原生补丁注册表规范与版本匹配]`);
try {
    const patches = getRegisteredPatches();
    recordCheck('已注册原生补丁适配器数量', patches.length >= 8, `总计: ${patches.length} 个`);

    const hasWildcard = patches.some(p => p.supportedVersions.includes('*'));
    recordCheck('版本范围规范 (禁止 "*" 通配)', !hasWildcard, hasWildcard ? '检测到非法通配符 "*"' : '全部适配器定义明确版本范围');

    const requiredPatches = patches.filter(p => p.required);
    const optionalPatches = patches.filter(p => !p.required);
    recordCheck('必需补丁适配器', requiredPatches.length >= 2, `数量: ${requiredPatches.length}`);
    recordCheck('可选补丁适配器', optionalPatches.length >= 6, `数量: ${optionalPatches.length}`);
} catch (e) {
    recordCheck('原生补丁注册表规范', false, e.message);
}

// -------------------------------------------------------------
// Gate 4: 多层自动化测试套件执行 (全量单测与集成测试)
// -------------------------------------------------------------
console.log(`\n[Gate 4: 自动化测试套件全量执行]`);
const testRun = spawnSync(process.execPath, ['--test', 'tests/*.test.js'], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf-8',
    shell: false
});

const testOutput = (testRun.stdout || '') + (testRun.stderr || '');
const passMatch = testOutput.match(/ℹ pass (\d+)/);
const failMatch = testOutput.match(/ℹ fail (\d+)/);
const passedCount = passMatch ? parseInt(passMatch[1], 10) : 0;
const failedCount = failMatch ? parseInt(failMatch[1], 10) : (testRun.status !== 0 ? 1 : 0);

recordCheck('全量自动化测试套件', testRun.status === 0 && failedCount === 0, `通过: ${passedCount}, 失败: ${failedCount}`);

// -------------------------------------------------------------
// Gate 5: 发布就绪综合判定 (Release Readiness Verdict)
// -------------------------------------------------------------
console.log(`\n` + `=`.repeat(80));
console.log(`                      发布门禁综合评估结果 (Verdict)`);
console.log(`=`.repeat(80));

const allPassed = checks.every(c => c.pass);
const totalChecks = checks.length;
const passedChecks = checks.filter(c => c.pass).length;

console.log(`\n  总检查项 : ${totalChecks}`);
console.log(`  通过数量 : ${passedChecks}`);
console.log(`  失败数量 : ${totalChecks - passedChecks}`);
console.log(`  门禁状态 : ${allPassed ? '【√ READY FOR RELEASE / 允许发布】' : '【× BLOCKED / 存在阻断性问题】'}\n`);

if (!allPassed) {
    console.error(`发布门禁未通过，请根据上方失败项排查并修复！`);
    process.exit(1);
} else {
    console.log(`恭喜！本项目已通过全部 ${totalChecks} 项质量门禁与 ${passedCount} 项自动化测试，符合发布上线标准。`);
    process.exit(0);
}
