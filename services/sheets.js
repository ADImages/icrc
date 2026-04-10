const SPREADSHEET_ID = process.env.SPREADSHEET_ID;

function parseGoogleVizResponse(text) {
  const jsonText = text.substring(47, text.length - 2);
  return JSON.parse(jsonText);
}

function normaliseCell(cell) {
  if (!cell) return '';

  if (typeof cell.v === 'string' && /^Date\(\d{4},\d{1,2},\d{1,2}/.test(cell.v)) {
    return cell.v;
  }

  if (cell.v instanceof Date) {
    return cell.v;
  }

  if (cell.v !== null && cell.v !== undefined && String(cell.v).startsWith('Date(')) {
    return cell.v;
  }

  if (cell.f !== null && cell.f !== undefined) {
    return cell.f;
  }

  return cell.v ?? '';
}

function normaliseRows(rows) {
  return rows.map((row) => (row.c || []).map((cell) => normaliseCell(cell)));
}

async function fetchGoogleViz(url) {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Failed to fetch data: ${response.status}`);
  }

  const text = await response.text();
  const json = parseGoogleVizResponse(text);
  return normaliseRows(json.table.rows || []);
}

async function getSheet(sheetName) {
  const url =
    `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}` +
    `/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(sheetName)}`;

  return fetchGoogleViz(url);
}

async function getRange(sheetName, rangeA1) {
  const url =
    `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}` +
    `/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(sheetName)}` +
    `&range=${encodeURIComponent(rangeA1)}`;

  return fetchGoogleViz(url);
}

module.exports = { getSheet, getRange };