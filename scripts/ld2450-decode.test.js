const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const yaml = fs
  .readFileSync(path.join(__dirname, '../common/ld2450-base.yaml'), 'utf8')
  .replace(/\r\n/g, '\n');

function decodeSigned(lo, hi) {
  const raw = lo | (hi << 8);
  const mag = raw & 0x7fff;
  return (raw & 0x8000 ? mag : -mag) || 0;
}

test('LD2450 sign-magnitude decoding matches positive, negative, zero, and boundary values', () => {
  // +300 mm -> 0x812C (little-endian: 0x2C, 0x81)
  assert.equal(decodeSigned(0x2c, 0x81), 300);
  // -300 mm -> 0x012C (little-endian: 0x2C, 0x01)
  assert.equal(decodeSigned(0x2c, 0x01), -300);
  // 0 mm -> 0x0000 and 0x8000
  assert.equal(decodeSigned(0x00, 0x00), 0);
  assert.equal(decodeSigned(0x00, 0x80), 0);
  // Max magnitude +/-32767
  assert.equal(decodeSigned(0xff, 0xff), 32767);
  assert.equal(decodeSigned(0xff, 0x7f), -32767);
});

test('ld2450-base.yaml uses UB-free decode_ld2450_signed and rotates Target N Angle', () => {
  assert.match(yaml, /auto decode_ld2450_signed\b/);
  assert.doesNotMatch(yaml, /MIN_INT16_VAL/);
  assert.doesNotMatch(yaml, /\*\(\(u?int16_t \*\)/);
  assert.match(yaml, /p1_angle -= installation_angle;/);
  assert.match(yaml, /p2_angle -= installation_angle;/);
  assert.match(yaml, /p3_angle -= installation_angle;/);
});

test('ld2450-base.yaml refreshes target1_last_update outside Target 1 update_entities and tracks held_zones_mask', () => {
  const t1Start = yaml.indexOf('if (p1_detected) {');
  const updateEntitiesIdx = yaml.indexOf('if (update_entities) {', t1Start);
  const prevT1Idx = yaml.indexOf(
    'if (!prev_t1_valid || prev_t1_x != p1_x || prev_t1_y != p1_y)',
    t1Start
  );
  assert.ok(t1Start > 0 && prevT1Idx > t1Start && prevT1Idx < updateEntitiesIdx);
  assert.match(yaml, /id\(held_zones_mask\)/);
  assert.doesNotMatch(yaml, /id\(last_zone_hold\)/);
});
