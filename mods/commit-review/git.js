// The git reads of the Review panel. Every command runs on the space's machine
// and only reads: the flags keep git from taking the index lock or refreshing
// the index, which would get in the way of the agents' own git commands.
// On another machine each command takes a network round trip, far longer than
// git itself: commands that do not need each other's output run together.
import { exec } from "herdr";

export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const SEP = "\x1f", RECORD = "\x1e";
// The most commits the strip lists: a branch's since its base, or the latest on the base itself.
const BRANCH_COMMITS = 200, BASE_COMMITS = 50;
// Limits, so that one huge file or commit cannot stall the panel.
const MAX_FILES = 1000, MAX_LINES = 1500, MAX_LINE = 4000;

// The results `fixed` remembers by command, oldest use first, up to this many
// characters. The panel and the reader pane share them.
const KEPT_CHARS = 32 * 1024 * 1024;
const kept = new Map();
let keptChars = 0;

function keep(key, result) {
  if (kept.has(key)) return;
  kept.set(key, result);
  keptChars += result.stdout.length;
  for (const [k, r] of kept) {
    if (keptChars <= KEPT_CHARS) break;
    kept.delete(k);
    keptChars -= r.stdout.length;
  }
}

/** Runs git in `root` on the machine `on`. `fixed` runs a command once and
 *  remembers its output: only for commands that name objects by their id, not
 *  by a ref or the working tree, since those always print the same. `running`
 *  holds the `fixed` commands that have not answered yet, so that one started
 *  early is waited for instead of run again. Each copy of the mod has its own:
 *  a command never answers once the copy that ran it is closed. */
export function gitIn(root, on, running = new Map()) {
  const git = (args) => exec("git", [...READ, ...args], { cwd: root, on });
  git.fixed = async (args) => {
    const key = [on ?? "", root, ...args].join("\0"), known = kept.get(key);
    if (known) { kept.delete(key); kept.set(key, known); return known; }
    if (!running.has(key)) running.set(key, git(args));
    try {
      const result = await running.get(key);
      if (result.code === 0) keep(key, result);
      return result;
    } finally { running.delete(key); }
  };
  return git;
}

async function out(git, args) {
  const r = await git(args);
  return r.code === 0 ? r.stdout.trim() : null;
}

