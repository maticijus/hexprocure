// Re-render every composed graphic: node docs/assets/render.mjs [name-filter]
// Needs Playwright (a repo devDependency) with Chromium installed. Edit items.json or src/template.html, then rerun.
import { chromium } from "playwright";
import sharp from "sharp"; // ships with Next.js; shrinks the PNGs to a 256-colour palette
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const items = JSON.parse(readFileSync(join(here, "items.json"), "utf8"));
const template = readFileSync(join(here, "src/template.html"), "utf8");
const filter = process.argv[2] ?? "";
const mark = '<img src="../logo.svg" alt="">';

const bodies = {
  banner: (i) => `<div class="bar"></div><div class="banner"><div class="t"><div class="brand">${mark}<span>github.com/maticijus/hexprocure</span></div><h1>${i.title}</h1><p>${i.line}</p></div><div class="pic"></div></div>`,
  card: (i) => `<div class="card"><div class="t"><div class="k mono">${i.k}</div><h1>${i.title}</h1><p>${i.line}</p><div class="foot">${mark}<span>HexProcure</span></div></div><div class="pic"></div></div>`,
  thumb: (i) => `<div class="thumb"><div class="pic"></div><div class="plate"><h1>${i.title}</h1></div><div class="brand">${mark}<span>HexProcure</span></div><div class="acc"></div></div>`,
  avatar: () => `<div class="avatar"><img src="../logo.svg" alt="HexProcure"></div>`,
};

const browser = await chromium.launch();
for (const i of items.filter((x) => x.out.includes(filter))) {
  const html = template
    .replaceAll("{{w}}", i.w).replaceAll("{{h}}", i.h).replaceAll("{{pic}}", i.pic).replaceAll("{{pos}}", i.pos ?? "50%")
    .replaceAll("{{title}}", i.title).replace("{{body}}", bodies[i.kind](i));
  const src = join(here, "src", i.out.replace(".png", ".html"));
  writeFileSync(src, html);
  const page = await browser.newPage({ viewport: { width: i.w, height: i.h } });
  await page.goto("file://" + src);
  const shot = await page.screenshot();
  await sharp(shot).png({ palette: true, quality: 85, effort: 10 }).toFile(join(here, i.out));
  await page.close();
  console.log("rendered", i.out);
}
await browser.close();
