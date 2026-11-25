import { writeFile } from "node:fs/promises";
import { dashboardHtml } from "../src/dashboard.js";

const html = dashboardHtml();
const start = html.indexOf("<script>");
const end = html.indexOf("</script>", start + 8);
if (start < 0 || end < 0) throw new Error("Dashboard script block not found");
await writeFile("/tmp/yeshenjiao-dashboard-inline.js", html.slice(start + 8, end), "utf8");
