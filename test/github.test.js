import test from 'node:test';
import assert from 'node:assert/strict';
import { repoSlug, matchingPulls } from '../server/github.js';

test('GitHub checkout remotes normalize without accepting lookalike hosts', () => {
  for (const remote of ['git@github.com:org/project.git','https://github.com/org/project','ssh://git@github.com/org/project.git']) {
    assert.equal(repoSlug(remote),'org/project');
  }
  assert.equal(repoSlug('https://github.com.example.com/org/project'),'');
});

test('a fork with an identically named head cannot claim another crew PR', () => {
  const repo = 'org/project';
  const pr = { headRepository: { nameWithOwner: repo }, number: 12, state: 'OPEN', reviewDecision: 'APPROVED' };
  const result = matchingPulls([{...pr, number: 8, state:'MERGED'}, {...pr,headRepository:{nameWithOwner:'fork/project'}}, pr], repo);
  assert.deepEqual(result.map(p=>[p.number,p.status]),[[12,'승인됨'],[8,'병합됨']]);
});