async function must(git, args) {
  const r = await git(args);
  if (r.code !== 0) throw new Error(`git ${args[0]}: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout;
}

/** The repository around `cwd`: its root and its git common directory (shared by its worktrees), or null. */
export async function repoOf(cwd, on) {
  const r = await exec("git", [...READ, "rev-parse", "--show-toplevel", "--path-format=absolute", "--git-common-dir"], { cwd, on });
  if (r.code !== 0) return null;
  const [root, common] = r.stdout.trim().split("\n");
  return { root, common };
}

const HEADS = "refs/heads/", ORIGIN = "refs/remotes/origin/";

/** The local branches and their tips (name -> commit), the checked-out one
 *  (null when HEAD is detached), and the branch reviews compare against:
 *  `preferred` (the mod's `base` prop), else origin/HEAD's branch, else main,
 *  else master. `baseTip` is that branch's commit, from the local branch, else
 *  from origin's copy, else null. The same order as `herdr-review`. */
export async function refsOf(git, preferred) {
  const list = (await must(git, ["for-each-ref", "--format=%(objectname)%09%(HEAD)%09%(refname)%09%(symref)", HEADS, `${ORIGIN}HEAD`, ...(preferred ? [ORIGIN + preferred] : [])]))
    .split("\n").filter(Boolean).map((line) => line.split("\t"));
  // The list leaves out a HEAD that names no commit yet or no branch, and an
  // origin/HEAD whose branch is gone: only then does git have to be asked again.
  const [head, originHead] = await Promise.all([
    list.find(([, mark]) => mark === "*")?.[2] ?? out(git, ["symbolic-ref", "-q", "HEAD"]),
    preferred ? null : list.find(([, , name]) => name === `${ORIGIN}HEAD`)?.[3] ?? out(git, ["symbolic-ref", "-q", `${ORIGIN}HEAD`]),
  ]);
  const refs = new Map(list.map(([sha, , name]) => [name, sha]));
  const tips = new Map([...refs].filter(([name]) => name.startsWith(HEADS)).map(([name, sha]) => [name.slice(HEADS.length), sha]));
  const base = preferred || originHead?.replace(ORIGIN, "") || ["main", "master"].find((b) => tips.has(b)) || null;
  const baseTip = base && (tips.get(base) ?? refs.get(preferred ? ORIGIN + preferred : `${ORIGIN}HEAD`) ?? null);
  return { tips, current: head?.replace(HEADS, "") ?? null, base, baseTip };
}

/** The checked-out branches, each with its worktree's top folder. For-each-ref's
 *  `worktreepath` does not tell a bare repository or a deleted worktree, which
 *  have no working tree to read, from a usable one. */
export async function worktreesOf(git) {
  const worktrees = new Map();
  for (const record of (await must(git, ["worktree", "list", "--porcelain"])).split("\n\n")) {
    const lines = record.split("\n"), valueOf = (label) => lines.find((l) => l.startsWith(`${label} `))?.slice(label.length + 1);
    const branch = valueOf("branch");
    if (branch && !lines.some((l) => l === "prunable" || l.startsWith("prunable "))) worktrees.set(branch.replace(HEADS, ""), valueOf("worktree"));
  }
  return worktrees;
}

/** The worktree whose uncommitted changes show when `branch` is picked: the one
 *  it is checked out in, else the terminal's own (`root`, on `current`), as
 *  always while the terminal's HEAD is detached. */
export function worktreeOf({ worktrees, current }, branch, root) {
  const other = current !== null && branch !== current ? worktrees.get(branch) : undefined;
  return other ? { branch, root: other } : { branch: current, root };
}

/** Commits as LOG prints them: each record, then the commit's files with their
 *  blobs. `change` is the commit's identity across amend and rebase, which keep
 *  the author and the author date; the subject keeps apart two commits made in
 *  the same second. `herdr-review` writes the same string on commit threads. */
function parseLog(stdout) {
  const commits = [], parts = stdout.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const token = parts[i].replace(/^\n/, "");
    if (token.startsWith(RECORD)) {
      // The body comes last and is free text, so it is everything after the parents.
      const fields = token.slice(1).split(SEP), [sha, short, subject, author, email, time, parents] = fields;
      commits.push({ sha, short, subject, body: fields.slice(7).join(SEP).trim(), author, time: Number(time), parents: parents ? parents.split(" ") : [], change: `${email} ${time} ${subject}`, files: [] });
    } else if (token.startsWith(":") && commits.length) {
      const [, , oldBlob, newBlob, status] = token.slice(1).split(" ");
      commits[commits.length - 1].files.push({ path: parts[++i], status: status[0], oldBlob, newBlob });
    }
  }
  return commits;
}
// Each commit's files are its diff to its first parent, as filesOf reads it.
const LOG = ["log", "-z", "--raw", "--no-abbrev", "--no-renames", "--diff-merges=first-parent",
  `--format=${RECORD}%H${SEP}%h${SEP}%s${SEP}%an${SEP}%ae${SEP}%at${SEP}%P${SEP}%b`];

/** The merge base of a branch's tip and the base's, or null when the branch is
 *  the base or has nothing of its own. */
export async function mergeOf(git, tip, baseTip) {
  if (!baseTip || baseTip === tip) return null;
  const merge = await out(git.fixed, ["merge-base", baseTip, tip]);
  return merge === tip ? null : merge;
}

/** A branch's commits since `merge` (null: the latest on it), newest first. */
export async function commitsOf(git, tip, merge) {
  return parseLog(await must(git.fixed, merge ? [...LOG, `--max-count=${BRANCH_COMMITS}`, `${merge}..${tip}`] : [...LOG, `--max-count=${BASE_COMMITS}`, tip]));
}

/** Commits by hash, for selected commits that are not in the strip (a Git Graph
 *  request). A hash this repository does not have is left out, because one
 *  unknown hash makes `git log` fail for all of them. */
export async function commitsByHash(git, shas) {
  const found = await Promise.all(shas.map((sha) => out(git.fixed, ["rev-parse", "--verify", "-q", `${sha}^{commit}`])));
  const known = found.filter((sha) => sha !== null);
  return known.length ? parseLog(await must(git.fixed, [...LOG, "--no-walk=unsorted", ...known])) : [];
}

/** The empty tree's id, which a root commit is compared to. Asked of git, so
 *  SHA-256 repositories get theirs. */
export async function emptyTreeOf(git) {
  return (await must(git.fixed, ["hash-object", "-t", "tree", "/dev/null"])).trim();
}

/** HEAD's commit, or null before the first commit. */
export async function headOf(git) {
  return out(git, ["rev-parse", "--verify", "-q", "HEAD^{commit}"]);
}

/** `diff --raw --numstat -z --no-renames --no-abbrev` output, by path: each
 *  file's status, blob ids before and after (the Viewed fingerprint), new mode
 *  and line counts. */
function parseDiff(stdout) {
  const parts = stdout.split("\0"), files = new Map();
  for (let i = 0; i < parts.length; i++) {
    const token = parts[i];
    if (token.startsWith(":")) {
      const [, newMode, oldBlob, newBlob, status] = token.slice(1).split(" ");
      const path = parts[++i];
      files.set(path, { path, status: status[0], oldBlob, newBlob, newMode, add: 0, del: 0, binary: false });
    } else {
      const m = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(token);
      const f = m && files.get(m[3]);
      if (f) { f.binary = m[1] === "-"; f.add = Number(m[1]) || 0; f.del = Number(m[2]) || 0; }
    }
  }
  return files;
}

const byPath = (files) => [...files].sort((a, b) => a.path.localeCompare(b.path));

/** The files that differ between two commits, by path. */
export async function filesOf(git, from, to) {
  const all = byPath(parseDiff(await must(git.fixed, ["diff", "--raw", "--numstat", "-z", "--no-renames", "--no-abbrev", from, to])).values());
  return { files: all.slice(0, MAX_FILES), limited: all.length > MAX_FILES };
}

/** Each path's blob id as `git add` would make it, without writing it. One
 *  path git cannot read (a folder, a dangling link) fails the whole call:
 *  then each is hashed alone, and that one gets null. */
async function hashesOf(git, paths) {
  if (!paths.length) return [];
  const r = await git(["hash-object", "--", ...paths]);
  if (r.code === 0) return r.stdout.trim().split("\n");
  const hashes = [];
  for (const path of paths) {
    const one = await git(["hash-object", "--", path]);
    hashes.push(one.code === 0 ? one.stdout.trim() : null);
  }
  return hashes;
}

/** The working tree's changes against `head`, untracked files included, as
 *  Herdr's Changes panel lists them. A file's `newBlob` is the hash of its
 *  content now (a deleted file's is "deleted"), so a tick reads "changed"
 *  after the next edit. Untracked files have no line counts. */
export async function uncommittedOf(git, head) {
  const [status, changed] = await Promise.all([
    must(git, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"]),
    must(git, ["diff", "--raw", "--numstat", "-z", "--no-renames", "--no-abbrev", head]),
  ]);
  const diff = parseDiff(changed), files = [];
  for (const entry of status.split("\0").filter(Boolean)) {
    const xy = entry.slice(0, 2), path = entry.slice(3), untracked = xy === "??", d = diff.get(path);
    // Staged, then deleted again: nothing differs from HEAD.
    if (!d && !untracked) continue;
    const conflict = xy.includes("U") || xy === "AA" || xy === "DD";
    const file = d ?? { path, status: "A", oldBlob: "none", newBlob: null, newMode: null, add: 0, del: 0, binary: false };
    files.push({ ...file, status: conflict ? "U" : file.status, untracked });
  }
  const all = byPath(files), shown = all.slice(0, MAX_FILES);
  // A submodule is a folder: its commit, which git already gave, stands for it.
  const hashed = shown.filter((f) => f.status !== "D" && f.newMode !== "160000");
  const hashes = await hashesOf(git, hashed.map((f) => f.path));
  hashed.forEach((f, i) => { f.newBlob = hashes[i]; });
  for (const f of shown) if (f.status === "D") f.newBlob = "deleted";
  return { files: shown, limited: all.length > MAX_FILES };
}

const DIFF = ["--no-ext-diff", "--no-textconv", "--no-color"];
const cut = (line) => line.length > MAX_LINE ? `${line.slice(0, MAX_LINE)}… (line truncated)` : line;

/** One file's diff between two commits, or from a commit to the working tree
 *  (`to` null, where an untracked file is compared to nothing): the lines
 *  from its first hunk on. */
export async function diffOf(git, from, to, file) {
  const args = to !== null ? ["diff", ...DIFF, from, to, "--", file.path]
    : file.untracked ? ["diff", "--no-index", ...DIFF, "--", "/dev/null", file.path]
    : ["diff", ...DIFF, from, "--", file.path];
  const r = await (to !== null ? git.fixed : git)(args);
  // `diff --no-index` exits 1 when the two differ, which they always do here.
  if (r.code !== 0 && !(file.untracked && r.code === 1)) throw new Error(`git diff: ${(r.stderr || r.stdout).trim()}`);
  const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
  const lines = first < 0 ? [file.binary ? "Binary file changed" : "No text diff available"] : all.slice(first);
  return lines.slice(0, MAX_LINES).map(cut);
}

/** A modified file's lines before the change, read from its old blob. The
 *  lines the diff hides around its hunks are unchanged, so they are read from
 *  here. Null for a file whose diff hides none (added, deleted, binary, or a
 *  submodule). */
export async function oldLinesOf(git, file) {
  if (file.status !== "M" || file.binary || file.newMode === "160000") return null;
  const lines = (await must(git.fixed, ["cat-file", "blob", file.oldBlob])).split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.map(cut);
}
