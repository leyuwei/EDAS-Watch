'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseHTML } = require('linkedom');
const { inspectEDAS, recordDecisions } = require('../src/edas');
const { newerRelease } = require('../src/releases');

function inspect(html, kind = 'list', path = '/listConferencesAuthor.php') {
  global.document = parseHTML(`<html><head></head><body><main>${html}</main></body></html>`).document;
  global.location = new URL('https://edas.info' + path);
  return inspectEDAS(kind);
}

const table = rows => `<table><thead><tr><th>Conference</th><th>Paper title (details)</th><th>Status</th>
<th><span title="Add and delete authors"></span></th><th>Withdraw or unwithdraw</th></tr></thead>
<tbody>${rows.join('')}</tbody></table>`;
const row = (id, status, authors = '', withdraw = '', attributes = '') => `<tr><td>Conference</td>
<td><a href="/showPaper.php?m=${id}">Paper ${id}</a></td><td ${attributes}>${status}</td>
<td>${authors}</td><td>${withdraw}</td></tr>`;

test('reads ID and conference, prioritizes direct status, then checks both action cells', () => {
  const result = inspect(table([
    row(11, 'Accepted (notification sent)', '+', '×'),
    row(12, 'Reject (decision sent)', '', '', 'class="table-success"'),
    row(13, 'Active', '', '', 'style="background-color:#d1e7dd"'),
    row(14, 'Active', '<a href="/editPaperAuthors.php?m=14"><i class="fa-plus"></i></a>'),
    row(15, 'Active', '', '⊗'),
    row(16, 'Active', '<button hidden>+</button>', ''),
    row(17, 'Active')
  ]));
  assert.equal(result.type, 'list');
  assert.equal(result.partial, false);
  assert.equal(result.papers[0].id, '11');
  assert.equal(result.papers[0].conference, 'Conference');
  assert.deepEqual(result.papers.map(({ status, reason }) => [status, reason]), [
    ['accepted', 'listAccepted'], ['rejected', 'listReject'], ['accepted', 'listGreen'],
    ['pending', 'actionsPresent'], ['pending', 'actionsPresent'], ['unknown', 'checkDetail'], ['unknown', 'checkDetail']
  ]);
});

test('distinguishes empty results, unknown markup, and sign-in redirects', () => {
  assert.deepEqual(inspect(table([])), { type: 'list', papers: [], partial: false });
  assert.equal(inspect('<h1>No papers found.</h1>').type, 'list');
  assert.equal(inspect('<h1>Unexpected content</h1>').type, 'unexpected');
  assert.equal(inspect('<script>redirect("https://edas.info/login.php?rurl=x",0)</script>').type, 'redirect');
  assert.equal(inspect('<form id="login-form"><input type="password"></form>').type, 'login');
  assert.equal(inspect('<form id="challenge-form"></form>').challenge, true);
});

test('checks visible detail evidence and prioritizes a rejection over conference keywords', () => {
  const detail = html => inspect(html, 'detail', '/editPaper.php');
  assert.equal(detail('<label>Conference Keywords</label>').status, 'accepted');
  assert.equal(detail('<h2>Conference Keywords</h2><table><tr><th>Status</th><td>Rejected</td></tr></table>').status, 'rejected');
  assert.equal(detail('<p>Your submission was rejected.</p>').status, 'rejected');
  assert.equal(detail('<div class="error"><div class="notice-text">Editing is unavailable after submission (conference keywords).</div></div>').status, 'accepted');
  assert.equal(detail('<div class="error"><div class="notice-text">Editing is unavailable after submission (keywords rejected).</div></div>').status, 'rejected');
  assert.equal(detail('<h1>Learning to Reject Ambiguous Labels</h1><label>Author Keywords</label>').status, 'unknown');
  assert.equal(detail('<h3 hidden>Conference Keywords</h3>').status, 'unknown');
});

test('only announces known changes on monitored papers, keeping the last good baseline', () => {
  const first = recordDecisions({}, [{ id: '11', status: 'pending' }, { id: '12', status: 'accepted' }], ['11']);
  assert.deepEqual(first, { next: { 11: 'pending' }, changes: [] });
  const error = recordDecisions(first.next, [{ id: '11', status: 'unknown' }], ['11']);
  assert.deepEqual(error, first);
  const paper = { id: '11', status: 'accepted' };
  const changed = recordDecisions(error.next, [paper], ['11']);
  assert.deepEqual(changed, { next: { 11: 'accepted' }, changes: [paper] });
  assert.deepEqual(recordDecisions(changed.next, [paper], ['11']).changes, []);
  assert.deepEqual(recordDecisions({}, [paper], ['11']).changes, [paper]);
});

test('finds a newer stable GitHub release and derives the repository download page', () => {
  assert.deepEqual(newerRelease('1.9.9', { tag_name: 'v1.10.0', html_url: 'https://example.com/' }), {
    version: '1.10.0', url: 'https://github.com/leyuwei/EDAS-Watch/releases/tag/v1.10.0'
  });
  for (const release of [{ tag_name: 'v1.9.9' }, { tag_name: 'v1.9.4' },
    { tag_name: 'v2.0.0', prerelease: true }, { tag_name: 'v2.0.0-beta' }]) {
    assert.equal(newerRelease('1.9.9', release), null);
  }
});
