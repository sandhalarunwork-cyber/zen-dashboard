import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync, createVerify} from 'node:crypto';
import {writeFileSync, mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

// A throwaway service account key, and a fake Google that checks the signed token.
const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
const keyFile = join(mkdtempSync(join(tmpdir(), 'gs-')), 'key.json');
writeFileSync(keyFile, JSON.stringify({type: 'service_account', client_email: 'robot@proj.iam.gserviceaccount.com',
  private_key: privateKey.export({type: 'pkcs8', format: 'pem'}), token_uri: 'https://oauth2.googleapis.com/token'}));
process.env.GOOGLE_SERVICE_ACCOUNT_FILE = keyFile;
const {sheetId, readSpreadsheet, account} = await import('../server/gsheets.js');
const {buildIndex, cleanRule, lookup} = await import('../server/calendar.js');

const json = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});
function fakeGoogle({deny = false} = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    url = String(url); calls.push(url);
    if (url.startsWith('https://oauth2.googleapis.com/token')) {
      const jwt = new URLSearchParams(init.body).get('assertion'), [h, p, sig] = jwt.split('.');
      assert.ok(createVerify('RSA-SHA256').update(h + '.' + p).verify(publicKey, sig, 'base64url'), 'token is signed with the key');
      const claims = JSON.parse(Buffer.from(p, 'base64url'));
      assert.equal(claims.scope, 'https://www.googleapis.com/auth/spreadsheets.readonly');   // read-only, nothing more
      return json({access_token: 'tok', expires_in: 3600});
    }
    assert.equal(init.headers?.Authorization, 'Bearer tok');
    if (deny) return json({error: {code: 403, message: 'The caller does not have permission'}}, 403);
    if (url.includes('?fields=')) return json({properties: {title: 'Master Calendar'}, sheets: [
      {properties: {title: 'Techum 2026', sheetType: 'GRID', sheetId: 4936}}, {properties: {title: 'TT 2026', sheetType: 'GRID', sheetId: 7}}, {properties: {title: "Ayush's chart", sheetType: 'OBJECT', sheetId: 9}}]});
    if (url.includes('/values:batchGet?')) {
      const q = new URL(url).searchParams;
      assert.deepEqual(q.getAll('ranges'), ["'Techum 2026'"]);
      assert.equal(q.get('dateTimeRenderOption'), 'SERIAL_NUMBER');
      return json({valueRanges: [{values: [
        ['', '', 'Category', '', '', '', '', '', '', 'LIVE\nDATE'],
        ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'Long\nPublished'],
        ['', 'DEC'],
        ['', 'Laptop Under 80000', 'Long', '', '', '', '', '', '', 46358, '', '', '', '', '', '', '', '', '', '', '', '', 'Done ']
      ]}]});
    }
    throw new Error('unexpected ' + url);
  };
  return calls;
}

test('sheetId() takes a link or a bare id', () => {
  assert.equal(sheetId('https://docs.google.com/spreadsheets/d/1RydORH5yTrN6bXqzM6O2tk0Yawoy4siGN0cs8pl_BDA/edit?gid=493647415#gid=493647415'), '1RydORH5yTrN6bXqzM6O2tk0Yawoy4siGN0cs8pl_BDA');
  assert.equal(sheetId('1RydORH5yTrN6bXqzM6O2tk0Yawoy4siGN0cs8pl_BDA'), '1RydORH5yTrN6bXqzM6O2tk0Yawoy4siGN0cs8pl_BDA');
  assert.equal(sheetId('https://example.com/x'), null);
});

test('account() shows the robot email only', () => {
  assert.deepEqual(account(), {email: 'robot@proj.iam.gserviceaccount.com'});
});

test('readSpreadsheet() reads grid tabs with a read-only token, and the calendar parses', async () => {
  const calls = fakeGoogle();
  const {title, allTabs, tabs} = await readSpreadsheet('1RydORH5yTrN6bXqzM6O2tk0Yawoy4siGN0cs8pl_BDA', ['Techum 2026']);
  assert.equal(title, 'Master Calendar');
  assert.deepEqual(allTabs, [{name: 'Techum 2026', gid: 4936}, {name: 'TT 2026', gid: 7}]);   // the chart tab is left out
  assert.deepEqual(tabs.map(t => t.name), ['Techum 2026']);   // only the tab asked for is read
  const index = buildIndex({'Techum 2026': tabs[0]}, cleanRule({tabs: ['Techum 2026']}), new Date(2026, 11, 4));
  assert.deepEqual(index.tabs[0].cols, {topic: 1, date: 9, published: 22, sheet: -1});
  const r = lookup('laptop under 80k', index);
  assert.deepEqual(r.hits.map(h => [h.date, h.status]), [['2026-12-02', 'done']]);
  await readSpreadsheet('1RydORH5yTrN6bXqzM6O2tk0Yawoy4siGN0cs8pl_BDA', ['Techum 2026']);
  assert.equal(calls.filter(u => u.includes('oauth2')).length, 1);   // the token is reused
});

test('a sheet not shared with the robot gives a clear message', async () => {
  fakeGoogle({deny: true});
  await assert.rejects(readSpreadsheet('1RydORH5yTrN6bXqzM6O2tk0Yawoy4siGN0cs8pl_BDA'), {status: 403, message: /not shared with robot@proj\.iam\.gserviceaccount\.com/});
});
