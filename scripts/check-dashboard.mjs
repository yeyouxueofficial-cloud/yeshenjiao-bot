import { writeFile } from "node:fs/promises";
import { dashboardHtml } from "../src/dashboard.js";

const nonce = "dashboard-check-nonce";
const html = dashboardHtml(nonce);
const opening = '<script nonce="' + nonce + '">';
const start = html.indexOf(opening);
const end = html.indexOf("</script>", start + opening.length);
if (start < 0 || end < 0) throw new Error("Dashboard script block not found");
await writeFile("/tmp/yeshenjiao-dashboard-inline.js", html.slice(start + opening.length, end), "utf8");
