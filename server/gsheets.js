// Read-only Google Sheets access with a service account (no Google library needed).
// The key is the JSON file Google Cloud gives for the service account, saved as data/google-service-account.json
// (git-ignored) or wherever GOOGLE_SERVICE_ACCOUNT_FILE points. The sheet must be shared with the key's client_email
// as Viewer. Only the spreadsheets.readonly scope is requested, so this can never change the sheet.
import {createSign} from 'node:crypto';
import {readFileSync, existsSync} from 'node:fs';
import {join, isAbsolute} from 'node:path';

const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const root = join(import.meta.dirname, '..');
export const keyPath = () => { const p = process.env.GOOGLE_SERVICE_ACCOUNT_FILE?.trim(); return p ? (isAbsolute(p) ? p : join(root, p)) : join(root, 'data', 'google-service-account.json'); };

export class SheetError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

// -> {email} of the service account, or null when no key is set up. Never returns the private key.
export function account() {
  try { return existsSync(keyPath()) ? {email: readKey().client_email} : null; } catch { return null; }
}
function readKey() {
  let key;
  try { key = JSON.parse(readFileSync(keyPath(), 'utf8')); } catch (err) { throw new SheetError(`Can't read the service account key (${keyPath()}): ${err.message}`, 500); }
  if (key.type !== 'service_account' || !key.client_email || !key.private_key) throw new SheetError('The key file is not a Google service account key (JSON).', 500);
  return key;
}

const b64url = s => Buffer.from(s).toString('base64url');
let token = null;   // {value, until, email}
async function accessToken() {
  const key = readKey();
  if (token && token.email === key.client_email && Date.now() < token.until) return token.value;
  const now = Math.floor(Date.now() / 1000), aud = key.token_uri || 'https://oauth2.googleapis.com/token';
  const unsigned = b64url(JSON.stringify({alg: 'RS256', typ: 'JWT'})) + '.' + b64url(JSON.stringify({iss: key.client_email, scope: SCOPE, aud, iat: now, exp: now + 3600}));
  const jwt = unsigned + '.' + createSign('RSA-SHA256').update(unsigned).sign(key.private_key, 'base64url');
  const r = await fetch(aud, {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, signal: AbortSignal.timeout(30e3),
    body: new URLSearchParams({grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt})});
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new SheetError('Google refused the service account key: ' + (d.error_description || d.error || 'HTTP ' + r.status), 502);
  token = {value: d.access_token, until: Date.now() + (Number(d.expires_in) || 3600) * 1000 - 120e3, email: key.client_email};
  return token.value;
}

async function get(url) {
  const r = await fetch(url, {headers: {Authorization: 'Bearer ' + await accessToken()}, signal: AbortSignal.timeout(90e3)});
  const d = await r.json().catch(() => ({}));
  if (r.ok) return d;
  const msg = d.error?.message ?? 'HTTP ' + r.status;
  if (r.status === 403 && /has not been used|is disabled/i.test(msg)) throw new SheetError('The Google Sheets API is not turned on for this Google Cloud project. Enable it in Google Cloud Console → APIs & Services → Library → Google Sheets API.');
  if (r.status === 403) throw new SheetError(`The sheet is not shared with ${readKey().client_email}. Share it with that address as Viewer.`, 403);
  if (r.status === 404) throw new SheetError('Google found no spreadsheet with that link.', 404);
  throw new SheetError('Google Sheets: ' + msg, r.status >= 500 ? 502 : r.status);
}

// "https://docs.google.com/spreadsheets/d/<id>/edit…" or the bare id -> id | null
export function sheetId(input) {
  const s = String(input ?? '').trim();
  return s.match(/\/spreadsheets\/d\/([\w-]{20,})/)?.[1] ?? (/^[\w-]{20,}$/.test(s) ? s : null);
}

// -> {title, allTabs: [{name, gid}], tabs: [{name, rows}]}: the grid tabs' values (all of them, or only `only`, a
// list of tab names), dates as serial numbers.
export async function readSpreadsheet(id, only = null) {
  const base = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(id);
  const meta = await get(base + '?fields=' + encodeURIComponent('properties.title,sheets.properties(title,sheetType,sheetId)'));
  const allTabs = (meta.sheets ?? []).map(s => s.properties).filter(p => (p.sheetType ?? 'GRID') === 'GRID').map(p => ({name: p.title, gid: p.sheetId ?? 0}));
  const names = allTabs.map(t => t.name).filter(n => !only || only.includes(n));
  const q = new URLSearchParams({valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'SERIAL_NUMBER', majorDimension: 'ROWS'});
  for (const n of names) q.append('ranges', "'" + n.replace(/'/g, "''") + "'");
  const data = names.length ? await get(base + '/values:batchGet?' + q) : {valueRanges: []};
  return {title: meta.properties?.title ?? 'Google Sheet', allTabs, tabs: names.map((name, i) => ({name, rows: data.valueRanges?.[i]?.values ?? []}))};
}
