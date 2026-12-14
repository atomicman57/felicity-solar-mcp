import { readFileSync, writeFileSync } from "node:fs";
import ts from "typescript";
// Emit the same pure TS used by Worker queries as small browser ES modules.
for (const [source, output] of [
  ["src/domain/supply.ts", "supply.js"],
  ["src/domain/grid-energy.ts", "grid-energy.js"],
  ["src/lib/dates.ts", "analysis-dates.js"],
] as const) {
  const result = ts
    .transpileModule(readFileSync(source, "utf8"), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2023,
        module: ts.ModuleKind.ESNext,
        verbatimModuleSyntax: true,
      },
    })
    .outputText.replace('"../lib/dates.js"', '"./analysis-dates.js"');
  writeFileSync(
    "cloud/public/" + output,
    "// Generated from " + source + "; run npm run build:browser.\n" + result,
  );
}
