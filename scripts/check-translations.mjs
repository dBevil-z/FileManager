import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const locales = path.join(root, "src/locales");
const readLocale = (file) =>
  JSON.parse(fs.readFileSync(path.join(locales, file), "utf8"));
const { messages } = readLocale("en.json");
const missing = new Map();

function placeholders(text) {
  return (text.match(/\{\d+\}/g) ?? []).sort().join();
}

const files = fs.readdirSync(locales).filter((file) => file.endsWith(".json"));
for (const file of files) {
  const resource = readLocale(file);
  const { locale, name, complete, messages: translations } = resource;
  if (file !== locale + ".json" || !name?.trim() || complete !== true)
    missing.set(file, "Invalid locale metadata");
  if (locale === "zh-CN") continue;
  for (const key of Object.keys(messages)) {
    const value = translations[key];
    if (typeof value !== "string" || !value.trim())
      missing.set(`${file}: ${key}`, "Missing translation");
    else if (placeholders(value) !== placeholders(key))
      missing.set(`${file}: ${key}`, "Mismatched placeholders");
  }
  for (const key of Object.keys(translations)) {
    if (!Object.hasOwn(messages, key))
      missing.set(`${file}: ${key}`, "Unknown translation key");
  }
}
function walk(directory) {
  for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, item.name);
    if (item.isDirectory()) {
      if (!["test", "locales"].includes(item.name)) walk(filename);
      continue;
    }
    if (!/\.tsx?$/.test(item.name) || /\.test\./.test(item.name)) continue;
    const source = ts.createSourceFile(
      filename,
      fs.readFileSync(filename, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    function visit(node) {
      if (ts.isJsxText(node) && /[\u3400-\u9fff]/u.test(node.text))
        missing.set(
          node.text.trim(),
          `${path.relative(root, filename)}: use t() in JSX`,
        );
      if (
        ts.isTemplateExpression(node) &&
        /[\u3400-\u9fff]/u.test(
          node.head.text +
            node.templateSpans.map((span) => span.literal.text).join(""),
        )
      ) {
        missing.set(
          "Use t() with numbered substitutions instead of interpolated Chinese labels",
          path.relative(root, filename),
        );
      }
      // Include dynamic labels in arrays/maps and host validation messages, not only literal t() calls.
      if (
        (ts.isStringLiteral(node) ||
          ts.isNoSubstitutionTemplateLiteral(node)) &&
        /[\u3400-\u9fff]/u.test(node.text)
      ) {
        const key = node.text.trim();
        if (ts.isJsxAttribute(node.parent) || ts.isJsxExpression(node.parent))
          missing.set(key, `${path.relative(root, filename)}: use t() in JSX`);
        else if (!messages[key])
          missing.set(key, path.relative(root, filename));
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
}
walk(path.join(root, "src"));
if (process.argv.includes("--json"))
  console.log(JSON.stringify([...missing.keys()], null, 2));
else if (missing.size) {
  for (const [key, filename] of missing) console.error(`${filename}: ${key}`);
  console.error(`Translation errors: ${missing.size}`);
} else
  console.log(
    `Checked ${Object.keys(messages).length} interface messages across ${files.length} languages.`,
  );
process.exitCode = missing.size ? 1 : 0;
