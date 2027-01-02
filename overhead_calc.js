/* V198.0.0 (ТЗ Блок 5.1): Контур Б 2.0 — постатейные ОПР (25) + ОХР (26) и
   «Обратный калькулятор для руководителя».

   Отдельный модуль портала (`window.NP_OverheadCalc`), чтобы не раздувать app.js.
   Вся математика — на сервере (`POST /api/estimate/recalc-overhead`, 0 токенов ИИ);
   здесь только рендер, сбор параметров и мгновенная перерисовка после ответа. */
(function () {
  "use strict";

  var MODELS = [
    {
      code: "mixed",
      label: "Смешанная",
      tip: "Часть работ выполняют свои рабочие, часть — субподрядчики. Прораб и ПТО ведут объект, инструмент (2,5%) и СИЗ (50% бригады) считаются на свою долю. Налоговую нагрузку на ФОТ можно добавить отдельным переключателем."
    },
    {
      code: "own",
      label: "Свои силы",
      tip: "Все работы выполняются собственными бригадами: полная расчётная загрузка прораба, свой инструмент/оснастка (4,5% от ФОТ), СИЗ на всю бригаду и выбранная нагрузка на ФОТ."
    },
    {
      code: "subcontract",
      label: "Субподряд",
      tip: "Работы переданы подрядным организациям/ИП: их налоги на труд, инструмент и СИЗ уже сидят в цене субподряда. В ОПР остаются только генподрядный прораб, ПТО/АОСР и содержание площадки; доп. нагрузка на ФОТ заблокирована во избежание двойного счёта."
    }
  ];

  var PRESETS = [
    { code: "in_rate", label: "В ставке / Субподряд", pct: 0,
      tip: "Налоги и сборы уже заложены в расценку работ или договор субподряда." },
    { code: "ip_npd_base", label: "ИП / НПД / базовый оклад", pct: 15,
      tip: "Расчётная нагрузка при работе через ИП, самозанятых или минимальный оклад + сдельная часть." },
    { code: "staff_sme_reduced", label: "Штат (МСП, льготный тариф)", pct: 38,
      tip: "Официальное оформление в штат по льготному тарифу страховых взносов МСП + НДФЛ." },
    { code: "staff_general", label: "Штат (общий тариф)", pct: 50,
      tip: "Официальное оформление в штат по общему тарифу страховых взносов (30% + травматизм) + НДФЛ." },
    { code: "custom", label: "Свой %", pct: 0,
      tip: "Ручной ввод фактической нагрузки компании на ФОТ (от 0 до 60%)." }
  ];

  var PRIMARY_PARAM = {
    fte_month: { field: "qty", title: "Доля загрузки (ставки)", step: "0.01", suffix: "ставки" },
    monthly: { field: "rate", title: "Ставка, ₽/мес", step: "1000", suffix: "₽/мес" },
    monthly_plus_fixed: { field: "rate", title: "Ставка, ₽/мес", step: "1000", suffix: "₽/мес" },
    fixed: { field: "rate", title: "Сумма, ₽", step: "1000", suffix: "₽" },
    per_worker: { field: "qty", title: "Количество человек", step: "1", suffix: "чел." },
    percent_labor: { field: "rate_pct", title: "Процент от ФОТ", step: "0.5", suffix: "%" },
    percent_contract: { field: "rate_pct", title: "Процент от контракта", step: "0.1", suffix: "%" }
  };

  function num(value) {
    if (typeof value === "number") return isFinite(value) ? value : 0;
    var parsed = parseFloat(String(value == null ? "" : value)
      .replace(/\s/g, "").replace(",", "."));
    return isNaN(parsed) ? 0 : parsed;
  }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function money(value) {
    var v = Math.round(num(value) * 100) / 100;
    var parts = v.toFixed(2).split(".");
    var intPart = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    return intPart + "," + parts[1] + " ₽";
  }

  function pctText(value) {
    return (Math.round(num(value) * 100) / 100).toFixed(2) + " %";
  }

  /* V198.2.5 (ТЗ «Понятные расшифровки накладных»): клиентская нормализация
     строки «Расчёт» — слово FTE → «ставки», десятичная точка внутри чисел →
     русская запятая («0.5 FTE × 152 000 ₽/мес × 2.5 мес» → «0,5 ставки ×
     152 000 ₽/мес × 2,5 мес»). Сокращения с точкой после букв («чел.», «мес.»,
     «компл.») не затрагиваются; цифры и ключи JSON не меняются. */
  function normalizeCalc(text) {
    return String(text == null ? "" : text)
      .replace(/\bFTE\b/g, "ставки")
      .replace(/(\d)\.(\d)/g, "$1,$2");
  }

  function paramsOf(summary) {
    var v2 = (summary && summary.overhead_calc_v2) || {};
    var saved = (summary && summary.overhead_params) || v2.params || {};
    saved = (saved && typeof saved === "object") ? saved : {};
    var burden = (summary && summary.payroll_burden) || {};
    return {
      execution_model: String(saved.execution_model || v2.execution_model || "mixed"),
      payroll_burden_preset: String(saved.payroll_burden_preset ||
        burden.preset || "in_rate"),
      payroll_burden_pct: num(saved.payroll_burden_pct != null
        ? saved.payroll_burden_pct : burden.pct),
      duration_months: num(saved.duration_months != null
        ? saved.duration_months : v2.duration_months),
      crew_size: num(saved.crew_size != null ? saved.crew_size : v2.crew_size),
      site_type: String(saved.site_type || v2.site_type || "indoor"),
      object_profile: String(saved.object_profile || v2.object_profile || "finishing"),
      is_gov_contract: saved.is_gov_contract != null
        ? !!saved.is_gov_contract : !!v2.is_gov_contract,
      region: String(saved.region || (summary && summary.region) || ""),
      article_overrides: (saved.article_overrides &&
        typeof saved.article_overrides === "object") ? saved.article_overrides : {}
    };
  }

  function modelTip(code) {
    for (var i = 0; i < MODELS.length; i++) {
      if (MODELS[i].code === code) return MODELS[i].tip;
    }
    return "";
  }

  function presetInfo(code) {
    for (var i = 0; i < PRESETS.length; i++) {
      if (PRESETS[i].code === code) return PRESETS[i];
    }
    return PRESETS[0];
  }

  function renderParams(params, v2, burden) {
    var modelsHtml = MODELS.map(function (item) {
      var active = item.code === params.execution_model;
      return '<button type="button" class="ohc-seg-btn' + (active ? " is-active" : "") +
        '" data-ohc-model="' + esc(item.code) + '" title="' + esc(item.tip) + '">' +
        esc(item.label) + '<span class="ohc-tip" data-tip="' + esc(item.tip) + '">?</span>' +
        "</button>";
    }).join("");
    var locked = params.execution_model === "subcontract";
    var presetChips = PRESETS.map(function (item) {
      var label = item.code === "custom"
        ? item.label
        : item.label + " (" + (item.pct > 0 ? "+" : "") + item.pct + "%)";
      var tip = item.tip + (locked && item.code !== "in_rate"
        ? " При субподряде нагрузка принудительно 0% — защита от двойного счёта."
        : "");
      var active = item.code === params.payroll_burden_preset;
      return '<button type="button" class="ohc-chip' + (active ? " is-active" : "") +
        (locked && item.code !== "in_rate" ? " is-disabled" : "") +
        '" data-ohc-preset="' + esc(item.code) + '" title="' + esc(tip) + '">' +
        esc(label) + "</button>";
    }).join("");
    var customValue = params.payroll_burden_preset === "custom"
      ? params.payroll_burden_pct
      : num(burden && burden.pct);
    var customHidden = params.payroll_burden_preset === "custom" ? "" : " hidden";
    var siteIndoor = params.site_type !== "outdoor";
    return '<div class="ohc-params">' +
      '<div class="ohc-row ohc-row-models"><span class="ohc-label">Модель исполнения' +
      '<span class="ohc-tip" data-tip="' + esc(modelTip(params.execution_model)) +
      '">?</span></span><div class="ohc-seg">' + modelsHtml + "</div></div>" +
      '<div class="ohc-row"><span class="ohc-label">Нагрузка на ФОТ' +
      '<span class="ohc-tip" data-tip="' + esc(presetInfo(params.payroll_burden_preset).tip) +
      '">?</span></span><div class="ohc-chips">' + presetChips +
      '<label class="ohc-inline' + customHidden + '" id="ohc-custom-wrap">' +
      '<input type="number" id="ohc-preset-pct" min="0" max="60" step="1" value="' +
      esc(customValue) + '"' + (locked ? " disabled" : "") + ' /> %</label></div></div>' +
      '<div class="ohc-row ohc-row-slim">' +
      '<label class="ohc-inline">Срок, мес. <input type="number" id="ohc-duration" ' +
      'min="0.5" step="0.5" value="' + esc(params.duration_months) + '" /></label>' +
      '<label class="ohc-inline">Бригада, чел. <input type="number" id="ohc-crew" ' +
      'min="1" step="1" value="' + esc(params.crew_size) + '" /></label>' +
      '<span class="ohc-toggle" data-ohc-site-wrap>' +
      '<button type="button" class="ohc-chip' + (siteIndoor ? " is-active" : "") +
      '" data-ohc-site="indoor">Внутри здания</button>' +
      '<button type="button" class="ohc-chip' + (siteIndoor ? "" : " is-active") +
      '" data-ohc-site="outdoor">Улица</button></span>' +
      '<label class="ohc-inline ohc-check"><input type="checkbox" id="ohc-gov"' +
      (params.is_gov_contract ? " checked" : "") +
      " /> Госконтракт (банковская гарантия 0,9%)</label>" +
      "</div></div>";
  }

  function renderArticleRow(article) {
    var meta = PRIMARY_PARAM[article.driver] || { field: "rate_pct", step: "0.1", suffix: "" };
    var value = article[meta.field];
    var disabled = article.enabled ? "" : " disabled";
    return '<tr data-ohc-row="' + esc(article.key) + '" data-ohc-driver="' +
      esc(article.driver) + '">' +
      '<td class="ohc-cell-check"><input type="checkbox" data-ohc-enabled' +
      (article.enabled ? " checked" : "") + ' /></td>' +
      "<td>" + esc(article.name || article.key) +
      '<span class="ohc-tip" data-tip="' + esc(article.tooltip || article.description || "") +
      '">?</span>' +
      // V198.2.5: понятный бейдж вместо бухгалтерского счёта «25 · ОПР» / «26 · ОХР».
      '<div class="ohc-article-badge ohc-article-badge--' +
      (String(article.account) === "25" ? "opr" : "ohr") + '">' +
      (String(article.account) === "25" ? "Площадка (ОПР)" : "Офис (ОХР)") +
      "</div></td>" +
      '<td class="ohc-cell-param"><input type="number" data-ohc-param="' + meta.field +
      '" data-default="' + esc(value) + '" step="' + esc(meta.step) +
      '" value="' + esc(value) + '"' + disabled + " />" +
      '<span class="small muted">' + esc(meta.suffix) + "</span></td>" +
      '<td class="small">' + esc(normalizeCalc(article.calc || "")) + "</td>" +
      '<td class="num">' + money(article.amount) + "</td></tr>";
  }

  function renderArticles(articles) {
    var rows = (articles || []).map(renderArticleRow).join("");
    return '<div class="table-wrap table-scroll ohc-table-wrap"><table class="data ohc-table">' +
      "<thead><tr><th>Вкл.</th><th>Статья</th><th>Параметр</th>" +
      '<th>Расчёт</th><th class="num">Сумма</th></tr></thead><tbody>' + rows +
      "</tbody></table></div>";
  }

  function renderTotals(v2, burden) {
    var diagnostic = String(v2.diagnostic_warning || "").trim();
    var delta = num(v2.overhead_delta);
    var html = '<div class="ohc-totals">' +
      '<div class="ohc-total-line"><span>Итого ОПР (25-й счёт)</span><b>' +
      money(v2.opr_total) + "</b></div>" +
      '<div class="ohc-total-line"><span>Итого ОХР (26-й счёт)</span><b>' +
      money(v2.ohr_total) + "</b></div>" +
      '<div class="ohc-total-line ohc-total-main"><span>Всего (ОПР + ОХР)</span><b>' +
      money(v2.overhead_total) + "</b></div>" +
      '<div class="ohc-total-line"><span>Доля от прямых затрат</span><b>' +
      pctText(v2.overhead_share_of_direct_pct) + "</b></div>" +
      (diagnostic
        ? '<div class="ohc-diag">⚠ ' + esc(diagnostic) + "</div>"
        : '<div class="ohc-ok">Доля в типовом коридоре ' +
          esc(String(v2.corridor_min_pct || 0)) + "–" +
          esc(String(v2.corridor_max_pct || 0)) + "%</div>") +
      '<div class="ohc-recon">Сметные НР (Контур А): ' +
      money(v2.doc_overhead) + " · Факт ОПР + ОХР (Контур Б): " +
      money(v2.overhead_total) + " · Отклонение: " + money(delta) + "</div>" +
      (num(burden && burden.burden_rub) > 0
        ? '<div class="ohc-recon small muted">Факт с учётом нагрузки на ФОТ ' +
          "(для сопоставления с 812/пр): " + money(v2.fact_with_payroll_burden) +
          " (нагрузка " + money(burden.burden_rub) + " · " +
          pctText(burden.pct) + ")</div>"
        : "") +
      "</div>";
    return html;
  }

  function renderInverse(inv) {
    if (!inv || typeof inv !== "object") return "";
    var maxWorks = inv.max_works_budget || {};
    var minNoVat = inv.min_contract_no_vat || {};
    var minWithVat = inv.min_contract_with_vat || {};
    var over = num(inv.works_over_breakeven);
    return '<div class="ohc-inverse">' +
      '<div class="ohc-inv-head">Обратный калькулятор для руководителя</div>' +
      '<div class="small muted">Остаток контракта без НДС после материалов и логистики: ' +
      money(inv.residual_for_works_and_oh) +
      " (контракт без НДС " + money(inv.contract_no_vat) + ")</div>" +
      '<div class="ohc-inv-grid">' +
      '<div class="ohc-inv-card"><div class="ohc-inv-title">Предельный бюджет на работы</div>' +
      '<div class="ohc-inv-row"><span>0% (безубыточность)</span><b>' +
      money(maxWorks.breakeven_0) + "</b></div>" +
      '<div class="ohc-inv-row"><span>маржа 5%</span><b>' + money(maxWorks.margin_5) + "</b></div>" +
      '<div class="ohc-inv-row"><span>маржа 10%</span><b>' + money(maxWorks.margin_10) + "</b></div>" +
      '<div class="ohc-inv-row' + (over > 0 ? " ohc-bad" : "") + '"><span>Текущие работы</span><b>' +
      money(inv.works_current) + "</b></div>" +
      (over > 0
        ? '<div class="ohc-inv-note ohc-bad">Дефицит: ' + money(over) + " (" +
          pctText(inv.works_reduction_pct_for_breakeven) +
          ") — сократите работы/срок или пересмотрите закупку</div>"
        : '<div class="ohc-inv-note ohc-ok">Работы в пределах безубыточности</div>') +
      "</div>" +
      '<div class="ohc-inv-card"><div class="ohc-inv-title">Цена задержки объекта</div>' +
      '<div class="ohc-inv-big">' + money(inv.delay_cost_per_month) + "</div>" +
      '<div class="small muted">в месяц (только повременные ОПР/ОХР)</div>' +
      '<div class="ohc-inv-big mt-8">' + money(inv.delay_cost_per_week) + "</div>" +
      '<div class="small muted">в неделю</div></div>' +
      '<div class="ohc-inv-card"><div class="ohc-inv-title">Минимальная цена контракта (с НДС)</div>' +
      '<div class="ohc-inv-row"><span>безубыточность</span><b>' +
      money(minWithVat.breakeven_0) + "</b></div>" +
      '<div class="ohc-inv-row"><span>маржа 10%</span><b>' +
      money(minWithVat.margin_10) + "</b></div>" +
      '<div class="small muted mt-8">без НДС: ' + money(minNoVat.breakeven_0) +
      " / " + money(minNoVat.margin_10) + "</div></div>" +
      "</div></div>";
  }

  function render(job, summary, ctx) {
    if (!summary || typeof summary !== "object") return "";
    var v2 = summary.overhead_calc_v2;
    var articles = Array.isArray(summary.overhead_articles)
      ? summary.overhead_articles.filter(function (a) { return a && a.key; }) : [];
    if (!v2 && !articles.length) return "";
    v2 = (v2 && typeof v2 === "object") ? v2 : {};
    var burden = (summary.payroll_burden && typeof summary.payroll_burden === "object")
      ? summary.payroll_burden : {};
    var params = paramsOf(summary);
    return '<section class="card mt-16 ohc-card" id="np-ohc" data-ohc-root>' +
      '<div class="ohc-head"><h3>Фактические накладные расходы (площадка и офис)</h3>' +
      '<span class="small muted">Мгновенный пересчёт по вашим цифрам</span></div>' +
      '<p class="small muted ohc-head-sub">ОПР — расходы на стройплощадке ' +
      "(прораб, ПТО, бытовки, охрана) · ОХР — управление и офис " +
      "(директор, бухгалтерия, аренда)</p>" +
      renderParams(params, v2, burden) +
      renderArticles(articles) +
      renderTotals(v2, burden) +
      '<div class="ohc-actions">' +
      '<button type="button" class="btn btn-navy btn-sm" data-ohc-save>' +
      "Пересчитать и сохранить</button>" +
      '<button type="button" class="btn btn-outline btn-sm" data-ohc-reset>' +
      "Сбросить к авторасчёту</button>" +
      '<span class="small muted" id="ohc-status"></span></div>' +
      renderInverse(summary.inverse_calculator) +
      "</section>";
  }

  function collectParams(root, summary) {
    var base = paramsOf(summary);
    var modelBtn = root.querySelector("[data-ohc-model].is-active");
    var presetBtn = root.querySelector("[data-ohc-preset].is-active");
    var pctInput = root.querySelector("#ohc-preset-pct");
    var duration = root.querySelector("#ohc-duration");
    var crew = root.querySelector("#ohc-crew");
    var siteBtn = root.querySelector("[data-ohc-site].is-active");
    var gov = root.querySelector("#ohc-gov");
    var params = {
      execution_model: modelBtn ? modelBtn.getAttribute("data-ohc-model")
        : base.execution_model,
      payroll_burden_preset: presetBtn ? presetBtn.getAttribute("data-ohc-preset")
        : base.payroll_burden_preset,
      payroll_burden_pct: pctInput ? num(pctInput.value) : base.payroll_burden_pct,
      duration_months: duration ? num(duration.value) : base.duration_months,
      crew_size: crew ? num(crew.value) : base.crew_size,
      site_type: siteBtn ? siteBtn.getAttribute("data-ohc-site") : base.site_type,
      object_profile: base.object_profile,
      is_gov_contract: gov ? !!gov.checked : base.is_gov_contract,
      region: base.region,
      article_overrides: {}
    };
    if (params.execution_model === "subcontract") {
      params.payroll_burden_preset = "in_rate";
      params.payroll_burden_pct = 0;
    }
    var rows = root.querySelectorAll("[data-ohc-row]");
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var key = row.getAttribute("data-ohc-row");
      var enabledBox = row.querySelector("[data-ohc-enabled]");
      var input = row.querySelector("[data-ohc-param]");
      var override = {};
      if (enabledBox) override.enabled = !!enabledBox.checked;
      if (input) {
        var field = input.getAttribute("data-ohc-param");
        var current = num(input.value);
        var def = num(input.getAttribute("data-default"));
        if (field && Math.abs(current - def) > 1e-9) override[field] = current;
      }
      if (Object.keys(override).length) params.article_overrides[key] = override;
    }
    return params;
  }

  function setStatus(root, text) {
    var node = root.querySelector("#ohc-status");
    if (node) node.textContent = text;
  }

  function save(root, job, summary, ctx, params) {
    if (!ctx || typeof ctx.apiPost !== "function") {
      if (ctx && ctx.toast) ctx.toast("Сервер пересчёта недоступен", 6000);
      return;
    }
    var jobId = String((job && job.id) || "");
    if (!jobId) { if (ctx.toast) ctx.toast("Смета не выбрана", 6000); return; }
    setStatus(root, "Пересчёт…");
    ctx.apiPost("/api/estimate/recalc-overhead", {
      job_id: jobId,
      params: params,
      save: true
    }).then(function (res) {
      if (!res || res.ok !== true) {
        throw new Error((res && (res.error || res.detail)) || "сервер не пересчитал ОПР/ОХР");
      }
      var patch = (res.summary && typeof res.summary === "object") ? res.summary : {};
      if (!job.summary || typeof job.summary !== "object") job.summary = {};
      Object.keys(patch).forEach(function (key) { job.summary[key] = patch[key]; });
      setStatus(root, "Сохранено");
      if (typeof ctx.onUpdated === "function") ctx.onUpdated(patch);
      if (typeof ctx.rerender === "function") ctx.rerender(job, job.summary);
      if (ctx.toast) ctx.toast("ОПР + ОХР пересчитаны: " + money(patch.market_overhead_cost), 4000);
    }).catch(function (err) {
      setStatus(root, "");
      if (ctx && ctx.toast) {
        ctx.toast("Пересчёт не выполнен: " + ((err && err.message) || err), 9000);
      }
    });
  }

  function toggleCustomWrap(root) {
    var wrap = root.querySelector("#ohc-custom-wrap");
    var active = root.querySelector("[data-ohc-preset].is-active");
    if (!wrap) return;
    var isCustom = active && active.getAttribute("data-ohc-preset") === "custom";
    wrap.hidden = !isCustom;
  }

  function applyModelLock(root, modelCode) {
    var locked = modelCode === "subcontract";
    var chips = root.querySelectorAll("[data-ohc-preset]");
    for (var i = 0; i < chips.length; i++) {
      var code = chips[i].getAttribute("data-ohc-preset");
      chips[i].classList.toggle("is-disabled", locked && code !== "in_rate");
      if (locked) chips[i].classList.toggle("is-active", code === "in_rate");
    }
    var pctInput = root.querySelector("#ohc-preset-pct");
    if (pctInput && locked) {
      pctInput.value = "0";
      pctInput.disabled = true;
    } else if (pctInput) {
      pctInput.disabled = false;
    }
    toggleCustomWrap(root);
  }

  function bind(job, summary, ctx) {
    var root = document.querySelector("[data-ohc-root]");
    if (!root) return;
    var modelButtons = root.querySelectorAll("[data-ohc-model]");
    for (var i = 0; i < modelButtons.length; i++) {
      modelButtons[i].addEventListener("click", function (event) {
        var btn = event.currentTarget;
        for (var k = 0; k < modelButtons.length; k++) {
          modelButtons[k].classList.toggle("is-active", modelButtons[k] === btn);
        }
        applyModelLock(root, btn.getAttribute("data-ohc-model"));
      });
    }
    var chips = root.querySelectorAll("[data-ohc-preset]");
    for (var j = 0; j < chips.length; j++) {
      chips[j].addEventListener("click", function (event) {
        var chip = event.currentTarget;
        if (chip.classList.contains("is-disabled")) return;
        for (var k = 0; k < chips.length; k++) {
          chips[k].classList.toggle("is-active", chips[k] === chip);
        }
        toggleCustomWrap(root);
      });
    }
    var siteButtons = root.querySelectorAll("[data-ohc-site]");
    for (var s = 0; s < siteButtons.length; s++) {
      siteButtons[s].addEventListener("click", function (event) {
        var btn = event.currentTarget;
        for (var k = 0; k < siteButtons.length; k++) {
          siteButtons[k].classList.toggle("is-active", siteButtons[k] === btn);
        }
      });
    }
    var saveBtn = root.querySelector("[data-ohc-save]");
    if (saveBtn) {
      saveBtn.addEventListener("click", function () {
        save(root, job, summary, ctx, collectParams(root, summary));
      });
    }
    var resetBtn = root.querySelector("[data-ohc-reset]");
    if (resetBtn) {
      resetBtn.addEventListener("click", function () {
        save(root, job, summary, ctx, {
          execution_model: "mixed",
          payroll_burden_preset: "in_rate",
          payroll_burden_pct: 0,
          duration_months: 0,
          crew_size: 0,
          site_type: "",
          is_gov_contract: null,
          article_overrides: {}
        });
      });
    }
    applyModelLock(root, paramsOf(summary).execution_model);
  }

  window.NP_OverheadCalc = {
    render: render,
    bind: bind,
    paramsOf: paramsOf,
    normalizeCalc: normalizeCalc,
    MODELS: MODELS,
    PRESETS: PRESETS
  };
})();
