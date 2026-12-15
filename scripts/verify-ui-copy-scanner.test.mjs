import { afterEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { scanUiCopy } from "./verify-ui-copy-scanner.mjs";

const fixtureRoots = [];
const fixtureRules = {
  prohibitedBusinessAliases: ["Owner payment", "Owner withdrawal"],
  prohibitedTutorialNarration: ["Select a row to", "Double-click to"],
  publicMarketingExclusions: ["src/features/marketing/"],
};

async function createFixture(files) {
  const projectRoot = await mkdtemp(join(tmpdir(), "nestory-ui-copy-"));
  fixtureRoots.push(projectRoot);

  await Promise.all(
    ["src/app", "src/components", "src/features"].map((sourceRoot) =>
      mkdir(join(projectRoot, ...sourceRoot.split("/")), { recursive: true }),
    ),
  );

  for (const [projectPath, content] of Object.entries(files)) {
    const filePath = join(projectRoot, ...projectPath.split("/"));
    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(filePath, content, "utf8");
  }

  return projectRoot;
}

afterEach(async () => {
  await Promise.all(
    fixtureRoots.splice(0).map((fixtureRoot) =>
      rm(fixtureRoot, { force: true, recursive: true }),
    ),
  );
});

describe("UI copy scanner", () => {
  it("scans only the three UI source roots and supported source files", async () => {
    const projectRoot = await createFixture({
      "scripts/outside.mjs": "Select a row to inspect.",
      "src/app/page.tsx": "Select a row to inspect.",
      "src/app/readme.md": "Select a row to inspect.",
      "src/components/table.ts": "Select a row to inspect.",
      "src/features/units/screen.jsx": "Select a row to inspect.",
      "src/lib/outside.ts": "Select a row to inspect.",
    });

    const findings = await scanUiCopy({ projectRoot, rules: fixtureRules });

    expect(findings.map(({ projectPath }) => projectPath)).toEqual([
      "src/app/page.tsx",
      "src/components/table.ts",
      "src/features/units/screen.jsx",
    ]);
  });

  it("excludes only the configured marketing boundary", async () => {
    const projectRoot = await createFixture({
      "src/features/marketing-tools/screen.tsx": "Select a row to inspect.",
      "src/features/marketing/landing.tsx": "Select a row to inspect.",
    });

    const findings = await scanUiCopy({ projectRoot, rules: fixtureRules });

    expect(findings.map(({ projectPath }) => projectPath)).toEqual([
      "src/features/marketing-tools/screen.tsx",
    ]);
  });

  it("returns stable case-insensitive file and line evidence", async () => {
    const projectRoot = await createFixture({
      "src/features/zeta/screen.tsx": [
        "const heading = 'Units';",
        "  select A ROW to inspect. DOUBLE-CLICK TO open.  ",
      ].join("\n"),
      "src/app/alpha/page.tsx": [
        "export default function Page() {",
        "  return null;",
        "  // Select a row to inspect.",
        "}",
      ].join("\n"),
    });

    await expect(
      scanUiCopy({ projectRoot, rules: fixtureRules }),
    ).resolves.toEqual([
      {
        line: "// Select a row to inspect.",
        lineNumber: 3,
        phrase: "Select a row to",
        projectPath: "src/app/alpha/page.tsx",
      },
      {
        line: "select A ROW to inspect. DOUBLE-CLICK TO open.",
        lineNumber: 2,
        phrase: "Select a row to",
        projectPath: "src/features/zeta/screen.tsx",
      },
      {
        line: "select A ROW to inspect. DOUBLE-CLICK TO open.",
        lineNumber: 2,
        phrase: "Double-click to",
        projectPath: "src/features/zeta/screen.tsx",
      },
    ]);
  });

  it("flags deprecated accounting aliases before operators see them", async () => {
    const projectRoot = await createFixture({
      "src/features/finance/screen.tsx": [
        '<Button>Owner payment</Button>',
        '<Modal title="Owner withdrawal" />',
        '<Button>Owner invoice payment</Button>',
      ].join("\n"),
    });

    const findings = await scanUiCopy({ projectRoot, rules: fixtureRules });

    expect(findings.map(({ phrase }) => phrase)).toEqual([
      "Owner payment",
      "Owner withdrawal",
    ]);
  });

  it("flags new database codes shown by replacing underscores, but allows the tracked baseline", async () => {
    const projectRoot = await createFixture({
      "src/features/known/screen.tsx": "const label = status.replaceAll(\"_\", \" \");",
      "src/features/new/screen.tsx": "<td>{row.sourceType.replace(/_/g, \" \")}</td>",
      "src/features/new/screen.test.tsx": "expect(code.replaceAll(\"_\", \" \")).toBe(x);",
    });

    const findings = await scanUiCopy({
      projectRoot,
      rules: { ...fixtureRules, rawCodeHumanizerBaseline: { "src/features/known/screen.tsx": 1 } },
    });

    expect(findings.map(({ projectPath, phrase }) => [projectPath, phrase])).toEqual([
      ["src/features/new/screen.tsx", "database code shown by replacing underscores"],
    ]);
  });

  it("flags technical report text outside tests, matching case exactly", async () => {
    const projectRoot = await createFixture({
      "src/features/reports/pdf.ts": "drawText(commands, \"SOURCE TRACE\", 0, 0);\nconst header = [\"Source IDs\"];",
      "src/features/reports/pdf.test.ts": "expect(pdf).not.toContain(\"SOURCE TRACE\");",
      "src/features/reports/help.ts": "// Open source trace details in the app.",
    });

    const findings = await scanUiCopy({
      projectRoot,
      rules: { ...fixtureRules, prohibitedTechnicalPhrases: ["SOURCE TRACE", "\"Source IDs\""] },
    });

    expect(findings.map(({ projectPath, lineNumber, phrase }) => [projectPath, lineNumber, phrase])).toEqual([
      ["src/features/reports/pdf.ts", 1, "SOURCE TRACE"],
      ["src/features/reports/pdf.ts", 2, "\"Source IDs\""],
    ]);
  });
});
