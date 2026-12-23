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

const publicHandler = require('../api/_public-calculator-handler.js');
const HP = publicHandler._test.calculators.get('calc-heatpump');
const WINTER_FIGURES = { scop: '4', dhw_scop: '2.5', electricity_tariff_gbp_per_kwh: '0.3', dhw_daily_kwh: '20', timeclock_hours_per_day: '10', days_per_week: '5' };
const heatPumpPage = async (figures) => {
  const p = await publishedPage('calc-heatpump');
  if (figures) choose(p, '[name="results"]', 'duty_and_winter');
  Object.entries(figures || {}).forEach(([name, value]) => choose(p, `[name="${name}"]`, value));
  return p;
};

async function askService(inputs, invokePublicTool) {
  const before = { ...process.env };
  Object.assign(process.env, { ADELPHOS_PUBLIC_TOOL_API_KEY: 'test', ADELPHOS_CALCULATOR_TOKEN_SECRET: 't'.repeat(32), ADELPHOS_CALCULATOR_RUNTIME_GUARD_MODE: 'memory' });
  try {
    const response = { setHeader() {}, end(body) { this.body = JSON.parse(body); } };
    await publicHandler._test.createHandler({ invokePublicTool })({ method: 'POST', url: '/api/public-calculators/calc-heatpump/calculate', headers: {}, body: { inputs } }, response);
    const token = response.body.report?.calculationToken;
    return { status: response.statusCode, ...response.body, exported: token && publicHandler._test.verify(token, 't'.repeat(32)).exportInputs };
  } finally { process.env = before; }
}
const engine = (calls, results) => async (tool, inputs) => {
  calls.push([tool, inputs]);
  if (results[tool] instanceof Error) throw results[tool];
  return { ok: true, ...results[tool], export_request: { tool_name: 'calc_export_pdf', inputs: { calculator_id: tool, inputs, result: results[tool] } } };
};
const DUTY = { required_duty_kw: 66 };
const WINTER = { electricity_consumed_kwh: 7370, winter_running_cost_gbp: 2211 };
const SIZE_INPUTS = { design_heat_loss_kw: 50, dhw_allowance_kw: 10, design_margin: 1.1, flow_temp_c: 45, design_external_temp_c: -5 };

test('Heat Pump still asks for the duty alone, with the same figures as before', async () => {
  const p = await heatPumpPage();
  await p.calculate();
  const calls = [];
  const answer = await askService(p.calls[0].inputs, engine(calls, { calc_heat_pump_size: DUTY }));
  assert.deepEqual(calls, [['calc_heat_pump_size', SIZE_INPUTS]]);
  assert.deepEqual(answer.calculation.result, { ok: true, ...DUTY });
  assert.equal((await askService(SIZE_INPUTS, engine([], { calc_heat_pump_size: DUTY }))).status, 200);
});

test('Heat Pump gives duty, winter energy and cost from one run, each from its own published calculation', async () => {
  const p = await heatPumpPage(WINTER_FIGURES);
  await p.calculate();
  assert.equal(p.calls.length, 1, p.status());
  const calls = [];
  const answer = await askService(p.calls[0].inputs, engine(calls, { calc_heat_pump_size: DUTY, calc_heat_pump_winter_cost: WINTER }));
  const winterInputs = { design_heat_loss_kw: 50, design_external_temp_c: -5, internal_temp_c: 21, average_winter_external_temp_c: 6, timeclock_hours_per_day: 10, days_per_week: 5, winter_weeks: 20, dhw_daily_kwh: 20, scop: 4, dhw_scop: 2.5, electricity_tariff_gbp_per_kwh: 0.3 };
  assert.deepEqual(calls, [['calc_heat_pump_size', SIZE_INPUTS], ['calc_heat_pump_winter_cost', winterInputs]]);
  assert.deepEqual(answer.calculation.result, { ok: true, ...DUTY, winter: WINTER });
  assert.deepEqual(answer.exported, { calculator_id: 'calc_heat_pump_size', inputs: { ...SIZE_INPUTS, ...winterInputs }, result: { ...DUTY, winter: WINTER } });

  p.setAnswer(async () => ({ status: 200, body: { ok: true, calculation: answer.calculation, report: {} } }));
  await p.calculate();
  assert.deepEqual(Array.from(p.window.document.querySelectorAll('.public-calculator__headline > *'), (node) => node.textContent),
    ['Required duty', '66 kW', 'Winter electricity used', '7370 kWh', 'Winter running cost (£)', '2211']);
});

test('Heat Pump says so, and shows no half answer, while the winter calculation is not published', async () => {
  const p = await heatPumpPage(WINTER_FIGURES);
  await p.calculate();
  const refused = Object.assign(new Error('The canonical calculator service failed (403).'), { upstreamStatus: 403 });
  const answer = await askService(p.calls[0].inputs, engine([], { calc_heat_pump_size: DUTY, calc_heat_pump_winter_cost: refused }));
  assert.deepEqual([answer.status, answer.ok, answer.calculation], [503, false, undefined]);
  p.setAnswer(async () => ({ status: answer.status, body: answer }));
  await p.calculate();
  p.noAnswer();
  assert.match(p.status(), /Winter energy and cost are not available yet, so nothing was calculated\. Choose "Duty only"/);
});

test('Heat Pump takes the hours at each end, names a figure outside them, and drops the earlier answer', async () => {
  const hours = '[name="timeclock_hours_per_day"]';
  for (const [value, reason] of [['0.5'], ['24'], ['0', 'Enter 0.5 or more.'], ['24.5', 'Enter 24 or less.'], ['', 'Enter a value. This page starts with 16 hours.']]) {
    const p = await heatPumpPage(WINTER_FIGURES);
    await p.calculate();
    choose(p, hours, value);
    p.noAnswer();
    await p.calculate();
    assert.equal(errorBeside(p, hours), reason);
    assert.equal(p.calls.length, reason ? 1 : 2);
    if (reason) p.noAnswer();
  }
});

test('Heat Pump never assumes an efficiency, a price or the hot water, and refuses an average outside its temperatures', async () => {
  const p = await heatPumpPage({});
  await p.calculate();
  assert.equal(p.calls.length, 0);
  assert.deepEqual(['scop', 'electricity_tariff_gbp_per_kwh', 'dhw_daily_kwh'].map((name) => errorBeside(p, `[name="${name}"]`)), Array(3).fill('Enter a value.'));

  for (const average of ['21', '-6']) {
    const other = await heatPumpPage({ ...WINTER_FIGURES, average_winter_external_temp_c: average });
    await other.calculate();
    const calls = [];
    const answer = await askService(other.calls[0].inputs, engine(calls, {}));
    assert.deepEqual([answer.status, calls.length], [400, 0]);
    assert.equal(answer.detail, 'Average winter outdoor temperature is only allowed from the External design temperature up to just below the Indoor temperature.');
  }
  assert.ok(HP.alsoRun.inputs.every((path) => HP.fields.some((field) => field.path === path)));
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
  assert.match(p.$('.public-calculator__warnings').textContent, /Breaking capacity not assessed/);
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
