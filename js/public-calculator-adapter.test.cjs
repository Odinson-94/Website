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
const { calculators, refusalReason, validateInputs } = require('../api/_public-calculator-handler.js')._test;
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

test('a refused calculation has a button that opens the box it names', async () => {
  const p = await page();
  p.setAnswer(async () => ({ status: 400, body: { ok: false, detail: 'Flow is 10, but the pipe allows 5.', reason: 'inputs_refused' } }));
  await p.calculate();
  p.noAnswer();
  p.$('.public-calculator__status button').click();
  assert.equal(p.window.document.activeElement.name, 'flow');
  assert.match(p.$('[name="flow"]').parentElement.querySelector('.public-calculator__error').textContent, /the pipe allows 5/);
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

async function reportPage(report) {
  const p = await page();
  p.window.URL.createObjectURL = () => 'blob:made-up';
  p.window.URL.revokeObjectURL = () => {};
  p.window.HTMLAnchorElement.prototype.click = function click() { p.saved = this.download; };
  const calculated = p.window.fetch;
  p.window.fetch = async (url, options) => (String(url).startsWith('/report') ? report(p) : calculated(url, options));
  await p.calculate();
  assert.match(p.status(), /You can download it once/);
  p.pdf = p.$('.public-calculator__actions .secondary');
  p.click = async () => { p.pdf.click(); await settle(); await settle(); };
  p.links = () => Array.from(p.window.document.querySelectorAll('.public-calculator__status a'), (link) => link.href);
  return p;
}
const ACCOUNT = ['https://chat.adelphos.ai/login', 'https://chat.adelphos.ai/register'];
const pdfAnswer = (blob) => ({ ok: true, status: 200, headers: { get: () => 'application/pdf' }, blob });
const refusal = (status, body) => ({ ok: false, status, headers: { get: () => 'application/json' }, json: async () => body });

test('a report downloads once, then offers log in or sign up', async () => {
  const p = await reportPage(() => pdfAnswer(async () => ({})));
  await p.click();
  assert.equal(p.saved, 'test-adelphos-report.pdf');
  assert.equal(p.pdf.disabled, true);
  assert.match(p.status(), /downloaded, and deleted from our server\. Log in or sign up to save your reports/);
  assert.deepEqual(p.links(), ACCOUNT);
  assert.equal(p.$('.public-calculator__result').hidden, false);
  await p.calculate();
  assert.equal(p.pdf.disabled, false);
});

test('a report already downloaded is refused with log in or sign up', async () => {
  const p = await reportPage(() => refusal(410, { ok: false, detail: 'This report has already been downloaded.', reason: 'report_downloaded' }));
  await p.click();
  assert.equal(p.pdf.disabled, true);
  assert.match(p.status(), /already been downloaded\. Log in or sign up/);
  assert.deepEqual(p.links(), ACCOUNT);
});

test('an interrupted download asks for a new calculation, a failed one can be tried again', async () => {
  const broken = await reportPage(() => pdfAnswer(async () => { throw new TypeError('network error'); }));
  await broken.click();
  assert.equal(broken.pdf.disabled, true);
  assert.match(broken.status(), /interrupted\. Calculate again/);
  const failed = await reportPage(() => refusal(502, { ok: false, detail: 'The report service is busy.' }));
  await failed.click();
  assert.equal(failed.pdf.disabled, false);
  assert.match(failed.status(), /not made: The report service is busy/);
});

test('an edit during the download leaves the newer message in place', async () => {
  let deliver;
  const p = await reportPage(() => new Promise((resolve) => { deliver = resolve; }));
  await p.click();
  p.type('input', '12');
  deliver(pdfAnswer(async () => ({})));
  await settle(); await settle();
  assert.match(p.status(), /input has changed/);
  assert.equal(p.pdf.disabled, true);
});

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

test('Condensate Drainage asks for the drain length and leads with the fall and trap depth', async () => {
  const p = await publishedPage('calc-drainage');
  answerWith(p, { selected_pipe: { pipe: '21.5 mm overflow', capacity_l_s: 0.0337 }, drain_run: { drop_along_drain_mm: 200 }, water_trap: { trap_depth_mm: 133, water_seal_mm: 38 } });
  p.type('[name="drain_length_m"]', '20');
  await p.calculate();
  const { drain_length_m, trap_air_pressure, trap_static_pressure_pa } = p.calls[0].inputs;
  assert.deepEqual([drain_length_m, trap_air_pressure, trap_static_pressure_pa], [20, 'negative', 500]);
  assert.deepEqual(shownFirst(p).slice(0, 5), ['Drain size=21.5 mm overflow', 'Drain capacity=0.034 l/s', 'Fall along the drain=200 mm', 'Water trap depth=133 mm', 'Water seal=38 mm']);
  for (const [value, reason] of [['101', 'Enter 100 or less.'], ['0', 'Enter 0.1 or more.'], ['', 'Enter a value. This page starts with 10 m.']]) {
    p.type('[name="drain_length_m"]', value);
    await p.calculate();
    assert.equal(errorBeside(p, '[name="drain_length_m"]'), reason);
    p.noAnswer();
  }
  assert.equal(p.calls.length, 1);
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

test('Heat Pump sends the running hours, refuses more than a day and leads with energy and cost', async () => {
  const p = await publishedPage('calc-heatpump');
  answerWith(p, { required_duty_kw: 66, winter_estimate: { electricity_consumed_kwh: 14129, winter_running_cost_gbp: 3956.18 } });
  p.type('[name="timeclock_hours_per_day"]', '8');
  await p.calculate();
  assert.equal(p.calls[0].inputs.timeclock_hours_per_day, 8);
  assert.deepEqual(shownFirst(p).slice(0, 3), ['Required heat pump duty=66 kW', 'Winter electricity use=14129 kWh', 'Winter running cost (£)=3956.18']);
  for (const [value, reason] of [['25', 'Enter 24 or less.'], ['0', 'Enter 1 or more.'], ['', 'Enter a value. This page starts with 16 h.']]) {
    p.type('[name="timeclock_hours_per_day"]', value);
    await p.calculate();
    assert.equal(errorBeside(p, '[name="timeclock_hours_per_day"]'), reason);
    p.noAnswer();
  }
  assert.equal(p.calls.length, 1);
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

const CABLE_WARNINGS = [
  'Breaking capacity not assessed: device rating and prospective fault current are required.',
  'Phase thermal verification requires the source phase/neutral fault-current interval.',
];
const cableWarned = async (warnings = CABLE_WARNINGS) => {
  const p = await publishedPage('calc-cable');
  answerWith(p, { result: { verification_issues: warnings } });
  await p.calculate();
  p.asks = (entry) => p.window.document.querySelectorAll('.public-calculator__warning')[entry];
  p.fillIn = (entry, name, value) => {
    const box = p.asks(entry).querySelector(`[data-sets="overrides.${name}"]`);
    box.value = value;
    box.dispatchEvent(new p.window.Event('input', { bubbles: true }));
  };
  p.useFigures = async (entry) => { p.asks(entry).querySelector('button').click(); await settle(); await settle(); };
  return p;
};

test('a cable warning takes the missing figures where it is shown, and calculates again', async () => {
  const p = await cableWarned();
  assert.equal(p.calls.length, 1);
  assert.equal(p.calls[0].inputs.overrides.device_standard, undefined);
  p.fillIn(1, 'prospective_fault_kA', '3');
  assert.equal(p.asks(0).querySelector('[data-sets="overrides.prospective_fault_kA"]').value, '3', 'the same box in another warning follows');
  await p.useFigures(1);
  assert.equal(p.calls.length, 1, 'nothing is sent while a figure is missing');
  assert.equal(p.asks(1).querySelectorAll('.public-calculator__error').length, 3);
  p.fillIn(1, 'device_standard', 'BS EN 61009-1');
  p.fillIn(1, 'device_declared_breaking_capacity_kA', '10');
  p.fillIn(1, 'device_declared_let_through_A2s', '15000');
  answerWith(p, { result: { verification_issues: [] } });
  await p.useFigures(1);
  assert.equal(p.calls.length, 2);
  const { overrides } = p.calls[1].inputs;
  assert.deepEqual([overrides.prospective_fault_kA, overrides.device_standard, overrides.device_declared_breaking_capacity_kA, overrides.device_declared_let_through_A2s], [3, 'BS EN 61009-1', 10, 15000]);
  assert.equal(p.$('.public-calculator__warning'), null);
  validateInputs(calculators.get('calc-cable'), p.calls[1].inputs);
});

test('every warning has a button, even one the page has no boxes for', async () => {
  const p = await cableWarned(['A new kind of warning.']);
  p.asks(0).querySelector('button').click();
  assert.equal(p.window.document.activeElement.name, 'circuit_type');
});

test('one device figure on its own asks for the others it depends on', async () => {
  const p = await publishedPage('calc-cable');
  p.type('[name="overrides.device_declared_let_through_A2s"]', '15000');
  await p.calculate();
  assert.equal(p.calls.length, 0);
  assert.equal(errorBeside(p, '[name="overrides.prospective_fault_kA"]'), 'Enter a value.');
  assert.equal(errorBeside(p, '[name="overrides.device_standard"]:not([disabled])'), 'Choose an option.');
});

test('a refusal gives the calculator\'s own reason in the words on the page', () => {
  const heatLoss = { fields: [{ path: 'internal_temp_c', label: 'Room temperature' }, { path: 'external_temp_c', label: 'Outside temperature' }] };
  assert.equal(refusalReason(heatLoss, { ok: false, errors: ['internal_temp_c must exceed external_temp_c'] }), 'Room temperature must exceed Outside temperature.');
  assert.equal(refusalReason(heatLoss, { ok: false, error: 'ValueError', message: 'internal_temp_c is 5' }), 'Room temperature is 5.');
  assert.equal(refusalReason(heatLoss, { ok: false }), 'The canonical calculator rejected these inputs.');
});

test('a text box stops at its limit, and the server refuses anything longer', async () => {
  const text = [{ path: 'name', label: 'Room name', type: 'text' }, { path: 'notes', label: 'Notes', type: 'text', maxLength: 500 }];
  const p = await page({ ...calculator, fields: [...calculator.fields, ...text] });
  assert.equal(p.$('[name="name"]').maxLength, 100);
  assert.equal(p.$('[name="notes"]').maxLength, 500);
  assert.equal(p.$('[name="flow"]').hasAttribute('maxlength'), false);

  const { validateInputs, calculators } = require('../api/_public-calculator-handler.js')._test;
  const check = (field, length) => validateInputs({ fields: [field] }, { [field.path]: 'a'.repeat(length) });
  check(text[0], 100); check(text[1], 500);
  assert.throws(() => check(text[0], 101), /Room name is too long\. Use 100 characters or fewer\./);
  assert.throws(() => check(text[1], 501), /Use 500 characters or fewer/);

  const starts = (fields) => fields.forEach((field) => {
    if (field.type === 'text' && field.default) assert.ok(field.default.length <= (field.maxLength ?? 100), field.label);
    if (field.type === 'repeater') starts(field.itemFields || []);
  });
  for (const each of calculators.values()) starts(each.fields);
});
