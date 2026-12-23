# Commit review

A panel that reviews work like a pull request: a whole branch, commits picked
from it, or the uncommitted changes, with a Viewed tick per file and comment
threads on lines. The person's comments go to a coding agent as one message; agents
answer, resolve and open threads with a small command, `herdr-review`, and the
panel shows their comments within seconds.

![Commit review](preview.png)

## What you see

Top to bottom, in one rounded card on the theme's `background`:

1. **Header**, 42px: a three-pill switch **Branch | Commits | Uncommitted**
   (24px pills in a bordered `raised` box), a branch picker (a select-looking
   box with the branch name and a chevron; its popover lists local branches,
   marking "checked out" and "base"; in Uncommitted mode only the branches
   checked out in a worktree, the terminal's marked "terminal's folder", and no
   picker while the terminal's HEAD is detached), then on the right **Ask
   agent** (a box with a chevron; its popover lists the installed agents). Both
   popovers are as tall as their list, up to 320px; a longer list scrolls, with
   its own scrollbar.
2. **Status row**, 30px, 11.5px text: "3/12 viewed" (green when all are
   viewed), `+added` in green and `−removed` in red, and on the right a 22px
   pane button (Lucide's panel-right) while a file is open, then a solid
   **Submit review · N** button while the person has pending comments.
3. **Commit strip.** In Branch mode one line, "N commits on <branch> since
   <base> · merge base <short sha>", which unfolds a read-only list. In
   Commits mode "K of N commits selected · R reviewed · shift-click: a range ·
   All · None", then a list of 26px rows: a tick box, the short hash in the code
   font, the subject, the review progress, an open-thread count badge, and the
   age ("3h", "2d"). The progress comes from the commit's Viewed ticks: a dim
   "2/5" while some of its files are viewed, a green check (and the subject
   dimmed to 50%) when all are, "changed" in `blocked` when a viewed file
   differs since an amend or rebase. Commits not on the branch (from a request)
   carry a "not on <branch>" tag. Branch mode's unfolded list shows the same.
   In Uncommitted mode one line, "Uncommitted changes on <branch> · against
   HEAD <short sha>", then "· in <folder>" when that is not the terminal's
   worktree.
4. **File list**, up to 220px, 28px rows: a Viewed tick box (accent when ticked,
   `blocked` border when the file changed since), the status letter (A green,
   D red, others `blocked`), the folder dimmed and the file name, "changed" in
   `blocked` when it changed since it was viewed, a speech bubble with the open
   thread count, and the line counts. Viewed rows are dimmed to 50%. With
   several commits, each commit's files sit under a header row (hash, subject,
   progress).
5. **Diff**, the rest: a virtual list in the terminal's font, one size smaller.
   Hunk headers on `raised`; added and removed rows tinted with the theme's
   green and red, a tinted gutter with the line number, and a colored sign
   column; syntax colors from the theme's ANSI colors. Thread cards sit under
   the last line they are about, indented 42px, with a header ("lines 40–44 ·
   open · click to open"), up to three comments (author, "agent" for agents,
   age, "pending"), each cut to five lines. Rows under a thread keep a faint
   accent mark in their left border. In Commits mode the list starts with the
   commit's message card, built like a thread card: a header ("commit 3f2a1c9 ·
   author · age") and the whole message, subject and body, cut to eight wrapped
   lines with "N more lines · click to show all" when it is longer. With no
   file open, the list holds the message card of every selected commit.
   Expander rows, drawn like hunk headers with an arrow in the gutter, stand
   where unchanged lines are hidden: before the first hunk "↑ Show 20 more
   lines · N hidden"; between two hunks a ↓ row (the lines under the hunk
   above) and a ↑ row (the lines over the hunk below); after the last hunk a
   ↓ row. A run of 20 lines or fewer gets one row, "Show N hidden lines".
6. **Comment card**, 340px, floating over the top right of the diff (a strip
   under it when the panel is narrower than 600px): a new comment's box, or a
   whole thread with its lines, every comment, a reply box and Resolve / Reopen
   and Send to agent. The thread's lines and comments scroll in a list of at
   most 260px, with its own scrollbar. The card never grows past the diff's
   height, or, as a strip, past the room left under the file list: the list
   shrinks instead, so the reply box and the buttons stay in view.

With `props.switch` the mod draws only a 32px strip with two pills,
**Changes | Review**, which switch the layout stack `changes-views` between
`changes-work` (Herdr's Changes panel, with its Commit box) and
`changes-commits` (this panel). With `props.dialog` it draws only
the send dialog. With `props.reader` it is the reader pane: a 32px header (the
status letter, the folder dimmed and the file name, what it is a diff of, and
the line counts), then the diff, thread cards and comment card as in the panel,
for the file the panel has open. With no file open it shows the selected
commits' messages, and "Pick a file in the review panel to read it here" when
there are none.

## How it behaves

- It follows the focused terminal's folder (a focused mod pane uses its tab's
  first terminal) and that space's machine.
