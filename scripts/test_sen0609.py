"""Pro SEN0609 host tests. Run with Python, PyYAML and a C++17 compiler.

Execute the actual YAML distance lambdas against a small model of the native
driver's synchronous range validation. UART timing and replies need hardware.
"""
import os
from pathlib import Path
import shlex
import subprocess
import tempfile
import unittest

import yaml

ROOT = Path(__file__).resolve().parents[1]


class Loader(yaml.SafeLoader):
    pass


Loader.add_constructor('!lambda', lambda loader, node: loader.construct_scalar(node))
Loader.add_constructor('!include', lambda loader, node: loader.construct_scalar(node))
SOURCE = (ROOT / 'common/sen0609-base.yaml').read_text(encoding='utf8')
CONFIG = yaml.load(SOURCE, Loader=Loader)
NUMBERS = {n['id']: n for n in CONFIG['number'] if 'id' in n}


class NativeTests(unittest.TestCase):
    def test_existing_controls(self):
        self.assertEqual({n['name'] for n in NUMBERS.values()}, {
            'Static Presence Min Range', 'Static Presence Max Range', 'Static Presence Trigger Range',
            'Static Presence Sustain Sensitivity', 'Static Presence Trigger Sensitivity',
            'Static Presence On Delay', 'Static Presence Timeout',
        })
        self.assertEqual({b['name'] for b in CONFIG['button']}, {
            'Apply Static Range Settings', 'Apply Static Sensitivity Settings', 'Factory Reset Static Presence Sensor',
            'Restart Static Presence Sensor',
        })
        self.assertEqual(CONFIG['light'][0]['name'], 'Static Presence LED')
        self.assertEqual(CONFIG['light'][0]['restore_mode'], 'RESTORE_DEFAULT_OFF')
        self.assertEqual(CONFIG['sensor'][0]['name'], 'Static Presence Effective Trigger Range')
        self.assertNotIn('select', CONFIG)
        led, = CONFIG['switch']
        self.assertTrue(led['run_led']['internal'])

    def test_uart_owner_and_wiring(self):
        uart, = CONFIG['uart']
        self.assertEqual(uart['id'], 'uart_bus_dfrobot')
        self.assertEqual(uart['tx_pin']['number'], 'GPIO5')
        self.assertEqual(uart['rx_pin']['number'], 'GPIO15')
        self.assertEqual(uart['baud_rate'], 9600)
        self.assertNotIn('debug', uart)
        self.assertEqual(CONFIG['dfrobot_sen0609'], dict(
            id='radar', model='SEN0609', mode='presence', uart_id='uart_bus_dfrobot'))
        presence, = CONFIG['binary_sensor']
        self.assertEqual(presence['name'], 'Static Presence')
        self.assertEqual(presence['id'], 'dfrobot_presence')
        self.assertEqual(presence['pin'], dict(number='GPIO34'))
        self.assertNotIn('uart.write', SOURCE)
        builds = list(ROOT.glob('everything-presence-pro-*.yaml'))
        self.assertEqual(len(builds), 8)
        for path in builds:
            source = path.read_text(encoding='utf8')
            self.assertIn('!include common/sen0609-base.yaml', source)
            self.assertIn('!include common/ld2450-base.yaml', source)

    def test_static_presence_inputs(self):
        base = (ROOT / 'common/everything-presence-pro-base.yaml').read_text(encoding='utf8')
        tracking = (ROOT / 'common/ld2450-base.yaml').read_text(encoding='utf8')
        self.assertIn('return id(dfrobot_presence).state || id(pir_motion).state || id(ld2450_occupancy).state;', base)
        self.assertIn('return id(dfrobot_presence).state || id(ld2450_occupancy).state;', base)
        self.assertIn('bool static_present = id(dfrobot_presence).state;', tracking)
        self.assertNotIn('id(dfrobot_sensor)', base + tracking + SOURCE)
        self.assertNotIn('uart_bus_dfrobot', tracking)

    def test_readback(self):
        script, = CONFIG['script']
        self.assertEqual(script['mode'], 'restart')
        self.assertEqual(script['then'][-1]['lambda'], 'id(radar).query_params();')
        for name in ['dfrobot_on_delay', 'dfrobot_off_delay']:
            self.assertEqual(NUMBERS[name]['set_action'][-1], {'script.execute': script['id']})
        for name in ['dfrobot_max_distance', 'dfrobot_trigger_distance']:
            self.assertEqual(NUMBERS[name]['max_value'], 20)

    def test_off_latency_slider(self):
        slider = NUMBERS['dfrobot_off_delay']
        self.assertEqual((slider['min_value'], slider['max_value'], slider['step']), (10, 600, 5))
        self.assertNotIn('initial_value', slider)
        self.assertEqual(slider['set_action'][0]['number.set'], {'id': 'radar_off', 'value': 'return x;'})

    def test_range_edits(self):
        native = next(n for n in CONFIG['number'] if n['platform'] == 'dfrobot_sen0609')
        functions = {
            'set_dfrobot_distance()': next(b for b in CONFIG['button'] if b['id'] == 'set_dfrobot_distance')['on_press'][0]['lambda'],
            'edit_trigger(float x)': NUMBERS['dfrobot_trigger_distance']['set_action'][0]['lambda'],
            'receive_trigger(float x)': native['trigger_range']['on_value'][0]['lambda'],
            'receive_off_latency(float x)': native['off_latency']['on_value'][0]['lambda'],
        }
        source = HARNESS + ''.join('void ' + name + ' {\n' + body + '\n}\n' for name, body in functions.items()) + CASES
        with tempfile.TemporaryDirectory() as folder:
            cpp = Path(folder) / 'test.cpp'
            exe = Path(folder) / 'test.exe'
            cpp.write_text(source, encoding='utf8')
            compiler = shlex.split(os.environ.get('CXX', 'c++'))
            subprocess.run([*compiler, '-std=c++17', str(cpp), '-o', str(exe)], check=True)
            subprocess.run([str(exe)], check=True)


