import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOTS = ["src/app", "src/components"];
// Scaffold page that is not product UI, and the brand name that is never translated.
const ALLOWED_FILES = new Set(["src/app/page.tsx"]);
const ALLOWED_TEXT = new Set(["HexProcure"]);
const TEXT_ATTRS = new Set(["placeholder", "aria-label", "title", "alt", "label"]);

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return tsxFiles(full);
    return full.endsWith(".tsx") && !full.endsWith(".test.tsx") ? [full] : [];
  });
}

function hardcoded(file: string): string[] {
  const src = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const hasWords = (s: string) => /[A-Za-z]{3,}/.test(s) && !ALLOWED_TEXT.has(s.trim());
  const at = (n: ts.Node) => `${file}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
  const visit = (n: ts.Node) => {
    if (ts.isJsxText(n) && hasWords(n.text)) found.push(`${at(n)} text "${n.text.trim()}"`);
    if (
      ts.isJsxAttribute(n) &&
      TEXT_ATTRS.has(n.name.getText()) &&
      n.initializer &&
      ts.isStringLiteral(n.initializer) &&
      hasWords(n.initializer.text)
    ) {
      found.push(`${at(n)} ${n.name.getText()}="${n.initializer.text}"`);
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
  return found;
}

describe("no hardcoded UI strings", () => {
  it("wraps every JSX text node and text attribute in t()", () => {
    const offenders = ROOTS.flatMap(tsxFiles)
      .filter((f) => !ALLOWED_FILES.has(f))
      .flatMap(hardcoded);
    expect(offenders).toEqual([]);
  });
});