- A click on a diff row opens the comment card on that line; another click
  widens the range, a click inside the range clears it, a click on a hunk header
  takes the whole hunk. Enter adds, shift-enter starts a new line, Esc closes.
- A new comment is saved at once as pending. Pending comments are hidden from
  agents. Submit review opens the send dialog with every pending comment and
  its lines; once the text is sent, the comments are submitted.
- A click on a thread card opens the thread in the card. The person's pending
  comments can be edited or deleted; submitted ones cannot.
- A click on a long commit message shows all of it, and another cuts it again;
  the choice holds for that commit's other files.
- A click on an expander row shows 20 more of the hidden lines next to the hunk
  it points at, or the whole run when it is short; two hunks with nothing
  hidden between them become one. The lines come from the file's old blob,
  since unchanged lines are the same on both sides. What was revealed is kept
  per file as old line numbers, together with that blob: it survives the
  reloads and edits to the working tree, and is dropped when the old side
  changes. The panel and the reader keep their own. A revealed line takes a
  comment, and a thread on an unchanged line moves from "not in this diff" to
  under its line once that line is shown.
- Ticking Viewed on the open file opens the next file not viewed yet.
- Picking a commit (its tick box in Commits mode, or a row of Branch mode's
  list) opens that commit's first file, so its message shows at once, in the
  panel and the reader, even when other commits are selected. Closing the open
  file leaves the selected commits' messages in its place, in both.
- A tick stores the file's blobs before and after; the file reads "changed"
  once they differ. A branch's ticks are kept per branch, a commit's under its
  identity: its author's email, the author time and the subject, which amend
  and rebase keep. So a rewritten commit keeps the ticks of the files it did
  not change, and its threads (`herdr-review` writes the same identity on
  commit threads). Listed commits that share an identity keep their own.
- A click on a tick box shows at once and is saved in the background. It stays
  as clicked, however many files are ticked quickly, until the panel has read
  the store after the save. A tick that cannot be saved goes back to what the
  store holds, with the error.
- Uncommitted mode shows the worktree where the picked branch is checked out,
  whichever worktree the terminal is in; its comments, its ticks and the agent
  that Ask agent starts belong to that worktree. The terminal's own worktree
  shows when the picked branch is checked out nowhere (also during a rebase,
  which detaches HEAD) and while the terminal's HEAD is detached.
- Uncommitted mode lists what `git status` lists, untracked files included,
  against HEAD. A file's fingerprint is HEAD's blob and the working tree's
  content hash (`git hash-object`, which writes nothing), so a tick reads
  "changed" after the next edit; untracked files get their line count once
  shown. Its threads are kept per worktree (its top folder), and Branch mode
  also shows those written on that branch, placed where their lines still are.
- The pane button splits the followed terminal's pane to the right with the
  reader. The panel shares its open file (`commit-review.follow`: the
  repository, the unit with what its threads match, and the file) whenever that
  changes; the reader loads that file's diff and threads itself and follows
  each change. Another file closes a new comment there; an open thread stays.
  Key commands and notifications stay with the panel, so each happens once.
- Agent status colors the dots in the send dialog: working, blocked, done and
  idle use the theme's colors of those names. Sending to a blocked agent takes
  a second press, "Send anyway".
- A comment an agent submits raises a notification "<author> commented on
  <file>:<line>".
- The panel reloads git state every 10 seconds, and the threads whenever their
  folder changes (on this machine; a remote space waits for the timer).
- Another mode, branch or commit loads at once, even while a reload runs: the
  running one is abandoned. The file list shows before the first diff is read.
  In Branch and Commits mode the diffs of the next three files not viewed yet
  are read ahead, so they open without waiting.

## Built from

- `mods/commit-review/main.js`: the panel, the switch strip and the entry of
  the dialog. `git.js`: git reads (`rev-parse`, `for-each-ref` and
  `symbolic-ref` for the branches and the base, `worktree list --porcelain` for
  the folder each branch is checked out in, `merge-base`,
  `log -z --raw --no-abbrev --no-renames --diff-merges=first-parent` for the
  commits, their messages and their files,
  `diff --raw --numstat -z --no-abbrev`, `diff` of one file; for Uncommitted
  mode `status --porcelain=v1 -z --untracked-files=all`,
  `diff <HEAD> --raw --numstat`, `hash-object`, and `diff --no-index /dev/null`
  for an untracked file; `cat-file blob <old blob>` for the lines around the
  hunks), each
  with `--no-optional-locks -c core.fsmonitor=false -c diff.autoRefreshIndex=false`.
  `store.js`: every thread read and write goes through `exec("herdr-review", …,
  { cwd, on })`. `ticks.js`: the Viewed ticks shown while saves and reads of the
  store overlap. `diff.js`: diff rows, the revealed lines around the hunks
  (`expand`), and thread placement. `highlight.js` and
  `palette.js`: the tokenizer and its colors. `agent.js`: the review message and
  the reviewer's task. `dialog.js`: the send dialog.