HARNESS = r"""
#include <algorithm>
#include <cassert>
#include <cmath>
#define id(x) x
#define ESP_LOGW(...) ((void)0)
namespace dfrobot_sen0609 {
enum Setting { NUMBER_MIN_RANGE, NUMBER_MAX_RANGE, NUMBER_TRIGGER_RANGE };
}
struct Number {
  float state;
  bool has_state() const { return std::isfinite(state); }
  void publish_state(float x) { state = x; }
};
Number dfrobot_min_distance{0.6f}, dfrobot_max_distance{6}, dfrobot_trigger_distance{6};
Number radar_min{0.6f}, radar_max{6}, dfrobot_effective_trigger_distance{6};
Number dfrobot_off_delay{NAN};
float draft_min = -1, draft_max = -1, draft_trigger = -1;
bool submitting = false;
struct { int calls = 0; void execute() { ++calls; } } verify_settings;
void receive_trigger(float x);
struct {
  float trigger = 6;
  void control_number(dfrobot_sen0609::Setting setting, float value) {
    using namespace dfrobot_sen0609;
    if (setting == NUMBER_MIN_RANGE) radar_min.state = value;
    if (setting == NUMBER_MAX_RANGE) radar_max.state = value;
    if (setting == NUMBER_TRIGGER_RANGE) {
      trigger = value;
      receive_trigger(value);
    }
    assert(radar_min.state <= trigger && trigger <= radar_max.state);
  }
} radar;
struct Trigger {
  float pending;
  Trigger &make_call() { return *this; }
  Trigger &set_value(float x) { pending = x; return *this; }
  void perform() { radar.control_number(dfrobot_sen0609::NUMBER_TRIGGER_RANGE, pending); }
} radar_trigger;
"""

CASES = r"""
int main() {
  receive_off_latency(5);
  assert(dfrobot_off_delay.state == 5 && verify_settings.calls == 0);
  edit_trigger(4);
  assert(radar.trigger == 4 && dfrobot_effective_trigger_distance.state == 6);
  receive_trigger(4);
  assert(dfrobot_effective_trigger_distance.state == 4);

  // Trigger first, old range still active. Unrelated readback must keep the edit.
  edit_trigger(12);
  receive_trigger(4);
  assert(dfrobot_trigger_distance.state == 12 && radar.trigger == 4);
  assert(verify_settings.calls == 1);
  dfrobot_max_distance.state = 12;
  set_dfrobot_distance();
  assert(radar.trigger == 12 && radar_max.state == 12 && draft_trigger < 0);
  assert(verify_settings.calls == 2);
  assert(dfrobot_off_delay.state == 5);
  receive_off_latency(15);
  assert(dfrobot_off_delay.state == 15);

  dfrobot_max_distance.state = 3;
  set_dfrobot_distance();
  receive_trigger(3);
  assert(radar.trigger == 3 && dfrobot_trigger_distance.state == 12);
  assert(dfrobot_effective_trigger_distance.state == 3);
  dfrobot_max_distance.state = 12;
  set_dfrobot_distance();
  assert(radar.trigger == 12);

  // An older module may have a trigger outside the saved range.
  radar_max.state = 3;
  dfrobot_min_distance.state = 12;
  dfrobot_max_distance.state = 3;
  dfrobot_trigger_distance.state = 2.4f;
  set_dfrobot_distance();
  assert(radar_min.state == 3 && radar_max.state == 12 && radar.trigger == 3);
  dfrobot_min_distance.state = dfrobot_max_distance.state = 25;
  dfrobot_trigger_distance.state = 25;
  set_dfrobot_distance();
  assert(radar_min.state == 19.9f && radar_max.state == 20 && radar.trigger == 20);
  dfrobot_min_distance.state = 0.6f;
  dfrobot_max_distance.state = 0;
  set_dfrobot_distance();
  assert(radar_max.state == 2.4f && radar.trigger == 2.4f);
  radar_min.state = dfrobot_min_distance.state = 0.3f;
  set_dfrobot_distance();
  assert(radar_min.state == 0.3f);
  const int calls = verify_settings.calls;
  dfrobot_min_distance.state = NAN;
  set_dfrobot_distance();
  assert(verify_settings.calls == calls);
}
"""

if __name__ == '__main__':
    unittest.main()
