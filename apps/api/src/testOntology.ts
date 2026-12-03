import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * For tests that run against a changed ontology: copies docs/ontology/ to a temporary folder, applies the edits and
 * points ONTOLOGY_DIR at it. Call it before importing any module that reads the ontology.
 */
export function useChangedOntology(edits: { file: string; from: string; to: string }[]): string {
  const dir = mkdtempSync(join(tmpdir(), "ontology-"));
  cpSync(fileURLToPath(new URL("../../../docs/ontology/", import.meta.url)), dir, { recursive: true });
  for (const e of edits) {
    const path = join(dir, e.file);
    const text = readFileSync(path, "utf8");
    if (!text.includes(e.from)) throw new Error(`docs/ontology/${e.file} changed: update the row this test edits (${e.from})`);
    writeFileSync(path, text.replace(e.from, e.to));
  }
  process.env.ONTOLOGY_DIR = dir;
  return dir;
}
