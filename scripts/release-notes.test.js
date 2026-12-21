const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {releaseSummary} = require('./release-notes');
const {generateFirmwareIndex} = require('./generate-firmware-index');

test('Pro 1.4.0 warns about reactivation on both update screens', t => {
  const summary = releaseSummary('1.4.0');
  assert.match(summary, /^Breaking change.*disabled Static Presence.*turn back on/);
  assert.match(summary, /removes the off switch/);
  assert.ok(Array.from(summary).length <= 255);
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pro-index-'));
  t.after(() => fs.rmSync(outputDir, {recursive: true, force: true}));
  const [release] = generateFirmwareIndex({version: '1.4.0', summary, outputDir}).firmwares;
  assert.equal(release.variants.length, 8);
  assert.equal(release.releaseNotes, summary + ' Details: https://github.com/EverythingSmartHome/everything-presence-pro/releases/tag/v1.4.0');
});

test('missing notes use the existing GitHub digest, malformed notes fail before publishing', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pro-notes-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  assert.equal(releaseSummary('1.2.3', dir), null);
  const write = text => fs.writeFileSync(path.join(dir, '1.2.3.md'), text);
  const title = '# Everything Presence Pro 1.2.3\r\n\r\n';
  write(title + 'First line\r\nsecond line.\r\n\r\n## Changes');
  assert.equal(releaseSummary('1.2.3', dir), 'First line second line.');
  for (const invalid of [title, title + 'x'.repeat(256), '# Wrong version\n\nSummary']) {
    write(invalid);
    assert.throws(() => releaseSummary('1.2.3', dir), /matching title/);
  }
});
