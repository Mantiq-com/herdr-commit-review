// The Viewed ticks the Review panel shows while saves and reads of the store
// overlap (mods/commit-review/ticks.js). The store here answers when a test
// says so, which stands in for a slow machine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Ticks } from "../mods/commit-review/ticks.js";

const REPO = "box:/srv/app";

/** A store whose saves reach it, and whose reads answer, when the test calls `finish`. */
function slowStore() {
  const data = {}, saves = [];
  const save = (key, value) => () => new Promise((resolve, reject) => {
    saves.push({
      key, value,
      finish() { if (value === null) delete data[key]; else data[key] = value; resolve(); },
      fail() { reject(new Error("disk full")); },
    });
  });
  return { data, saves, save, snapshot: () => ({ ...data }) };
}
/** Lets the promises that are ready run. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a read that began before a tick was saved does not revert it", async () => {
  const ticks = new Ticks(), store = slowStore();
  ticks.change(REPO, "a", "1", store.save("a", "1"));
  await settle();
  store.saves[0].finish();
  await settle();

  const read = ticks.start(), answer = store.snapshot();
  ticks.change(REPO, "b", "1", store.save("b", "1"));
  assert.deepEqual(ticks.apply(REPO, read, answer), { a: "1", b: "1" }, "while the save runs");

  const second = ticks.start(), early = store.snapshot();
  await settle();
  store.saves[1].finish();
  await settle();
  assert.deepEqual(ticks.apply(REPO, second, early), { a: "1", b: "1" }, "after a save the read did not see");
});

test("a read that began before an untick was saved does not tick the file again", async () => {
  const ticks = new Ticks(), store = slowStore();
  store.data.a = "1";
  const read = ticks.start(), answer = store.snapshot();
  ticks.change(REPO, "a", null, store.save("a", null));
  await settle();
  store.saves[0].finish();
  await settle();
  assert.deepEqual(ticks.apply(REPO, read, answer), {});
});

test("a read that began after the save shows the store, with what others changed since", async () => {
  const ticks = new Ticks(), store = slowStore();
  ticks.change(REPO, "a", "1", store.save("a", "1"));
  await settle();
  store.saves[0].finish();
  await settle();
  delete store.data.a;
  assert.deepEqual(ticks.apply(REPO, ticks.start(), store.snapshot()), {});
});

test("of two reads, the one that began first is dropped when it answers last", () => {
  const ticks = new Ticks(), first = ticks.start(), second = ticks.start();
  assert.deepEqual(ticks.apply(REPO, second, { a: "2" }), { a: "2" });
  assert.equal(ticks.apply(REPO, first, { a: "1" }), null);
  assert.deepEqual(ticks.apply("box:/srv/other", first, { a: "1" }), { a: "1" }, "another repository's reads are apart");
});

test("changes of one file are saved in order, and one replaced before its turn is skipped", async () => {
  const ticks = new Ticks(), store = slowStore();
  ticks.change(REPO, "a", "1", store.save("a", "1"));
  await settle();
  ticks.change(REPO, "a", null, store.save("a", null));
  ticks.change(REPO, "a", "2", store.save("a", "2"));
  ticks.change(REPO, "b", "1", store.save("b", "1"));
  await settle();
  assert.deepEqual(store.saves.map((s) => [s.key, s.value]), [["a", "1"], ["b", "1"]], "another file does not wait");
  store.saves[0].finish();
  await settle();
  assert.deepEqual(store.saves.slice(2).map((s) => [s.key, s.value]), [["a", "2"]]);
});

test("a failed save is reported, and the store's tick shows again", async () => {
  const ticks = new Ticks(), store = slowStore();
  store.data.a = "old";
  const failed = ticks.change(REPO, "a", "new", store.save("a", "new"));
  await settle();
  store.saves[0].fail();
  await assert.rejects(failed, /disk full/);
  assert.deepEqual(ticks.apply(REPO, ticks.start(), store.snapshot()), { a: "old" });

  const next = ticks.change(REPO, "a", "newer", store.save("a", "newer"));
  await settle();
  store.saves[1].finish();
  await next;
  assert.equal(store.data.a, "newer", "a later change is saved after a failure");
});
