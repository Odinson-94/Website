(function () {
  "use strict";

  const ASSET_REVISION = "20261226-zones1";
  const CONFIG_URL = `/data/public-calculator-config.json?v=${ASSET_REVISION}`;
  const RESPONSIBILITY_NOTICE = "The user is responsible for verifying every input, assumption, standard, result and its suitability, and for obtaining competent-person review. Adelphos accepts no responsibility for decisions made using this calculation.";

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function setPath(target, path, value) {
    const parts = String(path).split(".");
    let cursor = target;
    parts.forEach((part, index) => {
      const last = index === parts.length - 1;
      const nextIsIndex = !last && /^\d+$/.test(parts[index + 1]);
      if (last) {
        cursor[part] = value;
        return;
      }
      if (cursor[part] === undefined) cursor[part] = nextIsIndex ? [] : {};
      cursor = cursor[part];
    });
  }

  function typedValue(field, control) {
    if (field.type === "empty-array") return control.value === "confirmed_empty" ? [] : undefined;
    if (control.value === "") return undefined;
    if (field.valueType === "boolean") return control.value === "true";
    if (field.type === "number" || field.valueType === "number" || field.valueType === "integer") {
      const value = Number(control.value);
      return field.valueType === "integer" ? Number.parseInt(control.value, 10) : value;
    }
    return control.value;
  }

  function endpoint(template, calculatorId) {
    return String(template || "").replace("{calculatorId}", encodeURIComponent(calculatorId));
  }

  function apiSettings(config) {
    const injected = window.__ADELPHOS_PUBLIC_CALCULATOR_API__ || {};
    return {
      calculateTemplate: injected.calculateEndpointTemplate || config.calculateEndpointTemplate,
      reportTemplate: injected.reportEndpointTemplate || config.reportEndpointTemplate
    };
  }

  const LINES_SHOWN = 80;
  // The service's note about names it added itself, not about the visitor's inputs.
  const SERVICE_KEYS = ["inline_tool_result", "export_request", "report", "ignored_inputs", "ignored_inputs_warning"];

  // How a name in the answer ends, and the unit its figure is shown with. Longest first.
  // The same list as the PDF report's own (_UNITS in Chat's calc_report_export.py).
  const UNITS = [
    ["mohm_per_m", "mΩ/m"], ["milliohm_per_m", "mΩ/m"], ["v_per_m", "V/m"], ["l_s_per_person", "l/s per person"], ["ls_per_person", "l/s per person"],
    ["l_per_person", "litres per person"], ["m3s_per_m2", "m³/s per m²"], ["cm2_per_kw", "cm²/kW"], ["gbp_per_kwh", "£/kWh"], ["mj_per_m3", "MJ/m³"],
    ["m3_per_h", "m³/h"], ["l_per_s", "l/s"], ["pa_per_m", "Pa/m"], ["w_per_m2", "W/m²"], ["w_per_m3", "W/m³"], ["w_m2_k", "W/m²K"], ["w_m2k", "W/m²K"],
    ["w_k", "W/K"], ["kwh_m2_yr", "kWh/m² a year"], ["kwh_yr", "kWh/yr"], ["kwh_m2", "kWh/m²"], ["kkh", "kKh"], ["kg_co2", "kgCO2"],
    ["gbp_kwh", "£/kWh"], ["m3_kg", "m³/kg"], ["m3_s", "m³/s"], ["m3_h", "m³/h"], ["l_s", "l/s"], ["l_min", "l/min"], ["l_h", "l/h"], ["m_s", "m/s"],
    ["kg_s", "kg/s"], ["kg_h", "kg/h"], ["kg_m3", "kg/m³"], ["kg_kg", "kg/kg"], ["g_kg", "g/kg"], ["kj_kg", "kJ/kg"], ["pa_m", "Pa/m"],
    ["w_m2", "W/m²"], ["mm_water", "mm of water"], ["m3s", "m³/s"], ["m3h", "m³/h"], ["m3hr", "m³/h"], ["mbar", "mbar"], ["pa_s", "Pa·s"],
    ["ls", "l/s"], ["lps", "l/s"], ["ms", "m/s"], ["kgs", "kg/s"], ["wm2", "W/m²"], ["kva", "kVA"], ["kw", "kW"], ["w", "W"], ["kwh", "kWh"],
    ["gbp", "£"], ["kpa", "kPa"], ["pa", "Pa"], ["barg", "barg"], ["bara", "bar absolute"], ["bar", "bar"], ["a2s", "A²s"], ["cm2", "cm²"], ["mm2", "mm²"],
    ["ohms", "Ω"], ["ka", "kA"], ["ma", "mA"], ["mm", "mm"], ["m2", "m²"], ["m3", "m³"], ["m", "m"], ["c", "°C"], ["degc", "°C"], ["k", "K"],
    ["force_n", "N"], ["hz", "Hz"], ["deg", "°"], ["amps", "A"], ["a", "A"], ["volts", "V"], ["v", "V"], ["pct", "%"], ["percent", "%"], ["ach", "ACH"],
    ["lux", "lux"], ["lm", "lm"], ["kg", "kg"], ["l", "litres"], ["s", "s"], ["h", "h"]
  ];
  // Names that end like a unit and hold a number without one.
  const NO_UNIT = ["total_k", "other_k", "fittings_k", "sum_k", "construction_k", "cpc_reference_k", "reference_k", "report_k", "selected_k"];

  // area_m2 is "area" in "m²".
  function nameAndUnit(key) {
    if (NO_UNIT.includes(key)) return [key, ""];
    if (key.endsWith("_dt_c")) return [key.slice(0, -2), "K"];
    // Milliseconds, not metres a second.
    if (key.endsWith("_ms") && key.split("_").includes("time")) return [key.slice(0, -3), "ms"];
    const found = UNITS.find(([ending]) => key.toLowerCase().endsWith(`_${ending}`));
    return found ? [key.slice(0, -(found[0] === "force_n" ? 2 : found[0].length + 1)), found[1]] : [key, ""];
  }

  function valueAt(source, path) {
    return path.split(".").reduce((value, part) => value == null ? undefined : value[part], source);
  }

  function resultList(rows) {
    const list = element("dl", "public-calculator__results");
    rows.forEach(([label, value]) => {
      list.append(element("dt", "", label || "Result"));
      list.append(element("dd", "", value));
    });
    return list;
  }

  // Totals sit near the top of an answer; rows of detail and repeated inputs sit deeper.
  function mainFiguresFirst(rows) {
    const rank = ([label, , depth]) => (/^request /.test(label) ? 100 : 0) + depth;
    return rows.map((row, index) => ({ row, index })).sort((a, b) => rank(a.row) - rank(b.row) || a.index - b.index).map(({ row }) => row);
  }

  function flatten(value, prefix, rows, depth) {
    if (depth > 5) {
      rows.push([prefix, "Nested result", depth]);
      return;
    }
    if (value === null || value === undefined) {
      rows.push([prefix, "—", depth]);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => flatten(item, `${prefix} ${index + 1}`.trim(), rows, depth + 1));
      return;
    }
    if (typeof value === "object") {
      Object.entries(value).forEach(([key, item]) => {
        if (SERVICE_KEYS.includes(key)) return;
        const [name, unit] = typeof item === "number" ? nameAndUnit(key) : [key, ""];
        const label = `${prefix} ${name.replaceAll("_", " ")}`.trim();
        flatten(unit ? `${item} ${unit}` : item, label, rows, depth + 1);
      });
      return;
    }
    rows.push([prefix, typeof value === "boolean" ? (value ? "Yes" : "No") : String(value), depth]);
  }

  // What a box left blank, or a name the service doesn't store, means for the answer.
  function assumptionFor(field, control) {
    // A figure the answer itself warns about is asked for beside that warning.
    if (control.disabled || field.warned) return "";
    const value = control.value.trim();
    if (field.assumes) return field.assumes;
    if (value === "" && field.whenBlank) return `${field.label}: ${field.whenBlank}`;
    if (value !== "" && field.known && !field.known.includes(control.value.toLowerCase())) return `${field.label} "${value}": ${field.otherwise}`;
    return "";
  }

  // A blank figure or choice nobody has described is still named, never passed over.
  function isUndescribedBlank(field, control) {
    return !control.disabled && !field.hidden && !field.warned && !field.whenBlank && control.value === "" && ["number", "select"].includes(field.type);
  }

  function renderAssumptions(container, { stated, blank }) {
    const lines = blank.length ? [...stated, `Left blank, so not given to the calculation: ${blank.join(", ")}`] : stated;
    if (!lines.length) return;
    const block = element("div", "public-calculator__warnings public-calculator__assumptions");
    block.append(element("strong", "", "Assumed in this answer"));
    const list = element("ul");
    lines.forEach((line) => list.append(element("li", "", line)));
    block.append(list);
    container.append(block);
  }

  // A warning opens the boxes that settle it, and works out a new answer from them.
  function warningItem(warning, calculator, controls, calculateAgain) {
    const item = element("li", "public-calculator__warning", String(warning));
    const help = (calculator.warningHelp || []).find(({ match }) => String(warning).includes(match));
    const inUse = (paths) => paths.map((path) => controls.find(({ field, control }) => field.path === path && !control.disabled)).filter(Boolean);
    let asked = help ? inUse(help.fields) : [];
    let advice = help && help.advice;
    if (help && help.whenGiven && asked.every(({ control }) => control.value !== "")) {
      asked = inUse(help.whenGiven.fields);
      advice = help.whenGiven.advice;
    }
    if (advice) item.append(element("p", "public-calculator__hint", advice));
    if (!asked.length) {
      const open = element("button", "signup-btn secondary", "Open the inputs");
      open.type = "button";
      open.addEventListener("click", () => controls.find(({ control, wrapper }) => !control.disabled && !wrapper.hidden)?.control.focus());
      item.append(open);
      return item;
    }
    const grid = element("div", "public-calculator__grid");
    const boxes = asked.map(({ field, control }) => {
      const wrapper = element("label", "public-calculator__field");
      const label = element("span", "public-calculator__label", field.label);
      if (field.unit) label.append(element("small", "", field.unit));
      const box = control.cloneNode(true);
      box.removeAttribute("name");
      box.dataset.sets = field.path;
      box.value = control.value;
      box.required = true;
      wrapper.append(label, box);
      if (field.hint) wrapper.append(element("small", "public-calculator__hint", field.hint));
      box.addEventListener("input", () => {
        clearRefused(wrapper);
        // The same figure may be asked for by the next warning too.
        item.parentElement.querySelectorAll("[data-sets]").forEach((other) => { if (other !== box && other.dataset.sets === field.path) other.value = box.value; });
      });
      grid.append(wrapper);
      return { box, wrapper, control };
    });
    const use = element("button", "signup-btn secondary", "Use these figures and calculate again");
    use.type = "button";
    use.addEventListener("click", () => {
      clearRefused(item);
      const refused = boxes.filter(({ box }) => isRefused(box));
      if (refused.length) {
        refused.forEach(({ box, wrapper }) => markRefused(wrapper, box, refusalReason(box)));
        refused[0].box.focus();
        return;
      }
      boxes.forEach(({ box, control }) => { control.value = box.value; });
      calculateAgain();
    });
    item.append(grid, use);
    return item;
  }

  function renderResults(container, calculation, assumptions, calculator, controls, calculateAgain) {
    container.replaceChildren();
    const heading = element("div", "public-calculator__result-heading");
    heading.append(element("span", "public-calculator__eyebrow", "Protected Adelphos result"));
    heading.append(element("h3", "", calculation.title || "Calculation results"));
    const state = element("span", "public-calculator__state", calculation.state || calculation.overallState || "REVIEW");
    heading.append(state);
    container.append(heading);

    const values = calculation.values || calculation.result || calculation;
    // One line per main figure, or one for each zone when the answer has several.
    const headline = (calculator.headline || [])
      .flatMap(({ each, name, path, label, unit }) => (each ? valueAt(values, each) || [] : [values])
        .map((source) => [each ? `${source[name]}: ${label}` : label, valueAt(source, path), unit]))
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([label, value, unit]) => [label, `${typeof value === "number" ? Number(value.toFixed(3)) : value}${unit ? ` ${unit}` : ""}`]);
    if (headline.length) {
      const list = resultList(headline);
      list.classList.add("public-calculator__headline");
      container.append(list);
    }

    let rows = [];
    flatten(values, "", rows, 0);
    if (rows.length > LINES_SHOWN) rows = mainFiguresFirst(rows);
    container.append(resultList(rows.slice(0, LINES_SHOWN)));
    if (rows.length > LINES_SHOWN) {
      const rest = element("details", "public-calculator__more");
      rest.append(element("summary", "", `Show the other ${rows.length - LINES_SHOWN} lines`), resultList(rows.slice(LINES_SHOWN)));
      container.append(rest);
    }
    renderAssumptions(container, assumptions);

    const warnings = [...(calculation.warnings || []), ...(calculator.warningPaths || []).flatMap((path) => valueAt(values, path) || [])];
    if (warnings.length) {
      const warningBlock = element("div", "public-calculator__warnings");
      warningBlock.append(element("strong", "", "Warnings and review points"));
      const warningList = element("ul");
      warnings.forEach((warning) => warningList.append(warningItem(warning, calculator, controls, calculateAgain)));
      warningBlock.append(warningList);
      container.append(warningBlock);
    }
  }

  function fieldControl(field, startValue = field.default) {
    const wrapper = element("label", "public-calculator__field");
    wrapper.hidden = Boolean(field.hidden);
    const label = element("span", "public-calculator__label", field.label);
    if (field.unit) label.append(element("small", "", field.unit));
    wrapper.append(label);

    let control;
    if (field.type === "select" || field.type === "empty-array") {
      control = element("select");
      const blankText = field.placeholder || field.whenBlank;
      if (blankText) {
        const placeholder = element("option", "", blankText);
        placeholder.value = "";
        placeholder.disabled = Boolean(field.required);
        placeholder.selected = startValue === undefined;
        control.append(placeholder);
      }
      (field.options || []).forEach((option) => {
        const node = element("option", "", option.label);
        node.value = String(option.value);
        node.selected = String(option.value) === String(startValue);
        control.append(node);
      });
    } else {
      control = element("input");
      control.type = field.type === "number" ? "number" : (field.type === "date" ? "date" : "text");
      if (control.type === "text") control.maxLength = field.maxLength ?? 100; // the server's own limit
      if (startValue !== undefined) control.value = String(startValue);
      ["min", "max", "step"].forEach((name) => {
        if (field[name] !== undefined) control.setAttribute(name, String(field[name]));
      });
    }
    control.name = field.path;
    control.required = Boolean(field.required);
    if (field.valueType === "integer") control.dataset.whole = "true";
    if (field.type === "number" && field.default !== undefined) control.dataset.startsAt = `${field.default}${field.unit ? ` ${field.unit}` : ""}`;
    control.autocomplete = "off";
    wrapper.append(control);
    if (field.hint) wrapper.append(element("small", "public-calculator__hint", field.hint));
    if (field.whenBlank && field.type !== "select") wrapper.append(element("small", "public-calculator__hint", `If left blank: ${field.whenBlank}.`));
    return {
      wrapper,
      control,
      assumptions: () => ({
        stated: [assumptionFor(field, control)].filter(Boolean),
        blank: isUndescribedBlank(field, control) ? [field.label] : []
      }),
      read: () => typedValue(field, control),
      setDisabled: (disabled) => { control.disabled = disabled; }
    };
  }

  // True when any of the named boxes holds a figure other than zero.
  function hasPartner(paths, values) {
    return [].concat(paths).some((path) => {
      const partner = values.get(path);
      return partner !== undefined && partner !== "" && Number(partner) !== 0;
    });
  }

  function repeaterControl(field) {
    const wrapper = element("fieldset", "public-calculator__repeater");
    const legend = element("legend", "public-calculator__repeater-title", field.label);
    if (field.hint) legend.append(element("small", "public-calculator__hint", field.hint));
    wrapper.append(legend);
    const rowsContainer = element("div", "public-calculator__repeater-rows");
    wrapper.append(rowsContainer);
    const rowControls = [];
    const minimum = Number.isInteger(field.minItems) ? field.minItems : 0;
    const maximum = Number.isInteger(field.maxItems) ? field.maxItems : 20;

    const updateButtons = () => {
      rowControls.forEach(({ removeButton }) => { removeButton.disabled = rowControls.length <= minimum; });
      addButton.disabled = rowControls.length >= maximum;
    };

    const addRow = (initial) => {
      if (rowControls.length >= maximum) return;
      const row = element("div", "public-calculator__repeater-row");
      const rowHeader = element("div", "public-calculator__repeater-row-header");
      const rowTitle = element("strong", "", `${field.itemLabel || "Entry"} ${rowControls.length + 1}`);
      const removeButton = element("button", "public-calculator__remove", "Remove");
      removeButton.type = "button";
      rowHeader.append(rowTitle, removeButton);
      row.append(rowHeader);
      const itemGrid = element("div", "public-calculator__repeater-grid");
      const itemControls = (field.itemFields || []).map((itemField) => {
        const startValue = initial && Object.hasOwn(initial, itemField.path) ? initial[itemField.path] : itemField.default;
        const built = itemField.type === "repeater"
          ? repeaterControl({ ...itemField, default: startValue })
          : fieldControl(itemField, startValue);
        itemGrid.append(built.wrapper);
        return { field: itemField, ...built };
      });
      const updateItemConditions = () => {
        const values = new Map(itemControls.map(({ field: itemField, control }) => [itemField.path, control.value]));
        itemControls.forEach(({ field: itemField, control, wrapper: itemWrapper, setDisabled }) => {
          // A count needs its coefficient, and a figure needs its unit.
          if (itemField.requiredWith) control.required = hasPartner(itemField.requiredWith, values);
          if (!itemField.dependsOn) return;
          const active = (itemField.dependsOn.values || []).map(String).includes(String(values.get(itemField.dependsOn.path)));
          itemWrapper.hidden = !active;
          setDisabled(!active);
        });
      };
      itemControls.forEach(({ control }) => control.addEventListener("change", updateItemConditions));
      updateItemConditions();
      row.append(itemGrid);
      const record = { row, rowTitle, itemControls, removeButton, updateItemConditions };
      rowControls.push(record);
      rowsContainer.append(row);
      removeButton.addEventListener("click", () => {
        const index = rowControls.indexOf(record);
        if (index < 0 || rowControls.length <= minimum) return;
        rowControls.splice(index, 1);
        row.remove();
        rowControls.forEach((item, rowIndex) => { item.rowTitle.textContent = `${field.itemLabel || "Entry"} ${rowIndex + 1}`; });
        updateButtons();
      });
      updateButtons();
    };

    const addButton = element("button", "signup-btn secondary public-calculator__add", field.addLabel || "Add entry");
    addButton.type = "button";
    addButton.addEventListener("click", () => addRow({}));
    wrapper.append(addButton);

    const initialRows = Array.isArray(field.default) && field.default.length
      ? field.default
      : Array.from({ length: minimum }, () => ({}));
    initialRows.forEach(addRow);

    return {
      wrapper,
      control: wrapper,
      updateConditions: () => rowControls.forEach(({ updateItemConditions, itemControls }) => {
        updateItemConditions();
        itemControls.forEach(({ updateConditions }) => updateConditions?.());
      }),
      assumptions: () => {
        const all = { stated: [], blank: [] };
        if (wrapper.disabled) return all;
        rowControls.forEach(({ rowTitle, itemControls }) => itemControls.forEach(({ assumptions }) => {
          const row = assumptions();
          Object.keys(all).forEach((kind) => all[kind].push(...row[kind].map((line) => `${rowTitle.textContent}, ${line}`)));
        }));
        return all;
      },
      read: () => {
        if (!rowControls.length && !field.required) return undefined;
        return rowControls.map(({ itemControls }) => {
        const item = {};
        itemControls.forEach(({ field: itemField, control, read }) => {
          if (control.disabled) return;
          const value = read();
          if (value !== undefined && value !== "") setPath(item, itemField.path, value);
        });
        return item;
        });
      },
      setDisabled: (disabled) => {
        wrapper.disabled = disabled;
        addButton.disabled = disabled || rowControls.length >= maximum;
      }
    };
  }

  async function readJson(response) {
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      const detail = body && (body.detail || body.error || body.message);
      const error = new Error(detail || `Calculation service returned HTTP ${response.status}.`);
      error.status = response.status;
      error.reason = body && body.reason;
      throw error;
    }
    return body;
  }

  function requestHeaders(accept) {
    return { "Content-Type": "application/json", "Accept": accept };
  }

  function showServiceError(status, error) {
    status.replaceChildren(document.createTextNode(`${error.message} This calculator never falls back to browser arithmetic.`));
  }

  const ACCOUNT_LINKS = [["Log in", "https://chat.adelphos.ai/login"], ["sign up", "https://chat.adelphos.ai/register"]];

  // A report is handed over once and then deleted, so keeping one needs an account.
  function showReportGone(status, message) {
    const [login, register] = ACCOUNT_LINKS.map(([words, address]) => {
      const link = element("a", "", words);
      link.href = address;
      return link;
    });
    status.replaceChildren(document.createTextNode(`${message} `), login, document.createTextNode(" or "), register,
      document.createTextNode(" to save your reports."));
  }

  // The words shown beside a box whose value the browser refuses.
  function refusalReason(control) {
    const { validity } = control;
    if (validity.badInput) return "Enter a number.";
    if (validity.valueMissing) {
      if (control.tagName === "SELECT") return "Choose an option.";
      return control.dataset.startsAt ? `Enter a value. This page starts with ${control.dataset.startsAt}.` : "Enter a value.";
    }
    if (validity.rangeUnderflow) return `Enter ${control.min} or more.`;
    if (validity.rangeOverflow) return `Enter ${control.max} or less.`;
    if (validity.stepMismatch) return "Enter a whole number.";
    return control.validationMessage || "This value can't be used.";
  }

  // The arrows move in steps, but a measured figure may fall between them.
  function isRefused({ validity, dataset }) {
    if (!validity.stepMismatch || dataset.whole) return !validity.valid;
    return validity.badInput || validity.valueMissing || validity.rangeUnderflow || validity.rangeOverflow || validity.customError;
  }

  let refusalCount = 0;
  function markRefused(wrapper, control, reason) {
    const note = element("small", "public-calculator__error", reason);
    note.id = `public-calculator-error-${refusalCount += 1}`;
    wrapper.append(note);
    control.setAttribute("aria-invalid", "true");
    control.setAttribute("aria-describedby", note.id);
  }

  function clearRefused(scope) {
    scope.querySelectorAll(".public-calculator__error").forEach((note) => note.remove());
    [scope, ...scope.querySelectorAll("[aria-invalid]")].forEach((control) => {
      control.removeAttribute("aria-invalid");
      control.removeAttribute("aria-describedby");
    });
  }

  function mount(root, config, calculator) {
    root.replaceChildren();
    const api = apiSettings(config);
    const form = element("form", "public-calculator__form");
    form.noValidate = true;
    const controls = [];
    const defaultGrid = element("div", "public-calculator__grid");
    const groupGrids = new Map();
    if (calculator.sectioned) {
      const sectionList = element("div", "public-calculator__sections");
      (calculator.sections || []).forEach((section, index) => {
        const details = element("details", "public-calculator__section");
        details.open = index === 0;
        const summary = element("summary", "public-calculator__section-title");
        const sectionState = element("small", "", details.open ? "Close section" : "Open section");
        summary.append(element("span", "", section.label), sectionState);
        details.addEventListener("toggle", () => { sectionState.textContent = details.open ? "Close section" : "Open section"; });
        const grid = element("div", "public-calculator__grid public-calculator__section-grid");
        details.append(summary, grid);
        sectionList.append(details);
        groupGrids.set(section.key, grid);
      });
      const disclosure = element("p", "public-calculator__section-note", "Every canonical SAP editable field is provided below. Sections collapse for navigation only; no engineering input is hidden or preset.");
      form.append(disclosure, sectionList);
    } else {
      form.append(defaultGrid);
    }
    calculator.fields.forEach((field) => {
      const built = field.type === "repeater" ? repeaterControl(field) : fieldControl(field);
      controls.push({ field, ...built });
      const target = calculator.sectioned ? groupGrids.get(field.group) : defaultGrid;
      if (!target) throw new Error(`Calculator field group was not found: ${field.group || "unassigned"}.`);
      target.append(built.wrapper);
    });

    const modeControl = calculator.modeField
      ? controls.find(({ field }) => field.path === calculator.modeField && !field.modes)
      : null;
    function updateConditionalFields() {
      const selectedMode = modeControl ? modeControl.control.value : null;
      const controlValues = new Map(controls.map(({ field, control }) => [field.path, control.value]));
      controls.forEach(({ field, wrapper, setDisabled }) => {
        const modeActive = !Array.isArray(field.modes) || field.modes.includes(selectedMode);
        const dependencyActive = !field.dependsOn || (field.dependsOn.values || []).map(String).includes(String(controlValues.get(field.dependsOn.path)));
        const active = modeActive && dependencyActive;
        wrapper.hidden = Boolean(field.hidden) || !active;
        setDisabled(!active);
      });
      // Only the boxes in use can ask for a partner.
      const inUse = new Map(controls.filter(({ control }) => !control.disabled).map(({ field, control }) => [field.path, control.value]));
      controls.forEach(({ field, control }) => {
        if (field.requiredWith) control.required = hasPartner(field.requiredWith, inUse);
      });
    }
    controls.forEach(({ control }) => control.addEventListener("change", updateConditionalFields));
    updateConditionalFields();

    const actions = element("div", "public-calculator__actions");
    const calculateButton = element("button", "signup-btn primary", "Calculate");
    calculateButton.type = "submit";
    const pdfButton = element("button", "signup-btn secondary", "Download PDF report");
    pdfButton.type = "button";
    pdfButton.disabled = true;
    actions.append(calculateButton, pdfButton);
    form.append(actions);

    const status = element("p", "public-calculator__status", "Ready for inputs. Calculate to return the protected Adelphos result.");
    status.setAttribute("role", "status");
    const result = element("section", "public-calculator__result");
    result.hidden = true;
    const notice = element("aside", "public-calculator__responsibility");
    notice.append(element("strong", "", "Engineering responsibility"));
    notice.append(element("p", "", RESPONSIBILITY_NOTICE));
    root.append(form, status, result, notice);
    let calculationToken = "";
    let reportFilename = `${calculator.slug}-adelphos-report.pdf`;

    // Every edit and every new calculation moves this on, so an answer to older inputs is never shown.
    let inputsVersion = 0;

    function clearAnswer(message) {
      inputsVersion += 1;
      calculationToken = "";
      pdfButton.disabled = true;
      result.hidden = true;
      result.replaceChildren();
      status.textContent = message;
    }

    function inputsChanged(event) {
      const field = event.target.closest(".public-calculator__field, .public-calculator__repeater");
      if (field) clearRefused(field);
      if (!result.hidden || calculateButton.disabled) clearAnswer("An input has changed. Calculate again for a new answer.");
    }
    form.addEventListener("input", inputsChanged);
    form.addEventListener("change", inputsChanged);
    form.addEventListener("click", (event) => {
      if (event.target.closest(".public-calculator__add, .public-calculator__remove")) inputsChanged(event);
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      clearRefused(form);
      updateConditionalFields();
      controls.forEach(({ updateConditions }) => updateConditions?.());
      // A group of rows also counts as invalid, but only its boxes can say why.
      const refused = Array.from(form.querySelectorAll("input:invalid, select:invalid")).filter(isRefused);
      if (refused.length) {
        clearAnswer(refused.length === 1
          ? "No answer: one value was refused. Correct the marked box, then calculate again."
          : `No answer: ${refused.length} values were refused. Correct the marked boxes, then calculate again.`);
        refused.forEach((control) => {
          const section = control.closest("details");
          if (section) section.open = true;
          markRefused(control.closest(".public-calculator__field"), control, refusalReason(control));
        });
        refused[0].focus();
        return;
      }
      const inputs = {};
      controls.forEach(({ field, control, read }) => {
        if (control.disabled) return;
        const value = read();
        if (value !== undefined && value !== "") setPath(inputs, field.path, value);
      });

      const assumptions = { stated: [], blank: [] };
      controls.forEach((control) => {
        const own = control.assumptions();
        Object.keys(assumptions).forEach((kind) => assumptions[kind].push(...own[kind]));
      });

      calculateButton.disabled = true;
      clearAnswer("Calling the canonical Adelphos calculation service…");
      const askedVersion = inputsVersion;
      try {
        const response = await fetch(endpoint(api.calculateTemplate, calculator.id), {
          method: "POST",
          credentials: "omit",
          headers: requestHeaders("application/json"),
          body: JSON.stringify({ inputs })
        });
        const body = await readJson(response);
        if (askedVersion !== inputsVersion) return;
        if (!body || body.ok !== true || !body.calculation) {
          throw new Error("The calculation service did not return the required canonical result envelope.");
        }
        renderResults(result, body.calculation, assumptions, calculator, controls, () => form.requestSubmit());
        result.hidden = false;
        calculationToken = String(body.report && body.report.calculationToken || "");
        reportFilename = String(body.report && body.report.filename || reportFilename);
        pdfButton.disabled = !calculationToken;
        status.textContent = calculationToken
          ? "Calculation complete. The PDF report is ready. You can download it once."
          : "Calculation complete. PDF download was not included in this response.";
      } catch (error) {
        if (askedVersion !== inputsVersion) return;
        showServiceError(status, error);
        // The service starts a refusal with the box's own label.
        const named = controls
          .filter(({ field, control }) => !control.disabled && field.label && error.message.startsWith(`${field.label} `))
          .sort((a, b) => b.field.label.length - a.field.label.length)[0];
        if (named) markRefused(named.wrapper, named.control, error.message);
        if (error.reason === "inputs_refused") {
          const place = named || controls.find(({ control, wrapper }) => !control.disabled && !wrapper.hidden);
          const go = element("button", "signup-btn secondary", named ? `Change ${named.field.label.toLowerCase()}` : "Open the inputs");
          go.type = "button";
          go.addEventListener("click", () => place.control.focus());
          status.append(element("br"), go);
        }
      } finally {
        calculateButton.disabled = false;
      }
    });

    pdfButton.addEventListener("click", async () => {
      if (!calculationToken) return;
      pdfButton.disabled = true;
      status.textContent = "Preparing the branded Adelphos PDF…";
      const askedToken = calculationToken;
      const say = (show) => { if (askedToken === calculationToken) show(); };
      let started = false;
      try {
        const response = await fetch(endpoint(api.reportTemplate, calculator.id), {
          method: "POST",
          credentials: "omit",
          headers: requestHeaders("application/pdf"),
          body: JSON.stringify({ calculationToken })
        });
        const contentType = response.headers.get("Content-Type") || "";
        if (!response.ok || !contentType.toLowerCase().startsWith("application/pdf")) {
          if (contentType.toLowerCase().includes("application/json")) await readJson(response);
          throw new Error("The report service did not return an application/pdf response.");
        }
        started = true;
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = element("a");
        link.href = url;
        link.download = reportFilename;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        say(() => {
          calculationToken = "";
          showReportGone(status, "PDF report downloaded, and deleted from our server.");
        });
      } catch (error) {
        say(() => {
          if (error.reason === "report_downloaded") {
            calculationToken = "";
            showReportGone(status, error.message);
          } else if (started) {
            calculationToken = "";
            status.textContent = "The download was interrupted. Calculate again for a fresh report.";
          } else {
            status.textContent = `The PDF report was not made: ${error.message}`;
          }
        });
      } finally {
        say(() => { pdfButton.disabled = !calculationToken; });
      }
    });
  }

  async function start() {
    const roots = document.querySelectorAll("[data-adelphos-public-calculator]");
    if (!roots.length) return;
    try {
      const response = await fetch(CONFIG_URL, { headers: { "Accept": "application/json" } });
      const config = await readJson(response);
      await Promise.all(Array.from(roots).map(async (root) => {
        let calculator = config.calculators.find((item) => item.id === root.dataset.calculatorId);
        if (!calculator) {
          root.textContent = "Calculator configuration was not found.";
          return;
        }
        if (calculator.fieldsSource) {
          const schemaResponse = await fetch(`${calculator.fieldsSource}?v=${ASSET_REVISION}`, { headers: { "Accept": "application/json" } });
          const schema = await readJson(schemaResponse);
          if (schema.canonicalTool !== calculator.canonicalTool || !Array.isArray(schema.fields)) {
            throw new Error("The calculator field schema does not match its canonical tool.");
          }
          calculator = { ...calculator, ...schema };
        }
        mount(root, config, calculator);
      }));
    } catch (error) {
      roots.forEach((root) => { root.textContent = `Calculator configuration failed: ${error.message}`; });
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
}());
