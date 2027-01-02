/* V198.2.7 (ТЗ «Компактная шапка ГПР/Рабочей сметы, сводная таблица «Работы и
   лимиты» с материалами, вкладка «Аудит и риски», статус «В работе» в Сметах»).

   Отдельный лёгкий модуль портала (`window.NP_WsUi`), чтобы не раздувать
   `web_portal/app.js` (правило 5.9 .clinerules). Вся математика — ЧИСТЫЕ
   функции (`limitsModel`; предельные цены берутся из `NP_WsGpr`), поэтому
   покрывается node-тестом `tool/check_work_statement_ui.js`.

   Инварианты:
     * ни одного «магического» коэффициента — предел себестоимости берётся
       только из Контура Б (`unit_price_cost`), а расчётный оверлей
       («ориентир из аудита») — из цифр самого паспорта сметы;
     * запас = (цена заказчика − предел себестоимости) × объём: рыночная
       закупка дороже сметы → красный, дешевле → зелёный;
     * колонки «Цена заказчика» и «Запас» скрываются без права на финансы
       (прораб/снабженец видят только целевой предел и физический план/факт). */
(function (root, factory) {
  "use strict";
  var api = factory(root);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.NP_WsUi = api;
})(typeof window !== "undefined" ? window : globalThis, function (root) {
  "use strict";

  function gpr() {
    var mod = (root && root.NP_WsGpr) || null;
    return (mod && typeof mod.compareSections === "function") ? mod : null;
  }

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

  function r2(value) { return Math.round(num(value) * 100) / 100; }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function money(value) {
    var n = r2(value);
    var parts = Math.abs(n).toFixed(2).split(".");
    var int = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    return (n < 0 ? "−" : "") + int + "," + parts[1] + " ₽";
  }

  function qtyText(value) {
    var n = num(value);
    if (!isFinite(n)) return "0";
    var s = n.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
    return s.replace(".", ",");
  }

  function compareSections(a, b) {
    var mod = gpr();
    if (mod) return mod.compareSections(a, b);
    var x = String(a == null ? "" : a).toLowerCase();
    var y = String(b == null ? "" : b).toLowerCase();
    return x < y ? -1 : (x > y ? 1 : 0);
  }

  function limitPriceFor(limits, type, name, unit) {
    var mod = (root && root.NP_WsGpr) || null;
    if (mod && typeof mod.limitPriceFor === "function") {
      return mod.limitPriceFor(limits, type, name, unit);
    }
    return 0;
  }

  function sectionLaborFactor(limits, sectionName) {
    var mod = (root && root.NP_WsGpr) || null;
    if (mod && typeof mod.sectionLaborFactor === "function") {
      return mod.sectionLaborFactor(limits, sectionName);
    }
    return 0;
  }

  // ═════════════ Блок 1: компактная шапка модуля объекта ═════════════
  /// Компактная миниатюра объекта: прямоугольник (~170×84) с названием и
  /// городом внутри + полупрозрачная кнопка «Сменить обои».
  /// opts: { title, city, coverUrl, projectId, editable, switchable }
  /// V198.3.1 (ТЗ Блок 1.1): `switchable: true` добавляет в левый верхний угол
  /// миниатюры компактную кнопку «Объект ▾» (переключатель активного объекта) —
  /// для ПД/РД и рабочего места расчёта. У ГПР / Рабочей сметы / Актов КС
  /// (где параметр не передан) разметка не меняется.
  function compactHeroHtml(opts) {
    var o = opts || {};
    var title = text(o.title, "Объект");
    var city = text(o.city);
    var cover = text(o.coverUrl);
    var pid = text(o.projectId);
    var editable = o.editable === true && pid !== "";
    return '<div class="ws-compact-hero-thumb' + (cover ? "" : " is-placeholder") + '">' +
      (cover ? '<img src="' + esc(cover) + '" alt="" loading="lazy" />' : "") +
      '<span class="ws-compact-hero-shade" aria-hidden="true"></span>' +
      (o.switchable === true
        ? '<button class="ws-compact-hero-switch" id="object-switcher" type="button" ' +
          'title="Сменить объект">Объект ▾</button>'
        : "") +
      '<span class="ws-compact-hero-body">' +
      '<span class="ws-compact-hero-title">' + esc(title) + "</span>" +
      (city ? '<span class="ws-compact-hero-city">' + esc(city) + "</span>" : "") +
      "</span>" +
      (editable
        ? '<button class="ws-compact-hero-edit" type="button" title="Сменить обои" ' +
          'aria-label="Сменить обои" data-obj-cover-hero="' + esc(pid) + '">✎</button>'
        : "") +
      "</div>";
  }

  /// Переключатель вкладок модуля объекта: ГПР | Рабочая смета | Акты КС.
  function moduleTabsHtml(tabs, active) {
    var list = Array.isArray(tabs) ? tabs : [];
    return '<div class="object-nav ws-hero-tabs">' + list.map(function (item) {
      var isActive = item && item.key === active;
      return '<a class="object-nav-item' + (isActive ? " is-active" : "") +
        '" href="' + esc(item.href) + '">' + esc(item.label) + "</a>";
    }).join("") + "</div>";
  }

  /// Единая компактная KPI-лента: [{ label, value, note, tone }].
  function kpiStripHtml(items) {
    var list = Array.isArray(items) ? items : [];
    return '<div class="ws-kpi-strip">' + list.map(function (item) {
      var tone = text(item && item.tone);
      return '<span class="ws-kpi' + (tone ? " is-" + esc(tone) : "") + '">' +
        '<span class="ws-kpi-label">' + esc(text(item && item.label)) + "</span>" +
        '<span class="ws-kpi-value">' + esc(text(item && item.value)) + "</span>" +
        (text(item && item.note)
          ? '<span class="ws-kpi-note">' + esc(item.note) + "</span>" : "") +
        "</span>";
    }).join("") + "</div>";
  }

  // ═════════════ Блок 2.2: сводная таблица «Работы и лимиты» ═════════════
  /// Предельная цена единицы позиции с безопасным оверлеем из аудита:
  /// если ранее перенесённая смета хранит `unit_price_cost === unit_price_client`
  /// (старый перенос), предел считается на лету из паспорта (`limits`).
  function effectiveLimit(item, limits, type) {
    var client = num(item && item.unit_price_client);
    var stored = num(item && item.unit_price_cost);
    var legacy = Math.abs(stored - client) < 1e-9;
    if (!legacy && stored > 0) return { price: stored, overlay: false };
    var fromAudit = limitPriceFor(limits, type, item && item.name, item && item.unit);
    if (fromAudit > 0) return { price: fromAudit, overlay: true };
    if (type !== "material") {
      var factor = sectionLaborFactor(limits, item && item.section_name);
      var direct = stored > 0 ? stored : client;
      if (factor > 0 && direct > 0) return { price: direct * factor, overlay: true };
    }
    return { price: stored > 0 ? stored : client, overlay: false };
  }

  function emptyBucket(name) {
    return {
      name: name, works: [], generalMaterials: [],
      workCount: 0, materialCount: 0,
      clientTotal: 0, limitTotal: 0, reserveTotal: 0
    };
  }

  /// Модель сводной таблицы: разделы → работы (с материалами) + общие материалы.
  /// opts: { items, limits, showFinance }
  function limitsModel(opts) {
    var o = opts || {};
    var items = Array.isArray(o.items) ? o.items : [];
    var limits = o.limits || null;
    var showFinance = o.showFinance !== false;
    var works = items.filter(function (row) {
      return text(row && row.item_type, "work") !== "material";
    });
    var materials = items.filter(function (row) {
      return text(row && row.item_type, "work") === "material";
    });
    var materialByParent = {};
    var generalBySection = {};
    var sectionNames = {};
    materials.forEach(function (row) {
      var parent = text(row && row.parent_work_id);
      if (parent) {
        if (!materialByParent[parent]) materialByParent[parent] = [];
        materialByParent[parent].push(row);
        return;
      }
      var sec = text(row && row.section_name, "Прочее");
      if (!generalBySection[sec]) generalBySection[sec] = [];
      generalBySection[sec].push(row);
      sectionNames[sec] = true;
    });
    var worksBySection = {};
    works.forEach(function (row) {
      var sec = text(row && row.section_name, "Прочее");
      if (!worksBySection[sec]) worksBySection[sec] = [];
      worksBySection[sec].push(row);
      sectionNames[sec] = true;
    });
    var order = Object.keys(sectionNames).sort(compareSections);
    function packMaterial(row) {
      var limit = effectiveLimit(row, limits, "material");
      var client = num(row.unit_price_client);
      var planQty = num(row.plan_qty);
      return {
        item: row,
        clientPrice: client,
        limitPrice: limit.price,
        overlay: limit.overlay,
        planQty: planQty,
        doneQty: num(row.completed_qty),
        reserve: r2((client - limit.price) * planQty),
        sumClient: r2(client * planQty)
      };
    }
    var sections = order.map(function (name) {
      var bucket = emptyBucket(name);
      (worksBySection[name] || []).forEach(function (row) {
        var limit = effectiveLimit(row, limits, "work");
        var client = num(row.unit_price_client);
        var planQty = num(row.plan_qty);
        var subRows = (materialByParent[text(row && row.id)] || []).map(packMaterial);
        var entry = {
          item: row,
          clientPrice: client,
          limitPrice: limit.price,
          overlay: limit.overlay,
          planQty: planQty,
          doneQty: num(row.completed_qty),
          reserve: r2((client - limit.price) * planQty),
          sumClient: r2(client * planQty),
          materials: subRows,
          materialsSum: r2(subRows.reduce(function (sum, m) {
            return sum + m.sumClient;
          }, 0))
        };
        bucket.works.push(entry);
        bucket.workCount += 1;
        bucket.clientTotal += entry.sumClient;
        bucket.limitTotal += entry.limitPrice * planQty;
        bucket.reserveTotal += entry.reserve;
        subRows.forEach(function (m) {
          bucket.materialCount += 1;
          bucket.clientTotal += m.sumClient;
          bucket.limitTotal += m.limitPrice * m.planQty;
          bucket.reserveTotal += m.reserve;
        });
      });
      bucket.generalMaterials = (generalBySection[name] || []).map(function (row) {
        var packed = packMaterial(row);
        bucket.materialCount += 1;
        bucket.clientTotal += packed.sumClient;
        bucket.limitTotal += packed.limitPrice * packed.planQty;
        bucket.reserveTotal += packed.reserve;
        return packed;
      });
      bucket.clientTotal = r2(bucket.clientTotal);
      bucket.limitTotal = r2(bucket.limitTotal);
      bucket.reserveTotal = r2(bucket.reserveTotal);
      return bucket;
    });
    var totals = sections.reduce(function (acc, sec) {
      acc.works += sec.workCount;
      acc.materials += sec.materialCount;
      acc.client += sec.clientTotal;
      acc.limit += sec.limitTotal;
      acc.reserve += sec.reserveTotal;
      if (sec.works.some(function (w) { return w.overlay; }) ||
          sec.generalMaterials.some(function (m) { return m.overlay; })) {
        acc.overlay = true;
      }
      return acc;
    }, { works: 0, materials: 0, client: 0, limit: 0, reserve: 0, overlay: false });
    totals.client = r2(totals.client);
    totals.limit = r2(totals.limit);
    totals.reserve = r2(totals.reserve);
    return {
      sections: sections, totals: totals, showFinance: showFinance,
      hasLimits: !!limits && !!(limits.materials || limits.works)
    };
  }

  function reserveCell(value, showFinance) {
    if (!showFinance) return "";
    var tone = value < 0 ? " is-negative" : (value > 0 ? " is-positive" : "");
    return '<td class="num ws-limit-reserve' + tone + '">' + money(value) + "</td>";
  }

  var OVERLAY_BADGE = ' <span class="ws-limit-badge" ' +
    'title="Предел рассчитан из паспорта аудита сметы">ориентир из аудита</span>';

  function materialRowHtml(entry, index, showFinance) {
    return '<tr class="ws-limit-row ws-limit-row--material">' +
      "<td>" + index + "</td>" +
      '<td><span class="ws-limit-sub">↳ ' + esc(text(entry.item.name)) +
      (entry.overlay ? OVERLAY_BADGE : "") + "</span></td>" +
      "<td>" + esc(text(entry.item.unit)) + "</td>" +
      '<td class="num">' + qtyText(entry.planQty) + " / " + qtyText(entry.doneQty) + "</td>" +
      (showFinance
        ? '<td class="num">' + money(entry.clientPrice) + "</td>" : "") +
      '<td class="num">' + money(entry.limitPrice) + "</td>" +
      reserveCell(entry.reserve, showFinance) + "</tr>";
  }

  function workRowHtml(entry, index, showFinance, opts) {
    var o = opts || {};
    var id = text(entry.item.id);
    var expanded = o.showAllMaterials === true || !!(o.expanded && o.expanded[id]);
    var chips = "";
    if (entry.materials.length) {
      chips = '<button class="ws-limit-chip" type="button" data-ws-mat-toggle="' +
        esc(id) + '" aria-expanded="' + (expanded ? "true" : "false") + '">' +
        "Материалы: " + entry.materials.length + " шт · " + money(entry.materialsSum) +
        " " + (expanded ? "▾" : "▸") + "</button>";
    }
    var html = '<tr class="ws-limit-row ws-limit-row--work" data-ws-work="' + esc(id) + '">' +
      "<td>" + index + "</td>" +
      '<td><strong>' + esc(text(entry.item.name)) + "</strong>" +
      (entry.overlay ? OVERLAY_BADGE : "") + chips + "</td>" +
      "<td>" + esc(text(entry.item.unit)) + "</td>" +
      '<td class="num">' + qtyText(entry.planQty) + " / " + qtyText(entry.doneQty) + "</td>" +
      (showFinance
        ? '<td class="num">' + money(entry.clientPrice) + "</td>" : "") +
      '<td class="num">' + money(entry.limitPrice) + "</td>" +
      reserveCell(entry.reserve, showFinance) + "</tr>";
    if (entry.materials.length && expanded) {
      html += entry.materials.map(function (m, i) {
        return materialRowHtml(m, i + 1, showFinance);
      }).join("");
    }
    return html;
  }

  /// HTML сводной таблицы «Работы и лимиты» по разделам (аккордеоны).
  /// opts: { showAllMaterials, expanded (map id→true), openFirst, expandedSections }
  function limitsHtml(model, opts) {
    var o = opts || {};
    var data = model || { sections: [], totals: {}, showFinance: true };
    var showFinance = data.showFinance !== false;
    var head = "<th>№</th><th>Наименование работы / материалов</th><th>Ед.</th>" +
      '<th class="num">План / Факт</th>' +
      (showFinance ? '<th class="num">Цена заказчика (потолок)</th>' : "") +
      '<th class="num">Предел себест. (рынок)</th>' +
      (showFinance ? '<th class="num">Запас / Сумма, ₽</th>' : "");
    var cols = showFinance ? 7 : 5;
    if (!data.sections.length) {
      return '<div class="card"><p class="small muted">Работы не загружены. ' +
        "Загрузите позиции из сметы кнопкой «+ Добавить смету» (перенос из сметы " +
        "или расчёта ПД/РД).</p></div>";
    }
    var rows = data.sections.map(function (sec, secIndex) {
      var body = "";
      var index = 0;
      sec.works.forEach(function (entry) {
        index += 1;
        body += workRowHtml(entry, index, showFinance, o);
      });
      if (sec.generalMaterials.length) {
        body += '<tr class="ws-limit-general-row"><td colspan="' + cols + '">' +
          "<strong>Общие материалы и оборудование раздела (" +
          sec.generalMaterials.length + ")</strong></td></tr>";
        sec.generalMaterials.forEach(function (entry, i) {
          body += materialRowHtml(entry, i + 1, showFinance);
        });
      }
      var reserveTone = sec.reserveTotal < 0 ? " is-negative" : " is-positive";
      var open = (o.openFirst === true && secIndex === 0) || o.expandedSections === true
        ? " open" : "";
      return '<details class="ws-group ws-limit-group" data-ws-group' + open + ">" +
        '<summary class="ws-acc"><span class="ws-acc-arrow" aria-hidden="true">▸</span>' +
        '<span class="ws-group-title">' + esc(sec.name) + "</span>" +
        '<span class="ws-acc-meta">работ: ' + sec.workCount +
        " · по заказчику: " + money(sec.clientTotal) +
        " · целевой лимит: " + money(sec.limitTotal) +
        (showFinance
          ? ' · <span class="ws-limit-reserve' + reserveTone + '">запас ' +
            money(sec.reserveTotal) + "</span>"
          : "") +
        "</span></summary>" +
        '<div class="ws-group-body"><div class="table-wrap">' +
        '<table class="data ws-limits-table"><thead><tr>' + head +
        "</tr></thead><tbody>" + body + "</tbody></table></div></div></details>";
    }).join("");
    var totals = data.totals || {};
    var foot = '<div class="ws-limits-total"><span>Итого по смете: заказчик ' +
      money(totals.client) + " · предел себестоимости " + money(totals.limit) +
      (showFinance ? " · запас " + money(totals.reserve) : "") +
      " · работ: " + num(totals.works) + " · материалов: " +
      num(totals.materials) + "</span>";
    if (totals.overlay) {
      foot += '<button class="btn btn-navy btn-sm" id="ws-update-limits" type="button" ' +
        'title="Пересчитать предельные цены по данному аудиту сметы">' +
        "Обновить предельные цены из аудита</button>";
    }
    foot += "</div>";
    return '<div class="ws-limits">' + rows + foot + "</div>";
  }

  // ═════════════ Блок 2.3: «Инженерные риски и рекомендации ГИПа» ═════════════
  var SEVERITY = {
    high: ["Критично", " is-high"], critical: ["Критично", " is-high"],
    medium: ["Средне", " is-medium"], warn: ["Средне", " is-medium"],
    low: ["Низко", " is-low"], info: ["Инфо", " is-low"]
  };

  function riskList(summary) {
    var data = (summary && typeof summary === "object") ? summary : {};
    var out = [];
    function pushAll(list, kind) {
      (Array.isArray(list) ? list : []).forEach(function (item) {
        if (!item) return;
        if (typeof item === "string") { out.push({ title: item, kind: kind }); return; }
        if (typeof item === "object") {
          out.push({
            title: text(item.title || item.name || item.risk || item.text),
            section: text(item.section || item.section_name),
            severity: text(item.severity || item.level).toLowerCase(),
            description: text(item.description || item.detail || item.reason ||
              item.comment || item.recommendation || item.action),
            impact: num(item.estimated_impact_rub || item.estimated_add_cost ||
              item.amount || item.cost),
            kind: kind
          });
        }
      });
    }
    pushAll(data.engineering_risks, "risk");
    pushAll(data.risks, "risk");
    pushAll(data.gip_recommendations, "recommendation");
    return out;
  }

  /// Компактный блок рисков и рекомендаций ГИПа (математика не дублируется).
  function auditRisksHtml(summary) {
    var list = riskList(summary);
    var warnings = (Array.isArray(summary && summary.gip_warnings)
      ? summary.gip_warnings : []).filter(function (w) { return !!text(w); });
    var cards = list.map(function (item) {
      var pair = SEVERITY[text(item.severity).toLowerCase()] || null;
      var badge = pair
        ? '<span class="ws-risk-sev' + pair[1] + '">' + esc(pair[0]) + "</span>"
        : (item.kind === "recommendation"
          ? '<span class="ws-risk-sev is-reco">Рекомендация</span>' : "");
      return '<div class="ws-risk-card">' +
        '<div class="ws-risk-head">' + badge +
        "<strong>" + esc(item.title || "Замечание ГИПа") + "</strong>" +
        (item.impact > 0
          ? '<span class="ws-risk-impact">' + money(item.impact) + "</span>" : "") +
        "</div>" +
        (item.section
          ? '<div class="small muted">Раздел: ' + esc(item.section) + "</div>" : "") +
        (item.description
          ? '<div class="ws-risk-text">' + esc(item.description) + "</div>" : "") +
        "</div>";
    }).join("");
    if (!cards && !warnings.length) {
      return '<div class="card mt-16"><p class="small muted">Инженерных рисков и ' +
        "рекомендаций ГИПа в этом аудите нет.</p></div>";
    }
    return '<div class="card mt-16"><h3>Инженерные риски и рекомендации ГИПа (' +
      list.length + ")</h3>" +
      (cards || '<p class="small muted">Замечаний нет.</p>') +
      (warnings.length
        ? '<div class="ws-risk-warnings">' + warnings.map(function (w) {
            return '<div class="ws-risk-warn">⚠ ' + esc(text(w)) + "</div>";
          }).join("") + "</div>"
        : "") +
      "</div>";
  }

  // ═════════════ V198.2.8 (ТЗ Блок 2): модалка «Настройка графика ГПР» ═════════
  /// Верхняя панель параметров планировщика: старт, бригада, смена, график, схема.
  function scheduleParamsHtml(params) {
    var p = params || {};
    function selected(value, current) {
      return String(value) === String(current) ? " selected" : "";
    }
    return '<div class="ws-sched-params">' +
      '<label class="ws-sched-field"><span>Старт стройки</span>' +
      '<input type="date" id="gpr-sched-start" value="' + esc(text(p.startDate)) +
      '" /></label>' +
      '<label class="ws-sched-field"><span>Бригада, чел.</span>' +
      '<input type="number" id="gpr-sched-crew" min="1" max="100" step="1" value="' +
      esc(String(num(p.crewSize) || 4)) + '" /></label>' +
      '<label class="ws-sched-field"><span>Смена</span>' +
      '<select id="gpr-sched-shift">' +
      '<option value="8"' + selected(8, p.hoursPerShift) + ">8 ч</option>" +
      '<option value="10"' + selected(10, p.hoursPerShift) + ">10 ч</option>" +
      "</select></label>" +
      '<label class="ws-sched-field"><span>График</span>' +
      '<select id="gpr-sched-week">' +
      '<option value="5/2"' + selected("5/2", p.workWeek) + ">5/2</option>" +
      '<option value="6/1"' + selected("6/1", p.workWeek) + ">6/1</option>" +
      '<option value="7/0"' + selected("7/0", p.workWeek) + ">7/0</option>" +
      "</select></label>" +
      '<label class="ws-sched-field"><span>Схема</span>' +
      '<select id="gpr-sched-overlap">' +
      '<option value="0"' + selected(0, p.overlapPct) +
      ">Последовательно (0%)</option>" +
      '<option value="25"' + selected(25, p.overlapPct) + ">Перекрытие 25%</option>" +
      '<option value="50"' + selected(50, p.overlapPct) + ">Параллельно 50%</option>" +
      "</select></label></div>";
  }

  /// Итоговая строка над таблицей предпросмотра.
  function scheduleSummaryHtml(plan) {
    var data = plan || {};
    if (!data.stages || !data.stages.length) {
      return '<div class="ws-sched-summary" id="gpr-sched-summary">' +
        "Нет этапов для расчёта.</div>";
    }
    var mod = (root && root.NP_WsGpr) || null;
    var label = mod && typeof mod.hoursSourceLabel === "function"
      ? mod.hoursSourceLabel(data.hoursSource)
      : text(data.hoursSource);
    return '<div class="ws-sched-summary" id="gpr-sched-summary">' +
      "<span>Всего трудоёмкость: <strong>~" + num(data.totalHours).toFixed(1) +
      " чел.-ч</strong> · Срок объекта: <strong>" +
      esc(dmyText(data.startIso)) + " — " + esc(dmyText(data.endIso)) +
      "</strong> (" + num(data.totalWorkDays) + " раб. / " +
      num(data.calendarDays) + " кал. дн.)</span>" +
      '<span class="small muted">Источник часов: ' + esc(label) +
      " · бригада " + num(data.crewSize) + " чел. · смена " +
      num(data.hoursPerShift) + " ч · график " + esc(text(data.workWeek)) +
      " · схема " + num(data.overlapPct) + "%</span></div>";
  }

  /// `YYYY-MM-DD` → `ДД.ММ.ГГГГ` (без обращения к планировщику).
  function dmyText(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso == null ? "" : iso));
    if (!m) return text(iso);
    return m[3] + "." + m[2] + "." + m[1];
  }

  /// Строки таблицы предпросмотра (Бригада и Раб. дн. редактируются).
  function scheduleRowsHtml(plan) {
    var data = plan || {};
    var stages = Array.isArray(data.stages) ? data.stages : [];
    var mod = (root && root.NP_WsGpr) || null;
    return stages.map(function (stage, index) {
      var label = mod && typeof mod.hoursSourceLabel === "function"
        ? mod.hoursSourceLabel(stage.hoursSource) : text(stage.hoursSource);
      return '<tr data-sched-row="' + index + '">' +
        "<td>" + esc(stage.name) +
        '<div class="small muted">' + esc(label) + "</div></td>" +
        '<td class="num">' + num(stage.manHours).toFixed(1) + "</td>" +
        '<td class="num"><input type="number" class="ws-sched-input" min="1" max="100" ' +
        'step="1" data-sched-crew="' + index + '" value="' + num(stage.crewSize) +
        '" /></td>' +
        '<td class="num"><input type="number" class="ws-sched-input" min="1" step="1" ' +
        'data-sched-days="' + index + '" value="' + num(stage.workDays) + '" /></td>' +
        '<td data-sched-dates="' + index + '">' + esc(dmyText(stage.startIso)) +
        " — " + esc(dmyText(stage.endIso)) +
        '<div class="small muted">' + num(stage.workDays) + " раб. / " +
        num(stage.calendarDays) + " кал. дн.</div></td></tr>";
    }).join("");
  }

  // ═════════════ Блок 3: статус «В работе» в реестре «Сметы» ═════════════
  function inWorkBadgeHtml(projectName, estimateId, projectId) {
    var name = text(projectName);
    if (!name) return "";
    return '<button class="ws-inwork-badge" type="button" ' +
      'data-inwork-open="' + esc(text(estimateId)) + '" ' +
      'data-inwork-project="' + esc(text(projectId)) + '" ' +
      'title="Открыть рабочую смету этого объекта">В работе · ' + esc(name) +
      "</button>";
  }

  /// Фильтр-сегмент над таблицей «Сметы»: Все (N) | Новые (K) | В работе (M).
  function registryFilterHtml(counts, active) {
    var data = counts || {};
    var items = [
      { key: "all", label: "Все", count: num(data.all) },
      { key: "new", label: "Новые", count: num(data.new) },
      { key: "inwork", label: "В работе", count: num(data.inwork) }
    ];
    return '<div class="ws-reg-filter">' + items.map(function (item) {
      var isActive = text(active, "all") === item.key;
      return '<button class="btn btn-sm ' + (isActive ? "btn-navy" : "btn-outline") +
        '" type="button" data-est-filter="' + item.key + '">' + esc(item.label) +
        " (" + item.count + ")</button>";
    }).join("") + "</div>";
  }

  return {
    num: num, r2: r2, esc: esc, money: money, qtyText: qtyText,
    compactHeroHtml: compactHeroHtml,
    moduleTabsHtml: moduleTabsHtml,
    kpiStripHtml: kpiStripHtml,
    effectiveLimit: effectiveLimit,
    limitsModel: limitsModel,
    limitsHtml: limitsHtml,
    riskList: riskList,
    auditRisksHtml: auditRisksHtml,
    scheduleParamsHtml: scheduleParamsHtml,
    scheduleSummaryHtml: scheduleSummaryHtml,
    scheduleRowsHtml: scheduleRowsHtml,
    dmyText: dmyText,
    inWorkBadgeHtml: inWorkBadgeHtml,
    registryFilterHtml: registryFilterHtml
  };
});
