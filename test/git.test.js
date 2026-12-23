// The Review panel's git reads (mods/commit-review/git.js) on throwaway
// repositories: which branch a review compares against, which worktree's
// uncommitted changes it shows, and that remembering the output of commands on
// object ids never hides a change.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const work = mkdtempSync(join(tmpdir(), "commit-review-git-"));
after(() => rmSync(work, { recursive: true, force: true }));
const env = {
  ...process.env, HOME: work, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_AUTHOR_NAME: "Alice Smith", GIT_AUTHOR_EMAIL: "alice@example.com",
  GIT_COMMITTER_NAME: "Alice Smith", GIT_COMMITTER_EMAIL: "alice@example.com",
};

// git.js runs commands with Herdr's `exec`, which exists only inside the app.
const ran = [];
globalThis.testExec = async (command, args, { cwd }) => {
  ran.push(args.join(" "));
  const r = spawnSync(command, args, { cwd, env, encoding: "utf8" });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
};
registerHooks({
  resolve: (specifier, context, next) => specifier === "herdr"
    ? { url: "data:text/javascript,export const exec = globalThis.testExec;", shortCircuit: true } : next(specifier, context),
});
const { gitIn, refsOf, worktreesOf, worktreeOf, mergeOf, commitsOf, commitsByHash, headOf, filesOf, uncommittedOf, diffOf } = await import("../mods/commit-review/git.js");

