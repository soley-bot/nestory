import { readFile, readdir } from "node:fs/promises";
import { extname, join, relative, sep } from "node:path";

const sourceRoots = ["src/app", "src/components", "src/features"];
const sourceExtensions = new Set([".js", ".jsx", ".ts", ".tsx"]);

function toProjectPath(projectRoot, filePath) {
  return relative(projectRoot, filePath).split(sep).join("/");
}

async function findSourceFiles({ directory, projectRoot, rules }) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = join(directory, entry.name);

      if (entry.isDirectory()) {
        return findSourceFiles({ directory: entryPath, projectRoot, rules });
      }

      const projectPath = toProjectPath(projectRoot, entryPath);
      const isExcluded = rules.publicMarketingExclusions.some((prefix) =>
        projectPath.startsWith(prefix),
      );

      if (!sourceExtensions.has(extname(entry.name)) || isExcluded) {
        return [];
      }

      return [entryPath];
    }),
  );

  return files.flat();
}

// Turning a database code into text by swapping "_" for " " shows people
// names like "payment allocation" or "single space". Map codes to plain labels.
const rawCodeHumanizerPattern =
  /\.replaceAll\(\s*["'`]_["'`]\s*,\s*["'`] ["'`]\s*\)|\.replace\(\s*\/_\/g\s*,\s*["'`] ["'`]\s*\)/;
export const rawCodeHumanizerPhrase = "database code shown by replacing underscores";

export async function scanUiCopy({ projectRoot, rules }) {
  const prohibitedPhrases = [
    ...(rules.prohibitedTutorialNarration ?? []),
    ...(rules.prohibitedBusinessAliases ?? []),
  ];
  // Exact, case-sensitive text that only appears when database or audit detail
  // is written into a screen, PDF or Excel. Tests may name it to assert absence.
  const technicalPhrases = rules.prohibitedTechnicalPhrases ?? [];
  const humanizerBaseline = rules.rawCodeHumanizerBaseline ?? {};
  const sourceFiles = (
    await Promise.all(
      sourceRoots.map((sourceRoot) =>
        findSourceFiles({
          directory: join(projectRoot, sourceRoot),
          projectRoot,
          rules,
        }),
      ),
    )
  )
    .flat()
    .sort();
  const findings = [];

  for (const filePath of sourceFiles) {
    const projectPath = toProjectPath(projectRoot, filePath);
    const lines = (await readFile(filePath, "utf8")).split(/\r?\n/);
    const isTestFile = /\.test\.[jt]sx?$/.test(projectPath);
    const humanizerLines = isTestFile ? [] : lines.flatMap((line, lineIndex) =>
      rawCodeHumanizerPattern.test(line) ? [lineIndex] : []);

    // Existing uses are tracked in config; any new one fails the check.
    if (humanizerLines.length > (humanizerBaseline[projectPath] ?? 0)) {
      for (const lineIndex of humanizerLines) {
        findings.push({
          line: lines[lineIndex].trim(),
          lineNumber: lineIndex + 1,
          phrase: rawCodeHumanizerPhrase,
          projectPath,
        });
      }
    }

    for (const [lineIndex, line] of lines.entries()) {
      if (!isTestFile) {
        for (const phrase of technicalPhrases) {
          if (line.includes(phrase)) {
            findings.push({ line: line.trim(), lineNumber: lineIndex + 1, phrase, projectPath });
          }
        }
      }
      for (const phrase of prohibitedPhrases) {
        if (line.toLowerCase().includes(phrase.toLowerCase())) {
          findings.push({
            line: line.trim(),
            lineNumber: lineIndex + 1,
            phrase,
            projectPath,
          });
        }
      }
    }
  }

  return findings;
}
