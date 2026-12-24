// Renders public/hero/*.webp with an installed Chrome.
//   npm i --no-save playwright-core && node scripts/hero-bowls/render.mjs [size] [samples] [name...]
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const [size = "1000", samples = "120", ...only] = process.argv.slice(2);
const names = only.length ? only : ["paneer-biryani", "veg-hakka-noodles", "dal-makhani", "raita", "veg-manchurian", "jeera-rice"];
const out = process.env.HERO_OUT ?? path.join(root, "public/hero");
const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? pathToFileURL(process.env.PLAYWRIGHT_CORE).href : "playwright-core");

const page = `<!doctype html><script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script><script type="module" src="/scripts/hero-bowls/scene.js"></script>`;
const server = createServer(async (request, response) => {
  const url = new URL(request.url, "http://x").pathname;
  if (url === "/") return response.setHeader("content-type", "text/html").end(page);
  const file = path.join(root, url);
  const allowed = ["node_modules/three", "scripts/hero-bowls"].some((dir) => file.startsWith(path.join(root, dir) + path.sep));
  try {
    if (!allowed) throw new Error("not served");
    response.setHeader("content-type", "text/javascript").end(await readFile(file));
  } catch {
    response.writeHead(404).end();
  }
}).listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));

const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
try {
  await mkdir(out, { recursive: true });
  const tab = await browser.newPage();
  tab.on("pageerror", (error) => console.error(error.message));
  tab.on("console", (message) => message.type() === "error" && console.error(message.text()));
  await tab.goto(`http://127.0.0.1:${server.address().port}/`);
  await tab.waitForFunction("window.ready", null, { timeout: 20_000 });
  for (const name of names) {
    const started = Date.now();
    const { url, width, height } = await tab.evaluate(([n, s, c]) => window.renderBowl(n, s, c, 0.86), [name, Number(size), Number(samples)]);
    const data = Buffer.from(url.split(",")[1], "base64");
    await writeFile(path.join(out, `${name}.webp`), data);
    console.log(name, `${Math.round(data.length / 1024)} KB`, `${width}x${height}`, `${Date.now() - started} ms`);
  }
} finally {
  await browser.close();
  server.close();
}
