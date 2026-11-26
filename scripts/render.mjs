import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {parseArgs} from "node:util";
import {rebuildPublications} from "../lib/publication.mjs";

const {values} = parseArgs({options: {root: {type: "string"}}});
const root = values.root ? resolve(values.root) : fileURLToPath(new URL("../", import.meta.url));
const {daily, weekly} = await rebuildPublications({root});
console.log(`已从本地快照排版 ${daily.length} 期日报、${weekly.length} 期周报`);
