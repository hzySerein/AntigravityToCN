const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { runNpm } = require('../scripts/npm_command');

const projectRoot = path.join(__dirname, '..');

test('root package declares MIT license and contains LICENSE file', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf-8'));
    const lock = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package-lock.json'), 'utf-8'));

    assert.equal(pkg.license, 'MIT');
    assert.equal(lock.packages[''].license, 'MIT');
    assert.equal(fs.existsSync(path.join(projectRoot, 'LICENSE')), true);
});

test('all user-facing entrypoints bootstrap locked dependencies', () => {
    const bootstrapPath = path.join(projectRoot, 'scripts', 'bootstrap_dependencies.js');
    assert.equal(fs.existsSync(bootstrapPath), true);

    for (const filename of ['install.bat', 'restore.bat', 'install.command', 'restore.command']) {
        const content = fs.readFileSync(path.join(projectRoot, filename), 'utf-8');
        assert.match(content, /bootstrap_dependencies\.js/, `${filename} 未接入依赖引导`);
    }
});

test('npm release archive contains the pinned ASAR runtime dependency', () => {
    const result = runNpm(['pack', '--dry-run', '--json'], {
        cwd: projectRoot,
        encoding: 'utf-8',
        shell: false
    });

    assert.equal(result.status, 0, result.stderr || result.stdout);
    const metadata = JSON.parse(result.stdout)[0];
    const files = metadata.files.map(item => item.path);

    assert.ok(metadata.bundled.includes('@electron/asar'));
    assert.ok(files.includes('node_modules/@electron/asar/package.json'));
    assert.ok(files.includes('scripts/bootstrap_dependencies.js'));
});

test('release checksum is generated outside README instead of being hard-coded', () => {
    const readme = fs.readFileSync(path.join(projectRoot, 'README.md'), 'utf-8');
    const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf-8'));

    assert.equal(pkg.scripts['release:pack'], 'node scripts/build_release.js');
    assert.match(readme, /SHA256SUMS\.txt/);
    assert.doesNotMatch(readme, /SHA-256\s*哈希[^\n]*[a-f0-9]{64}/i);
});
