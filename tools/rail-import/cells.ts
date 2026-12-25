// -----------------------------------------------------------------------------
// tools/rail-import/cells.ts — Skrim Rail round 14: load phone towers.
//
// Reads OpenCellID's cell_towers.csv or cell_towers.csv.gz (free download
// with an OpenCellID account; licence CC BY-SA 4.0), keeps Indian towers
// (MCC 404 and 405) and writes them to rail_cells, with the data source in
// the register so the About data page credits it.
//
//   npx tsx tools/rail-import/cells.ts --file ./rail-data/cell_towers.csv.gz \
//     --version 2026-12 [--sql-out ./rail-data/cells.sql] [--dry-run]
//
// Re-running with a newer file updates towers in place.
// -----------------------------------------------------------------------------
import { createReadStream } from "node:fs";
import { createGunzip } from "node:zlib";
import { createInterface } from "node:readline";
import { arg, flag, need, withDatabase } from "./common.js";
import { parseOpenCellIdLine, type CellRow } from "../../src/data/rail/cells.js";
import { writeCells } from "../../src/services/rail/cellService.js";

async function main(): Promise<void> {
  const file = need("file");
  const version = need("version");
  const input = createReadStream(file);
  const rl = createInterface({ input: file.endsWith(".gz") ? input.pipe(createGunzip()) : input, crlfDelay: Infinity });
  const cells: CellRow[] = [];
  let lines = 0;
  let skipped = 0;
  for await (const line of rl) {
    lines++;
    if (lines === 1 && line.toLowerCase().startsWith("radio,")) continue;
    const c = parseOpenCellIdLine(line);
    if (c) cells.push(c);
    else skipped++;
    if (lines % 1_000_000 === 0) console.log(`…${lines.toLocaleString()} lines, ${cells.length.toLocaleString()} Indian towers`);
  }
  const byRadio = cells.reduce<Record<string, number>>((m, c) => ((m[c.radio] = (m[c.radio] ?? 0) + 1), m), {});
  console.log(`Read ${lines.toLocaleString()} lines: ${cells.length.toLocaleString()} Indian towers (${Object.entries(byRadio).map(([k, v]) => `${k} ${v}`).join(", ")}), ${skipped.toLocaleString()} other lines skipped.`);
  if (flag("dry-run")) return;
  const n = await withDatabase((db) =>
    writeCells(db, cells, {
      id: "opencellid",
      name: "OpenCellID phone tower places",
      licence: "CC BY-SA 4.0",
      attribution: "Phone tower places © OpenCellID contributors, CC BY-SA 4.0",
      url: arg("url") ?? "https://opencellid.org",
      version,
      notes: "Indian towers only (MCC 404, 405). Used to place riders roughly when GPS isn't available.",
    }),
  );
  console.log(`Wrote ${n.toLocaleString()} towers.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
