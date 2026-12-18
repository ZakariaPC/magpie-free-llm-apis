import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative: string) => readFileSync(join(root, relative), "utf8");
const exists = (relative: string) => existsSync(join(root, relative));

describe("package manifest", () => {
  test("declares a page plugin with the magpie-page keyword", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.name).toBe("magpie-free-llm-apis");
    expect(pkg.type).toBe("module");
    expect(pkg.keywords).toContain("magpie-page");
    expect(pkg.keywords).toContain("magpie");
    expect(pkg.main).toBe("./index.ts");
    expect(exists("index.ts")).toBe(true);

    expect(pkg.magpie.page.title).toBe("Free APIs");
    expect(pkg.magpie.page.file).toBe("page/index.html");
    expect(exists("page/index.html")).toBe(true);
    expect(pkg.magpie.page.icon).toBe("page/icon.svg");
    expect(exists("page/icon.svg")).toBe(true);
    expect(pkg.magpie.page.service).toEqual({ port: 3498, option: "port" });
    expect(pkg.magpie.options.port).toBe(3498);
    expect(pkg.magpie.permissions).toEqual(["providers:list"]);

    expect(pkg.magpie.icon.startsWith("data:image/svg+xml;base64,")).toBe(true);
    const icon = Buffer.from(pkg.magpie.icon.split(",")[1], "base64").toString("utf8");
    expect(icon).toContain("<svg");
    expect(icon).toContain("Free APIs");

    for (const entry of ["index.ts", "serve.ts", "src/", "data/", "page/", "ui/", "README.md"]) {
      expect(pkg.files).toContain(entry);
    }
    expect(pkg.dependencies).toBeUndefined();
  });

  test("ships the curated providers file", () => {
    expect(exists("data/extra-providers.json")).toBe(true);
    const extras = JSON.parse(read("data/extra-providers.json")) as Array<{ id?: string; baseUrl?: string }>;
    expect(Array.isArray(extras)).toBe(true);
    expect(extras.length).toBeGreaterThan(0);
    for (const entry of extras) {
      expect(typeof entry.id).toBe("string");
      expect(entry.baseUrl).toMatch(/^https:\/\//);
    }
  });

  test("index.ts exports only the OpenCode v1 host object", async () => {
    const mod = await import("../index.ts");
    expect(Object.keys(mod)).toEqual(["default"]);
    expect(mod.default.id).toBe("magpie-free-llm-apis");
    expect(typeof mod.default.server).toBe("function");
  });
});

describe("page assets", () => {
  test("launcher page uses only external classic scripts and the bridge", () => {
    const html = read("page/index.html");
    expect(html).toContain('<script src="_magpie/bridge.js"></script>');
    expect(html).toContain('<script src="boot.js"></script>');
    expect(html).not.toMatch(/type=["']module["']/i);
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?\S[\s\S]*?<\/script>/i);
    expect(exists("page/boot.js")).toBe(true);
  });

  test("service UI uses relative assets and no inline scripts", () => {
    const html = read("ui/app.html");
    expect(html).toContain('<script src="bridge.js"></script>');
    expect(html).toContain('<script src="app.js"></script>');
    expect(html).toContain('<link rel="stylesheet" href="style.css">');
    expect(html).toContain('<link rel="icon" href="icon.svg" type="image/svg+xml">');
    expect(html).not.toMatch(/type=["']module["']/i);
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?\S[\s\S]*?<\/script>/i);
    expect(html).not.toMatch(/(?:src|href)=["']\//);
    expect(html).toContain("__FREE_APIS_TOKEN__");
    expect(html).toContain("__FREE_APIS_THEME__");
    expect(html).toContain("__FREE_APIS_LANG__");
    expect(html).toContain("__FREE_APIS_TOKENS__");
    expect(html).toContain("__FREE_APIS_TITLE__");

    for (const file of ["ui/app.js", "ui/bridge.js", "ui/style.css", "ui/icon.svg"]) {
      expect(exists(file)).toBe(true);
    }
  });

  test("classic scripts compile without top-level await or syntax errors", () => {
    for (const file of ["page/boot.js", "ui/bridge.js", "ui/app.js"]) {
      const source = read(file);
      expect(() => new Function(source)).not.toThrow();
    }
  });

  test("service UI calls relative API routes for magpie web compatibility", () => {
    const app = read("ui/app.js");
    expect(app).toContain('"api/providers"');
    expect(app).toContain('"api/open"');
    expect(app).toContain('"api/import"');
    expect(app).not.toContain('"/api/');
    expect(app).not.toContain("'/api/");
    expect(app).toContain('bridge.read("providers:list"');
  });

  test("the sidebar icon is a transparent monochrome outline", () => {
    const icon = read("page/icon.svg");
    expect(icon).toContain('viewBox="0 0 24 24"');
    expect(icon).toContain('fill="none"');
    expect(icon).toContain('stroke-width="2"');
    expect(icon).toContain('stroke-linecap="round"');
    expect(icon).toContain('stroke-linejoin="round"');
    expect(icon).toContain("currentColor");
    // No coloured background or filled box behind the glyph.
    expect(icon).not.toMatch(/<rect[^>]*fill="#/i);
    expect(icon).not.toMatch(/fill="#[0-9a-f]{3,8}"/i);
    expect(icon).not.toMatch(/<rect/i);
    // A readable mark in a dark sidebar, where currentColor does not reach
    // a picture.
    expect(icon).toContain("prefers-color-scheme: dark");
    expect(icon).toContain("#e5e5e5");
    expect(icon).toContain("#1f2937");
  });

  test("the package icon is the same outline", () => {
    const pkg = JSON.parse(read("package.json"));
    const decoded = Buffer.from(pkg.magpie.icon.split(",")[1], "base64").toString("utf8");
    expect(decoded).toContain('viewBox="0 0 24 24"');
    expect(decoded).toContain('fill="none"');
    expect(decoded).not.toMatch(/<rect/i);
    expect(decoded).not.toMatch(/fill="#[0-9a-f]{3,8}"/i);
  });

  test("the service UI draws the provider icon with a letter fallback", () => {
    const app = read("ui/app.js");
    expect(app).toContain("provider-icon");
    expect(app).toContain("provider-icon-letter");
    expect(app).toContain('img.loading = "lazy"');
    expect(app).toContain('img.decoding = "async"');
    expect(app).toContain("img.width = 28");
    expect(app).toContain("img.height = 28");
    expect(app).toContain('img.addEventListener("error"');

    const css = read("ui/style.css");
    expect(css).toContain(".provider-icon");
    expect(css).toContain(".provider-icon-letter");
  });

  test("launcher forwards theme, language, tokens, port and magpie.service", () => {
    const boot = read("page/boot.js");
    expect(boot).toContain("window.magpie?.service");
    expect(boot).toContain("magpie?.options?.get");
    expect(boot).toContain('query.set("theme", theme)');
    expect(boot).toContain('query.set("lang", lang)');
    expect(boot).toContain('query.set("tokens"');
    expect(boot).toContain("location.replace(url.href)");
  });
});
