#!/usr/bin/env node
/**
 * tenant-rehearsal：在测试 fork 上演练 app-validate / app-release。
 *
 * 这是**调试工具**，不是正式构建脚本。正式入口仍在 scripts/ + .github/workflows/。
 *
 * 安全边界：
 *   - 拒绝基库 clever-vpn/clever-vpn-app；
 *   - 只接受它的 fork；
 *   - 默认 dry-run；
 *   - 正式 release 必须显式 --allow-release。
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';

const BASE_REPO = 'clever-vpn/clever-vpn-app';
const DEFAULT_BUNDLE = 'com.clevervpn.rehearsal';
const HELP = `
用法：
  node tools/tenant-rehearsal/rehearse-tenant.mjs --repo <owner/fork> [options]

必填：
  --repo <owner/repo>       测试 fork（必须是 ${BASE_REPO} 的 fork）

常用：
  --mode studio|simple      默认 studio（模拟 Studio 的 orphan + build commit）
  --platform apple|windows|android|all   默认 apple
  --tag v0.0.1              默认 v0.0.1
  --dry-run                 默认 true；只构建，不建 tag/Release
  --release                 正式 release（等价 --dry-run=false，需 --allow-release）
  --allow-release           允许正式 tag/Release
  --bundle-base <domain>    默认 ${DEFAULT_BUNDLE}
  --crm-base <https://...>  可选；测试 CRM base
  --crm-id <uuid>           可选；测试 CRM 实例 id
  --keep                    保留临时 clone
  --cleanup                 成功后删除 rehearsal 分支
  --prepare-only            只创建分支/commit，不 dispatch workflow
  --timeout-min <n>         单个 workflow 等待上限，默认 45
  --help

环境变量：
  REHEARSAL_REPO / REHEARSAL_BUNDLE_BASE / REHEARSAL_CRM_BASE / REHEARSAL_CRM_ID

前置条件：
  - gh 已登录到测试 fork 所属账号；
  - 测试 fork 已配置 Apple Variables/Secrets（见 README）；
  - 测试 App ID/profile 与 bundle base 对应。
`;

function fail(msg) {
  console.error(`\n✗ ${msg}\n`);
  process.exit(1);
}
function log(msg) {
  console.log(`  ${msg}`);
}
function capture(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...opts,
  }).trim();
}
function parseArgs(argv) {
  const out = {
    mode: 'studio',
    platform: 'apple',
    tag: 'v0.0.1',
    dryRun: true,
    allowRelease: false,
    keep: false,
    cleanup: false,
    prepareOnly: false,
    timeoutMin: 45,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) fail(`${a} 缺少值`);
      return argv[++i];
    };
    if (a === '--help' || a === '-h') {
      console.log(HELP);
      process.exit(0);
    } else if (a === '--repo') out.repo = next();
    else if (a === '--mode') out.mode = next();
    else if (a === '--platform') out.platform = next();
    else if (a === '--tag') out.tag = next();
    else if (a === '--bundle-base') out.bundleBase = next();
    else if (a === '--crm-base') out.crmBase = next();
    else if (a === '--crm-id') out.crmId = next();
    else if (a === '--timeout-min') out.timeoutMin = Number(next());
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--no-dry-run') out.dryRun = false;
    else if (a === '--release') out.dryRun = false;
    else if (a === '--allow-release') out.allowRelease = true;
    else if (a === '--keep') out.keep = true;
    else if (a === '--prepare-only') out.prepareOnly = true;
    else if (a === '--cleanup') out.cleanup = true;
    else fail(`未知参数 ${a}（--help 查看用法）`);
  }
  out.repo = out.repo || process.env.REHEARSAL_REPO;
  out.bundleBase = out.bundleBase || process.env.REHEARSAL_BUNDLE_BASE || DEFAULT_BUNDLE;
  out.crmBase = out.crmBase || process.env.REHEARSAL_CRM_BASE || '';
  out.crmId = out.crmId || process.env.REHEARSAL_CRM_ID || '';
  return out;
}

function validateArgs(a) {
  if (!a.repo || !/^[^/]+\/[^/]+$/.test(a.repo)) fail('必须提供 --repo <owner/repo>');
  if (a.repo.toLowerCase() === BASE_REPO.toLowerCase()) fail(`拒绝在基库 ${BASE_REPO} 上运行；请用测试 fork`);
  if (!['studio', 'simple'].includes(a.mode)) fail('--mode 只能是 studio 或 simple');
  if (!['apple', 'windows', 'android', 'all'].includes(a.platform)) fail('--platform 不合法');
  if (!/^v\d+\.\d+\.\d+$/.test(a.tag)) fail('--tag 必须是 vX.Y.Z');
  if (!a.dryRun && !a.allowRelease) fail('正式 release 必须显式加 --allow-release');
  if (!Number.isInteger(a.timeoutMin) || a.timeoutMin <= 0) fail('--timeout-min 必须是正整数');
  if (!/^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*)+$/i.test(a.bundleBase)) fail('--bundle-base 必须是反向域名格式');
}

function assertTargetFork(repo) {
  const raw = capture('gh', ['api', `repos/${repo}`, '--jq', '{isFork:.fork,parent:.parent.full_name,nameWithOwner:.full_name}']);
  const info = JSON.parse(raw);
  if (!info.isFork || info.parent !== BASE_REPO) {
    fail(`${repo} 不是 ${BASE_REPO} 的 fork（isFork=${info.isFork}, parent=${info.parent}）`);
  }
  log(`目标 fork：${info.nameWithOwner}`);
}

function git(clone, args, env = {}) {
  return capture('git', ['-C', clone, ...args], { env: { ...process.env, ...env } });
}
function gitCommitTree(clone, tree, parents, message) {
  const args = ['-C', clone, 'commit-tree', tree];
  for (const p of parents) args.push('-p', p);
  return capture('git', [...args, '-m', message], {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'tenant-rehearsal',
      GIT_AUTHOR_EMAIL: 'tenant-rehearsal@localhost',
      GIT_COMMITTER_NAME: 'tenant-rehearsal',
      GIT_COMMITTER_EMAIL: 'tenant-rehearsal@localhost',
    },
  });
}
function writeTree(clone, baseSha, files) {
  const indexPath = join(mkdtempSync(join(tmpdir(), 'rehearsal-index-')), 'index');
  const env = { GIT_INDEX_FILE: indexPath };
  try {
    if (baseSha) git(clone, ['read-tree', baseSha], env);
    else git(clone, ['read-tree', '--empty'], env);

    if (baseSha) {
      const old = git(clone, ['ls-tree', '-r', '--name-only', baseSha, 'app/']).split('\n').filter(Boolean);
      for (const p of old) git(clone, ['update-index', '--force-remove', p], env);
    }

    for (const [rel, abs] of files) {
      const sha = git(clone, ['hash-object', '-w', abs]);
      git(clone, ['update-index', '--add', '--cacheinfo', `100644,${sha},${rel}`], env);
    }
    return git(clone, ['write-tree'], env);
  } finally {
    rmSync(indexPath, { recursive: true, force: true });
  }
}
function walkFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.isFile()) out.push(p);
    }
  };
  walk(root);
  return out;
}
function makeLock(a, baseSha) {
  const b = a.bundleBase;
  return {
    template: { version: 'main', sha: baseSha },
    studio: `rehearsal-${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}`,
    bundle_id: {
      android: b,
      ios: b,
      macos: b,
      macos_ex: `${b}.ex`,
      windows: b,
    },
    crm: { base: a.crmBase, id: a.crmId },
  };
}
function createSimpleBranch(clone, branch, baseSha, lock, tmp) {
  git(clone, ['checkout', '-B', branch, baseSha]);
  const lockPath = join(clone, 'app.lock.json');
  writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
  git(clone, ['add', 'app.lock.json']);
  git(clone, ['commit', '-m', 'rehearsal: inject test app.lock']);
  const sha = git(clone, ['rev-parse', 'HEAD']);
  git(clone, ['push', '--force', 'origin', branch]);
  return { buildSha: sha, designSha: null };
}
function createStudioBuild(clone, branch, baseSha, lock, tmp) {
  const design = join(tmp, 'design');
  rmSync(design, { recursive: true, force: true });
  mkdirSync(design, { recursive: true });
  cpSync(join(clone, 'app'), join(design, 'app'), { recursive: true });
  writeFileSync(join(design, 'app.lock.json'), JSON.stringify(lock, null, 2) + '\n');

  const designFiles = [
    ...walkFiles(join(design, 'app')).map((abs) => [relative(design, abs), abs]),
    ['app.lock.json', join(design, 'app.lock.json')],
  ];
  const designTree = writeTree(clone, null, designFiles);
  const designSha = gitCommitTree(clone, designTree, [], 'rehearsal: studio/app');

  const buildFiles = designFiles; // app/** + app.lock
  const buildTree = writeTree(clone, baseSha, buildFiles);
  const buildSha = gitCommitTree(clone, buildTree, [baseSha, designSha], 'rehearsal: studio/build');
  git(clone, ['update-ref', 'refs/heads/studio/app', designSha]);
  git(clone, ['update-ref', `refs/heads/${branch}`, buildSha]);
  git(clone, ['push', '--force', 'origin', 'refs/heads/studio/app', `refs/heads/${branch}`]);
  return { buildSha, designSha };
}

function dispatch(workflow, repo, ref, inputs) {
  const args = ['workflow', 'run', workflow, '--repo', repo, '--ref', ref];
  for (const [k, v] of Object.entries(inputs)) args.push('-f', `${k}=${v}`);
  capture('gh', args);
}
function findRun(repo, workflow, branch, sha) {
  const raw = capture('gh', [
    'run', 'list', '--repo', repo, '--workflow', workflow, '--branch', branch,
    '--limit', '30', '--json', 'databaseId,headSha,status,conclusion',
  ]);
  return JSON.parse(raw).find((r) => r.headSha === sha) || null;
}
function waitRun(repo, workflow, branch, sha, timeoutMin) {
  const deadline = Date.now() + timeoutMin * 60_000;
  let run = null;
  while (Date.now() < deadline) {
    if (!run) {
      try { run = findRun(repo, workflow, branch, sha); } catch { /* 忽略瞬时 API 错误 */ }
    }
    if (run) {
      const raw = capture('gh', ['run', 'view', String(run.databaseId), '--repo', repo, '--json', 'status,conclusion']);
      const cur = JSON.parse(raw);
      if (cur.status === 'completed') {
        if (cur.conclusion !== 'success') {
          console.error(`\n✗ ${workflow} 失败：${cur.conclusion}（run ${run.databaseId}）`);
          try { console.error(capture('gh', ['run', 'view', String(run.databaseId), '--repo', repo, '--log-failed'])); } catch {}
          process.exit(1);
        }
        return run.databaseId;
      }
      log(`${workflow}: ${cur.status}（run ${run.databaseId}）`);
    } else {
      log(`${workflow}: 等待 run 出现…`);
    }
    execFileSync('sleep', ['15']);
  }
  fail(`${workflow} 超时（${timeoutMin} 分钟）`);
}

