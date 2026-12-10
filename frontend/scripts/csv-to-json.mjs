// Converts the backend's synthetic dataset (../data/*.csv) into JSON for the
// frontend mock layer (src/mocks/data/*.json), so both share one source of truth.
//
// Usage (from frontend/):  npm run data
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = join(here, '..', '..', 'data');
const OUT = join(here, '..', 'src', 'mocks', 'data');

/** Minimal RFC 4180 CSV parser (handles quoted fields, escaped quotes, CRLF). */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }

  const [header, ...body] = rows;
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

mkdirSync(OUT, { recursive: true });
const files = readdirSync(SRC).filter((f) => f.endsWith('.csv'));
for (const file of files) {
  const records = parseCsv(readFileSync(join(SRC, file), 'utf8').replace(/^﻿/, ''));
  const outFile = join(OUT, basename(file, '.csv') + '.json');
  writeFileSync(outFile, JSON.stringify(records, null, 2) + '\n');
  console.log(`${file.padEnd(24)} → ${records.length} records`);
}
