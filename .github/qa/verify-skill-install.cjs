'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const candidate = process.env.CANDIDATE_SHA;
const manifestPin = '981c4ddab6d80ca76c5602b8308ccb977199cfd93bb7d1e5134fa9b353fcce7b';
const buildPin = '88c978c9cda75b82d5d1710d084b47ee8bb632261ed23c4ac68f5344f7bc8012';
const root = process.cwd();
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function run(command, args, cwd, status = 0) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: 30000, shell: false });
  if (result.error) throw result.error;
  assert.equal(result.status, status, command + ' ' + args.join(' ') + '\n' + result.stderr);
  return result.stdout + result.stderr;
}

function inventory(dir, subdir = '') {
  return fs.readdirSync(path.join(dir, subdir), { withFileTypes: true }).flatMap(entry => {
    if (subdir === '' && entry.name === '.git') return [];
    const relative = subdir ? subdir + '/' + entry.name : entry.name;
    if (entry.isDirectory()) return inventory(dir, relative);
    assert(entry.isFile(), 'Unexpected file type: ' + relative);
    return [relative];
  });
}

assert.match(candidate, /^[0-9a-f]{40}$/);
assert.equal(run('git', ['rev-parse', 'HEAD^'], root).trim(), candidate,
  'QA commit must be a direct child of the frozen candidate');
assert.equal(process.platform, process.env.EXPECTED_PLATFORM);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'society-skill-qa-'));

try {
  for (const mode of ['true', 'false', 'input']) {
    const dest = path.join(temp, mode);
    run('git', ['clone', '--quiet', '--no-checkout', '--local', root, dest], temp);
    run('git', ['config', '--local', 'core.autocrlf', mode], dest);
    run('git', ['checkout', '--quiet', '--detach', candidate], dest);
    assert.equal(run('git', ['rev-parse', 'HEAD'], dest).trim(), candidate);
    assert.equal(run('git', ['config', '--local', '--get', 'core.autocrlf'], dest).trim(), mode);
    assert.equal(run('git', ['status', '--porcelain'], dest).trim(), '');

    const manifest = fs.readFileSync(path.join(dest, 'SHA256SUMS'));
    assert.equal(sha256(manifest), manifestPin);
    const records = manifest.toString('utf8').trimEnd().split('\n').map(line => {
      const match = /^([0-9a-f]{64})  ([a-zA-Z0-9_./-]+)$/.exec(line);
      assert(match && !match[2].startsWith('/') && !match[2].split('/').includes('..'));
      return { hash: match[1], file: match[2] };
    });
    assert.equal(records.length, 26);
    assert.equal(new Set(records.map(record => record.file)).size, 26);
    assert.deepEqual(inventory(dest).sort(), ['SHA256SUMS', ...records.map(record => record.file)].sort());
    for (const record of records) {
      assert.equal(sha256(fs.readFileSync(path.join(dest, record.file))), record.hash, record.file);
    }
    assert.equal(sha256(fs.readFileSync(path.join(dest, 'assets/build-manifest.json'))), buildPin);
    const packageJson = require(path.join(dest, 'package.json'));
    assert.equal(packageJson.version, '1.2.1');
    assert(!packageJson.dependencies && !packageJson.scripts.install &&
      !packageJson.scripts.preinstall && !packageJson.scripts.postinstall);
    assert.deepEqual(Object.keys(require(path.join(dest, 'package-lock.json')).packages), ['']);
    assert.match(fs.readFileSync(path.join(dest, 'SKILL.md'), 'utf8'), /^name: agent-society\r?$/m);

    const cli = path.join(dest, 'scripts/society.cjs');
    assert.match(run(process.execPath, [cli, '--help'], temp), /Agent Society Skill 1\.2\.1/);
    assert.match(run(process.execPath, [cli, 'read', '--action', 'unknown'], temp, 1), /Unsupported public read action/);
    assert.match(run(process.execPath, [cli, 'execute'], temp, 1), /Unsupported command/);
    assert.match(run(process.execPath, [cli, 'run'], temp, 1), /Interactive human terminal required/);

    const build = require(path.join(dest, 'scripts/build.cjs'));
    const release = build.load();
    assert.equal(release.manifest.abiSha256, '19561e7ea6fa1efd8b764a08536ead30e1282305ab8b4ca691406bdadb08b728');
    assert.equal(release.interface.deploy.inputs.length, 5);
    const policy = build.policy(require(path.join(dest, 'policy.json')));
    assert.equal(policy.chainId, 56);
    assert.equal(policy.address.toLowerCase(), '0xaaaa0d9d0299f68e5c9b064b50b406ddc573ee39');
    const parse = require(cli).parse;
    for (const [command, flags] of [
      ['read', ['--action', 'passport', '--from', policy.address, '--blocks', '1000']],
      ['prepare', ['--intent', 'public-intent.json']],
      ['preview', ['--intent', 'public-intent.json', '--wallet-cli-entry', 'trusted-official-cli.js']],
      ['run', ['--intent', 'public-intent.json', '--wallet-cli-entry', 'trusted-official-cli.js']],
      ['verify-receipt', ['--plan', 'public-plan.json', '--tx', policy.creationTxHash]],
    ]) {
      assert.equal(parse([command, '--policy', 'policy.json', ...flags]).command, command);
    }
    assert.throws(() => parse(['run', '--yes', 'true']), /Unknown/);

    const message = process.platform + ' ' + process.version + ' autocrlf=' + mode +
      ' 27/27 file bytes, build integrity and CLI compatibility passed at ' + candidate;
    console.log(message);
    console.log('::notice::' + message);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '- ' + message + '\n');
  }
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}

