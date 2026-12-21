import {existsSync, realpathSync} from "node:fs";
import {fileURLToPath} from "node:url";

// Node resolves module URLs through junctions, while argv may still name the original drive.
export function isMain(meta, entry = process.argv[1]) {
  if (typeof meta.main === "boolean") return meta.main;
  return Boolean(entry && existsSync(entry) &&
    realpathSync(entry) === realpathSync(fileURLToPath(meta.url)));
}
