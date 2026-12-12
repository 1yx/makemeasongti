// 候选目录的定位（app/lib/candidate-dir.mjs，OpenSpec folded-stroke-median-sampling design D12）：候选几个工作区共用一份——
// 链接式工作区（git worktree）用自己那份 data/ 时指向主工作区的 data/auto；另指了数据目录时随数据目录；CANDIDATE_DIR 优先；主工作区自己就是 <数据目录>/auto。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {candidateDirFor} from '../lib/candidate-dir.mjs';
import {createContext} from '../server/context.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

// 假仓库：主工作区 <tmp>/repo（.git 是目录），链接式工作区 <tmp>/wt（.git 是文件，指向主仓库的 .git/worktrees/wt）
function fakeRepo({mainAuto = true, gitdir = null} = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'canddir-'));
  const main = path.join(repo, 'main'), wt = path.join(repo, 'wt');
  for (const d of ['main/.git/worktrees/wt', 'main/data', 'wt/data']) fs.mkdirSync(path.join(repo, d), {recursive: true});
  if (mainAuto) { fs.mkdirSync(path.join(main, 'data', 'auto')); fs.writeFileSync(path.join(main, 'data', 'auto', '4e24.json'), '{}'); }
  fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${gitdir ?? path.join(main, '.git', 'worktrees', 'wt')}\n`);
  return {main, wt, cleanup: () => fs.rmSync(repo, {recursive: true, force: true})};
}

test('主工作区（.git 是目录）：候选就在自己的 data/auto；链接式工作区：指向主工作区的 data/auto', () => {
  const {main, wt, cleanup} = fakeRepo();
  try {
    assert.equal(candidateDirFor(main, path.join(main, 'data')), path.join(main, 'data', 'auto'));
    assert.equal(candidateDirFor(wt, path.join(wt, 'data')), path.join(main, 'data', 'auto'));
    // 相对路径的 gitdir、带尾斜杠的数据目录都认
    fs.writeFileSync(path.join(wt, '.git'), 'gitdir: ../main/.git/worktrees/wt\n');
    assert.equal(candidateDirFor(wt, path.join(wt, 'data') + path.sep), path.join(main, 'data', 'auto'));
    // 主工作区没有 data/auto 时不硬指，回到自己的
    fs.rmSync(path.join(main, 'data', 'auto'), {recursive: true});
    assert.equal(candidateDirFor(wt, path.join(wt, 'data')), path.join(wt, 'data', 'auto'));
  } finally { cleanup(); }
});

test('另指了数据目录时候选随数据目录；CANDIDATE_DIR 优先；.git 文件读不出 gitdir 时随数据目录', () => {
  const {main, wt, cleanup} = fakeRepo({gitdir: 'not-a-gitdir-line'});
  try {
    assert.equal(candidateDirFor(wt, '/tmp/别的数据目录'), path.join('/tmp/别的数据目录', 'auto'));
    assert.equal(candidateDirFor(main, path.join(main, 'data'), {CANDIDATE_DIR: '相对/候选'}), path.resolve('相对/候选'));
    assert.equal(candidateDirFor(wt, path.join(wt, 'data')), path.join(wt, 'data', 'auto'));
  } finally { cleanup(); }
});

test('createContext：候选文件走候选目录，别的记录仍走数据目录；仓库自己跑时与 candidateDirFor 一致', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'canddir-ctx-'));
  try {
    const ctx = createContext(root, dir);
    assert.equal(ctx.candidateDir, path.join(dir, 'auto'));
    assert.equal(ctx.files('两', 'auto'), path.join(dir, 'auto', '4e24.json'));
    assert.equal(ctx.files('两', 'reviews'), path.join(dir, 'reviews', '4e24.json'));
    const own = createContext(root, path.join(root, 'data'));
    assert.equal(own.candidateDir, candidateDirFor(root, path.join(root, 'data')));
    assert.equal(own.files('两', 'reviews'), path.join(root, 'data', 'reviews', '4e24.json'));
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});
