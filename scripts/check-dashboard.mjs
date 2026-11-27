import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { dashboardHtml } from "../src/dashboard.js";

const nonce = "dashboard-check-nonce";
const html = dashboardHtml(nonce);
const opening = '<script nonce="' + nonce + '">';
const start = html.indexOf(opening);
const end = html.indexOf("</script>", start + opening.length);
if (start < 0 || end < 0) throw new Error("Dashboard script block not found");

const outputDirectory = join(dirname(fileURLToPath(import.meta.url)), "..", ".tmp");
await mkdir(outputDirectory, { recursive: true });
await writeFile(join(outputDirectory, "yeshenjiao-dashboard-inline.js"), html.slice(start + opening.length, end), "utf8");