- `herdr` functions: `spaces`, `panes`, `focused`, `layout`, `theme`,
  `settings`, `props`, `shared`/`setShared`, `nextCommand`, `exec`, `hc`,
  `agents`, `knownAgents`, `watchFolder`, `openOverlay`/`closeOverlay`,
  `notify`, `run` (`tab.new`, `pane.split`, `layout.select`, `agent.focus`).
- `herdr-review/herdr-review.py`: Python standard library only; threads in
  `<git common dir>/herdr-review/threads/<id>.json`, ticks in `viewed.json`,
  an `fcntl` lock around every write, atomic renames.
- Icons: Lucide's check, chevron-down and panel-right, and a speech bubble.

## Watch out

- On a remote space every `exec` costs a network round trip, far more than the
  command itself. Start reads that do not need each other's result together,
  and run a command through `git.fixed` when it names only object ids: its
  output is remembered (up to about 32 million characters, shared by the panel and
  the reader). Never use `git.fixed` with a ref or the working tree, or changes
  there stop showing.
- Start the repository, branch and worktree reads of a load before the store's:
  a host can queue commands beyond the first few, and everything else waits for
  those three.
- A read of the store can return after a later one, or without a tick that was
  clicked while it ran. Read it with `readStore` and show it with `applyStore`,
  which handle both.
- A virtual list row can hold no handler and no input, so thread cards open
  through the list's `on_item_click`, and the comment card floats outside it.
  For the same reason each expand direction is a row of its own: one row
  cannot hold two buttons.
- Revealed lines are spliced into git's diff as context lines (`expand` in
  `diff.js`), so the rows, the thread placement and the comment card see an
  ordinary diff. With nothing revealed, the result is git's own lines. A diff
  cut at the line limit offers nothing after its last hunk.
- Card heights are computed before drawing (comments cut to five wrapped lines,
  the last three comments; a commit message cut to eight until clicked): keep
  that estimate and the drawing in step. The card text is drawn with the line
  height the estimate counts (`lineHeight()`), not GPUI's taller default.
- A thread is placed where its first quoted line still is, nearest its line
  number; when that text is gone it is listed at the top as "not in this diff"
  instead of being guessed onto other code.
- A root commit is compared to the empty tree, asked of git
  (`git hash-object -t tree /dev/null`) so SHA-256 repositories work.
- `herdr-review` takes option values as `--name=value`, because a quoted line
  can start with "-".
- A commit's identity string is built twice, in `git.js` (`parseLog`) and in
  `herdr-review.py` (`identity_of`): keep them the same, or threads stop
  following rewritten commits.
- The send dialog types the text into a terminal: more than about 8 KB is slow
  or cut short in some agents, and the dialog says so.

## Done when

- `herdr-app check mods/commit-review` passes.
- `bash herdr-review/test.sh "$(command -v herdr-review)"` passes, and fails
  when the lock in `herdr-review.py` is removed.
- `node --test "test/*.test.js"` passes.
- On a remote space, ticking and unticking several files quickly never shows a
  file in another state than the last click left it.
- In a modified file with hunks far apart, ↑ and ↓ show 20 more lines with
  both line numbers right, a short run opens whole and joins its hunks, and a
  comment on a revealed line is listed by `herdr-review list` with that line.
- In a repository on a branch with commits, Branch mode lists them and the
  files; ticking a file dims it, and after a new commit to that file the row
  reads "changed".
- In a repository with more branches than the branch picker can show at once,
  its list scrolls to the last branch, and a click there selects that branch.
- A comment on a line stays pending, `herdr-review list` does not show it,
  Submit review sends it, and then `herdr-review list` does.
- `herdr-review comment --commit HEAD --path <a changed file> --line <a changed line> -- "x"`
  makes a card appear under that line, with a notification.
- In Commits mode a commit's file opens under the commit's whole message; a
  message longer than eight lines shows all of them after a click, in the panel
  and in the reader. Picking another commit while one is selected shows the
  picked commit's message, and closing the file shows every selected commit's.
- In Commits mode, ticking some of a commit's files shows "k/n" on its row, and
  all of them a check. After `git commit --amend` changes a viewed file, the
  row reads "changed", the other files stay viewed, and the commit's threads
  still show.
- The pane button opens a reader beside the terminal that shows the open file;
  picking another file in the panel changes it, and a comment added in the
  reader appears in the panel.
- In Uncommitted mode a modified and a new, untracked file are listed; ticking
  one and then editing it makes it read "changed"; a comment there is listed
  by `herdr-review list --uncommitted` in that worktree and not in another one.
- With the terminal in the main checkout and a branch checked out in a linked
  worktree, picking that branch in Uncommitted mode lists that worktree's
  changes and names its folder; a comment there is listed by `herdr-review list
  --uncommitted --include-pending` in that worktree and not in the main checkout.
