'use strict';
// An answer must never stay on the page once its inputs are refused or changed.
// Uses the existing integration workspace's jsdom dependency via NODE_PATH.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const source = fs.readFileSync(process.env.ADAPTER_UNDER_TEST || require.resolve('./public-calculator-adapter.js'), 'utf8');
const calculator = {
  id: 'calc-test', slug: 'test', fields: [
    { path: 'flow', label: 'Flow', type: 'number', min: 1, step: 'any', required: true, default: 10 },
    { path: 'rooms', label: 'Rooms', type: 'repeater', minItems: 1, default: [{ area: 20 }],
      itemFields: [{ path: 'area', label: 'Area', type: 'number', min: 1, step: 'any', required: true }] },
  ],
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function page(using = calculator) {
  const dom = new JSDOM('<div data-adelphos-public-calculator data-calculator-id="calc-test"></div>', { url: 'https://adelphos.ai/', runScripts: 'outside-only' });
  const { window } = dom;
  const calls = [];
  let answer = async () => ({ status: 200, body: { ok: true, calculation: { values: { answer: 42 } }, report: { calculationToken: 'token' } } });
  window.fetch = async (url, options) => {
    if (String(url).startsWith('/data/')) return { ok: true, json: async () => ({ calculateEndpointTemplate: '/calculate', reportEndpointTemplate: '/report', calculators: [{ ...using, id: 'calc-test' }] }) };
    calls.push(JSON.parse(options.body));
    const { status, body } = await answer();
    return { ok: status === 200, status, json: async () => body };
  };
  vm.runInContext(source, dom.getInternalVMContext());
  await settle(); await settle();
  const $ = (selector) => window.document.querySelector(selector);
  return {
    window, $, calls,
    setAnswer: (next) => { answer = next; },
    type(selector, value) { $(selector).value = value; $(selector).dispatchEvent(new window.Event('input', { bubbles: true })); },
    async calculate() { $('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); await settle(); await settle(); },
    status: () => $('.public-calculator__status').textContent,
    noAnswer() {
      assert.equal($('.public-calculator__result').hidden, true);
      assert.equal($('.public-calculator__result').textContent, '');
      assert.equal($('.public-calculator__actions .secondary').disabled, true);
      assert.doesNotMatch(this.status(), /complete/i);
    },
  };
}

test('a refused value clears the old answer and is explained beside its box', async () => {
  const p = await page();
  await p.calculate();
  assert.match(p.status(), /^Calculation complete/);
  assert.match(p.$('.public-calculator__result').textContent, /42/);

  p.$('[name="flow"]').value = '-5'; // no input event: a browser can fill a box without one
  await p.calculate();
  p.noAnswer();
  assert.equal(p.calls.length, 1);
  assert.match(p.status(), /one value was refused/);
  assert.equal(p.$('[name="flow"]').parentElement.querySelector('.public-calculator__error').textContent, 'Enter 1 or more.');
  assert.equal(p.$('[name="flow"]').getAttribute('aria-invalid'), 'true');

  p.type('[name="flow"]', '12');
  assert.equal(p.$('.public-calculator__error'), null);
  await p.calculate();
  assert.match(p.status(), /^Calculation complete/);
});

test('an empty box inside a group of rows is marked too', async () => {
  const p = await page();
  p.type('[name="area"]', '');
  await p.calculate();
  p.noAnswer();
  assert.equal(p.$('[name="area"]').parentElement.querySelector('.public-calculator__error').textContent, 'Enter a value.');
});

test('changing an input or a row removes the answer to the old inputs', async () => {
  for (const change of [(p) => p.type('[name="flow"]', '11'), (p) => p.$('.public-calculator__add').click()]) {
    const p = await page();
    await p.calculate();
    change(p);
    p.noAnswer();
    assert.match(p.status(), /Calculate again/);
  }
});

test('an answer that arrives after an edit is not shown', async () => {
  const p = await page();
  let deliver;
  p.setAnswer(() => new Promise((resolve) => { deliver = resolve; }));
  await p.calculate();
  p.type('[name="flow"]', '99');
  deliver({ status: 200, body: { ok: true, calculation: { values: { answer: 42 } }, report: { calculationToken: 'token' } } });
  await settle(); await settle();
  p.noAnswer();
  assert.equal(p.$('.public-calculator__actions .primary').disabled, false);
});

test("the service's own refusal clears the answer and marks the box it names", async () => {
  const p = await page();
  await p.calculate();
  p.setAnswer(async () => ({ status: 400, body: { ok: false, detail: 'Flow is above its permitted maximum.' } }));
  await p.calculate();
  p.noAnswer();
  assert.match(p.$('[name="flow"]').parentElement.querySelector('.public-calculator__error').textContent, /above its permitted maximum/);
});

const published = require('../data/public-calculator-config.json').calculators;
const publishedPage = (id) => page(published.find((entry) => entry.id === id));
const choose = (p, selector, value) => { p.$(selector).value = value; p.$(selector).dispatchEvent(new p.window.Event('change', { bubbles: true })); };
const errorBeside = (p, selector) => p.$(selector).parentElement.querySelector('.public-calculator__error')?.textContent;
const assumed = (p) => p.$('.public-calculator__assumptions')?.textContent || '';

test('no public page has a blank figure that is neither asked for nor described', () => {
  const quiet = [];
  const look = (id, fields) => fields.forEach((field) => {
    if (field.type === 'repeater') return look(id, field.itemFields);
    if (field.type === 'number' && field.default !== undefined && !field.required) quiet.push(`${id} ${field.path}`);
  });
  published.forEach(({ id, fields }) => look(id, fields || []));
  assert.deepEqual(quiet, []);
});

test('Heat Loss asks for a blank outside temperature', async () => {
  const p = await publishedPage('calc-heat-loss');
  choose(p, 'select[name="mode"], select[name="calculation_mode"], form select', 'quick');
  p.type('[name="external_temp_c"]', '');
  await p.calculate();
  p.noAnswer();
  assert.equal(p.calls.length, 0);
  assert.equal(errorBeside(p, '[name="external_temp_c"]'), 'Enter a value. This page starts with -5 °C.');
});

test('Room Loads leaves the equipment unit to the room type until a figure is typed', async () => {
  const p = await publishedPage('calc-vrv');
  await p.calculate();
  assert.equal('equipment_unit' in p.calls[0].inputs.rooms[0], false);
  assert.match(assumed(p), /Room 1, Equipment unit: the unit stored for the room type/);
  choose(p, '[name="equipment_value"]', '20');
  await p.calculate();
  p.noAnswer();
  assert.equal(errorBeside(p, '[name="equipment_unit"]'), 'Choose an option.');
  choose(p, '[name="equipment_unit"]', 'W/m2');
  await p.calculate();
  assert.deepEqual([p.calls[1].inputs.rooms[0].equipment_value, p.calls[1].inputs.rooms[0].equipment_unit], [20, 'W/m2']);
});

test('fittings need their loss coefficient, and none is needed without fittings', async () => {
  for (const [id, count, coefficient] of [['calc-pipe', 'bends', 'zeta_bend'], ['calc-duct', 'bends', 'k_bend']]) {
    const p = await publishedPage(id);
    p.type(`[name="${coefficient}"]`, '');
    await p.calculate();
    p.noAnswer();
    assert.equal(errorBeside(p, `[name="${coefficient}"]`), 'Enter a value.');
    p.type(`[name="${count}"]`, '0');
    await p.calculate();
    assert.match(p.status(), /^Calculation complete/);
  }
});

test('Heating Zone says when a room type is not a stored one', async () => {
  const p = await publishedPage('calc-zone');
  choose(p, '[name="calculation_mode"]', 'ventilation');
  const box = Array.from(p.window.document.querySelectorAll('[name="room_type"]')).find((control) => !control.disabled && !control.closest('fieldset[disabled]') && !control.closest('[hidden]'));
  await p.calculate();
  assert.equal(assumed(p).includes('not a stored type'), false);
  box.value = 'plantroom';
  await p.calculate();
  assert.match(assumed(p), /Room type "plantroom": not a stored type, so 2 air changes an hour/);
});

test('every Room Loads room type is sent without a unit the visitor never chose', async () => {
  const p = await publishedPage('calc-vrv');
  const types = Array.from(p.$('[name="room_type"]').options, (option) => option.value).filter(Boolean);
  assert.ok(types.length > 30);
  for (const type of types) {
    choose(p, '[name="room_type"]', type);
    await p.calculate();
    const room = p.calls.at(-1).inputs.rooms[0];
    assert.equal(room.room_type, type);
    assert.deepEqual(['equipment_unit', 'equipment_value'].filter((name) => name in room), [], type);
  }
});

const answerWith = (p, result) => p.setAnswer(async () => ({ status: 200, body: { ok: true, calculation: { result }, report: { calculationToken: 'token' } } }));
const shownFirst = (p) => Array.from(p.window.document.querySelectorAll('.public-calculator__result > dl > dt'), (label) => `${label.textContent}=${label.nextElementSibling.textContent}`);

test('a long answer keeps its totals in view and hides nothing', async () => {
  const p = await page();
  answerWith(p, { rows: Array.from({ length: 60 }, (_, row) => ({ area: row, loss: row })), total_kw: 74.486 });
  await p.calculate();
  assert.ok(shownFirst(p).includes('total kw=74.486'));
  assert.match(p.$('.public-calculator__more summary').textContent, /the other 41 lines/);
  assert.equal(p.window.document.querySelectorAll('.public-calculator__result dt').length, 121);
});

test('Cable Sizing leads with the size and voltage drop, and shows what was not verified', async () => {
  const p = await publishedPage('calc-cable');
  const request = Object.fromEntries(Array.from({ length: 120 }, (_, entry) => [`input_${entry}`, entry]));
  answerWith(p, { request, ignored_inputs: ['_internal'], result: { cable: { size_selected_mm2: 6 }, volt_drop: { assessment: { Vd_percent: 2.53913 } }, verification_issues: ['Breaking capacity not assessed.'] } });
  await p.calculate();
  assert.deepEqual(shownFirst(p).slice(0, 2), ['Cable size=6 mm²', 'Voltage drop=2.539 %']);
  assert.match(p.$('.public-calculator__warnings:not(.public-calculator__assumptions)').textContent, /Breaking capacity not assessed/);
  assert.doesNotMatch(p.$('.public-calculator__result').textContent, /_internal/);
});

test('a measured decimal is accepted, a part of a room is not', async () => {
  const p = await publishedPage('calc-heat-loss');
  p.type('[name="glazing_area_m2"]', '4.32');
  await p.calculate();
  assert.match(p.status(), /^Calculation complete/);
  p.type('[name="construction_year"]', '1965.5');
  await p.calculate();
  assert.equal(errorBeside(p, '[name="construction_year"]'), 'Enter a whole number.');
});

const { validateInputs, canonicalInputs, calculators } = require('../api/_public-calculator-handler.js')._test;
const FAULT = '[name="overrides.prospective_fault_kA"]';
const CAPACITY = '[name="overrides.device_declared_breaking_capacity_kA"]';
const sent = (p, id) => { const { inputs } = p.calls.at(-1); validateInputs(calculators.get(id), inputs); return canonicalInputs(calculators.get(id), inputs); };
const headline = (p) => Array.from(p.window.document.querySelectorAll('.public-calculator__headline > *'), (node) => node.textContent);
const answerResult = (p, result) => p.setAnswer(async () => ({ status: 200, body: { ok: true, calculation: { result }, report: {} } }));

test('Cable leaves the fault boxes out when blank, says so, and keeps the service warning', async () => {
  const p = await publishedPage('calc-cable');
  const warning = 'Breaking capacity not assessed: device rating and prospective fault current are required.';
  answerResult(p, { ok: true, result: { breaking_capacity: { pass: null }, verification_issues: [warning] } });
  await p.calculate();
  assert.deepEqual(sent(p, 'calc-cable'), {
    circuit_type: 'kitchen_sockets', load_kw: 7, voltage_v: 230, phases: 1, power_factor: 0.95, length_m: 10, ze_ohms: 0.35,
    overrides: { ambient_c: 30, grouping_circuits: 1, surrounded_by_insulation: false, vd_limit_percent: 5, auto_size_cable: true, auto_size_cpc: true },
  });
  assert.match(assumed(p), /Prospective fault current: the breaking capacity of the device is not checked/);
  assert.match(p.$('.public-calculator__result').textContent, new RegExp(warning));
  assert.equal(headline(p).includes('Breaking capacity check'), false);
});

test('Cable sends both fault figures and shows the check as the service answers it', async () => {
  for (const [pass, word] of [[true, 'Pass'], [false, 'Fail']]) {
    const p = await publishedPage('calc-cable');
    choose(p, FAULT, '3.25');
    choose(p, CAPACITY, '6');
    answerResult(p, { ok: true, result: { breaking_capacity: { pass }, verification_issues: [] } });
    await p.calculate();
    const { overrides } = sent(p, 'calc-cable');
    assert.deepEqual([overrides.prospective_fault_kA, overrides.device_declared_breaking_capacity_kA], [3.25, 6]);
    assert.deepEqual(headline(p), ['Breaking capacity check', word]);
  }
});

test('Cable asks for the other fault figure when only one is given, and refuses figures out of range', async () => {
  for (const [given, value, other] of [[FAULT, '3', CAPACITY], [CAPACITY, '6', FAULT]]) {
    const p = await publishedPage('calc-cable');
    choose(p, given, value);
    await p.calculate();
    p.noAnswer();
    assert.equal(p.calls.length, 0);
    assert.equal(errorBeside(p, other), 'Enter a value.');
    choose(p, given, '');
    await p.calculate();
    assert.equal(p.calls.length, 1);
  }
  const p = await publishedPage('calc-cable');
  choose(p, FAULT, '0');
  choose(p, CAPACITY, '500');
  await p.calculate();
  assert.deepEqual([errorBeside(p, FAULT), errorBeside(p, CAPACITY)], ['Enter 0.01 or more.', 'Enter 200 or less.']);
});

test('the service refuses half a fault check, or a supply the check does not cover', () => {
  const cable = calculators.get('calc-cable');
  const inputs = (change, overrides) => ({ circuit_type: 'ahu', load_mode: 'kw', load_kw: 7, cpc_mode: 'auto', voltage_v: 230, phases: 1, power_factor: 0.95, length_m: 10, ze_ohms: 0.35, ...change,
    overrides: { ambient_c: 30, grouping_circuits: 1, ...overrides } });
  const both = { prospective_fault_kA: 3, device_declared_breaking_capacity_kA: 6 };
  validateInputs(cable, inputs({}, both));
  validateInputs(cable, inputs({ voltage_v: 400, phases: 3 }, both));
  validateInputs(cable, inputs({ voltage_v: 240 }, {}));
  assert.throws(() => validateInputs(cable, inputs({}, { prospective_fault_kA: 3 })), /^Error: Device breaking capacity is required with Prospective fault current\.$/);
  assert.throws(() => validateInputs(cable, inputs({}, { device_declared_breaking_capacity_kA: 6 })), /^Error: Prospective fault current is required with Device breaking capacity\.$/);
  for (const supply of [{ voltage_v: 240 }, { voltage_v: 400 }, { voltage_v: 230, phases: 3 }]) {
    assert.throws(() => validateInputs(cable, inputs(supply, both)), /^Error: Device breaking capacity is only allowed at 230 V single-phase or 400 V three-phase\./);
  }
});

test('Zone shows each room in the unit chosen, and the unit never reaches the calculation', async () => {
  const heat = { ok: true, rooms: [{ room_ref: 'Z01', name: 'Open office', scaled_w: 2750, scaled_kw: 2.75 }, { room_ref: 'Z02', name: 'Store', scaled_w: 412.5, scaled_kw: 0.413 }] };
  const air = { ok: true, rooms: [{ room_ref: 'Z01', name: 'Open office', flow_m3_per_h: 270, flow_l_per_s: 75 }] };
  const cases = [
    ['heat_loss', 'heat_loss_unit', undefined, heat, ['Z01 Open office: Heat loss', '2.75 kW', 'Z02 Store: Heat loss', '0.413 kW']],
    ['heat_loss', 'heat_loss_unit', 'W', heat, ['Z01 Open office: Heat loss', '2750 W', 'Z02 Store: Heat loss', '412.5 W']],
    ['ventilation', 'airflow_unit', undefined, air, ['Z01 Open office: Airflow', '75 l/s']],
    ['ventilation', 'airflow_unit', 'm3/h', air, ['Z01 Open office: Airflow', '270 m³/h']],
  ];
  const payloads = {};
  for (const [mode, unit, value, result, expected] of cases) {
    const p = await publishedPage('calc-zone');
    choose(p, '[name="calculation_mode"]', mode);
    if (value) choose(p, `[name="${unit}"]`, value);
    answerResult(p, result);
    await p.calculate();
    assert.deepEqual(headline(p), expected);
    const toolInputs = sent(p, 'calc-zone');
    assert.equal(unit in toolInputs, false);
    payloads[mode] ||= toolInputs;
    assert.deepEqual(toolInputs, payloads[mode]);
  }
});

test('Zone still accepts a request made before the unit choice existed', () => {
  validateInputs(calculators.get('calc-zone'), { calculation_mode: 'ventilation', rooms: [{ room_ref: 'Z01', name: 'Open office', area_m2: 50 }] });
});
