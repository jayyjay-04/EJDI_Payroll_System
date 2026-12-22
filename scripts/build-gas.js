/* eslint-disable no-console */
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const ROOT_DIR = path.resolve(__dirname, "..");
const FRONTEND_DIR = path.join(ROOT_DIR, "src", "frontend");
const JS_ROOT = path.join(FRONTEND_DIR, "js");
const DIST_DIR = path.join(ROOT_DIR, "dist");
const GAS_DIST_DIR = path.join(ROOT_DIR, "gas-dist");

const PAGES = [
  { src: path.join(FRONTEND_DIR, "Auth", "Login.html"), out: "Login.html" },
  {
    src: path.join(FRONTEND_DIR, "Dashboard", "Landing_Page", "Landing_Page.html"),
    out: "Landing_Page.html",
  },
  {
    src: path.join(FRONTEND_DIR, "Modules", "Master_Data", "Master_Data.html"),
    out: "Master_Data.html",
  },
  {
    src: path.join(FRONTEND_DIR, "Modules", "Attendance_DTR", "Attendance_DTR.html"),
    out: "Attendance_DTR.html",
  },
  {
    src: path.join(FRONTEND_DIR, "Modules", "DTR_Audit", "DTR_Audit.html"),
    out: "DTR_Audit.html",
  },
  {
    src: path.join(FRONTEND_DIR, "Modules", "Payroll_Generation", "Payroll_Generation.html"),
    out: "Payroll_Generation.html",
  },
  {
    src: path.join(FRONTEND_DIR, "Modules", "Reports_Payslips", "Reports_Payslips.html"),
    out: "Reports_Payslips.html",
  },
];

function toPosix(p) {
  return p.split(path.sep).join("/");
}

/**
 * Recursively collects a JS module and all of its relative ES-module dependencies
 * in topological order (dependencies first, entry module last).
 */
function collectModuleGraph(entryFiles) {
  const visited = new Set();
  const ordered = [];

  function visit(absFile) {
    const normalized = path.normalize(absFile);
    if (visited.has(normalized)) return;
    visited.add(normalized);

    if (!fs.existsSync(normalized)) {
      throw new Error(`Missing compiled JS module: ${normalized}`);
    }

    const code = fs.readFileSync(normalized, "utf8");
    const importRegex = /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?["'](\.[^"']+)["']/g;
    let match;
    while ((match = importRegex.exec(code)) !== null) {
      const depPath = path.resolve(path.dirname(normalized), match[1]);
      visit(depPath);
    }

    ordered.push({ file: normalized, code });
  }

  for (const entry of entryFiles) {
    visit(entry);
  }
  return ordered;
}

/**
 * Converts compiled ES2020 module syntax into CommonJS (require/exports) for bundling.
 */
