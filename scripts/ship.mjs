import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {readFileSync} from "node:fs";
import {setTimeout as wait} from "node:timers/promises";
import {reportDay} from "../lib/catalog.mjs";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const env = {...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never"};
if (process.platform === "win32") {
  delete env.GIT_SSH_COMMAND;
  env.GIT_SSH = "C:/Windows/System32/OpenSSH/ssh.exe";
  env.GIT_SSH_VARIANT = "ssh";
}
const git = (...args) => execFileSync("git", args, {cwd, env, encoding: "utf8", timeout: 90000,
  stdio: ["ignore", "pipe", "inherit"]}).trim();
const target = /^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https:\/\/github\.com\/)likeumr\/ai-game-competitions(?:\.git)?$/i;
for (const args of [[], ["--push"]]) {
  if (!target.test(git("remote", "get-url", ...args, "--all", "origin"))) throw Error("请核对 origin，禁止向其他仓库推送");
}
if (git("branch", "--show-current") !== "main" || git("status", "--porcelain"))
  throw Error("请在干净的 main 上执行，保护本地修改");
const head = git("rev-parse", "HEAD");
const remote = () => git("ls-remote", "--exit-code", "origin", "refs/heads/main").split(/\s/)[0];
if (process.argv.includes("--preflight")) {
  if (remote() !== head) throw Error("请先同步 main，检查未发布的本地提交");
  git("push", "--dry-run", "origin", "HEAD:refs/heads/main");
  console.log("已检查 main 和远端写入通道", head);
} else {
  const latest = JSON.parse(readFileSync(new URL("../data/latest.json", import.meta.url), "utf8"));
  if (latest.date !== reportDay(new Date()) || !latest.reviewedAt || latest.reviewedAt !== latest.asOf)
    throw Error("未生成当天复核稿");
  for (let n = 1; n <= 3; ++n) {
    try {
      git("push", "origin", "HEAD:refs/heads/main");
      if (remote() !== head) throw Error("远端 main 与本地提交不同，请重新同步复查");
      break;
    } catch (e) {
      if (n === 3) throw e;
      console.warn("第 " + n + " 次推送或远端检查失败，准备重试");
      await wait(n * 5000);
    }
  }
  console.log("已确认远端 main", head);
  execFileSync(process.execPath, ["scripts/check-pages.mjs", "--today", "--wait"], {cwd, stdio: "inherit"});
}
