// 候选目录（data/auto）的定位：候选是流水线的工作状态、不入库（除少数钉住的样例），几个工作区共用一份
// （OpenSpec folded-stroke-median-sampling design D12）。显式的 CANDIDATE_DIR 优先；用的不是本工作区自己的 data/ 时随数据目录（DATA_DIR、测试的临时目录）；
// 链接式工作区（git worktree：.git 是个文件，指向主仓库的 .git/worktrees/<名>）用自己那份 data/ 时，主工作区有 data/auto 就用主工作区那一份；
// 其余情况就是 <数据目录>/auto。
import fs from 'node:fs';
import path from 'node:path';

export function candidateDirFor(root, dir, env = process.env) {
  if (env.CANDIDATE_DIR) return path.resolve(env.CANDIDATE_DIR);
  if (path.resolve(dir) !== path.resolve(root, 'data')) return path.join(dir, 'auto');
  const dotGit = path.join(root, '.git');
  if (!fs.existsSync(dotGit) || !fs.statSync(dotGit).isFile()) return path.join(dir, 'auto');
  const m = /^gitdir: (.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'));
  if (!m) return path.join(dir, 'auto');
  const gitdir = path.isAbsolute(m[1].trim()) ? m[1].trim() : path.resolve(root, m[1].trim());
  const shared = path.join(path.dirname(path.dirname(path.dirname(gitdir))), 'data', 'auto');
  return fs.existsSync(shared) ? shared : path.join(dir, 'auto');
}