function tagCommit(repo, tag) {
  try {
    const ref = JSON.parse(capture('gh', ['api', `repos/${repo}/git/ref/tags/${tag}`]));
    if (ref.object?.type === 'tag') {
      const obj = JSON.parse(capture('gh', ['api', `repos/${repo}/git/tags/${ref.object.sha}`]));
      return obj.object?.sha || null;
    }
    return ref.object?.sha || null;
  } catch {
    return null;
  }
}
function releaseAssets(repo, tag) {
  try {
    const raw = capture('gh', ['release', 'view', tag, '--repo', repo, '--json', 'assets']);
    return JSON.parse(raw).assets.map((x) => x.name);
  } catch {
    return [];
  }
}
function checkSecrets(repo) {
  try {
    const secrets = capture('gh', ['secret', 'list', '--repo', repo]).split('\n').map((l) => l.split('\t')[0]).filter(Boolean);
    const vars = capture('gh', ['variable', 'list', '--repo', repo]).split('\n').map((l) => l.split('\t')[0]).filter(Boolean);
    const needSecrets = ['APPLE_CERT_P12_BASE64', 'APPLE_CERT_PASSWORD', 'APPLE_PROFILE_APP_BASE64', 'APPLE_PROFILE_SYSEXT_BASE64', 'APPLE_ASC_KEY_P8_BASE64'];
    const needVars = ['APPLE_TEAM_ID', 'APPLE_ASC_KEY_ID', 'APPLE_ASC_ISSUER_ID'];
    const miss = [...needSecrets.filter((x) => !secrets.includes(x)), ...needVars.filter((x) => !vars.includes(x))];
    if (miss.length) log(`警告：测试 fork 缺少 ${miss.join(', ')}；Apple 构建可能失败`);
  } catch {
    log('警告：无法读取测试 fork 的 Secrets/Variables（权限或 gh 账号问题）');
  }
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  validateArgs(a);
  console.log('\n== tenant rehearsal ==');
  log(`repo=${a.repo}`);
  log(`mode=${a.mode} platform=${a.platform} tag=${a.tag} dry_run=${a.dryRun}`);
  log(`bundle=${a.bundleBase} crm=${a.crmBase || '(empty)'}`);

  assertTargetFork(a.repo);
  checkSecrets(a.repo);

  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  const branch = `studio/build/rehearsal-${stamp}`;
  const tmp = mkdtempSync(join(tmpdir(), 'tenant-rehearsal-'));
  let clone;
  try {
    clone = join(tmp, 'repo');
    log('clone 测试 fork…');
    capture('gh', ['repo', 'clone', a.repo, clone, '--', '--depth=1']);
    git(clone, ['fetch', '--depth=1', 'origin', a.baseBranch || 'main']);
    git(clone, ['checkout', '--detach', `origin/${a.baseBranch || 'main'}`]);
    const baseSha = git(clone, ['rev-parse', 'HEAD']);
    log(`base=${baseSha}`);

    const lock = makeLock(a, baseSha);
    writeFileSync(join(tmp, 'app.lock.json'), JSON.stringify(lock, null, 2) + '\n');
    const created = a.mode === 'studio'
      ? createStudioBuild(clone, branch, baseSha, lock, tmp)
      : createSimpleBranch(clone, branch, baseSha, lock, tmp);
    log(`branch=${branch} build=${created.buildSha}${created.designSha ? ` design=${created.designSha}` : ''}`);
    if (a.prepareOnly) {
      log('prepare-only：已创建分支，未 dispatch workflow');
      console.log('\n✓ prepare-only 完成\n');
      return;
    }

    log('dispatch app-validate…');
    dispatch('app-validate.yml', a.repo, branch, { base: a.baseBranch || 'main' });
    const validateId = waitRun(a.repo, 'app-validate.yml', branch, created.buildSha, a.timeoutMin);
    log(`app-validate ok #${validateId}`);

    log(`dispatch app-release dry_run=${a.dryRun}…`);
    dispatch('app-release.yml', a.repo, branch, {
      platform: a.platform,
      tag: a.tag,
      dry_run: String(a.dryRun),
    });
    const releaseId = waitRun(a.repo, 'app-release.yml', branch, created.buildSha, a.timeoutMin);
    log(`app-release ok #${releaseId}`);

    const artDir = join(tmp, 'artifacts');
    mkdirSync(artDir, { recursive: true });
    capture('gh', ['run', 'download', String(releaseId), '--repo', a.repo, '-D', artDir]);
    log(`artifacts=${artDir}`);

    if (a.dryRun) {
      const tagSha = tagCommit(a.repo, a.tag);
      const assets = releaseAssets(a.repo, a.tag);
      if (tagSha) fail(`dry-run 不应创建 tag ${a.tag}，但已存在（${tagSha}）`);
      if (assets.length) fail(`dry-run 不应创建 Release，但已有 assets：${assets.join(', ')}`);
      log('dry-run 校验：无 tag / 无 Release');
    } else {
      const tagSha = tagCommit(a.repo, a.tag);
      if (tagSha !== created.buildSha) fail(`tag ${a.tag} 指向 ${tagSha || '(none)'}，不是 build ${created.buildSha}`);
      const assets = releaseAssets(a.repo, a.tag);
      if (!assets.length) fail(`Release ${a.tag} 没有 assets`);
      log(`tag ${a.tag} -> ${tagSha}`);
      log(`assets: ${assets.join(', ')}`);
    }

    const manifest = join(artDir, 'web-dist', 'manifest.json');
    if (existsSync(manifest)) {
      const m = JSON.parse(readFileSync(manifest, 'utf8'));
      log(`manifest: version=${m.version} bundle.macos_ex=${m.bundle_id?.macos_ex} crm=${m.crm?.base || '(empty)'}`);
    }

    if (a.cleanup) {
      try { git(clone, ['push', 'origin', '--delete', branch]); log(`deleted branch ${branch}`); } catch {}
      if (a.mode === 'studio') {
        try { git(clone, ['push', 'origin', '--delete', 'studio/app']); log('deleted branch studio/app'); } catch {}
      }
    }
    console.log('\n✓ rehearsal 完成\n');
  } finally {
    if (!a.keep) rmSync(tmp, { recursive: true, force: true });
    else log(`保留临时目录：${tmp}`);
  }
}

main().catch((e) => fail(e?.stack || String(e)));
