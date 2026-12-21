import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdir, mkdtemp, symlink, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {execFileSync} from "node:child_process";
import {isMain} from "../lib/entry.mjs";

test("CLI runs through a linked project folder, including Node 22 without import.meta.main", async t => {
  const dir = await mkdtemp(join(tmpdir(), "entry-"));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const link = join(dir, "project");
  const url = new URL("../lib/entry.mjs", import.meta.url).href;
  const alias = join(dir, "alias");
  await mkdir(link);
  await writeFile(join(link, "probe.mjs"), 'import {isMain} from ' + JSON.stringify(url) + '; if (isMain(import.meta)) console.log("started")');
  try {
    await symlink(link, alias, process.platform === "win32" ? "junction" : "dir");
  } catch (e) {
    if (process.platform === "win32" && e.code === "EPERM") return t.skip("Windows cannot create junctions in this sandbox");
    throw e;
  }
  const entry = join(alias, "probe.mjs");
  assert.ok(isMain({url: pathToFileURL(join(link, "probe.mjs"))}, entry));
  assert.equal(isMain({url}, entry), false);
  assert.equal(isMain({url}, "-"), false);
  assert.equal(execFileSync(process.execPath, [entry], {encoding: "utf8"}).trim(), "started");
});
