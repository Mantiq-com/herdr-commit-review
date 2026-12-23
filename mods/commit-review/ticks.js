// The Viewed ticks the person changes, kept on top of what the store returned.
// A read of the store takes a round trip to its machine, so the person can tick
// more files while it runs: its answer does not have those ticks yet.

export class Ticks {
  constructor() {
    // The changes that no applied read is known to contain, by repository and
    // key: { repo, key, value (null: unticked), saved, job }. `saved` is the
    // clock when the save finished, null until then.
    this.changes = new Map();
    this.clock = 0; // counts the finished saves
    this.reads = 0; // counts the started reads
    this.applied = new Map(); // repository -> its latest applied read
  }

  /** Call right before reading the store, and pass the result to `apply`. */
  start() { return { n: ++this.reads, clock: this.clock }; }

  /** The ticks to show after a read returned `viewed`, or null when a read that
   *  started later was applied already: this one is out of date. */
  apply(repo, read, viewed) {
    if (read.n < (this.applied.get(repo) ?? 0)) return null;
    this.applied.set(repo, read.n);
    const shown = { ...viewed };
    for (const [id, c] of this.changes) {
      if (c.repo !== repo) continue;
      if (c.saved !== null && c.saved <= read.clock) this.changes.delete(id);
      else if (c.value === null) delete shown[c.key];
      else shown[c.key] = c.value;
    }
    return shown;
  }

  /** Records a tick (`value` null: unticked) and saves it with `save`, after
   *  the earlier saves of the same key. A change replaced before its turn is
   *  not saved. Rejects when the save fails: the store's tick counts again. */
  change(repo, key, value, save) {
    const id = `${repo}\0${key}`, before = this.changes.get(id);
    const change = { repo, key, value, saved: null, job: null };
    this.changes.set(id, change);
    const run = async () => {
      if (this.changes.get(id) !== change) return;
      try { await save(); change.saved = ++this.clock; }
      catch (e) {
        if (this.changes.get(id) === change) this.changes.delete(id);
        throw e;
      }
    };
    // An earlier save that failed was reported to whoever made that change.
    change.job = before && before.saved === null ? before.job.then(run, run) : run();
    return change.job;
  }
}
