const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Exercise the package lambdas with the same lightweight mocks as relay-motion.test.js.
function fragment(sensor, start, end) {
  const yaml = fs.readFileSync(path.join(__dirname, '../common', sensor + '-base.yaml'), 'utf8').replace(/\r\n/g, '\n');
  const from = yaml.indexOf(start);
  const to = yaml.indexOf(end, from);
  assert.ok(from >= 0 && to > from);
  const body = yaml.slice(from, to);
  return body.replace(/id\((\w+)\)/g, 's.$1');
}

const apply = new Function('s', 'trigger_m', 'apply_bounds', 'str_sprintf', 'clamp',
  fragment('sen0609', 'const float a =', 'binary_sensor:')
    .replace(/const (float|auto) /g, 'const ')
    .replace(/(\d+\.\d+)f\b/g, '$1')
    .replace(/std::(min|max)/g, 'Math.$1').replace(/std::clamp/g, 'clamp'));

function range(min, max, trigger, bounds = true) {
  const calls = [];
  apply({
    dfrobot_min_distance: {state: min}, dfrobot_max_distance: {state: max},
    dfrobot_send_config: {execute: (...args) => calls.push(args)},
  }, trigger, bounds,
  (format, ...values) => format.replace(/%\.1f/g, () => values.shift().toFixed(1)),
  (x, lo, hi) => Math.min(hi, Math.max(lo, x)));
  assert.equal(calls.length, 1);
  return calls[0].slice(0, 2);
}

test('Apply queues the range and trigger in order in a single transaction', () => {
  assert.deepEqual(range(0.6, 12, 12), ['setRange 0.6 12.0\r\n', 'setTrigRange 12.0\r\n']);
  assert.deepEqual(range(12, 3, 1), ['setRange 3.0 12.0\r\n', 'setTrigRange 3.0\r\n']);
  assert.deepEqual(range(25, 25, 25), ['setRange 19.9 20.0\r\n', 'setTrigRange 20.0\r\n']);
});

test('direct trigger edits respect the floor and selected maximum', () => {
  assert.deepEqual(range(0.6, 6, 0, false), ['setTrigRange 2.4\r\n', '']);
  assert.deepEqual(range(0.6, 6, 10, false), ['setTrigRange 6.0\r\n', '']);
});

const receive = new Function('s', 'bytes', 'str_sprintf',
  fragment('ld2450', 'if (id(ld2450_version_pending)) {\n            for', 'unsigned long now')
    .replace('size_t i', 'let i').replace('bytes.size()', 'bytes.length')
    .replace('const auto *p = bytes.data() + i', 'const p = bytes.slice(i)'));

const ack = [0xfd,0xfc,0xfb,0xfa,12,0,0xa0,1,0,0,0,1,0x12,2,0,0,0,0,4,3,2,1];
function query(bytes, pending = true) {
  const values = [];
  const s = {ld2450_version_pending: pending, ld2450_firmware: {publish_state: x => values.push(x)}};
  receive(s, bytes, (_, major, minor) => [major, minor]);
  return [s.ld2450_version_pending, values];
}

test('firmware ACK can follow unrelated data and only completes a pending request', () => {
  assert.deepEqual(query([0xaa, 0xff, ...ack]), [false, [[2, 0x12]]]);
  assert.deepEqual(query(ack, false), [false, []]);
});

test('truncated, failed and malformed replies leave the timeout active', () => {
  assert.deepEqual(query(ack.slice(0, 14)), [true, []]);
  for (const index of [0, 4, 6, 8, 21]) {
    const bad = [...ack];
    bad[index] ^= 1;
    assert.deepEqual(query(bad), [true, []]);
  }
});

test('LED restore skips exactly the first output write', () => {
  const guard = fragment('sen0609', 'static bool restored', 'then:');
  const allow = new Function(guard.replace('static bool restored = false;', 'let restored = false; return () => {') + '}')();
  assert.deepEqual([allow(), allow(), allow()], [false, true, true]);
});
