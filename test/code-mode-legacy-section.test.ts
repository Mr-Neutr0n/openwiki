import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";

import { upsertCodeModeAgentSnippet } from "../src/code-mode.ts";

// The marker-based upsert only ever replaced content between OPENWIKI:START/END.
// A repository whose AGENTS.md carried an *unmarked* `## OpenWiki` section — from
// a version predating the markers, or hand-copied — got a second one appended,
// and every later run preserved the pair: the managed block refreshed in place,
// the legacy one never detected again (issue #361).
//
// openwiki's own AGENTS.md and CLAUDE.md shipped in exactly that state; they are
// cleaned up in this PR and the last test guards against a regression.

const SNIPPET = [
  "<!-- OPENWIKI:START -->",
  "",
  "## OpenWiki",
  "",
  "Managed content.",
  "",
  "<!-- OPENWIKI:END -->",
].join("\n");

const LEGACY = [
  "## OpenWiki",
  "",
  "This repository has documentation located in the /openwiki directory.",
  "",
  "Start here:",
  "",
  "- [OpenWiki quickstart](openwiki/quickstart.md)",
].join("\n");

function countHeadings(content: string): number {
  return content
    .split("\n")
    .filter((line) => line.trimEnd() === "## OpenWiki").length;
}

describe("upsertCodeModeAgentSnippet", () => {
  test("an empty file gets the managed block", () => {
    const result = upsertCodeModeAgentSnippet("", SNIPPET);

    expect(result).toContain("<!-- OPENWIKI:START -->");
    expect(countHeadings(result)).toBe(1);
  });

  test("an existing managed block is refreshed in place, not duplicated", () => {
    const stale = SNIPPET.replace("Managed content.", "Old managed content.");
    const result = upsertCodeModeAgentSnippet(`# Project\n\n${stale}\n`, SNIPPET);

    expect(result).toContain("Managed content.");
    expect(result).not.toContain("Old managed content.");
    expect(countHeadings(result)).toBe(1);
    expect(result).toContain("# Project");
  });

  test("a legacy section is replaced rather than appended beside", () => {
    const result = upsertCodeModeAgentSnippet(LEGACY, SNIPPET);

    expect(countHeadings(result)).toBe(1);
    expect(result).not.toContain("/openwiki directory");
    expect(result).toContain("<!-- OPENWIKI:START -->");
  });

  test("legacy section AND managed block converge to one — the repo's own state", () => {
    // This is the case the previous implementation could never recover from:
    // the marker branch returned early, so the legacy half survived every run.
    const content = [LEGACY, "", SNIPPET, ""].join("\n");
    const result = upsertCodeModeAgentSnippet(content, SNIPPET);

    expect(countHeadings(result)).toBe(1);
    expect(result).not.toContain("/openwiki directory");
    expect(result.match(/<!-- OPENWIKI:START -->/gu)).toHaveLength(1);
  });

  test("running twice is idempotent", () => {
    const once = upsertCodeModeAgentSnippet([LEGACY, "", SNIPPET].join("\n"), SNIPPET);
    const twice = upsertCodeModeAgentSnippet(once, SNIPPET);

    expect(twice).toBe(once);
    expect(countHeadings(twice)).toBe(1);
  });

  test("surrounding content is preserved on both sides", () => {
    const content = [
      "# Project",
      "",
      "Intro paragraph.",
      "",
      LEGACY,
      "",
      "## Development",
      "",
      "Run the tests with pnpm test.",
    ].join("\n");
    const result = upsertCodeModeAgentSnippet(content, SNIPPET);

    expect(result).toContain("# Project");
    expect(result).toContain("Intro paragraph.");
    expect(result).toContain("## Development");
    expect(result).toContain("Run the tests with pnpm test.");
    expect(result).not.toContain("Start here:");
    expect(countHeadings(result)).toBe(1);
  });

  test("deeper subsections belong to the legacy section and go with it", () => {
    const content = [
      LEGACY,
      "",
      "### Old subsection",
      "",
      "Stale detail.",
      "",
      "## Keep Me",
    ].join("\n");
    const result = upsertCodeModeAgentSnippet(content, SNIPPET);

    expect(result).not.toContain("Old subsection");
    expect(result).not.toContain("Stale detail.");
    expect(result).toContain("## Keep Me");
  });

  test("a similarly-named heading the user wrote is left alone", () => {
    // Guessing at near-matches would delete content nobody asked us to touch.
    const result = upsertCodeModeAgentSnippet(
      "## OpenWiki Setup\n\nHand-written notes.\n",
      SNIPPET,
    );

    expect(result).toContain("## OpenWiki Setup");
    expect(result).toContain("Hand-written notes.");
  });

  test("CRLF files are handled", () => {
    const result = upsertCodeModeAgentSnippet(
      LEGACY.replace(/\n/gu, "\r\n"),
      SNIPPET,
    );

    expect(result).toContain("<!-- OPENWIKI:START -->");
    expect(result).not.toContain("/openwiki directory");
  });

  test("this repository's own agent files carry exactly one OpenWiki section", async () => {
    // AGENTS.md and CLAUDE.md both shipped the duplication this issue reports.
    // They are cleaned up in this PR; this guards against it coming back, and
    // against the upsert reintroducing it.
    const root = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
    );

    for (const fileName of ["AGENTS.md", "CLAUDE.md"]) {
      const content = await readFile(path.join(root, fileName), "utf8");
      expect(countHeadings(content), `${fileName} heading count`).toBe(1);
      expect(content).not.toContain("/openwiki directory");

      // And running the upsert over it is a no-op beyond refreshing the block.
      expect(countHeadings(upsertCodeModeAgentSnippet(content, SNIPPET))).toBe(1);
    }
  });
});
