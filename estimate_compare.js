/* V198.2.3 (ТЗ «Единая сравнительная таблица Контура А и Контура Б в сводке
   сметы (Web ↔ Android) + фикс «Всего без НДС», «Оборудования» и ЗПМ»).
   V198.2.5 (ТЗ «Визуальная полировка таблицы Контур А ↔ Контур Б, понятные
   расшифровки накладных»): вертикальные разделители колонок и цветовые акценты
   контуров, пропорции 23/14/14/14/35, пилюли процентов, три итоговых рубежа,
   статус-плашка вердикта и единый русский формат чисел в комментариях.

   Отдельный лёгкий модуль портала (`window.NP_EstimateCompare`), чтобы не
   раздувать `web_portal/app.js` (правило 5.9 .clinerules).

   Вся математика — ЧИСТЫЕ функции (`buildInput` / `buildRows`), 1-в-1 с
   Android (`lib/models/estimate_contours_compare.dart`) и проверяется
   node-тестом `tool/check_estimate_compare_js.js` на одних и тех же цифрах.

   Инварианты (обязательны для обеих платформ):
     * Материалы + Оборудование + ФОТ(ОЗП + ЗПМ) + (ЭММ без ЗПМ + Перевозка)
       [+ Прочие прямые] == Прямые затраты (итого) — до копейки;
     * «Итого без НДС» (Контур А) НИКОГДА не «Нет данных», если есть итоги:
       doc_total_no_vat → subtotal_no_vat → (ВСЕГО − НДС) → (Прямые + НР + СП);
     * числовой ноль (например, оборудование) выводится как «0,00 ₽», а не
       «Нет данных»;
     * отклонение строк затрат = Б − А (рынок дороже → красный, дешевле →
       зелёный); отклонение строки «Итого без НДС» = маржа (А − Б): > 0 зелёный,
       < 0 красный. */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.NP_EstimateCompare = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  /* Источники слоёв Контура Б — человеческие подписи БЕЗ вложенных скобок. */
  var LAYER_SOURCES = {
    ai_logistics: "оценка по статьям",
    document_transport_machinery: "документ: перевозка + ЭММ",
    itemized_opr_ohr: "Постатейный расчёт (площадка + офис)",
    document_overhead: "НР по смете 1:1",
    document_norm: "норма НР документа × рыночный ФОТ",
    document_rest_pool: "документный остаток — НР в цене",
    calculated: "постатейный расчёт",
    model: "постатейный расчёт",
    articles: "статьи НР сметы",
    total: "итог НР сметы",
    norm_fot: "норма НР документа × рыночный ФОТ",
    absent: "нет данных"
  };

  function num(value) {
    if (typeof value === "number") return isFinite(value) ? value : 0;
    var parsed = parseFloat(String(value == null ? "" : value)
      .replace(/\s/g, "").replace(",", "."));
    return isNaN(parsed) ? 0 : parsed;
  }

  function r2(value) { return Math.round(num(value) * 100) / 100; }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* Денежный формат 1-в-1 с app.js `money()`: «1 234,56 ₽». */
  function money(value) {
    var v = r2(value);
    var parts = v.toFixed(2).split(".");
    var intPart = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    return intPart + "," + parts[1] + " ₽";
  }

  /* Рубли без копеек: «1 234 567 ₽» (узкая колонка мобильного экрана). */
  function rub(value) {
    var v = Math.round(num(value));
    var sign = v < 0 ? "−" : "";
    var text = String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    return sign + text + " ₽";
  }

  /* V198.2.5: русский формат чисел в текстах — десятичная точка → запятая
     («58.7 %» → «58,7 %», «568 864.29» → «568 864,29»). Сокращения с точкой
     после букв («чел.», «мес.», «компл.») не затрагиваются. */
  function ruNumbers(text) {
    return String(text == null ? "" : text).replace(/(\d)\.(\d)/g, "$1,$2");
  }

  /* V198.2.5: текст покрытия цен — тот же русский формат чисел плюс аккуратные
     разделители «·» вместо технических «: » и «, » (если их ещё нет). */
  function noteText(text) {
    var value = ruNumbers(text);
    if (value.indexOf(" · ") >= 0) return value;
    return value.replace(/:\s+/g, " · ").replace(/,\s+/g, " · ");
  }

  /* V198.2.5: тон вердикта для статус-плашки — good / warn / bad / none. */
  function verdictTone(verdict) {
    var v = String(verdict == null ? "" : verdict).toUpperCase();
    if (!v) return "none";
    if (v.indexOf("NO-GO") >= 0 || v.indexOf("NO GO") >= 0 || v.indexOf("NOGO") >= 0) {
      return "bad";
    }
    if (v.indexOf("ОСТОРОЖНО") >= 0 || v.indexOf("YELLOW") >= 0) return "warn";
    if (v.indexOf("GO") >= 0) return "good";
    return "none";
  }

  /* Компактный бейдж отклонения: «+762,1 тыс. ₽» / «−1,78 млн ₽» / «+12 400 ₽».
     Тысячи — один знак после запятой, «,0» отбрасывается («−542 тыс. ₽»);
     суммы меньше 100 000 ₽ показываются в целых рублях. */
  function shortRub(value) {
    var v = num(value);
    if (Math.abs(v) < 0.005) return "0 ₽";
    var sign = v > 0 ? "+" : "−";
    var abs = Math.abs(v);
    if (abs >= 1e6) {
      return sign + (Math.round(abs / 1e4) / 100).toFixed(2).replace(".", ",") + " млн ₽";
    }
    if (abs >= 1e5) {
      var thousands = (Math.round(abs / 100) / 10).toFixed(1).replace(".", ",");
      if (thousands.slice(-2) === ",0") thousands = thousands.slice(0, -2);
      return sign + thousands + " тыс. ₽";
    }
    return sign + String(Math.round(abs)).replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " ₽";
  }

  /* Первое ЧИСЛОВОЕ значение по списку ключей (0 — валидное значение). */
  function firstNum(sources, keys) {
    for (var i = 0; i < sources.length; i++) {
      var src = sources[i];
      if (!src || typeof src !== "object") continue;
      for (var k = 0; k < keys.length; k++) {
        var key = keys[k];
        if (src[key] === undefined || src[key] === null || src[key] === "") continue;
        var value = num(src[key]);
        if (isFinite(value)) return value;
      }
    }
    return null;
  }

  function layerSource(code, fallback) {
    var key = String(code || "").trim();
    if (!key) return fallback || "";
    return LAYER_SOURCES[key] || fallback || "";
  }

  /* ── Нормализация паспорта сметы в единый вход сравнительной таблицы ───── */
  function buildInput(summary, job) {
    var s = (summary && typeof summary === "object") ? summary : {};
    var j = (job && typeof job === "object") ? job : {};
    var layers = (s.contour_b_cost_layers && typeof s.contour_b_cost_layers === "object")
      ? s.contour_b_cost_layers : {};

    /* Контур А — документ заказчика. */
    var docMaterials = firstNum([s], ["materials", "doc_materials",
      "doc_materials_and_equipment"]) || 0;
    var docEquipment = firstNum([s], ["doc_equipment_cost", "equipment_cost",
      "equipment"]) || 0;
    var docOzp = firstNum([s], ["labor_workers", "doc_labor_workers", "ozp"]) || 0;
    var docZpm = firstNum([s], ["labor_machinists", "doc_labor_machinists", "zpm"]) || 0;
    var docFotLine = firstNum([s], ["fot", "doc_fot", "fot_cost"]) || 0;
    var docMachinery = firstNum([s], ["machinery", "machinery_cost", "doc_machinery"]) || 0;
    var docTransport = firstNum([s], ["doc_transport_cost", "transport_cost",
      "transport"]) || 0;
    var docOverhead = firstNum([s], ["doc_overhead", "overhead", "overhead_cost"]) || 0;
    var docProfit = firstNum([s], ["doc_profit", "profit", "profit_cost",
      "sp_cost"]) || 0;
    var docVat = firstNum([s], ["doc_vat_amount", "vat_amount", "vat",
      "vat_cost"]) || 0;
    var docVatRate = firstNum([s], ["vat_rate", "vat_rate_doc", "vat_percent"]) || 0;

    /* ФОТ = ОЗП + ЗПМ (ЭММ в паспорте — БЕЗ ЗПМ, поэтому двойного счёта нет).
       Старые паспорта без ЗПМ/ОЗП — фолбэк на строку «ВСЕГО ФОТ» документа. */
    var fotSum = r2(docOzp + docZpm);
    var docFot = fotSum > 0 ? fotSum : r2(docFotLine);
    var docFotLineDiff = (docFotLine > 0 && fotSum > 0
      && Math.abs(r2(docFotLine - fotSum)) > 0.01) ? r2(docFotLine) : 0;

    var rowsSum = r2(docMaterials + docEquipment + docFot + docMachinery + docTransport);
    var declaredDirect = firstNum([s], ["doc_direct_total", "doc_direct_base"]) || 0;
    var otherDirect = firstNum([s], ["doc_other_direct"]) || 0;
    var docDirect = 0;
    if (declaredDirect > 0) {
      /* Прочие прямые = остаток между итогом документа и суммой строк: тождество
         Прямые == Материалы + Оборудование + ФОТ + Техника + Прочие — до копейки. */
      otherDirect = r2(declaredDirect - rowsSum);
      docDirect = r2(declaredDirect);
    } else {
      docDirect = r2(rowsSum + otherDirect);
    }
    if (Math.abs(otherDirect) <= 0.01) otherDirect = 0;

    var docTotalWithVat = firstNum([s, j], ["doc_total_with_vat", "contract_price",
      "contract_total", "total_contract_price"]) || 0;
    var docTotalNoVat = firstNum([s], ["doc_total_no_vat", "subtotal_no_vat"]) || 0;
    if (docTotalNoVat <= 0 && docTotalWithVat > 0 && docVat > 0) {
      docTotalNoVat = r2(docTotalWithVat - docVat);
    }
    if (docTotalNoVat <= 0) docTotalNoVat = r2(docDirect + docOverhead + docProfit);
    if (docTotalWithVat <= 0) docTotalWithVat = r2(docTotalNoVat + docVat);
    var hasVat = docVat > 0.005 || s.has_vat === true;

    /* Контур Б — рыночная модель (слои паспорта). */
    var mktMaterials = firstNum([layers, s], ["materials", "market_materials_cost",
      "market_materials_sum"]) || 0;
    var mktEquipment = firstNum([layers, s], ["equipment", "market_equipment_cost"]) || 0;
    var mktWorks = firstNum([layers, s], ["works", "market_labor_cost"]) || 0;
    var mktLogistics = firstNum([layers, s], ["logistics", "market_logistics_cost",
      "market_machinery_cost"]) || 0;
    var mktOverhead = firstNum([layers, s], ["overhead", "market_overhead_cost",
      "market_overhead_calc"]) || 0;
    var mktDirectDeclared = firstNum([layers, s], ["direct", "market_direct_costs"]) || 0;
    var mktCostDeclared = firstNum([layers, s], ["cost", "market_cost", "market_total",
      "market_cost_no_vat"]) || 0;
    var mktDirect = r2(mktMaterials + mktEquipment + mktWorks + mktLogistics);
    if (mktDirect <= 0 && mktDirectDeclared > 0) mktDirect = r2(mktDirectDeclared);
    var mktTotal = r2(mktDirect + mktOverhead);
    if (mktTotal <= 0 && mktCostDeclared > 0) mktTotal = r2(mktCostDeclared);

    var priceSearch = (s.price_search && typeof s.price_search === "object")
      ? s.price_search : {};
    var coverage = (s.price_coverage && typeof s.price_coverage === "object")
      ? s.price_coverage : {};
    var verdict = String(s.verdict || "").trim();
    var coverageNote = noteText(String(s.price_coverage_note || "").trim());
    if (!coverageNote && num(coverage.rows_total) > 0) {
      coverageNote = "покрытие цен " + num(coverage.rows_priced) + " из " +
        num(coverage.rows_total) + " строк";
    }

    return {
      doc: {
        materials: r2(docMaterials), equipment: r2(docEquipment),
        ozp: r2(docOzp), zpm: r2(docZpm), fot: docFot, fotLine: r2(docFotLine),
        fotLineDiff: docFotLineDiff,
        machinery: r2(docMachinery), transport: r2(docTransport),
        otherDirect: r2(otherDirect), direct: docDirect,
        overhead: r2(docOverhead), profit: r2(docProfit),
        totalNoVat: r2(docTotalNoVat), vat: r2(docVat),
        totalWithVat: r2(docTotalWithVat), vatRate: r2(docVatRate), hasVat: hasVat
      },
      mkt: {
        materials: r2(mktMaterials), equipment: r2(mktEquipment),
        works: r2(mktWorks), logistics: r2(mktLogistics),
        direct: mktDirect, overhead: r2(mktOverhead), total: mktTotal,
        adjustment: 0,
        logisticsSource: String(layers.logistics_source
          || s.market_logistics_source || ""),
        overheadSource: String(layers.overhead_source
          || s.market_overhead_source || "")
      },
      prices: {
        found: num(priceSearch.found), book: num(priceSearch.book_hits),
        deficit: num(priceSearch.deficit_rows) || num(coverage.rows_deficit),
        rows: num(coverage.rows_total), priced: num(coverage.rows_priced)
      },
      verdict: verdict, coverageNote: coverageNote
    };
  }


  /* ── Строки сравнительной таблицы (единый порядок Web = Android) ────────── */
  function toneOf(deviation, marginRow) {
    var dev = num(deviation);
    if (Math.abs(dev) < 0.005) return "zero";
    /* Строки затрат: рынок дороже сметы (Б > А) → перерасход (красный).
       «Итого без НДС»: отклонение = маржа (А − Б), > 0 → прибыль (зелёный). */
    var bad = marginRow ? dev < 0 : dev > 0;
    return bad ? "over" : "save";
  }

  function pctText(value) {
    var v = r2(value);
    if (Math.abs(v) < 0.05) return "0%";
    var sign = v > 0 ? "+" : "−";
    return sign + Math.abs(v).toFixed(1).replace(".", ",") + "%";
  }

  function mkRow(key, title, subtitle, a, b, opts) {
    opts = opts || {};
    var hasA = a !== null && a !== undefined;
    var hasB = b !== null && b !== undefined;
    var aVal = hasA ? r2(a) : null;
    var bVal = hasB ? r2(b) : null;
    var marginRow = !!opts.marginRow;
    var dev = null;
    var devPct = null;
    if (hasA && hasB) {
      dev = marginRow ? r2(aVal - bVal) : r2(bVal - aVal);
      devPct = Math.abs(aVal) > 0.004 ? r2(dev / Math.abs(aVal) * 100) : null;
    }
    return {
      key: key, title: title, subtitle: subtitle || "",
      a: aVal, b: bVal, deviation: dev, deviationPercent: devPct,
      marginRow: marginRow,
      tone: dev === null ? "none" : toneOf(dev, marginRow),
      comment: ruNumbers(opts.comment || ""),
      emphasis: opts.emphasis || "normal",
      muted: !!opts.muted
    };
  }

  function materialsComment(input) {
    var p = (input && input.prices) || {};
    if (p.found || p.book || p.deficit) {
      return "поиск " + Math.round(num(p.found)) + " · книга " +
        Math.round(num(p.book)) + " · дефицит " + Math.round(num(p.deficit));
    }
    return "рыночная закупка ↔ документ";
  }

  function worksComment(input) {
    var A = (input && input.doc) || {};
    if (num(A.zpm) > 0) {
      return "Смета: ОЗП " + money(A.ozp) + " + ЗПМ " + money(A.zpm);
    }
    return "Оплата труда рабочих";
  }

  function machineryComment(input) {
    var A = (input && input.doc) || {};
    var B = (input && input.mkt) || {};
    var text = "Смета: ЭММ " + money(A.machinery) + " + перевозка " +
      money(A.transport);
    var source = layerSource(B.logisticsSource, "");
    return source ? text + " · " + source : text;
  }

  function overheadComment(input) {
    var B = (input && input.mkt) || {};
    return layerSource(B.overheadSource, "Постатейный расчёт (площадка + офис)");
  }

  function buildRows(input) {
    var A = (input && input.doc) || {};
    var B = (input && input.mkt) || {};
    var rows = [];

    /* 1. Материалы */
    rows.push(mkRow("materials", "Материалы", "по документу ↔ рынок",
      A.materials, B.materials, { comment: materialsComment(input) }));

    /* 2. Оборудование: числовой ноль — «0,00 ₽», НИКОГДА не «Нет данных». */
    var equipZero = Math.abs(num(A.equipment)) < 0.005
      && Math.abs(num(B.equipment)) < 0.005;
    rows.push(mkRow("equipment", "Оборудование", "маркеры 351 О",
      A.equipment, B.equipment, {
        comment: equipZero ? "Не выделено в смете" : "по документу ↔ рынок",
        muted: equipZero
      }));

    /* 3. Работы / ФОТ: ОЗП + ЗПМ (не дублируется с ЭММ). */
    rows.push(mkRow("works", "Работы / ФОТ", "ОЗП + ЗПМ",
      A.fot, B.works, { comment: worksComment(input) }));

    /* 4. Техника, логистика и перевозка: ЭММ (без ЗПМ) + перевозка. */
    rows.push(mkRow("machinery", "Техника, логистика и перевозка",
      "ЭММ (без ЗПМ) + перевозка",
      r2(num(A.machinery) + num(A.transport)), B.logistics,
      { comment: machineryComment(input) }));

    /* 4б. Прочие прямые — только когда остаток реально ненулевой (> 1 ₽). */
    if (Math.abs(num(A.otherDirect)) > 1) {
      rows.push(mkRow("otherDirect", "Прочие прямые (ТЗР/лимитированные)",
        "остаток прямых статей документа", A.otherDirect, null,
        { comment: "Из документа" }));
    }

    /* 5. Прямые затраты (итого) — жирная подитоговая строка. */
    rows.push(mkRow("direct", "Прямые затраты (итого)", "ПЗ + оборудование",
      A.direct, B.direct, { comment: "Сумма прямых слоёв",
        emphasis: "subtotal" }));

    /* 6. Накладные расходы */
    rows.push(mkRow("overhead", "Накладные расходы", "НР сметы ↔ ОПР + ОХР",
      A.overhead, B.overhead, { comment: overheadComment(input) }));

    /* 7. Сметная прибыль (СП) — только Контур А. */
    rows.push(mkRow("profit", "Сметная прибыль (СП)", "по смете",
      A.profit, null, { comment: "Входит в цену контракта" }));

    /* 8. Итого без НДС — ключевая акцентная строка: отклонение = маржа (А − Б). */
    rows.push(mkRow("totalNoVat", "Итого без НДС",
      "цена контракта без НДС ↔ себестоимость", A.totalNoVat, B.total,
      { marginRow: true, comment: "Маржа к контракту без НДС",
        emphasis: "accent" }));

    /* 9. НДС с реальной ставкой документа. */
    var vatRate = Math.round(num(A.vatRate));
    var vatTitle = vatRate > 0 ? ("НДС (" + vatRate + " %)") : "НДС";
    rows.push(mkRow("vat", vatTitle, "из документа", A.vat, null,
      { comment: A.hasVat ? "Из документа" : "Без НДС" }));

    /* 10. ВСЕГО по смете — жирная финальная строка. */
    rows.push(mkRow("totalWithVat", "ВСЕГО по смете",
      "цена контракта с заказчиком", A.totalWithVat, null,
      { comment: "Цена контракта с заказчиком", emphasis: "final" }));

    return rows;
  }


  /* ── Рендер карточки «Сравнение затрат: Смета ↔ Рынок» ─────────────────── */
  function toneClass(tone) {
    if (tone === "over") return "cmp-over";
    if (tone === "save") return "cmp-save";
    if (tone === "zero") return "cmp-zero";
    return "";
  }

  function rowHtml(row, e, m) {
    var trClass = "cmp-row cmp-row--" + row.emphasis +
      (row.muted ? " cmp-row--muted" : "");
    var tone = toneClass(row.tone);
    var aCell = row.a === null
      ? '<span class="cmp-dash">—</span>'
      : '<span class="cmp-money-full">' + e(m(row.a)) + "</span>" +
        '<span class="cmp-money-short">' + e(rub(row.a)) + "</span>";
    var badge = "";
    if (row.deviation !== null && row.tone !== "zero" && row.tone !== "none") {
      badge = '<span class="cmp-badge ' + tone + '">' +
        e(shortRub(row.deviation)) + "</span>";
    }
    var bCell = row.b === null
      ? '<span class="cmp-dash">—</span>'
      : '<span class="cmp-money-full">' + e(m(row.b)) + "</span>" +
        '<span class="cmp-money-short">' + e(rub(row.b)) + "</span>" + badge;
    var dCell = row.deviation === null
      ? '<span class="cmp-dash">—</span>'
      : '<span class="cmp-dev ' + tone + '">' + e(m(row.deviation)) + "</span>" +
        (row.deviationPercent === null || row.deviationPercent === undefined
          ? ""
          : '<div class="cmp-pct ' + tone + '">' +
            e(pctText(row.deviationPercent)) + "</div>");
    return '<tr class="' + trClass + '">' +
      '<td class="cmp-name"><div class="cmp-title">' + e(row.title) + "</div>" +
      (row.subtitle ? '<div class="cmp-sub">' + e(row.subtitle) + "</div>" : "") +
      "</td>" +
      '<td class="num cmp-a">' + aCell + "</td>" +
      '<td class="num cmp-b">' + bCell + "</td>" +
      '<td class="num cmp-d">' + dCell + "</td>" +
      '<td class="cmp-c small muted">' + e(row.comment) + "</td></tr>";
  }

  /* Вердикт и покрытие цен — статус-плашкой под таблицей (та же карточка).
     V198.2.5: цветной бейдж GO / ОСТОРОЖНО / NO-GO + аккуратный текст покрытия. */
  function verdictHtml(input, e) {
    var verdict = String((input && input.verdict) || "").trim();
    var note = String((input && input.coverageNote) || "").trim();
    if (!verdict && !note) return "";
    var tone = verdictTone(verdict);
    return '<div class="cmp-status cmp-status--' + tone + '">' +
      '<span class="cmp-status-badge">' + e(verdict || "нет данных") + "</span>" +
      '<span class="cmp-status-note">' +
      e(note || "покрытие цен не указано") + "</span></div>";
  }

  function render(job, summary, ctx) {
    var c = (ctx && typeof ctx === "object") ? ctx : {};
    var e = typeof c.esc === "function" ? c.esc : esc;
    var m = typeof c.money === "function" ? c.money : money;
    var input = buildInput(summary, job);
    var rows = buildRows(input);
    var body = rows.map(function (row) { return rowHtml(row, e, m); }).join("");
    return '<section class="card mt-16 cmp-card" id="np-cmp" data-cmp-root>' +
      '<div class="cmp-head">' +
      "<h3>Сравнение затрат: Смета (Контур А) ↔ Рынок (Контур Б)</h3>" +
      '<span class="small muted cmp-head-note">Все суммы в ₽</span></div>' +
      '<div class="cmp-wrap"><table class="data cmp-table" id="np-cmp-table">' +
      '<thead><tr><th class="cmp-name">Статья затрат</th>' +
      '<th class="num cmp-a">Контур А (смета)</th>' +
      '<th class="num cmp-b">Контур Б (рынок)</th>' +
      '<th class="num cmp-d">Отклонение</th>' +
      '<th class="cmp-c">Комментарий / источник</th></tr></thead>' +
      "<tbody>" + body + "</tbody></table></div>" +
      verdictHtml(input, e) +
      "</section>";
  }

  return {
    LAYER_SOURCES: LAYER_SOURCES,
    num: num, r2: r2, money: money, rub: rub, shortRub: shortRub,
    pctText: pctText, toneOf: toneOf,
    ruNumbers: ruNumbers, noteText: noteText, verdictTone: verdictTone,
    buildInput: buildInput, buildRows: buildRows, render: render
  };
});

