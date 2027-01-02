/* V198.2.0 (ТЗ Срез 3Б): ИИ-ПТО в модуле АОСР (Приказ № 344/пр).

   Отдельный модуль портала (`window.NP_AosrAi`), чтобы не раздувать app.js.
   Контекст (`ctx`) передаёт app.js: доступ к sb / state / модалкам / движку.

   Состав:
     1) «Собрать перечень АОСР (ИИ-ПТО)» — POST /api/aosr/generate-plan,
        предпросмотр технологической цепочки с чекбоксами и запись выбранных
        пунктов в public.aosr_acts статусом `plan` (фолбэк до наката SQL —
        префикс номера акта «ПЛАН-N»);
     2) «Заполнить черновик с ИИ-ПТО» — POST /api/aosr/ai-fill-draft, пункты
        1, 2, 3, 4, 6, 7 формы 344/пр без потери подписантов/реквизитов/дат;
     3) мягкая страховка КС-6а / КС-2 (0 токенов ИИ): детерминированный
        матчинг «закрывающих» работ по словарю технологических пар.
   Никаких коэффициентов и хардкода объектов — только данные объекта. */
(function () {
  "use strict";

  var MARK_CERT = "[указать № сертификата/паспорта]";
  var MARK_PROTO = "[указать № протокола/схемы]";
  var PLAN_PREFIX = "ПЛАН-";

  /// Базовые технологические пары «скрытая работа → закрывающая работа».
  /// Тот же словарь: python_engine/aosr_ai_pto.py (CLOSING_PAIRS) и
  /// lib/services/aosr_guard_service.dart — страховка КС-6а / КС-2.
  var CLOSING_PAIRS = [
    [["бетонирован", "заливк", "монолит", "укладка бетона"],
      ["армирован", "опалубк", "гидроизоляц", "арматурн"]],
    [["зашивк", "облицовк", "гкл", "гипсокартон", "штукатурк"],
      ["каркас", "скрытая электропроводк", "электропроводк", "утеплен",
        "пароизоляц", "разводка"]],
    [["стяжк", "наливной пол"],
      ["гидроизоляц", "теплый пол", "тёплый пол", "звукоизоляц", "утеплител"]],
    [["обратн", "засыпк"],
      ["прокладка сетей", "сетей", "гидроизоляц фундамент", "подушк",
        "трубопровод"]],
    [["кровельн", "кровл", "наплавлен"],
      ["пароизоляц", "утеплител", "обрешетк", "гидроизоляц"]],
    [["фасадн", "утеплен фасада", "сайдинг"],
      ["каркас", "кронштейн", "гидроизоляц", "утеплител"]]
  ];

  var STOP_WORDS = {
    "работ": 1, "работы": 1, "устройство": 1, "монтаж": 1, "демонтаж": 1,
    "по": 1, "на": 1, "в": 1, "и": 1, "из": 1, "для": 1, "с": 1, "от": 1,
    "до": 1, "скрытых": 1, "скрытые": 1
  };

  function norm(value) {
    return String(value == null ? "" : value).toLowerCase()
      .replace(/ё/g, "е")
      .replace(/[^a-zа-я0-9 ]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function text(value, fallback) {
    var s = String(value == null ? "" : value).trim();
    return s || (fallback === undefined ? "" : fallback);
  }

  /// Ключевые слова «закрывающих» работ для указанной работы смены/КС-2.
  function closingMatches(workName) {
    var key = norm(workName);
    if (!key) return [];
    var out = [];
    CLOSING_PAIRS.forEach(function (pair) {
      var triggers = pair[0];
      var closers = pair[1];
      var hit = triggers.some(function (t) { return key.indexOf(t) >= 0; });
      if (!hit) return;
      closers.forEach(function (closer) {
        if (out.indexOf(closer) < 0) out.push(closer);
      });
    });
    return out;
  }

  /// Совпадает ли работа с «закрывающей» работой акта АОСР (детерминированно).
  function workOverlaps(actClosing, workName) {
    var actKey = norm(actClosing);
    var target = norm(workName);
    if (!target) return false;
    if (actKey) {
      var words = actKey.split(" ").filter(function (w) {
        return w && !STOP_WORDS[w] && w.length >= 4;
      });
      for (var i = 0; i < words.length; i++) {
        var stem = words[i].slice(0, 6);
        if (stem && target.indexOf(stem) >= 0) return true;
      }
    }
    var closers = closingMatches(workName);
    for (var j = 0; j < closers.length; j++) {
      if (actKey && actKey.indexOf(closers[j]) >= 0) return true;
    }
    return false;
  }

  /// Признак записи «Плана АОСР» (до наката SQL — по префиксу номера акта).
  function isPlanAct(row) {
    if (!row) return false;
    var status = text(row.status).toLowerCase();
    if (status === "plan") return true;
    if (status && status !== "draft") return false;
    return /^\s*план/i.test(String(row.act_number || ""));
  }

  /// Неоформленный акт: «План» или черновик без подписи.
  function isUnclosedAct(row) {
    if (!row) return false;
    var status = text(row.status).toLowerCase();
    if (status === "signed" || status === "in_work") return false;
    if (status === "draft") return !text(row.signed_scan_url);
    return isPlanAct(row);
  }

  /// Закрывающая работа акта (из метаданных плана либо `next_work_allowed`).
  function closingOfWork(row) {
    var meta = (row || {}).ai_plan_meta;
    if (typeof meta === "string") {
      try { meta = JSON.parse(meta); } catch (e) { meta = {}; }
    }
    if (meta && typeof meta === "object") {
      var fromMeta = text(meta.closing_work);
      if (fromMeta) return fromMeta;
    }
    return text((row || {}).next_work_allowed);
  }

  /// Неоформленные акты АОСР, которые должны быть закрыты до текущей работы.
  function unclosedPlanActs(acts, workNames) {
    var out = [];
    var names = Array.isArray(workNames) ? workNames : [workNames];
    (acts || []).forEach(function (act) {
      if (!isUnclosedAct(act)) return;
      var closing = closingOfWork(act);
      if (!closing) return;
      var hit = names.some(function (name) { return workOverlaps(closing, name); });
      if (!hit) return;
      if (out.some(function (row) { return String(row.id) === String(act.id); })) return;
      out.push({
        id: act.id, act_number: text(act.act_number), work_name: text(act.work_name),
        closing_work: closing
      });
    });
    return out;
  }

  /// В тексте есть незаполненные маркеры `[указать № ...]`.
  function markersIn(value) {
    return String(value == null ? "" : value).indexOf("[указать №") >= 0;
  }

  /// Поля формы с незаполненными маркерами (мягкая подсказка инженеру).
  function markersSummary(fields) {
    var hits = [];
    Object.keys(fields || {}).forEach(function (key) {
      if (markersIn(fields[key])) hits.push(key);
    });
    return hits;
  }

  /// Акты АОСР объекта с полным набором колонок (включая status/ai_plan_meta).
  function loadActs(ctx, projectId, orgId) {
    return ctx.sb.from("aosr_acts").select("*")
      .eq("organization_id", orgId)
      .eq("project_id", projectId)
      .order("id", { ascending: true }).limit(500)
      .then(function (res) {
        if (res && res.error) {
          throw new Error("Акты АОСР не прочитаны: " +
            String(res.error.message || res.error));
        }
        return (res && res.data) || [];
      });
  }

  function todayIso() {
    return new Date().toISOString().slice(0, 10);
  }

  /// Запись выбранных пунктов «Плана» в `public.aosr_acts` (status = plan).
  /// До наката миграции 20261230_v198_2_0_aosr_ai_plan.sql колонок status /
  /// ai_plan_meta может не быть — тогда метка плана живёт в номере «ПЛАН-N»,
  /// а закрывающая работа — в `next_work_allowed`.
  async function savePlanItems(ctx, items) {
    var orgId = ctx.num(ctx.state.orgId);
    var projectId = ctx.num(ctx.state.activeProjectId);
    if (!orgId || !projectId) { ctx.toast("Выберите объект", 6000); return 0; }
    var next = ctx.num(await ctx.nextActNumber(orgId, projectId)) || 1;
    var created = 0;
    for (var i = 0; i < items.length; i++) {
      var item = items[i] || {};
      var workName = text(item.work_name);
      if (!workName) continue;
      var row = {
        organization_id: orgId,
        project_id: projectId,
        act_number: PLAN_PREFIX + String(next),
        act_date: todayIso(),
        work_name: workName,
        project_doc: (item.rd_refs || []).join("; "),
        materials_used: (item.materials || []).join("; "),
        schemes_and_tests: (item.required_docs || []).join("; "),
        sp_regulations: (item.normative_refs || []).join("; "),
        next_work_allowed: text(item.closing_work),
        status: "plan",
        ai_plan_meta: {
          closing_work: text(item.closing_work),
          rd_refs: item.rd_refs || [],
          materials: item.materials || [],
          required_docs: item.required_docs || [],
          normative_refs: item.normative_refs || [],
          source: "ai_pto_plan"
        }
      };
      var ins = await ctx.sb.from("aosr_acts").insert(row);
      if (ins && ins.error) {
        // Фолбэк: колонок status/ai_plan_meta ещё нет в облаке.
        var fallback = Object.assign({}, row);
        delete fallback.status;
        delete fallback.ai_plan_meta;
        var ins2 = await ctx.sb.from("aosr_acts").insert(fallback);
        if (ins2 && ins2.error) {
          throw new Error("Пункт плана «" + workName + "» не сохранён: " +
            String(ins2.error.message || ins2.error));
        }
      }
      created += 1;
      next += 1;
    }
    return created;
  }

  /// «Собрать перечень АОСР (ИИ-ПТО)»: запрос к движку + предпросмотр.
  async function openPlan(ctx, opts) {
    var projectId = ctx.num((opts || {}).projectId || ctx.state.activeProjectId);
    if (!projectId) { ctx.toast("Сначала выберите активный объект", 6000); return; }
    ctx.toast("ИИ-ПТО собирает перечень АОСР по объекту…", 6000);
    var data = null;
    try {
      data = await ctx.apiPost("/api/aosr/generate-plan", { project_id: projectId });
    } catch (e) {
      ctx.toast("План АОСР не сформирован: " + ((e && e.message) || e), 12000);
      return;
    }
    var items = Array.isArray(data && data.items) ? data.items : [];
    if (!items.length) { ctx.toast("ИИ-ПТО не вернул пунктов плана", 8000); return; }
    var warnings = Array.isArray(data.warnings) ? data.warnings : [];
    var rowsHtml = items.map(function (item, index) {
      var dup = item.already_exists === true;
      var checks = [];
      if ((item.rd_refs || []).length) checks.push("РД: " + item.rd_refs.join("; "));
      if ((item.materials || []).length) checks.push("Материалы: " + item.materials.join("; "));
      if ((item.required_docs || []).length) checks.push("Документы: " + item.required_docs.join("; "));
      if ((item.normative_refs || []).length) checks.push("Нормы: " + item.normative_refs.join("; "));
      return '<label class="calc-row mt-8" style="cursor:pointer;align-items:flex-start;">' +
        '<input type="checkbox" data-aosr-plan-pick="' + index + '"' +
        (dup ? "" : " checked") + " />" +
        '<div class="cr-main"><div class="cr-title">' + (index + 1) + ". " +
        ctx.esc(item.work_name || "") + (dup
          ? ' <span class="pill pill--warn">уже есть акт № ' +
            ctx.esc(item.existing_act_number || "—") + "</span>"
          : "") + "</div>" +
        '<div class="cr-sub">Закрывающая работа: ' +
        ctx.esc(item.closing_work || "не определена") + "</div>" +
        (checks.length
          ? '<div class="small muted">' + ctx.esc(checks.join(" · ")) + "</div>"
          : "") + "</div></label>";
    }).join("");
    ctx.openModal("План АОСР по объекту (ИИ-ПТО)",
      '<p class="small muted">Объект: <b>' + ctx.esc(data.project_name || "объект") +
      "</b> · источник: " + ctx.esc(data.source || "—") +
      " · пунктов: " + items.length + "</p>" +
      (warnings.length
        ? '<div class="warn-box mt-8">' + warnings.map(function (w) {
            return "• " + ctx.esc(w);
          }).join("<br>") + "</div>"
        : "") +
      '<p class="small mt-8">Дубли уже существующих актов сняты — отметьте нужные пункты ' +
      "и добавьте их в реестр как «План (черновик)».</p>" +
      '<div class="mt-8">' + rowsHtml + "</div>" +
      '<div class="flex mt-16"><button class="btn btn-navy" id="aosr-plan-save" type="button">' +
      "Добавить выбранные в реестр как План</button>" +
      '<button class="btn btn-outline" id="aosr-plan-cancel" type="button">Отмена</button></div>');
    var cancelBtn = ctx.$("#aosr-plan-cancel");
    if (cancelBtn) cancelBtn.addEventListener("click", function () { ctx.closeModal(true); });
    var saveBtn = ctx.$("#aosr-plan-save");
    if (!saveBtn) return;
    saveBtn.addEventListener("click", async function () {
      var picked = [];
      ctx.$all("[data-aosr-plan-pick]").forEach(function (box) {
        if (!box.checked) return;
        var idx = Number(box.getAttribute("data-aosr-plan-pick"));
        if (items[idx]) picked.push(items[idx]);
      });
      if (!picked.length) { ctx.toast("Отметьте хотя бы один пункт плана", 6000); return; }
      saveBtn.disabled = true;
      saveBtn.textContent = "Сохраняем…";
      try {
        var created = await savePlanItems(ctx, picked);
        ctx.closeModal(true);
        ctx.toast("В реестр добавлено пунктов «Плана АОСР»: " + created, 9000);
        if (typeof ctx.reload === "function") ctx.reload();
      } catch (e) {
        ctx.toast("План не сохранён: " + ((e && e.message) || e), 10000);
        saveBtn.disabled = false;
        saveBtn.textContent = "Добавить выбранные в реестр как План";
      }
    });
  }

  /// «Заполнить черновик с ИИ-ПТО»: пункты 1, 2, 3, 4, 6, 7 формы 344/пр.
  /// `opts.fields` — текущие значения формы, `opts.apply(fields, mode)` —
  /// применение к полям мастера (mode: 'empty' | 'all').
  async function openFill(ctx, opts) {
    opts = opts || {};
    var projectId = ctx.num(opts.projectId || ctx.state.activeProjectId);
    if (!projectId) { ctx.toast("Сначала выберите активный объект", 6000); return; }
    var fields = opts.fields || {};
    var targets = ["work_name", "project_doc", "materials_used",
      "schemes_and_tests", "sp_regulations", "next_work_allowed"];
    var prefilled = targets.filter(function (key) {
      return text(fields[key]).length > 0;
    });
    var mode = "all";
    if (prefilled.length) {
      var choice = await new Promise(function (resolve) {
        ctx.openModal("Заполнить черновик с ИИ-ПТО",
          '<p class="small">Часть инженерных пунктов уже заполнена (' +
          prefilled.length + " из " + targets.length + ").</p>" +
          '<div class="flex mt-16">' +
          '<button class="btn btn-navy" id="aosr-fill-empty" type="button">' +
          "Заполнить только пустые</button>" +
          '<button class="btn btn-outline" id="aosr-fill-all" type="button">' +
          "Обновить все инженерные пункты</button>" +
          '<button class="btn btn-outline" id="aosr-fill-cancel" type="button">Отмена</button></div>');
        var emptyBtn = ctx.$("#aosr-fill-empty");
        var allBtn = ctx.$("#aosr-fill-all");
        var cancelBtn = ctx.$("#aosr-fill-cancel");
        if (emptyBtn) emptyBtn.addEventListener("click", function () {
          ctx.closeModal(true); resolve("empty");
        });
        if (allBtn) allBtn.addEventListener("click", function () {
          ctx.closeModal(true); resolve("all");
        });
        if (cancelBtn) cancelBtn.addEventListener("click", function () {
          ctx.closeModal(true); resolve("");
        });
      });
      if (!choice) return;
      mode = choice;
    }
    ctx.toast("ИИ-ПТО заполняет черновик акта…", 6000);
    var data = null;
    try {
      data = await ctx.apiPost("/api/aosr/ai-fill-draft", {
        project_id: projectId,
        act_id: opts.actId || undefined,
        act: {
          work_name: text(fields.work_name),
          project_doc: text(fields.project_doc),
          materials_used: text(fields.materials_used),
          schemes_and_tests: text(fields.schemes_and_tests),
          sp_regulations: text(fields.sp_regulations),
          next_work_allowed: text(fields.next_work_allowed)
        },
        attachments: opts.attachments || []
      });
    } catch (e) {
      ctx.toast("Черновик не заполнен: " + ((e && e.message) || e), 12000);
      return;
    }
    var filled = (data && data.fields) || {};
    var applied = 0;
    targets.forEach(function (key) {
      var value = text(filled[key]);
      if (!value) return;
      if (mode === "empty" && text(fields[key])) return;
      fields[key] = value;
      applied += 1;
    });
    if (typeof opts.apply === "function") opts.apply(fields, mode);
    var warnings = Array.isArray(data && data.warnings) ? data.warnings : [];
    var left = markersSummary(fields);
    ctx.toast("ИИ-ПТО заполнил пунктов: " + applied +
      (left.length ? " · остались маркеры: " + left.length : "") +
      (warnings.length ? " · " + warnings.length + " замечан." : ""), 12000);
    if (warnings.length) {
      ctx.openModal("Заполнение черновика: замечания ИИ-ПТО",
        '<div class="warn-box">' + warnings.map(function (w) {
          return "• " + ctx.esc(w);
        }).join("<br>") + "</div>" +
        '<p class="small muted mt-8">Подписанты, реквизиты организации/СРО и даты не ' +
        "изменялись.</p>" +
        '<div class="flex mt-16"><button class="btn btn-navy" id="aosr-fill-ok" ' +
        'type="button">Понятно</button></div>');
      var okBtn = ctx.$("#aosr-fill-ok");
      if (okBtn) okBtn.addEventListener("click", function () { ctx.closeModal(true); });
    }
  }

  /// Мягкая страховка КС-6а / КС-2 (0 токенов ИИ, работу НЕ блокирует).
  /// Возвращает Promise<boolean>: true — продолжить, false — пользователь
  /// ушёл в АОСР (или отменил действие).
  async function confirmGuard(ctx, opts) {
    opts = opts || {};
    var orgId = ctx.num(opts.orgId || ctx.state.orgId);
    var projectId = ctx.num(opts.projectId || ctx.state.activeProjectId);
    var names = (opts.workNames || []).filter(function (n) { return text(n); });
    if (!orgId || !projectId || !names.length) return true;
    var acts = [];
    try {
      acts = await loadActs(ctx, projectId, orgId);
    } catch (e) {
      // Страховка не должна ломать сдачу смены/КС-2 из-за чтения актов.
      console.warn("[aosr guard]", e);
      return true;
    }
    var hits = unclosedPlanActs(acts, names);
    if (!hits.length) return true;
    var rowsHtml = hits.map(function (row) {
      return '<div class="calc-row mt-8"><div class="cr-main">' +
        '<div class="cr-title">Акт № ' + ctx.esc(row.act_number || row.id) + " · " +
        ctx.esc(row.work_name || "") + "</div>" +
        '<div class="cr-sub">Закрыть до работы: ' +
        ctx.esc(row.closing_work || "") + "</div></div></div>";
    }).join("");
    return await new Promise(function (resolve) {
      ctx.openModal("Неоформленные акты АОСР",
        '<p class="small">По объекту есть неоформленные акты «Плана АОСР», которые ' +
        "по технологии должны быть закрыты до текущих работ (" + hits.length + "):</p>" +
        rowsHtml +
        '<div class="warn-box mt-16">Это мягкое предупреждение — можно продолжить ' +
        "работу без актов, но комиссия может не принять объёмы.</div>" +
        '<div class="flex mt-16"><button class="btn btn-navy" id="aosr-guard-open" ' +
        'type="button">Открыть АОСР</button>' +
        '<button class="btn btn-outline" id="aosr-guard-skip" type="button">' +
        "Продолжить без АОСР</button></div>");
      var skipBtn = ctx.$("#aosr-guard-skip");
      if (skipBtn) skipBtn.addEventListener("click", function () {
        ctx.closeModal(true); resolve(true);
      });
      var openBtn = ctx.$("#aosr-guard-open");
      if (openBtn) openBtn.addEventListener("click", function () {
        ctx.closeModal(true);
        var target = hits[0];
        if (typeof ctx.openMaster === "function") {
          ctx.openMaster(String(target.id || ""));
        }
        resolve(false);
      });
    });
  }

  /// Быстрый фильтр реестра АОСР: «Все» / «План (черновик)» / «В работе» / «Подписан».
  function statusOf(row) {
    if (isPlanAct(row)) return "plan";
    var status = text((row || {}).status).toLowerCase();
    if (status === "signed") return "signed";
    if (status === "in_work") return "in_work";
    return text((row || {}).signed_scan_url) ? "signed" : "draft";
  }

  function matchesFilter(row, filter) {
    var value = text(filter || "all").toLowerCase();
    if (!value || value === "all") return true;
    var status = statusOf(row);
    if (value === "plan") return status === "plan";
    if (value === "in_work") return status === "in_work" || status === "draft";
    if (value === "signed") return status === "signed";
    return true;
  }

  function filterActs(rows, filter) {
    return (rows || []).filter(function (row) { return matchesFilter(row, filter); });
  }

  /// Компактный бейдж статуса акта для реестра.
  function statusBadge(ctx, row) {
    var status = statusOf(row);
    if (status === "plan") {
      return '<span class="aosr-badge aosr-badge-plan">План (черновик)</span>';
    }
    if (status === "signed") {
      return '<span class="aosr-badge aosr-badge-signed">Подписан</span>';
    }
    if (status === "in_work") {
      return '<span class="aosr-badge aosr-badge-work">В работе</span>';
    }
    return "";
  }

  window.NP_AosrAi = {
    MARK_CERT: MARK_CERT,
    MARK_PROTO: MARK_PROTO,
    PLAN_PREFIX: PLAN_PREFIX,
    norm: norm,
    closingMatches: closingMatches,
    workOverlaps: workOverlaps,
    isPlanAct: isPlanAct,
    isUnclosedAct: isUnclosedAct,
    closingOfWork: closingOfWork,
    unclosedPlanActs: unclosedPlanActs,
    markersIn: markersIn,
    markersSummary: markersSummary,
    statusOf: statusOf,
    matchesFilter: matchesFilter,
    filterActs: filterActs,
    statusBadge: statusBadge,
    loadActs: loadActs,
    savePlanItems: savePlanItems,
    openPlan: openPlan,
    openFill: openFill,
    confirmGuard: confirmGuard
  };





})();
