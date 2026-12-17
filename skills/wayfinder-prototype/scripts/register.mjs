#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const digest = value => createHash('sha256').update(value).digest('hex');
const github = (...args) => execFileSync('gh', ['api', '--hostname', 'github.com', ...args], { encoding: 'utf8', windowsHide: true }).trim();

function threadTarget(link) {
  const match = /^(?:t3-thread:\/\/v2|t3code:\/\/threads)\/([^/?#]+)\/([^/?#]+)$/.exec(link ?? '');
  if (!match) throw new Error('Use the current thread URL supplied by T3 Code. Do not guess the thread or environment.');
  const [environmentId, threadId] = match.slice(1).map(decodeURIComponent);
  if (![environmentId, threadId].every(id => /^[\w.:-]{1,256}$/.test(id))) throw new Error('Invalid T3 Code thread link.');
  return { environmentId, threadId };
}

/** Publish once so two agents can never replace one another's feedback destination. */
export function register({ repo, branch, sha, thread }, { api = github, root = join(homedir(), '.wayfinder-map', 'standalone-v1') } = {}) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '') || repo.split('/').some(part => part === '.' || part === '..')) throw new Error('Use --repo OWNER/REPO.');
  const slug = /^prototype\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(branch ?? '')?.[1];
  if (!slug || slug.length > 80 || slug === 'canvas') throw new Error('Use --branch prototype/<task-id>.');
  if (!/^[a-f0-9]{40}$/.test(sha ?? '')) throw new Error('Supply the full commit you just pushed with --sha.');
  const number = /^(\d+)(?:-|$)/.exec(slug)?.[1];
  const target = number ? { environmentId: null, threadId: null } : threadTarget(thread);
  if (number && (!Number.isSafeInteger(Number(number)) || Number(number) < 1 || thread)) {
    throw new Error('Numbered prototypes use a positive GitHub issue number and no --thread.');
  }
  const login = api('user', '--jq', '.login');
  if (!login) throw new Error('Sign in with GitHub CLI first.');
  if (api(`repos/${repo}/git/ref/heads/${branch}`, '--jq', '.object.sha') !== sha) throw new Error('The published branch differs from --sha.');
  const files = JSON.parse(api(`repos/${repo}/contents/prototypes/${slug}?ref=${sha}`));
  if (!Array.isArray(files) || !['index.html', 'config.js'].every(name => files.some(f => f.name === name && f.type === 'file'))) {
    throw new Error('Publish the board and its adjacent config.js before registering.');
  }
  if (number) {
    const [owner, name] = repo.split('/');
    const query = 'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){issue(number:$number){number parent{number}}}}';
    const issue = JSON.parse(api('graphql', '-f', 'query=' + query, '-f', 'owner=' + owner, '-f', 'name=' + name, '-F', 'number=' + number)).data?.repository?.issue;
    if (issue?.number !== Number(number) || issue.parent !== null) throw new Error('Only issues without a parent can be registered as standalone.');
  }
  if (api('user', '--jq', '.login') !== login) throw new Error('The GitHub account changed. Try again.');
  const dir = join(root, digest(login.toLowerCase()));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const record = { repo: repo.toLowerCase(), branch, sha, ...target };
  const destination = join(dir, digest(JSON.stringify([record.repo, branch, sha])) + '.json');
  const temp = join(dir, randomUUID() + '.tmp');
  const contents = JSON.stringify(record);
  writeFileSync(temp, contents, { flag: 'wx', mode: 0o600 });
  try {
    linkSync(temp, destination);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (readFileSync(destination, 'utf8') !== contents) throw new Error('This revision already belongs to a different thread. Nothing was changed.');
  } finally {
    unlinkSync(temp);
  }
  return `Registered ${repo} ${branch} at ${sha} for ${number ? 'GitHub #' + number : 'T3 Code'}. Refresh Prototypes in Wayfinder.`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const options = Object.fromEntries(['repo', 'branch', 'sha', 'thread'].map(key => [key, { type: 'string' }]));
    console.log(register(parseArgs({ options }).values));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