function esmToCjs(code, modFile) {
  const resolveId = (relSpec) => {
    const resolved = path.resolve(path.dirname(modFile), relSpec);
    return JSON.stringify(toPosix(path.relative(JS_ROOT, resolved)));
  };

  let out = code;
  // Re-exports: export { a, b as c } from "./dep.js";
  out = out.replace(
    /export\s*\{([^}]+)\}\s*from\s*["'](\.[^"']+)["']\s*;?/g,
    (_, specifiers, relSpec) => {
      const id = resolveId(relSpec);
      const assigns = specifiers
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => {
          const parts = s.split(/\s+as\s+/);
          const orig = parts[0].trim();
          const alias = (parts[1] || orig).trim();
          return `exports[${JSON.stringify(alias)}] = _re[${JSON.stringify(orig)}];`;
        })
        .join(" ");
      return `(function(){ var _re = require(${id}); ${assigns} })();`;
    }
  );

  // Named imports: import { a, b as c } from "./dep.js";
  out = out.replace(
    /import\s*\{([^}]+)\}\s*from\s*["'](\.[^"']+)["']\s*;?/g,
    (_, specifiers, relSpec) => {
      const id = resolveId(relSpec);
      const mapped = specifiers
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => s.replace(/\s+as\s+/g, ": "))
        .join(", ");
      return `const { ${mapped} } = require(${id});`;
    }
  );

  // Side-effect imports: import "./dep.js";
  out = out.replace(/import\s+["'](\.[^"']+)["']\s*;?/g, (_, relSpec) => {
    return `require(${resolveId(relSpec)});`;
  });

  // Empty export marker: export {};
  out = out.replace(/export\s*\{\s*\}\s*;?/g, "");

  // Exported functions: export [async] function name(...)
  out = out.replace(/export\s+(async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(/g, (_, asyncKw, name) => {
    return `exports.${name} = ${name}; ${asyncKw || ""}function ${name}(`;
  });

  // Exported const/let/var: export const NAME =
  out = out.replace(/export\s+(const|let|var)\s+([A-Za-z0-9_$]+)\s*=/g, (_, decl, name) => {
    return `${decl} ${name} = exports.${name} =`;
  });

  return out;
}

/**
 * Bundles entry ES modules into a self-contained browser script with an inline module registry.
 */
function bundleEntryScripts(entryFiles) {
  const graph = collectModuleGraph(entryFiles);
  const moduleDefs = [];

  for (const mod of graph) {
    const relId = toPosix(path.relative(JS_ROOT, mod.file));
    const cjsCode = esmToCjs(mod.code, mod.file);
    moduleDefs.push(
      `mods[${JSON.stringify(relId)}] = function(require, module, exports) {\n${cjsCode}\n};`
    );
  }

  const entryIds = entryFiles.map((f) => JSON.stringify(toPosix(path.relative(JS_ROOT, f))));
  const bundled = [
    "(function () {",
    "  var mods = {};",
    "  var cache = {};",
    "  function req(id) {",
    "    if (cache[id]) return cache[id].exports;",
    "    if (!mods[id]) throw new Error('Missing bundled module: ' + id);",
    "    var m = { exports: {} };",
    "    cache[id] = m;",
    "    mods[id](req, m, m.exports);",
    "    return m.exports;",
    "  }",
    ...moduleDefs,
    ...entryIds.map((id) => `  req(${id});`),
    "})();",
  ].join("\n");

  return bundled.replace(/<\/script>/gi, "<\\/script>");
}

function buildHtmlPage(page) {
  let html = fs.readFileSync(page.src, "utf8");
  const pageDir = path.dirname(page.src);

  // 1. Inject GAS Web App base URL + verified session + nav rewriter right after <title>...</title>
  html = html.replace(
    /(<title>[\s\S]*?<\/title>)/i,
    `$1\n    <script>window.__GAS_APP_URL__ = "<?= gasAppUrl ?>";</script>\n    <script>window.__GAS_SESSION_TOKEN__ = "<?= sessionToken ?>";</script>\n    <script>window.__GAS_SESSION__ = <?!= sessionJson ?>;</script>\n    <script>(function(){var base=window.__GAS_APP_URL__||"";var t=window.__GAS_SESSION_TOKEN__||"";if(!base||!t)return;var pageMap={"Login.html":"Login","Landing_Page.html":"Landing_Page","Master_Data.html":"Master_Data","Attendance_DTR.html":"Attendance_DTR","DTR_Audit.html":"DTR_Audit","Payroll_Generation.html":"Payroll_Generation","Reports_Payslips.html":"Reports_Payslips"};function navTo(p){return base+"?page="+p+"&token="+encodeURIComponent(t);}function rewrite(){document.querySelectorAll('a[href]').forEach(function(a){var href=a.getAttribute("href")||"";if(/^(https?:\\/\\/|javascript:|mailto:|#)/.test(href))return;var m=href.match(/([^\\/]+\\.html)/i);if(!m)return;var p=pageMap[m[1]];if(!p)return;a.setAttribute("target","_top");a.setAttribute("href",navTo(p));});}rewrite();document.addEventListener("DOMContentLoaded",rewrite);window.addEventListener("load",rewrite);})();</script>`
  );

  // 2. Rewrite inline <head> auth guard redirect to GAS ?page=Login
  html = html.replace(
    /window\.location\.replace\(["']\.\.\/\.\.\/Auth\/Login\.html["']\)/g,
    'window.location.replace("<?= gasAppUrl ?>?page=Login")'
  );

  // 3. Inline local CSS <link rel="stylesheet" href="...">
  html = html.replace(
    /<link\s+rel=["']stylesheet["']\s+href=["']([^"']+)["']\s*\/?>/gi,
    (full, href) => {
      if (/^https?:\/\//i.test(href)) return full;
      const cssPath = path.resolve(pageDir, href);
      if (!fs.existsSync(cssPath)) {
        throw new Error(`Missing CSS file referenced in ${page.out}: ${cssPath}`);
      }
      const cssContent = fs.readFileSync(cssPath, "utf8");
      return `<style>\n${cssContent}\n</style>`;
    }
  );

  // 4. Inline local <img> assets as base64 data URIs
  html = html.replace(
    /(<img\b[^>]*\bsrc=["'])([^"']+)(["'][^>]*>)/gi,
    (full, prefix, src, suffix) => {
      if (/^(https?:|data:)/i.test(src)) return full;
      const imgPath = path.resolve(pageDir, src);
      if (!fs.existsSync(imgPath)) {
        throw new Error(`Missing image asset referenced in ${page.out}: ${imgPath}`);
      }
      const ext = path.extname(imgPath).toLowerCase().replace(".", "");
      const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : `image/${ext || "png"}`;
      const b64 = fs.readFileSync(imgPath).toString("base64");
      return `${prefix}data:${mime};base64,${b64}${suffix}`;
    }
  );

  // 5. Collect and bundle <script type="module" src="..."> tags
  const entryScripts = [];
  html = html.replace(
    /<script\s+type=["']module["']\s+src=["']([^"']+)["']\s*><\/script>/gi,
    (full, src) => {
      if (/^https?:\/\//i.test(src)) return full;
      const jsPath = path.resolve(pageDir, src);
      entryScripts.push(jsPath);
      return "";
    }
  );

  if (entryScripts.length > 0) {
    const bundle = bundleEntryScripts(entryScripts);
    html = html.replace(/<\/body>/i, `<script>\n${bundle}\n</script>\n  </body>`);
  }

  fs.writeFileSync(path.join(GAS_DIST_DIR, page.out), html, "utf8");
  console.log(`Built gas-dist/${page.out} (${entryScripts.length} entry script(s) bundled)`);
}

function main() {
  console.log("1/4 Compiling frontend TypeScript...");
  execSync("npx tsc -p tsconfig.frontend.json", { cwd: ROOT_DIR, stdio: "inherit" });

  console.log("2/4 Compiling backend TypeScript...");
  execSync("npx tsc -p tsconfig.json", { cwd: ROOT_DIR, stdio: "inherit" });

  console.log("3/4 Preparing gas-dist/...");
  fs.rmSync(GAS_DIST_DIR, { recursive: true, force: true });
  fs.mkdirSync(GAS_DIST_DIR, { recursive: true });

  fs.copyFileSync(path.join(DIST_DIR, "Code.js"), path.join(GAS_DIST_DIR, "Code.js"));
  fs.copyFileSync(
    path.join(DIST_DIR, "appsscript.json"),
    path.join(GAS_DIST_DIR, "appsscript.json")
  );
  console.log("Copied Code.js and appsscript.json into gas-dist/");

  console.log("4/4 Bundling HTML, CSS, and JS into gas-dist/...");
  for (const page of PAGES) {
    buildHtmlPage(page);
  }

  console.log("Done! gas-dist/ is ready for clasp push.");
}

main();
