import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const messages = JSON.parse(
  fs.readFileSync(path.join(root, "src/locales/en.json"), "utf8"),
).messages;
const missing = new Map();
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
        if (!messages[key]) missing.set(key, path.relative(root, filename));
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
  console.error(`Missing English translations: ${missing.size}`);
} else console.log("English interface translations complete.");
process.exitCode = missing.size ? 1 : 0;
