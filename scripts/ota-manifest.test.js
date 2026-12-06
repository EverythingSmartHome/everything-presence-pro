const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  parseArgs,
  buildReleaseNotes,
  generateFirmwareIndex
} = require('./generate-firmware-index');

const baseYaml = fs
  .readFileSync(path.join(__dirname, '../common/everything-presence-pro-base.yaml'), 'utf8')
  .replace(/\r\n/g, '\n');

test('parseArgs accepts --version, --summary, and --output-dir', () => {
  const parsed = parseArgs(['--version', '1.3.3', '--summary', 'Bug fixes', '--output-dir', 'out']);
  assert.deepEqual(parsed, {version: '1.3.3', summary: 'Bug fixes', outputDir: 'out'});
});

test('buildReleaseNotes uses summary when provided and falls back cleanly without stale breaking-change copy', () => {
  assert.equal(
    buildReleaseNotes('1.3.3', 'Fix OTA variant switching'),
    'Fix OTA variant switching. Details: https://github.com/EverythingSmartHome/everything-presence-pro/releases/tag/v1.3.3'
  );
  assert.equal(
    buildReleaseNotes('1.3.3', 'Fix OTA variant switching.'),
    'Fix OTA variant switching. Details: https://github.com/EverythingSmartHome/everything-presence-pro/releases/tag/v1.3.3'
  );
  const fallback = buildReleaseNotes('1.3.3', '');
  assert.match(fallback, /^Everything Presence Pro v1\.3\.3\. Details:/);
  assert.doesNotMatch(fallback, /Breaking change/i);
});

test('generateFirmwareIndex emits all 8 variants with passed summary', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'epp-fw-index-'));
  try {
    const index = generateFirmwareIndex({
      version: '1.3.3',
      summary: 'Maintenance release',
      outputDir: tmpDir
    });
    assert.equal(index.product.latestVersion, '1.3.3');
    assert.equal(index.firmwares[0].variants.length, 8);
    assert.match(index.firmwares[0].releaseNotes, /^Maintenance release\. Details:/);
    const written = JSON.parse(fs.readFileSync(path.join(tmpDir, 'firmware-index.json'), 'utf8'));
    assert.equal(written.firmwares[0].variants.length, 8);
  } finally {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});

test('OTA manifest flow waits for check completion, verifies firmware_url, and gates HTTP fallback', () => {
  assert.match(baseYaml, /add_on_state_callback\(\[\]\(\)\s*\{\s*id\(manifest_check_seq\)\+\+;/);
  assert.match(baseYaml, /- id: apply_manifest_url\n\s+mode: single/);
  assert.match(baseYaml, /static std::string s_manifest_url;\n\s+s_manifest_url = manifest_url;/);
  assert.match(baseYaml, /set_source_url\(s_manifest_url\.c_str\(\)\);/);
  assert.match(baseYaml, /id\(update_http_request\)\.status_clear_error\(\);/);
  assert.match(baseYaml, /id\(update_http_request\)\.update_info\.firmware_url/);
  assert.match(baseYaml, /condition:\s*\n\s+lambda: 'return id\(manifest_matched\);'\s*\n\s+then:\s*\n\s+- update\.perform:/);
  assert.match(baseYaml, /condition:\s*\n\s+lambda: 'return !id\(manifest_matched\);'\s*\n\s+then:\s*\n\s+- logger\.log: "HTTPS manifest check failed; retrying with HTTP fallback"/);
  // Ensure no unconditional update.perform remains outside the manifest_matched guard.
  const performMatches = baseYaml.match(/update\.perform:/g) || [];
  assert.equal(performMatches.length, 1);
});