let made = 0;
/** A repository with one commit on `branch`; `run` runs git in it and returns its output. */
function repository(branch) {
  const root = join(work, `repo-${++made}`);
  const run = (...args) => {
    const r = spawnSync("git", args, { cwd: root, env, encoding: "utf8" });
    assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  assert.equal(spawnSync("git", ["init", "--quiet", `--initial-branch=${branch}`, root], { env }).status, 0);
  const commit = (file, text) => {
    writeFileSync(join(root, file), text);
    run("add", file);
    run("commit", "--quiet", "--message", `write ${file}`);
    return run("rev-parse", "HEAD");
  };
  return { root, run, commit, first: commit("app.txt", "one\n"), git: gitIn(root, null) };
}
/** Makes origin's copy of `branch` at `sha`, as a fetch does; `head`: origin's default branch. */
function onOrigin(repo, branch, sha, head = false) {
  repo.run("update-ref", `refs/remotes/origin/${branch}`, sha);
  if (head) repo.run("symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${branch}`);
}
const baseOf = async (repo, preferred = null) => { const { base, baseTip } = await refsOf(repo.git, preferred); return { base, baseTip }; };

test("the base is main, else master, when origin names no default branch", async () => {
  const both = repository("master");
  both.run("branch", "main");
  assert.deepEqual(await baseOf(both), { base: "main", baseTip: both.first });
  const master = repository("master");
  assert.deepEqual(await baseOf(master), { base: "master", baseTip: master.first });
  assert.deepEqual(await baseOf(repository("trunk")), { base: null, baseTip: null });
});

test("origin's default branch goes before main, by its local branch or else origin's copy", async () => {
  const repo = repository("main"), second = repo.commit("app.txt", "two\n");
  onOrigin(repo, "develop", repo.first, true);
  assert.deepEqual(await baseOf(repo), { base: "develop", baseTip: repo.first });
  repo.run("branch", "develop", second);
  assert.deepEqual(await baseOf(repo), { base: "develop", baseTip: second });
});

test("origin's default branch counts even when origin's copy of it is gone", async () => {
  const repo = repository("main");
  repo.run("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/develop");
  assert.deepEqual(await baseOf(repo), { base: "develop", baseTip: null });
});

test("the base prop goes before origin's default branch", async () => {
  const repo = repository("main"), second = repo.commit("app.txt", "two\n");
  onOrigin(repo, "main", second, true);
  onOrigin(repo, "release/one", repo.first);
  assert.deepEqual(await baseOf(repo, "release/one"), { base: "release/one", baseTip: repo.first });
  assert.deepEqual(await baseOf(repo, "absent"), { base: "absent", baseTip: null });
});

test("the checked-out branch and every local branch's tip are read, without origin's branches", async () => {
  const repo = repository("main");
  onOrigin(repo, "main", repo.first, true);
  repo.run("switch", "--quiet", "--create", "feat/one");
  const second = repo.commit("app.txt", "two\n");
  const { tips, current } = await refsOf(repo.git, null);
  assert.deepEqual([...tips], [["feat/one", second], ["main", repo.first]]);
  assert.equal(current, "feat/one");
  repo.run("switch", "--quiet", "--detach");
  assert.equal((await refsOf(repo.git, null)).current, null);
});

test("a branch that moved, and an edited working tree, are read again", async () => {
  const repo = repository("main");
  repo.run("switch", "--quiet", "--create", "feat");
  const listed = async () => {
    const { tips, baseTip } = await refsOf(repo.git, null), tip = tips.get("feat"), merge = await mergeOf(repo.git, tip, baseTip);
    const files = merge ? (await filesOf(repo.git, merge, tip)).files.map((f) => f.path) : null;
    return { merge, commits: (await commitsOf(repo.git, tip, merge)).map((c) => c.sha), files };
  };
  assert.deepEqual(await listed(), { merge: null, commits: [repo.first], files: null }, "nothing of its own yet");
  const second = repo.commit("a.txt", "a\n");
  assert.deepEqual(await listed(), { merge: repo.first, commits: [second], files: ["a.txt"] });
  const third = repo.commit("b.txt", "b\n");
  assert.deepEqual(await listed(), { merge: repo.first, commits: [third, second], files: ["a.txt", "b.txt"] });

  const edit = async (text) => {
    writeFileSync(join(repo.root, "app.txt"), text);
    const { files: [file] } = await uncommittedOf(repo.git, third);
    return { blob: file.newBlob, added: (await diffOf(repo.git, third, null, file)).filter((l) => l[0] === "+") };
  };
  const one = await edit("edit one\n"), two = await edit("edit two\n");
  assert.deepEqual([one.added, two.added], [["+edit one"], ["+edit two"]]);
  assert.notEqual(one.blob, two.blob);
});

/** A new branch of `repo` in a linked worktree of its own: that worktree's folder. */
function linked(repo, branch) {
  const root = join(work, `linked-${++made}`);
  repo.run("worktree", "add", "--quiet", "-b", branch, root);
  return realpathSync(root);
}
/** What Uncommitted mode shows with `branch` picked while the terminal is in
 *  `root`: the branch, the worktree and the lines added in each file. */
async function uncommittedFrom(root, branch) {
  const git = gitIn(root, null), [{ tips, current }, worktrees] = await Promise.all([refsOf(git, null), worktreesOf(git)]);
  const shown = worktreeOf({ worktrees, current }, branch, root), at = gitIn(shown.root, null);
  const head = tips.get(shown.branch) ?? await headOf(at), added = {};
  for (const f of (await uncommittedOf(at, head)).files) added[f.path] = (await diffOf(at, head, null, f)).filter((l) => l[0] === "+");
  return { ...shown, added };
}

test("the uncommitted changes are those of the picked branch's worktree, not of the terminal's", async () => {
  const repo = repository("main"), feat = linked(repo, "feat");
  writeFileSync(join(repo.root, "app.txt"), "edited on main\n");
  writeFileSync(join(feat, "app.txt"), "edited on feat\n");
  writeFileSync(join(feat, "new.txt"), "new on feat\n");
  const onFeat = { branch: "feat", root: feat, added: { "app.txt": ["+edited on feat"], "new.txt": ["+new on feat"] } };
  assert.deepEqual(await uncommittedFrom(repo.root, "feat"), onFeat);
  assert.deepEqual(await uncommittedFrom(feat, "feat"), onFeat);
  assert.deepEqual(await uncommittedFrom(repo.root, "main"), { branch: "main", root: repo.root, added: { "app.txt": ["+edited on main"] } });
});

test("the terminal's own changes show when the picked branch has no worktree, or HEAD is detached", async () => {
  const repo = repository("main"), added = { "app.txt": ["+edited"] };
  linked(repo, "feat");
  repo.run("branch", "idle");
  writeFileSync(join(repo.root, "app.txt"), "edited\n");
  assert.deepEqual(await uncommittedFrom(repo.root, "idle"), { branch: "main", root: repo.root, added });
  repo.run("switch", "--quiet", "--detach");
  assert.deepEqual(await uncommittedFrom(repo.root, "feat"), { branch: null, root: repo.root, added });
});

test("a bare repository's HEAD branch and a deleted worktree have no working tree to show", async () => {
  const repo = repository("main"), feat = linked(repo, "feat"), gone = linked(repo, "gone");
  rmSync(gone, { recursive: true });
  repo.run("config", "core.bare", "true");
  assert.deepEqual([...await worktreesOf(gitIn(feat, null))], [["feat", feat]]);
});

test("a command on object ids runs once, and again after it failed", async () => {
  const repo = repository("main"), second = repo.commit("app.txt", "two\n");
  const count = async (read) => { const before = ran.length; await read(); return ran.length - before; };
  assert.equal(await count(() => Promise.all([filesOf(repo.git, repo.first, second), filesOf(repo.git, repo.first, second)])), 1, "two at the same time share it");
  assert.equal(await count(() => filesOf(gitIn(repo.root, null), repo.first, second)), 0, "the reader pane shares it too");

  const absent = spawnSync("git", ["hash-object", "-t", "commit", "--stdin", "--literally"], { env, input: "x", encoding: "utf8" }).stdout.trim();
  assert.deepEqual(await commitsByHash(repo.git, [second, absent]).then((commits) => commits.map((c) => c.sha)), [second]);
  assert.equal(await count(() => commitsByHash(repo.git, [absent])), 1, "a commit that is fetched later is found then");
});
