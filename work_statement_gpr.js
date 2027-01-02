/* V198.1.0 (ТЗ Блок 1–4): чистая логика «Смета / ПД-РД → Рабочая смета → ГПР».

   Отдельный модуль портала (`window.NP_WsGpr`), чтобы не раздувать app.js.
   Никаких коэффициентов и «магических» чисел: только физические объёмы
   `work_statement_items` (`plan_qty`, `completed_qty`) и цены клиента
   (`unit_price_client`) — единый контракт с Android (`GprStageMath`).

   Состав:
     1) источники рабочей сметы (`source_id` → «est_<id>» / «pd_<id>» / legacy);
     2) сопоставление «раздел сметы ↔ этап ГПР» строго по паре
        (`source_id`, нормализованное название раздела) — разделы с одинаковым
        названием в разных сметах одного объекта НЕ склеиваются;
     3) план/факт/% этапа (`stageModel`) и сводка по смете / по объекту
        (`progress`), а также итоги рабочей сметы (`itemsSummary`). */
(function () {
  "use strict";

  var LEGACY_SOURCE_ID = "legacy";
  var LEGACY_SOURCE_NAME = "Основная смета";
  var MONEY_UNIT = "руб.";
  var AUTO_UNIT = "этап";
  var WARN_NO_PRICES = "нет цен клиента — % по физическим объёмам";

  function num(value) {
    if (typeof value === "number") return isFinite(value) ? value : 0;
    var parsed = parseFloat(String(value == null ? "" : value)
      .replace(/\s/g, "").replace(",", "."));
    return isNaN(parsed) ? 0 : parsed;
  }

  function text(value, fallback) {
    var s = String(value == null ? "" : value).trim();
    return s ? s : (fallback === undefined ? "" : fallback);
  }

  function round4(value) {
    return Math.round(num(value) * 10000) / 10000;
  }

  function clampRatio(value) {
    var v = num(value);
    if (!isFinite(v) || isNaN(v)) return 0;
    if (v < 0) return 0;
    if (v > 1) return 1;
    return v;
  }

  /// Нормализация названия раздела для сопоставления «раздел ↔ этап».
  function normalizeSection(value) {
    return String(value == null ? "" : value).toLowerCase()
      .replace(/ё/g, "е")
      .replace(/[^а-яa-z0-9 ]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  /// Номер раздела из названия («Раздел 7. …» → 7).
  function sectionNumber(name) {
    var s = String(name == null ? "" : name).trim();
    if (!s) return 1048576;
    var worded = /раздел\s*№?\s*(\d+)/i.exec(s);
    if (worded) {
      var parsed = parseInt(worded[1], 10);
      return isNaN(parsed) ? 1048576 : parsed;
    }
    var leading = /^(\d+)/.exec(s);
    if (leading) {
      var lead = parseInt(leading[1], 10);
      return isNaN(lead) ? 1048576 : lead;
    }
    return 1048576;
  }

  function compareSections(left, right) {
    var l = sectionNumber(left);
    var r = sectionNumber(right);
    if (l !== r) return l - r;
    var a = String(left == null ? "" : left).toLowerCase();
    var b = String(right == null ? "" : right).toLowerCase();
    return a < b ? -1 : (a > b ? 1 : 0);
  }

  function sortedSections(list) {
    var out = (Array.isArray(list) ? list : []).slice();
    out.sort(compareSections);
    return out;
  }

  /// Устойчивый id источника: смета → `est_<id>`, расчёт ПД/РД → `pd_<id>`.
  function sourceTag(kind, id) {
    var clean = text(id);
    if (!clean) return LEGACY_SOURCE_ID;
    var key = text(kind).toLowerCase();
    if (key === "calc" || key === "pd" || key === "pd_rd") return "pd_" + clean;
    if (key === "legacy") return LEGACY_SOURCE_ID;
    return "est_" + clean;
  }

  /// Источник позиции рабочей сметы (пустой `source_id` → по `estimate_id`).
  function sourceIdOf(item) {
    var row = item || {};
    var explicit = text(row.source_id);
    if (explicit) return explicit;
    var estimateId = text(row.estimate_id);
    if (!estimateId) return LEGACY_SOURCE_ID;
    return "est_" + estimateId;
  }

  function sourceNameOf(items, sourceId) {
    var list = Array.isArray(items) ? items : [];
    if (sourceId === LEGACY_SOURCE_ID) return LEGACY_SOURCE_NAME;
    for (var i = 0; i < list.length; i++) {
      if (sourceIdOf(list[i]) !== sourceId) continue;
      var name = text(list[i] && list[i].source_name);
      if (name) return name;
    }
    return String(sourceId || "").indexOf("pd_") === 0 ? "Расчёт ПД/РД" : "Смета";
  }

  /// Итоги набора позиций рабочей сметы: План / Факт / % / Остаток.
  /// План и факт — в деньгах клиента (Σ qty × unit_price_client).
  function itemsSummary(items) {
    var plan = 0, fact = 0;
    (Array.isArray(items) ? items : []).forEach(function (item) {
      var row = item || {};
      var price = num(row.unit_price_client);
      plan += num(row.plan_qty) * price;
      fact += num(row.completed_qty) * price;
    });
    var ratio = plan > 0 ? clampRatio(fact / plan) : 0;
    return {
      plan: round4(plan), fact: round4(fact), ratio: ratio,
      percent: ratio * 100, remaining: round4(plan - fact)
    };
  }

  /// Подключённые к объекту источники (сметы/расчёты + «Основная смета»).
  function collectSources(items) {
    var list = Array.isArray(items) ? items : [];
    var order = [];
    var index = {};
    list.forEach(function (item) {
      var id = sourceIdOf(item);
      if (!id) return;
      if (!index[id]) {
        index[id] = {
          id: id, name: "", positions: 0, works: 0, materials: 0, items: []
        };
        order.push(id);
      }
      var bucket = index[id];
      bucket.positions += 1;
      if (String((item && item.item_type) || "work") === "material") bucket.materials += 1;
      else bucket.works += 1;
      bucket.items.push(item);
    });
    var out = order.map(function (id) {
      var bucket = index[id];
      var sum = itemsSummary(bucket.items);
      return {
        id: id, name: sourceNameOf(list, id), positions: bucket.positions,
        works: bucket.works, materials: bucket.materials,
        plan: sum.plan, fact: sum.fact, percent: sum.percent
      };
    });
    out.sort(function (a, b) {
      if (a.id === LEGACY_SOURCE_ID) return 1;
      if (b.id === LEGACY_SOURCE_ID) return -1;
      return String(a.name).toLowerCase().localeCompare(String(b.name).toLowerCase());
    });
    return out;
  }

  /// Этап ГПР раздела конкретной сметы (мультисметное сопоставление).
  ///
  /// Строгий контракт V198.1.0:
  ///   * сначала ищем этап СВОЕГО источника (`source_id` + нормализованное имя);
  ///   * легаси-этапы (пустой `source_id`) подхватываются ТОЛЬКО по имени и
  ///     только когда у источника ещё нет ни одного этапа — иначе одинаковые
  ///     разделы двух смет склеились бы в один этап.
  function findStageForSection(stages, sourceId, section) {
    var key = normalizeSection(section);
    if (!key) return null;
    var list = Array.isArray(stages) ? stages : [];
    var tag = text(sourceId) || LEGACY_SOURCE_ID;
    var legacy = null;
    var hasOwn = false;
    for (var i = 0; i < list.length; i++) {
      if (text((list[i] || {}).source_id) === tag) hasOwn = true;
    }
    for (var j = 0; j < list.length; j++) {
      var row = list[j] || {};
      if (normalizeSection(row.name) !== key) continue;
      var rowTag = text(row.source_id);
      if (rowTag === tag) return row;
      if (!rowTag && !legacy) legacy = row;
    }
    if (!hasOwn && legacy) return legacy;
    return null;
  }

  /// План этапа по работам раздела: деньги клиента, иначе физический объём.
  function stagePlanForWorks(works) {
    var list = Array.isArray(works) ? works : [];
    var moneyPlan = 0, qtyPlan = 0, units = {};
    list.forEach(function (row) {
      var qty = num(row && row.plan_qty);
      var price = num(row && row.unit_price_client);
      if (qty > 0 && price > 0) moneyPlan += qty * price;
      qtyPlan += qty;
      var unit = text(row && row.unit);
      if (unit) units[unit] = true;
    });
    var unitKeys = Object.keys(units);
    var hasMoney = moneyPlan > 0;
    return {
      plan: hasMoney ? round4(moneyPlan) : (qtyPlan > 0 ? round4(qtyPlan) : 0),
      unit: hasMoney ? MONEY_UNIT : (unitKeys.length === 1 ? unitKeys[0] : AUTO_UNIT),
      basis: hasMoney ? "cost" : (qtyPlan > 0 ? "qty" : "manual"),
      moneyPlan: round4(moneyPlan), qtyPlan: round4(qtyPlan)
    };
  }

  /// План / факт / % этапа — 1-в-1 с `GprStageMath.model` (Android) и
  /// `gprStageModel` (app.js, который делегирует сюда).
  function stageModel(stage, works) {
    var row = stage || {};
    var list = Array.isArray(works) ? works : [];
    var curPlan = num(row.plan_volume);
    var curFact = num(row.fact_volume);
    var curUnit = text(row.unit);
    var planSum = 0, doneSum = 0, planQty = 0, doneQty = 0;
    list.forEach(function (w) {
      var pQty = num(w && w.plan_qty);
      var dQty = num(w && w.completed_qty);
      var price = num(w && w.unit_price_client);
      planSum += pQty * price;
      doneSum += dQty * price;
      planQty += pQty;
      doneQty += Math.min(dQty, pQty);
    });
    // 1. Деньги клиента — основной контракт.
    if (list.length && planSum > 0) {
      var ratio = clampRatio(doneSum / planSum);
      var autoPlan = round4(planSum);
      var derived = curPlan <= 0 || curUnit === "" ||
        curUnit === AUTO_UNIT || curUnit === MONEY_UNIT;
      var plan = derived ? autoPlan : curPlan;
      var fact = round4(plan * ratio);
      if (fact < 0) fact = 0;
      return {
        plan: plan, fact: fact, ratio: ratio, basis: "cost",
        unit: derived ? MONEY_UNIT : curUnit,
        planChanged: derived && Math.abs(plan - curPlan) > 0.005,
        factChanged: Math.abs(fact - curFact) > 0.00005,
        warning: "", worksCount: list.length, clientPlan: autoPlan
      };
    }
    // 2. Резерв: цен клиента нет — физические объёмы (план не трогаем).
    if (list.length && planQty > 0) {
      var qRatio = clampRatio(doneQty / planQty);
      var qFact = curPlan > 0 ? round4(curPlan * qRatio) : round4(doneQty);
      if (qFact < 0) qFact = 0;
      return {
        plan: curPlan, fact: qFact, ratio: qRatio, basis: "qty",
        unit: curUnit, planChanged: false,
        factChanged: Math.abs(qFact - curFact) > 0.00005,
        warning: WARN_NO_PRICES, worksCount: list.length, clientPlan: 0
      };
    }
    // 3. Работ нет — ручной режим сметчика.
    return {
      plan: curPlan, fact: curFact,
      ratio: curPlan > 0 ? clampRatio(curFact / curPlan) : 0,
      basis: "manual", unit: curUnit, planChanged: false, factChanged: false,
      warning: "", worksCount: list.length, clientPlan: 0
    };
  }

  /// Сводный прогресс по списку этапов (взвешенный Σфакт / Σплан).
  function progress(stages, worksByStage) {
    var index = worksByStage || {};
    var plan = 0, fact = 0, noPlan = 0, noPrices = 0, moneyBasis = false;
    (Array.isArray(stages) ? stages : []).forEach(function (row) {
      var key = String(row && row.id != null ? row.id : "");
      var model = stageModel(row, index[key] || []);
      plan += model.plan;
      fact += model.fact;
      if (model.plan <= 0) noPlan += 1;
      if (model.basis === "qty") noPrices += 1;
      if (model.plan > 0 && String(model.unit || "") === MONEY_UNIT) moneyBasis = true;
    });
    var percent = plan > 0 ? Math.max(0, Math.min(100, (fact / plan) * 100)) : 0;
    return {
      plan: plan, fact: fact, percent: percent, rounded: Math.round(percent),
      stagesWithoutPlan: noPlan, stagesWithoutClientPrices: noPrices,
      moneyBasis: moneyBasis
    };
  }

  /// Этапы выбранного источника (`null` / пусто — все этапы объекта).
  function filterStagesBySource(stages, sourceId) {
    var list = Array.isArray(stages) ? stages : [];
    var tag = text(sourceId);
    if (!tag) return list;
    return list.filter(function (row) {
      var own = text(row && row.source_id);
      if (own) return own === tag;
      // Легаси-этап без метки относится к «Основной смете».
      return tag === LEGACY_SOURCE_ID;
    });
  }

  /// Двухуровневая сводка: уровень 1 — выбранная смета, уровень 2 — объект.
  function summary(stages, worksByStage, sourceId) {
    var list = filterStagesBySource(stages, sourceId);
    var result = progress(list, worksByStage);
    result.stages = list.length;
    result.sourceId = text(sourceId);
    return result;
  }

  /// Источники этапов ГПР объекта (для фильтра «Все сметы объекта (N)»).
  function stageSources(stages) {
    var list = Array.isArray(stages) ? stages : [];
    var order = [];
    var index = {};
    list.forEach(function (row) {
      var tag = text(row && row.source_id) || LEGACY_SOURCE_ID;
      if (!index[tag]) {
        index[tag] = {
          id: tag,
          name: text(row && row.source_name) ||
            (tag === LEGACY_SOURCE_ID ? LEGACY_SOURCE_NAME : "Смета"),
          stages: 0
        };
        order.push(tag);
      }
      index[tag].stages += 1;
    });
    return order.map(function (id) { return index[id]; });
  }

  // ═════════ V198.2.7 (ТЗ Блок 2.2): предельные цены Контура Б ═════════
  /// Ключ сопоставления «наименование + единица» для предельных цен
  /// (нижний регистр, ё→е, только буквы/цифры).
  function marketKey(name, unit) {
    function clean(value) {
      return String(value == null ? "" : value).toLowerCase()
        .replace(/ё/g, "е")
        .replace(/[^а-яa-z0-9]+/g, " ")
        .trim();
    }
    var n = clean(name);
    if (!n) return "";
    return n + "|" + clean(unit);
  }

  /// Предельные цены Контура Б из паспорта сметы (`estimate_jobs.summary`).
  ///
  /// Никаких коэффициентов «из головы»: только цифры самого аудита —
  ///   * материалы/оборудование: `supply_materials[].market_unit_price`
  ///     (фолбэк `market_price`, затем `market_total / quantity`);
  ///   * работы: `works_prices[].market_unit_price` и
  ///     `sections[].works_labor[].market_unit_price` (фолбэк
  ///     `market_labor / quantity`), строки `excluded_as = material|machine`
  ///     трудом не являются и пропускаются;
  ///   * запасной ориентир для работ — отношение `market_labor / doc_fot`
  ///     раздела (рыночный ФОТ к сметному ФОТ, без НР и СП).
  function marketLimits(summary) {
    var data = (summary && typeof summary === "object") ? summary : {};
    var limits = { materials: {}, works: {}, sectionLabor: {} };
    function put(bucket, name, unit, price) {
      var value = num(price);
      if (!(value > 0)) return;
      var key = marketKey(name, unit);
      if (!key) return;
      if (!(bucket[key] > 0)) bucket[key] = round4(value);
    }
    var supply = Array.isArray(data.supply_materials)
      ? data.supply_materials
      : (Array.isArray(data.materials_report) ? data.materials_report : []);
    supply.forEach(function (row) {
      if (!row || typeof row !== "object") return;
      var unitPrice = num(row.market_unit_price);
      if (!(unitPrice > 0)) unitPrice = num(row.market_price);
      if (!(unitPrice > 0)) {
        var qty = num(row.quantity);
        var total = num(row.market_total);
        if (qty > 0 && total > 0) unitPrice = total / qty;
      }
      put(limits.materials, row.name, row.unit, unitPrice);
    });
    (Array.isArray(data.works_prices) ? data.works_prices : [])
      .forEach(function (row) {
        if (!row || typeof row !== "object") return;
        var excluded = text(row.excluded_as).toLowerCase();
        if (excluded === "material" || excluded === "machine") return;
        var unitPrice = num(row.market_unit_price);
        if (!(unitPrice > 0)) {
          var qty = num(row.quantity);
          var labor = num(row.market_labor);
          if (qty > 0 && labor > 0) unitPrice = labor / qty;
        }
        put(limits.works, row.name, row.unit, unitPrice);
      });
    var analysis = data.analysis;
    var sections = (analysis && typeof analysis === "object" &&
      Array.isArray(analysis.sections))
      ? analysis.sections
      : (Array.isArray(data.sections) ? data.sections : []);
    sections.forEach(function (section) {
      if (!section || typeof section !== "object") return;
      (Array.isArray(section.works_labor) ? section.works_labor : [])
        .forEach(function (work) {
          if (!work || typeof work !== "object") return;
          var excluded = text(work.excluded_as).toLowerCase();
          if (excluded === "material" || excluded === "machine") return;
          var unitPrice = num(work.market_unit_price);
          if (!(unitPrice > 0)) {
            var qty = num(work.quantity);
            var labor = num(work.market_labor);
            if (qty > 0 && labor > 0) unitPrice = labor / qty;
          }
          put(limits.works, work.name, work.unit, unitPrice);
        });
      var docFot = num(section.doc_fot);
      var marketLabor = num(section.market_labor);
      if (docFot > 0 && marketLabor > 0) {
        var key = normalizeSection(section.name || section.title ||
          section.section_name);
        if (key && !(limits.sectionLabor[key] > 0)) {
          limits.sectionLabor[key] = marketLabor / docFot;
        }
      }
    });
    return limits;
  }

  /// Предельная цена единицы позиции (0 — в аудите нет данных).
  function limitPriceFor(limits, type, name, unit) {
    if (!limits) return 0;
    var key = marketKey(name, unit);
    if (!key) return 0;
    var bucket = text(type) === "material" ? limits.materials : limits.works;
    var value = bucket ? num(bucket[key]) : 0;
    return value > 0 ? value : 0;
  }

  /// Отношение «рыночный ФОТ / сметный ФОТ» раздела (0 — нет данных).
  function sectionLaborFactor(limits, sectionName) {
    if (!limits || !limits.sectionLabor) return 0;
    var key = normalizeSection(sectionName);
    if (!key) return 0;
    var value = num(limits.sectionLabor[key]);
    return value > 0 ? value : 0;
  }

  /// Проставить `unit_price_cost` (предел себестоимости) из Контура Б.
  ///
  /// ВАЖНО: вызывать ТОЛЬКО ПОСЛЕ начисления НР и СП в `unit_price_client`
  /// (цена заказчика считается от сметной прямой цены, а не от рынка).
  /// Возвращает число позиций, получивших предел.
  function applyMarketLimits(rows, summary) {
    var limits = marketLimits(summary);
    var list = Array.isArray(rows) ? rows : [];
    var applied = 0;
    list.forEach(function (row) {
      if (!row) return;
      var type = text(row.item_type, "work") === "material" ? "material" : "work";
      var price = limitPriceFor(limits, type, row.name, row.unit);
      if (!(price > 0) && type === "work") {
        var factor = sectionLaborFactor(limits, row.section_name);
        var direct = num(row.unit_price_cost);
        if (factor > 0 && direct > 0) price = direct * factor;
      }
      if (price > 0) {
        row.unit_price_cost = Math.round(price * 1000000) / 1000000;
        applied += 1;
      }
    });
    return applied;
  }

  // ═════════ V198.2.8 (ТЗ «Живой календарный ГПР по человеко-часам») ═════════
  /// Константы — 1-в-1 с `python_engine/overhead_calculator.py`:
  ///   * LABOR_RATE_FOR_HOURS = 800 ₽/чел.-ч — оценка часов по ФОТ;
  ///   * MAX_PHYSICAL_COEF = 1.35 — сметные «подгоночные» коэффициенты
  ///     (ПЗ=2,78 и т.п.) в физическую длительность не переносятся.
  var LABOR_RATE_FOR_HOURS = 800.0;
  var MAX_PHYSICAL_COEF = 1.35;
  /// Доля прямых затрат в полной стоимости раздела, когда НР и СП в позициях
  /// не выделены (тогда прямая стоимость ≈ `planned_cost × 0.72`).
  var DIRECT_SHARE_OF_PLANNED = 0.72;
  var DEFAULT_CREW_SIZE = 4;
  var DEFAULT_HOURS_PER_SHIFT = 8;
  var DEFAULT_WORK_WEEK = "5/2";
  var HOURS_SOURCE_LABELS = {
    estimate_hours: "из сметы",
    overhead_hours: "из расчёта ОПР/ОХР",
    fot_fallback: "оценка по ФОТ, 800 ₽/ч",
    absent: "нет данных"
  };

  function pad2(value) { return (value < 10 ? "0" : "") + value; }

  /// `YYYY-MM-DD` из строки/Date (UTC-полночь, без таймзонных сдвигов).
  function parseIsoDate(value) {
    if (value instanceof Date && !isNaN(value.getTime())) {
      return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(),
        value.getUTCDate()));
    }
    var text = String(value == null ? "" : value).trim();
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
    if (!m) return null;
    var date = new Date(Date.UTC(parseInt(m[1], 10), parseInt(m[2], 10) - 1,
      parseInt(m[3], 10)));
    return isNaN(date.getTime()) ? null : date;
  }

  function isoOf(date) {
    var d = parseIsoDate(date) || new Date();
    return d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1) + "-" +
      pad2(d.getUTCDate());
  }

  function normalizeIsoText(value) {
    var d = parseIsoDate(value);
    return d ? isoOf(d) : "";
  }

  /// `ДД.ММ.ГГГГ` (формат поля `gpr_stages.dates`).
  function dmyOf(date) {
    var d = parseIsoDate(date) || new Date();
    return pad2(d.getUTCDate()) + "." + pad2(d.getUTCMonth() + 1) + "." +
      d.getUTCFullYear();
  }

  function addDaysIso(date, days) {
    var d = parseIsoDate(date) || new Date();
    return new Date(d.getTime() + Math.round(num(days)) * 86400000);
  }

  function normalizeWorkWeek(value) {
    var key = text(value, DEFAULT_WORK_WEEK);
    if (key === "6/1" || key === "7/0" || key === "5/2") return key;
    return DEFAULT_WORK_WEEK;
  }

  /// Рабочий день по режиму: `5/2` (пн–пт), `6/1` (пн–сб), `7/0` (без выходных).
  function isWorkDay(date, workWeek) {
    var week = normalizeWorkWeek(workWeek);
    if (week === "7/0") return true;
    var day = (parseIsoDate(date) || new Date()).getUTCDay();
    if (week === "6/1") return day !== 0;
    return day !== 0 && day !== 6;
  }

  /// Ближайший рабочий день (включительно).
  function nextWorkDay(date, workWeek) {
    var cursor = parseIsoDate(date) || new Date();
    for (var i = 0; i < 400; i++) {
      if (isWorkDay(cursor, workWeek)) return cursor;
      cursor = addDaysIso(cursor, 1);
    }
    return cursor;
  }

  /// Сдвиг на `count` рабочих дней от рабочего дня `start`.
  function shiftWorkDays(start, count, workWeek) {
    var cursor = nextWorkDay(start, workWeek);
    var left = Math.max(0, Math.round(num(count)));
    while (left > 0) {
      cursor = nextWorkDay(addDaysIso(cursor, 1), workWeek);
      left -= 1;
    }
    return cursor;
  }

  /// Календарных дней между датами включительно.
  function calendarDaysBetween(start, end) {
    var a = parseIsoDate(start), b = parseIsoDate(end);
    if (!a || !b) return 0;
    return Math.round((b.getTime() - a.getTime()) / 86400000) + 1;
  }

  /// Дата старта по умолчанию: завтра, приведённое к ближайшему рабочему дню
  /// (в выходные это ближайший рабочий понедельник).
  function defaultStartIso(todayIso, workWeek) {
    var today = parseIsoDate(todayIso) || new Date();
    return isoOf(nextWorkDay(addDaysIso(today, 1), workWeek));
  }

  /// Параметры ОПР/ОХР из паспорта сметы: `overhead_params` (реальный ключ
  /// паспорта), `overhead_calc_v2`, `overhead_model`, `params`.
  function overheadValue(summary, key) {
    if (!summary || typeof summary !== "object") return 0;
    var sources = [summary.overhead_params, summary.overhead_calc_v2,
      summary.overhead_model, summary.params, summary.overhead_calc_v2 &&
        summary.overhead_calc_v2.params];
    for (var i = 0; i < sources.length; i++) {
      var source = sources[i];
      if (!source || typeof source !== "object") continue;
      var value = num(source[key]);
      if (value > 0) return value;
    }
    return 0;
  }

  function crewFromSummary(summary, override) {
    var explicit = num(override);
    if (explicit > 0) return Math.max(1, Math.min(100, Math.round(explicit)));
    var crew = overheadValue(summary, "crew_size");
    if (crew > 0) return Math.max(1, Math.min(100, Math.round(crew)));
    return DEFAULT_CREW_SIZE;
  }

  function hoursCleanFromSummary(summary) {
    var hours = overheadValue(summary, "hours_clean");
    if (hours > 0) return hours;
    var total = num(summary && summary.total_labor_hours);
    return total > 0 ? total : 0;
  }

  function summarySectionsOf(summary) {
    if (!summary || typeof summary !== "object") return [];
    var analysis = summary.analysis;
    if (analysis && Array.isArray(analysis.sections)) return analysis.sections;
    return Array.isArray(summary.sections) ? summary.sections : [];
  }

  function findSummarySection(summary, name) {
    var key = normalizeSection(name);
    if (!key) return null;
    var list = summarySectionsOf(summary);
    for (var i = 0; i < list.length; i++) {
      var row = list[i] || {};
      if (normalizeSection(row.name || row.title || row.section_name) === key) {
        return row;
      }
    }
    return null;
  }

  /// Вес раздела для распределения общих часов ОПР/ОХР (одно правило на весь
  /// список — чтобы веса были сопоставимы между разделами).
  function rawWeightOf(section, summary, mode) {
    var row = section || {};
    if (mode === "marketLabor") {
      var market = num(row.marketLabor);
      if (market > 0) return market;
      var matchedMarket = findSummarySection(summary, row.name);
      return matchedMarket ? num(matchedMarket.market_labor) : 0;
    }
    if (mode === "docLabor") {
      var doc = num(row.docLabor);
      if (doc > 0) return doc;
      var matchedDoc = findSummarySection(summary, row.name);
      return matchedDoc ? num(matchedDoc.doc_fot) : 0;
    }
    if (mode === "directCost") return num(row.directCost);
    if (mode === "plannedCost") return num(row.plannedCost);
    return 0;
  }

  function sectionWeightsOf(list, summary) {
    var modes = ["marketLabor", "docLabor", "directCost", "plannedCost"];
    for (var m = 0; m < modes.length; m++) {
      var mode = modes[m];
      var values = [];
      var usable = list.length > 0;
      for (var i = 0; i < list.length; i++) {
        var value = rawWeightOf(list[i], summary, mode);
        if (!(value > 0)) { usable = false; break; }
        values.push(value);
      }
      if (!usable) continue;
      var total = 0;
      values.forEach(function (item) { total += item; });
      if (total > 0) return { mode: mode, values: values, total: total };
    }
    return { mode: "", values: [], total: 0 };
  }

  /// Человеко-часы раздела — честный каскад из трёх приоритетов (ТЗ §1.2):
  ///   1) прямые часы сметы (`labor_hours` / `nzr_ch` раздела, отсечка
  ///      коэффициента условий труда не выше 1,35);
  ///   2) очищенные часы ОПР/ОХР, распределённые по весам разделов;
  ///   3) оценка по прямой стоимости работ через 800 ₽/чел.-ч.
  function sectionManHours(section, summary, totalCleanHours, weights, index) {
    var row = section || {};
    var direct = num(row.laborHours);
    if (!(direct > 0)) {
      var matched = findSummarySection(summary, row.name);
      if (matched) {
        direct = num(matched.labor_hours);
        if (!(direct > 0)) {
          var nzr = 0;
          var worksLabor = Array.isArray(matched.works_labor)
            ? matched.works_labor : [];
          worksLabor.forEach(function (work) { nzr += num(work && work.nzr_ch); });
          direct = nzr;
        }
      }
    }
    if (!(direct > 0)) direct = num(row.nzrCh);
    if (direct > 0) {
      var coef = num(row.coef);
      if (!(coef > 0)) coef = 1;
      if (coef > MAX_PHYSICAL_COEF) coef = MAX_PHYSICAL_COEF;
      return { manHours: round4(direct * coef), source: "estimate_hours" };
    }
    if (totalCleanHours > 0 && weights && weights.total > 0) {
      var weight = num((weights.values || [])[index]);
      if (weight > 0) {
        return {
          manHours: round4(totalCleanHours * weight / weights.total),
          source: "overhead_hours"
        };
      }
    }
    var directCost = num(row.directCost);
    if (!(directCost > 0)) {
      var planned = num(row.plannedCost);
      if (planned > 0) directCost = planned * DIRECT_SHARE_OF_PLANNED;
    }
    if (directCost > 0) {
      return { manHours: round4(directCost / LABOR_RATE_FOR_HOURS), source: "fot_fallback" };
    }
    return { manHours: 0, source: "absent" };
  }

  function hoursSourceLabel(source) {
    var key = text(source);
    return HOURS_SOURCE_LABELS[key] || key || "нет данных";
  }

  /// V198.2.8 (ТЗ Блок 1): календарный планировщик ГПР по человеко-часам.
  /// Чистая функция (0 токенов ИИ), 1-в-1 с Android
  /// `lib/services/gpr_schedule_planner.dart::GprSchedulePlanner.plan`.
  ///
  /// opts: { startDate, crewSize, hoursPerShift, workWeek, overlapPct,
  ///         summary, projectId, today }
  /// Возвращает { stages: [...], startIso, endIso, totalHours, totalWorkDays,
  ///               hoursSource, ... }.
  function planGprSchedule(sections, opts) {
    var o = opts || {};
    var list = Array.isArray(sections) ? sections : [];
    var summary = (o.summary && typeof o.summary === "object") ? o.summary : null;
    var workWeek = normalizeWorkWeek(o.workWeek);
    var hoursPerShift = num(o.hoursPerShift) > 0
      ? num(o.hoursPerShift) : DEFAULT_HOURS_PER_SHIFT;
    var overlapPct = num(o.overlapPct);
    if (!(overlapPct > 0)) overlapPct = 0;
    if (overlapPct > 90) overlapPct = 90;
    var crewDefault = crewFromSummary(summary, o.crewSize);
    var projectId = num(o.projectId);
    var todayIso = normalizeIsoText(o.today) || isoOf(new Date());
    var startIso = normalizeIsoText(o.startDate) || defaultStartIso(todayIso, workWeek);
    var startDate = nextWorkDay(parseIsoDate(startIso) || parseIsoDate(todayIso),
      workWeek);
    var totalCleanHours = hoursCleanFromSummary(summary);
    var weights = sectionWeightsOf(list, summary);
    var cursor = new Date(startDate.getTime());
    var prevWorkDays = 0;
    var totalHours = 0, totalWorkDays = 0;
    var sourceSet = {};
    var stages = list.map(function (section, index) {
      var row = section || {};
      var hours = sectionManHours(row, summary, totalCleanHours, weights, index);
      var manualCrew = num(row.crewSize);
      var crew = manualCrew > 0
        ? Math.max(1, Math.min(100, Math.round(manualCrew))) : crewDefault;
      var manualDays = num(row.workDays);
      var capacity = crew * hoursPerShift;
      var workDays = manualDays > 0 ? Math.max(1, Math.round(manualDays))
        : Math.max(1, Math.ceil(hours.manHours / (capacity > 0
          ? capacity : DEFAULT_HOURS_PER_SHIFT)));
      if (index > 0) {
        var stepOffset = overlapPct > 0
          ? Math.max(1, Math.round(prevWorkDays * (1 - overlapPct / 100)))
          : prevWorkDays;
        cursor = shiftWorkDays(cursor, stepOffset, workWeek);
      }
      var stageStart = nextWorkDay(cursor, workWeek);
      var stageEnd = shiftWorkDays(stageStart, workDays - 1, workWeek);
      prevWorkDays = workDays;
      totalHours += hours.manHours;
      totalWorkDays += workDays;
      sourceSet[hours.source] = true;
      var datesText = dmyOf(stageStart) + " - " + dmyOf(stageEnd);
      return {
        name: text(row.name),
        manHours: hours.manHours,
        hoursSource: hours.source,
        crewSize: crew,
        workDays: workDays,
        manualWorkDays: manualDays > 0,
        startIso: isoOf(stageStart),
        endIso: isoOf(stageEnd),
        datesText: datesText,
        dates: datesText + (projectId > 0 ? " [PRJ:" + projectId + "]" : ""),
        calendarDays: calendarDaysBetween(stageStart, stageEnd)
      };
    });
    var sourceKeys = Object.keys(sourceSet);
    var first = stages.length ? stages[0] : null;
    var last = stages.length ? stages[stages.length - 1] : null;
    return {
      ok: stages.length > 0,
      startDate: isoOf(startDate),
      crewSize: crewDefault,
      hoursPerShift: hoursPerShift,
      workWeek: workWeek,
      overlapPct: overlapPct,
      totalHours: round4(totalHours),
      totalWorkDays: totalWorkDays,
      startIso: first ? first.startIso : isoOf(startDate),
      endIso: last ? last.endIso : isoOf(startDate),
      calendarDays: first && last
        ? calendarDaysBetween(first.startIso, last.endIso) : 0,
      hoursSource: sourceKeys.length === 1 ? sourceKeys[0]
        : (sourceKeys.length ? "mixed" : "absent"),
      stages: stages
    };
  }

  window.NP_WsGpr = {
    LEGACY_SOURCE_ID: LEGACY_SOURCE_ID,
    LEGACY_SOURCE_NAME: LEGACY_SOURCE_NAME,
    MONEY_UNIT: MONEY_UNIT,
    AUTO_UNIT: AUTO_UNIT,
    WARN_NO_PRICES: WARN_NO_PRICES,
    num: num,
    round4: round4,
    normalizeSection: normalizeSection,
    sectionNumber: sectionNumber,
    compareSections: compareSections,
    sortedSections: sortedSections,
    sourceTag: sourceTag,
    sourceIdOf: sourceIdOf,
    sourceNameOf: sourceNameOf,
    itemsSummary: itemsSummary,
    collectSources: collectSources,
    findStageForSection: findStageForSection,
    stagePlanForWorks: stagePlanForWorks,
    stageModel: stageModel,
    progress: progress,
    filterStagesBySource: filterStagesBySource,
    summary: summary,
    stageSources: stageSources,
    marketKey: marketKey,
    marketLimits: marketLimits,
    limitPriceFor: limitPriceFor,
    sectionLaborFactor: sectionLaborFactor,
    applyMarketLimits: applyMarketLimits,
    LABOR_RATE_FOR_HOURS: LABOR_RATE_FOR_HOURS,
    MAX_PHYSICAL_COEF: MAX_PHYSICAL_COEF,
    DIRECT_SHARE_OF_PLANNED: DIRECT_SHARE_OF_PLANNED,
    HOURS_SOURCE_LABELS: HOURS_SOURCE_LABELS,
    hoursSourceLabel: hoursSourceLabel,
    parseIsoDate: parseIsoDate,
    isoOf: isoOf,
    dmyOf: dmyOf,
    isWorkDay: isWorkDay,
    nextWorkDay: nextWorkDay,
    shiftWorkDays: shiftWorkDays,
    calendarDaysBetween: calendarDaysBetween,
    defaultStartIso: defaultStartIso,
    planGprSchedule: planGprSchedule
  };
})();



