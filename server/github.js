import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';

const exec = promisify(execFile);
const options = { cwd: tmpdir(), timeout: 20000, maxBuffer: 4 * 1024 * 1024 };
const gh = async (...args) => JSON.parse((await exec('gh', args, options)).stdout);

export function repoSlug(remote) {
  const match = /^(?:https:\/\/github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w.-]+\/[\w.-]+?)\/?$/i.exec(remote.trim());
  return match?.[1].replace(/\.git$/, '') || '';
}

export function matchingPulls(pulls, repo) {
  return pulls.filter(p => p.headRepository?.nameWithOwner?.toLowerCase() === repo.toLowerCase())
    .sort((a,b) => Number(b.state === 'OPEN') - Number(a.state === 'OPEN') || b.updatedAt.localeCompare(a.updatedAt))
    .map(p => ({ number: p.number, title: p.title, url: p.url, status:
      p.state === 'MERGED' ? '병합됨' : p.state === 'CLOSED' ? '닫힘' : p.isDraft ? '초안' :
      ({ APPROVED: '승인됨', CHANGES_REQUESTED: '수정 요청', REVIEW_REQUIRED: '리뷰 필요' })[p.reviewDecision] ||
      (p.reviewRequests?.length ? '리뷰 요청됨' : '열림') }));
}

async function resolveRepo(cwd) {
  for (const remote of ['origin','upstream']) {
    try {
      const url = (await exec('/usr/bin/git', ['-C', cwd, 'remote', 'get-url', remote], options)).stdout;
      const repo = repoSlug(url);
      if (repo) return repo;
    } catch { /* A checkout may have only an upstream remote. */ }
  }
  return '';
}

export async function githubSnapshot(agents) {
  const folders = new Map(), branches = new Map();
  const inbox = gh('search','prs','--archived=false','--state=open','--review-requested=@me','--sort=updated','--limit=1000','--json','number,title,url,repository')
    .then(items => ({ items: items.map(p => ({ ...p, repository: p.repository.nameWithOwner })) }), () => ({ error: true }));
  async function forAgent(a) {
    if (!a.cwd || !a.branch) return { missing: true };
    if (!folders.has(a.cwd)) folders.set(a.cwd, resolveRepo(a.cwd));
    const repo = await folders.get(a.cwd);
    if (!repo) return { missing: true };
    const key = JSON.stringify([repo, a.branch]);
    if (!branches.has(key)) branches.set(key, (async () => {
      const { archived, parent } = await gh('api','repos/' + repo,'--jq',
        '{archived, parent: (if .parent.archived == false then .parent.full_name else null end)}');
      if (archived) return { branch: a.branch, cwd: a.cwd, items: [] };
      const targets = [...new Set([repo, parent].filter(Boolean))];
      const groups = await Promise.all(targets.map(base => gh('pr','list','--repo',base,'--head',a.branch,'--state','all','--limit','100',
        '--json','number,title,url,state,isDraft,reviewDecision,reviewRequests,headRepository,updatedAt')));
      return { branch: a.branch, cwd: a.cwd, items: matchingPulls(groups.flat(), repo) };
    })().catch(() => ({ error: true })));
    return branches.get(key);
  }
  const links = await Promise.all(agents.filter(a => !a.parentId).map(async a => [a.id, await forAgent(a)]));
  return { inbox: await inbox, links: Object.fromEntries(links) };
}
