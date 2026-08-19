const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

function resolveNpmCli() {
    const candidates = [
        process.env.npm_execpath,
        path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
    ].filter(Boolean);

    return candidates.find(candidate => fs.existsSync(candidate)) || null;
}

function runNpm(args, options = {}) {
    const npmCli = resolveNpmCli();
    if (npmCli) {
        return spawnSync(process.execPath, [npmCli, ...args], {
            ...options,
            shell: false
        });
    }

    const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    return spawnSync(npmCommand, args, {
        ...options,
        shell: process.platform === 'win32'
    });
}

module.exports = {
    resolveNpmCli,
    runNpm
};
