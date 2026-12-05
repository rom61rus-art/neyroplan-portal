/* V192.5: единственный канонический адрес портала — https://neyroplan.ru.
   Зеркало GitHub Pages отдаёт только редирект, чтобы пользователь не работал
   на устаревшей сборке (боевой бэкенд — self-hosted Hostkey, не Render). */
(function () {
  var host = String((window.location && window.location.hostname) || "").toLowerCase();
  var isLegacyPages = /(^|\.)github\.io$/.test(host);
  if (!isLegacyPages) return;
  window.location.replace(
    "https://neyroplan.ru" + window.location.pathname + window.location.search + window.location.hash
  );
})();

/* V192.0 (ТЗ §1.4): SPA портала neyroplan.ru — без сборки, чистый JS.
   Публичная главная · кабинет подрядчика после QR-входа · защищённый /admin (MFA). */
(function () {
  "use strict";

  var CFG = window.NEYROPLAN_CONFIG || {};
  var sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });

  // V194.8 (ТЗ §2): публичная ссылка на Android-сборку.
  // Файл лежит в бакете releases self-hosted Supabase; обновляется при релизе APK.
  var APK_DOWNLOAD_URL = "https://db.neyroplan.ru/storage/v1/object/public/releases/neyroplan-latest.apk";
  var APK_HINT_TEXT = "Android — установочный файл APK · iPhone — установка из Safari на экран «Домой»";

  var state = {
    profile: null,
    userId: null,
    userEmail: "",
    orgName: "",
    orgId: 0,
    isSuper: false,
    demoMode: "osno_22",
    qrTimer: null,
    qrUnsub: null,
    calcJobId: null,
    calcParams: {},
    calcJob: null,
    // V193.9: список расчётов (Master-Detail) и активная вкладка результата.
    calcJobs: [],
    calcTab: "volumes",
    // V193.10: объекты организации и активный объект (пилюля-переключатель).
    projects: [],
    // V194.5.5-C: причина, по которой список объектов пуст (ошибка запроса),
    // показывается прямо в блоке объектов — «тихого» нуля больше нет.
    projectsError: "",
    activeProjectId: 0,
    calcTomes: [],
    selectedTomes: {},
    calcProjects: [],
    // V194.5.5-B2: счётчики непрочитанных (чат/Биржа) и кэш смены КС-6а.
    chatUnread: 0,
    chatUnreadAt: 0,
    marketUnread: 0,
    marketUnreadAt: 0,
    shiftStages: [],
    shiftWorks: [],
    shiftStageId: "",
    // V192.6: админка открывается только после подтверждения (QR или пароль) на 30 минут.
    adminVerifiedUntil: 0,
    adminVerify: { token: "", timer: null, expiresAt: 0 },
    // V194.6.3 (доп.): сессия есть, но регистрация не завершена (пароль не задан).
    pendingReg: false,
    // V194.6.3b: user_metadata (ФИО руководителя для шапки до чтения профиля).
    userMeta: {},
    // V192.2 (ТЗ §1): наблюдение за веб-сессией для мгновенного отзыва с телефона.
    sessionWatch: { channel: null, timer: null, token: "", sessionId: "" },
    sessionTerminating: false,
  };

  // V192.6: окно подтверждённого доступа суперадминистра и ключ его следа.
  var ADMIN_VERIFY_WINDOW_MS = 30 * 60 * 1000;
  var ADMIN_VERIFY_KEY = "neuroplan.admin.verified_until";

  // Ключ локального следа веб-сессии (token + id строки web_qr_sessions).
  var WEB_SESSION_KEY = "neuroplan.web.session";
  var WEB_SESSION_POLL_MS = 20000;

  var TAX_MODES = {
    osno_22: { title: "ОСНО (НДС 22%)", vat: 22, revenue: 0, profitTaxed: false },
    usn_6: { title: "УСН 6% (доходы)", vat: 0, revenue: 6, profitTaxed: false },
    usn_15: { title: "УСН 15% (доходы минус расходы)", vat: 0, revenue: 15, profitTaxed: true },
    none: { title: "Без налога", vat: 0, revenue: 0, profitTaxed: false },
  };

  // ─────────────────────────── Хелперы ───────────────────────────
  /// Подпись роли пользователя: владелец платформы, руководитель, прораб и т.д.
  /// Владелец никогда не подписывается как «Гость».
  function roleTitleJs() {
    if (state.isSuper) return "Владелец платформы";
    var raw = String((state.profile && (state.profile.role || state.profile.title)) || "").trim();
    var map = {
      DIRECTOR: "Руководитель", OWNER: "Руководитель", MANAGER: "Менеджер",
      FOREMAN: "Прораб", BRIGADIER: "Бригадир", ESTIMATOR: "Сметчик",
      SUPPLY: "Снабжение", ACCOUNTANT: "Бухгалтер", ENGINEER: "Инженер ПТО",
      PTO: "Инженер ПТО", GUEST: "Гость", ADMIN: "Администратор",
    };
    var code = raw.toUpperCase();
    return map[code] || raw || "Сотрудник";
  }

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function num(value) {
    if (typeof value === "number") return value;
    var parsed = parseFloat(String(value == null ? "" : value).replace(/\s/g, "").replace(",", "."));
    return isNaN(parsed) ? 0 : parsed;
  }
  function round2(value) { return Math.round(num(value) * 100) / 100; }
  function money(value) {
    var v = round2(value);
    var parts = v.toFixed(2).split(".");
    var intPart = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    return intPart + "," + parts[1] + " ₽";
  }
  function qty(value) { return num(value).toFixed(2); }
  function pct(value) { return round2(value).toFixed(2) + "%"; }

  /// V194.5.5-C (ТЗ §1.2): маржа сметы в процентах.
  /// Формула ТЗ: ((Смета − Рынок) / Смета) × 100. Деление на ноль и пустые
  /// значения (null/undefined/«») дают 0.00% — исключения не бросаются,
  /// таблица «Сметы» больше не падает с `jobMarginPercent is not defined`.
  function jobMarginPercent(job) {
    if (!job) return 0;
    var contract = num(job.contract_total);
    var market = num(job.market_total);
    if (!(contract > 0)) return 0;
    return ((contract - market) / contract) * 100;
  }

  /// V195.0.2 (ТЗ §2.3): ЧЕСТНАЯ маржа сметы с учётом НДС/налогового режима.
  ///
  /// Раньше колонка «Маржа» в таблице списка считала (Смета − Рынок) / Смета
  /// по цене С НДС и показывала завышенные 35.00 % / 32.10 % (для Ватутина),
  /// тогда как модалка разбора по налоговому сценарию давала ~20,45 %.
  /// Теперь используется одна и та же функция `auditTaxScenarios()`.
  function jobMarginPercentHonest(job) {
    if (!job) return 0;
    var summary = (job.summary && typeof job.summary === "object") ? job.summary : null;
    if (!summary || !Object.keys(summary).length) return jobMarginPercent(job);
    try {
      var data = auditTaxScenarios(job, summary);
      var key = Object.prototype.hasOwnProperty.call(data.scenarios, data.active)
        ? data.active : "no_tax";
      var scenario = data.scenarios[key];
      if (!scenario) return jobMarginPercent(job);
      var value = num(scenario.margin_percent);
      return value;
    } catch (e) {
      return jobMarginPercent(job);
    }
  }

  /// Смета «ожидает ИИ-аудит» (простая загрузка без запуска анализа).
  function jobAwaitingAnalysis(job) {
    if (!job) return false;
    var status = String(job.status || "");
    if (status === "uploaded") return true;
    if (status !== "queued") return false;
    var summary = (job.summary && typeof job.summary === "object") ? job.summary : {};
    return summary.analysis_requested === false;
  }

  function toast(message, ms) {
    var node = $("#toast");
    node.textContent = message;
    node.classList.remove("hidden");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { node.classList.add("hidden"); }, ms || 3200);
  }

  /// V194.6.2 (ТЗ §1–§4): модалка получает размерный класс
  /// (`doc` 920px, `wide` 1100px, `tariffs` 1240px). Базовый вызов без размера
  /// сохраняет прежнюю ширину 560px.
  function openModal(title, html, size) {
    var modal = $("#modal");
    if (modal) {
      // V194.8.6: сбрасываем inline-стили предыдущего окна (полноэкранный
      // просмотрщик чертежей задаёт их защитно, чтобы не зависеть от кэша CSS).
      modal.style.cssText = "";
      modal.className = "modal" + (size ? " modal--" + size : "");
      if (size === "doc") modal.setAttribute("data-print-root", "1");
      else modal.removeAttribute("data-print-root");
    }
    var bodyNode = $("#modal-body");
    if (bodyNode) bodyNode.style.cssText = "";
    $("#modal-title").textContent = title;
    $("#modal-body").innerHTML = html;
    $("#modal-backdrop").classList.remove("hidden");
  }
  /// V195.6.2 (ТЗ §4): Edge Function возвращает причину в теле ответа, но
  /// supabase-js отдаёт только «non-2xx». Достаём `message/error/detail` из
  /// `error.context`, чтобы инженер видел реальную причину (HTTP/ключ/квота).
  async function edgeFunctionErrorText(res, fallback) {
    var err = res && res.error;
    try {
      if (err && err.context && typeof err.context.json === "function") {
        var data = await err.context.json();
        var text = String((data && (data.message || data.error || data.detail)) || "").trim();
        if (text) return text;
      }
      if (err && err.context && typeof err.context.text === "function") {
        var raw = String(await err.context.text() || "").trim();
        if (raw) return raw.slice(0, 400);
      }
    } catch (e) { /* тело ответа недоступно */ }
    return String((err && err.message) || fallback || "ИИ недоступен");
  }


  /// выход из аккаунта) — пока регистрация не завершена, окно закрыть нельзя.
  function closeModal(force) {
    // Строгая проверка: обработчики клика передают объект события, он не «force».
    if (force !== true && state.reg && state.reg.locked) {
      toast("Сначала задайте пароль — регистрация не завершена", 7000);
      return;
    }
    $("#modal-backdrop").classList.add("hidden");
    $("#modal-body").innerHTML = "";
    // V195.5 (ТЗ §3.1): освобождаем blob-ссылку просмотрщика чертежа до сброса.
    if (typeof releaseDrawingBlob === "function") {
      try { releaseDrawingBlob(); } catch (e) { /* просмотрщик уже закрыт */ }
    }
    // V195.5 (ТЗ §2.3): blob-ссылка предпросмотра договора тоже освобождается.
    if (typeof contractPreviewRevoke === "function") {
      try { contractPreviewRevoke(); } catch (e) { /* предпросмотр уже закрыт */ }
    }

    // V194.8.4: закрытая модалка не держит ссылку на просмотрщик чертежа.
    state.drawingView = null;

    // V194.6.3: обратный отсчёт повторной отправки кода не живёт после закрытия окна.
    if (state.reg && state.reg.otpTimer) {
      clearInterval(state.reg.otpTimer);
      state.reg.otpTimer = null;
    }
    if (state.qrTimer) { clearInterval(state.qrTimer); state.qrTimer = null; }
    if (state.qrUnsub) { try { state.qrUnsub.unsubscribe(); } catch (e) {} state.qrUnsub = null; }
    // V192.6: опрос админского QR-челленджа не должен жить после закрытия окна.
    if (state.adminVerify && state.adminVerify.timer) {
      clearInterval(state.adminVerify.timer);
      state.adminVerify.timer = null;
    }
  }

  function pill(text, kind) {
    return '<span class="pill pill-' + (kind || "navy") + '">' + esc(text) + "</span>";
  }

  async function invokeQr(body) {
    try {
      var res = await sb.functions.invoke(CFG.qrFunction || "qr-auth", { body: body });
      return res.data || { ok: false, error: "empty_response" };
    } catch (e) {
      return { ok: false, error: (e && e.message) || "edge_unavailable" };
    }
  }

  async function loadProfile() {
    var session = (await sb.auth.getSession()).data.session;
    if (!session) {
      state.userId = null;
      state.userEmail = "";
      state.profile = null;
      state.isSuper = false;
      state.orgName = "";
      state.pendingReg = false;
      state.userMeta = {};
      state.legalV2 = null;
      return null;
    }
    state.userId = session.user.id;
    state.userEmail = String((session.user && session.user.email) || "");
    // V194.6.3 (доп.): незавершённая регистрация по флагам user_metadata.
    // Пока пароль не задан, заглушку «Компания …» в шапке не показываем.
    var sessionMeta = (session.user && session.user.user_metadata) || {};
    state.userMeta = sessionMeta;
    state.pendingReg = isPendingRegistrationMeta(sessionMeta);
    var res = await sb.from("profiles")
      .select("id, full_name, role, organization_id, is_superadmin, email, account_type")
      .eq("id", session.user.id).maybeSingle();
    // V194.5.5-C2: сбой чтения профиля больше не маскируется «Демо-режимом» молча.
    if (res.error) console.warn("[profiles] профиль не прочитан:", res.error.message);
    state.profile = res.data || null;
    state.orgId = num(res.data && res.data.organization_id);
    // V192.6: владелец платформы — строго по profiles (is_superadmin или role=superadmin).
    var roleCode = String((res.data && res.data.role) || "").trim().toLowerCase();
    state.isSuper = !!(
      (res.data && (res.data.is_superadmin === true || res.data.is_superadmin === 1)) ||
      roleCode === "superadmin" || roleCode === "суперадмин"
    );
    if (res.data && res.data.email) state.userEmail = String(res.data.email);
    state.orgName = state.pendingReg ? "" : await loadOrganizationName(state.orgId);
    // V194.5.5-B2: в public.profiles есть только last_seen_at — колонка
    // last_login_at отсутствует, из-за неё PATCH возвращал 400 на каждой
    // загрузке сессии. Пишем один last_seen_at и не чаще раза в 10 минут.
    try {
      var seenKey = "np_last_seen_ping";
      var lastPing = 0;
      try { lastPing = Number(localStorage.getItem(seenKey) || 0) || 0; } catch (e) {}
      if (Date.now() - lastPing > 10 * 60 * 1000) {
        var stamp = new Date().toISOString();
        var touch = await sb.from("profiles")
          .update({ last_seen_at: stamp })
          .eq("id", session.user.id);
        if (touch.error) {
          console.warn("[profiles] last_seen_at не обновлён:", touch.error.message);
        } else {
          try { localStorage.setItem(seenKey, String(Date.now())); } catch (e) {}
        }
      }
    } catch (e) { /* не критично для входа */ }
    return state.profile;
  }

  /// V192.6: название компании для шапки портала (кэшируется в state.orgName).
  async function loadOrganizationName(orgId) {
    if (!orgId) return "";
    try {
      var res = await sb.from("organizations").select("id, name").eq("id", orgId).maybeSingle();
      return String((res.data && res.data.name) || "").trim();
    } catch (e) {
      return "";
    }
  }

  /// V193.1: единый нормализатор ролей (русский/английский, без учёта регистра).
  /// V193.2: нераспознанная роль и приглашённый сотрудник — «Гость» (GUEST),
  /// но НИКОГДА DIRECTOR. Директор назначается только при создании организации.
  function normalizeRoleCode(raw) {
    var text = String(raw || "").trim().toLowerCase()
      .replace(/ё/g, "е").replace(/_/g, " ").replace(/\s+/g, " ");
    if (!text) return "GUEST";
    if (text === "superadmin" || text === "суперадмин") return "SUPERADMIN";
    if (text === "director" || text === "директор" || text === "руководитель" ||
      text === "генеральный директор" || text === "owner") return "DIRECTOR";
    if (text === "estimator" || text === "сметчик") return "ESTIMATOR";
    if (text === "supply" || text === "снабженец") return "SUPPLY";
    if (text === "accountant" || text === "бухгалтер" || text === "главбух") return "ACCOUNTANT";
    if (text === "brigadier" || text === "бригадир") return "BRIGADIER";
    if (text === "guest" || text === "гость" || text === "гость (ограниченный доступ)") return "GUEST";
    if (text === "foreman" || text === "прораб" || text === "сотрудник" ||
      text === "user" || text === "employee") return "FOREMAN";
    if (text.indexOf("суперадмин") >= 0 || text.indexOf("superadmin") >= 0) return "SUPERADMIN";
    if (text.indexOf("директор") >= 0 || text.indexOf("director") >= 0 ||
      text.indexOf("руководител") >= 0 || text.indexOf("генеральн") >= 0 ||
      text.indexOf("owner") >= 0) return "DIRECTOR";
    if (text.indexOf("сметчик") >= 0 || text.indexOf("estimator") >= 0) return "ESTIMATOR";
    if (text.indexOf("снабжен") >= 0 || text.indexOf("supply") >= 0) return "SUPPLY";
    if (text.indexOf("бухгалтер") >= 0 || text.indexOf("accountant") >= 0 ||
      text.indexOf("главбух") >= 0) return "ACCOUNTANT";
    if (text.indexOf("бригадир") >= 0 || text.indexOf("brigadier") >= 0) return "BRIGADIER";
    if (text.indexOf("гость") >= 0 || text.indexOf("guest") >= 0) return "GUEST";
    return "GUEST";
  }

  /// Человекочитаемая должность из profiles.role / project_users.role.
  function roleTitle(role) {
    if (!String(role || "").trim()) return "";
    var code = normalizeRoleCode(role);
    if (code === "SUPERADMIN") return "Владелец платформы";
    if (code === "DIRECTOR") return "Директор";
    if (code === "ESTIMATOR") return "Сметчик";
    if (code === "SUPPLY") return "Снабженец";
    if (code === "ACCOUNTANT") return "Бухгалтер";
    if (code === "BRIGADIER") return "Бригадир";
    if (code === "GUEST") return "Гость";
    return "Сотрудник / Прораб";
  }

  // ═════════ V194.5.5-B2: бейдж непрочитанных «Штаба · Чат» ═════════
  var CHAT_READ_KEY = "np_chat_read_at";

  function chatReadAt() {
    try { return String(localStorage.getItem(CHAT_READ_KEY) || ""); } catch (e) { return ""; }
  }

  function markChatRead() {
    try { localStorage.setItem(CHAT_READ_KEY, new Date().toISOString()); } catch (e) {}
    updateChatBadge(0);
  }

  function updateChatBadge(count) {
    state.chatUnread = Math.max(0, num(count));
    var node = $("#nav-chat-count");
    if (!node) return;
    if (state.chatUnread > 0) {
      node.textContent = state.chatUnread > 99 ? "99+" : String(state.chatUnread);
      node.classList.remove("hidden");
    } else {
      node.textContent = "0";
      node.classList.add("hidden");
    }
  }

  /// Счётчик непрочитанных по организации (не чаще 15 секунд, без падений).
  async function refreshChatUnread() {
    if (!state.userId || !state.orgId) { updateChatBadge(0); return 0; }
    if (Date.now() - num(state.chatUnreadAt) < 15000) return state.chatUnread;
    state.chatUnreadAt = Date.now();
    try {
      var since = chatReadAt();
      var query = sb.from("chat_messages")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", state.orgId);
      if (since) query = query.gt("timestamp", since);
      var res = await query;
      if (res && !res.error) updateChatBadge(num(res.count));
    } catch (e) { /* бейдж не должен ломать портал */ }
    return state.chatUnread;
  }

  function renderSessionBadge() {
    var badge = $("#session-badge");
    var nameNode = $("#session-name");
    var metaNode = $("#session-meta");
    var login = $("#btn-login");
    var logout = $("#btn-logout");
    var adminLink = $("#nav-admin");
    if (state.userId) {
      // V194.5.5-B2: любой сбой бейджа не должен ломать инициализацию и роутер.
      try {
        if (typeof refreshChatUnread === "function") refreshChatUnread();
        if (typeof refreshMarketplaceUnread === "function") refreshMarketplaceUnread();
      } catch (badgeError) {
        console.warn("[badges]", badgeError);
      }
      // V194.6.3b: в шапке — ФИО, а не e-mail. Приоритет:
      // профиль → user_metadata → e-mail → «Подрядчик».
      var meta = state.userMeta || {};
      var profile = state.profile || {};
      var fullName = String(
        profile.full_name || profile.director_name ||
        meta.full_name || meta.director_name ||
        state.userEmail || "Подрядчик"
      ).trim() || "Подрядчик";
      var roleLabel = roleTitle(state.profile && state.profile.role);
      var orgLabel = state.pendingReg
        ? "Регистрация не завершена"
        : (state.orgName || (state.isSuper ? "Владелец платформы" : "Организация"));
      if (nameNode) nameNode.textContent = fullName;
      if (metaNode) metaNode.textContent = [orgLabel, roleLabel].filter(Boolean).join(" · ");
      // Почта — только во всплывающей подсказке, текстом её не дублируем.
      if (badge) {
        if (state.userEmail) badge.setAttribute("title", state.userEmail);
        else badge.removeAttribute("title");
        badge.classList.remove("hidden");
      }
      if (login) login.classList.add("hidden");
      if (logout) logout.classList.remove("hidden");
    } else {
      if (badge) {
        badge.classList.add("hidden");
        badge.removeAttribute("title");
      }
      if (login) login.classList.remove("hidden");
      if (logout) logout.classList.add("hidden");
      if (nameNode) nameNode.textContent = "";
      if (metaNode) metaNode.textContent = "";
    }
    var registerBtn = $("#btn-register");
    if (registerBtn) {
      if (state.userId) registerBtn.classList.add("hidden");
      else registerBtn.classList.remove("hidden");
    }
    var projectLink = $("#nav-project");
    if (projectLink) {
      if (canUseProjectCalc()) projectLink.classList.remove("hidden");
      else projectLink.classList.add("hidden");
    }
    // V192.6: вкладка «Админ» видна ТОЛЬКО владельцу платформы.
    if (adminLink) {
      var showAdmin = !!state.userId && state.isSuper;
      adminLink.classList.toggle("is-visible", showAdmin);
      if (showAdmin) adminLink.removeAttribute("hidden");
      else adminLink.setAttribute("hidden", "hidden");
    }
  }

  // ─────────────────── Коммерческий калькулятор (единый с воркером) ───────────────────
  function computeCommercial(costModel, params, areaM2) {
    var p = Object.assign({
      materials_percent: 0, tooling_percent: 0, travel_rub: 0,
      travel_people: 0, travel_days: 0, travel_per_person_day: 0,
      overhead_percent: 0, profit_percent: 0, tax_mode: "none",
    }, params || {});
    var mode = TAX_MODES[p.tax_mode] || TAX_MODES.none;
    var totals = (costModel && costModel.totals) || {};
    var costTotal = num(totals.total_cost);
    var materials = num(totals.materials);
    var materialsMarkup = round2(materials * num(p.materials_percent) / 100);
    var tooling = round2(costTotal * num(p.tooling_percent) / 100);
    var travel = num(p.travel_rub);
    if (travel <= 0) {
      travel = round2(num(p.travel_people) * num(p.travel_days) * num(p.travel_per_person_day));
    }
    var subtotal = round2(costTotal + materialsMarkup + tooling + travel);
    var overhead = round2(subtotal * num(p.overhead_percent) / 100);
    var prime = round2(subtotal + overhead);
    var profit = round2(prime * num(p.profit_percent) / 100);
    var base = round2(prime + profit);
    var vat = round2(base * mode.vat / 100);
    var taxable = base - prime;
    var revenueTax = mode.profitTaxed
      ? round2(Math.max(0, taxable) * mode.revenue / 100)
      : round2(base * mode.revenue / 100);
    var total = round2(base + vat);
    var area = num(areaM2);
    return {
      params: p, taxTitle: mode.title, vatPercent: mode.vat,
      costTotal: costTotal, materialsMarkup: materialsMarkup, tooling: tooling,
      travel: travel, subtotal: subtotal, overhead: overhead, prime: prime,
      profit: profit, base: base, vat: vat, revenueTax: revenueTax, total: total,
      area: area, pricePerM2: area > 0 ? round2(total / area) : 0,
      costPerM2: area > 0 ? round2(costTotal / area) : 0,
    };
  }

  // Демонстрационные примеры разбора для главной страницы (переключение налогов).
  var DEMO = {
    title: "ЖК «Северный», корпус 3 · 9 этажей · 6 400 м²",
    cost: 61_450_000,
    materials: 34_200_000,
    works: 19_800_000,
    machinery: 4_950_000,
    services: 2_500_000,
  };

  function renderDemo(container) {
    var result = computeCommercial(
      { totals: { total_cost: DEMO.cost, materials: DEMO.materials, works: DEMO.works, machinery: DEMO.machinery, services: DEMO.services } },
      { materials_percent: 7, tooling_percent: 2.5, travel_rub: 250000, overhead_percent: 12, profit_percent: 10, tax_mode: state.demoMode },
      DEMO.cost > 0 ? 6400 : 0
    );
    container.innerHTML =
      '<div class="flex-between"><h3 style="margin:0;font-size:15px;">' + esc(DEMO.title) + "</h3>" +
      pill(result.taxTitle, "navy") + "</div>" +
      '<div class="tax-switch mt-8">' +
      Object.keys(TAX_MODES).map(function (key) {
        return '<button data-tax="' + key + '" class="' + (state.demoMode === key ? "active" : "") + '">' +
          esc(TAX_MODES[key].title) + "</button>";
      }).join("") + "</div>" +
      '<div class="grid grid-4">' +
      kpi("Себестоимость без НДС", money(result.costTotal), "материалы/работы/техника") +
      kpi("Полная себестоимость", money(result.prime), "с накладными расходами") +
      kpi("НДС / налог по режиму", money(result.vat || result.revenueTax), result.taxTitle) +
      kpi("Предложение заказчику", money(result.total), pct(result.pricePerM2 ? 100 : 0).replace("100.00%", "") + qty(result.pricePerM2) + " ₽ / 1 м²") +
      "</div>" +
      '<div class="table-wrap mt-16"><table class="data"><thead><tr><th>Показатель</th><th class="num">Сумма</th></tr></thead><tbody>' +
      demoRow("Прямые затраты (материалы + работы + техника + общеплощадочные)", result.costTotal) +
      demoRow("Расходные материалы, наценка 7%", result.materialsMarkup) +
      demoRow("Инструмент и логистика, 2,5%", result.tooling) +
      demoRow("Командировочные", result.travel) +
      demoRow("Накладные расходы, 12%", result.overhead) +
      demoRow("Полная себестоимость", result.prime) +
      demoRow("Плановая прибыль ГП, 10%", result.profit) +
      demoRow("База без НДС", result.base) +
      demoRow("НДС (" + result.vatPercent + "%)", result.vat) +
      '<tr class="row-stage"><td>ИТОГО предложение заказчику</td><td class="num">' + money(result.total) + "</td></tr>" +
      '<tr class="row-stage"><td>Стоимость 1 м²</td><td class="num">' + money(result.pricePerM2) + "</td></tr>" +
      "</tbody></table></div>";

    $all("[data-tax]", container).forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.demoMode = btn.getAttribute("data-tax");
        renderDemo(container);
      });
    });
  }

  function demoRow(label, value) {
    return "<tr><td>" + esc(label) + '</td><td class="num">' + money(value) + "</td></tr>";
  }
  function kpi(label, value, note, action, title) {
    var inner = '<span class="kpi-label">' + esc(label) + "</span>" +
      '<span class="kpi-value">' + esc(value) + "</span>" +
      '<span class="kpi-note">' + esc(note || "") + "</span>";
    // V195.4 (ТЗ §1.2): плитки панели владельца — активные кнопки, а не
    // пассивные карточки: клик открывает широкую полноэкранную таблицу.
    if (!action) return '<div class="card kpi">' + inner + "</div>";
    return '<button class="card kpi kpi-btn" type="button" data-admin-kpi="' +
      esc(action) + '" title="' + esc(title || "Открыть таблицу") + '">' + inner +
      '<span class="kpi-open">Открыть →</span></button>';
  }

  // ─────────────────────────── Витрина тарифов ───────────────────────────
  // V194.6.0 (ТЗ §6): чистая B2B-витрина без служебных подписей.
  function rubText(value) {
    return String(Math.round(num(value))).replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " ₽";
  }

  // ═════════════ V194.6.5: акция «−30% до 31.12.2026» на витрине тарифов ═════════════
  // Перечень и лимиты тарифов остаются в TARIFF_MATRIX (источник истины —
  // public.tariff_plans). Здесь только витрина акции: перечёркнутая базовая
  // цена и округлённая цена по акции для трёх карточек.
  var TARIFF_PROMO_TITLE = "Акция −30% до 31.12.2026";
  var TARIFF_PROMO = {
    start: { title: "Старт", base: 1990, promo: 1390 },
    // В акции карточка среднего тарифа подписана «Прораб» (код small_business).
    small_business: { title: "Прораб", base: 4490, promo: 3140 },
    general_contractor: { title: "Генподрядчик", base: 8990, promo: 6290 },
  };
  // V194.6.5: витрина в режиме открытого тестирования — онлайн-оплаты пока нет.
  var PRICING_TEST_NOTE = "Сайт работает в режиме открытого тестирования: онлайн-оплата " +
    "тарифов временно недоступна, весь функционал доступен, а дополнительные лимиты " +
    "предоставляются бесплатно по запросу разработчику.";

  /// V194.6.1 (ТЗ §1): сетка тарифов больше не выводится в потоке главной —
  /// её открывает верхняя кнопка «Тарифы» (модальное окно `openTariffsModal`).
  function pricingLimitText(value, perMonth) {
    if (value < 0) return "Безлимит";
    return value + (perMonth ? " / мес" : "");
  }

  function pricingCardHtml(plan, yearly) {
    var promo = TARIFF_PROMO[plan.code] || null;
    var cardTitle = (promo && promo.title) || plan.title;
    var rows = [
      ["Объекты", pricingLimitText(plan.objects, false)],
      ["Сотрудники", pricingLimitText(plan.employees, false)],
      ["ИИ-разбор смет", pricingLimitText(plan.estimates, true)],
      ["ИИ-расчёт ПД/РД", pricingLimitText(plan.pd, true)],
      ["Чат ИИ-ПТО", plan.chatUnlimited ? "Безлимит" : pricingLimitText(plan.chat, true)],
      ["Сканер чеков", pricingLimitText(plan.ocr, true)],
      ["ИИ-юрист (проверка договоров)", pricingLimitText(plan.legal, true)],
      ["Биржа подрядов", plan.marketplace < 0
        ? "Безлимит + закрепление"
        : pricingLimitText(plan.marketplace, true)],
      ["Видеокамеры на объект", plan.cameras ? String(plan.cameras) : "—"],
      ["Хранилище", plan.storageGb + " ГБ"],
      ["Операционные модули", "ГПР, рабочая смета, КС-2/КС-3, АОСР"],
    ];
    var priceHtml;
    if (promo && !yearly) {
      priceHtml = '<div class="pricing-promo">' + esc(TARIFF_PROMO_TITLE) + "</div>" +
        '<div class="pricing-price pricing-price--promo">' +
        "<s>" + rubText(promo.base) + "</s> " + rubText(promo.promo) + "<span>/мес</span></div>" +
        '<div class="pricing-year">Цена по акции при оплате за месяц</div>';
    } else if (yearly) {
      priceHtml = '<div class="pricing-price">' + rubText(plan.yearlyMonthly) +
        "<span>/мес</span></div>" +
        '<div class="pricing-year">' + rubText(plan.yearlyTotal) + " за год</div>";
    } else {
      priceHtml = '<div class="pricing-price">' + rubText(plan.price) + "<span>/мес</span></div>" +
        '<div class="pricing-year">при оплате за месяц</div>';
    }
    return '<div class="pricing-card' + (plan.code === "general_contractor" ? " pricing-card--hot" : "") + '">' +
      (plan.code === "general_contractor"
        ? '<div class="pricing-badge">Популярный</div>' : "") +
      "<h3>" + esc(cardTitle) + "</h3>" +
      '<div class="pricing-audience">' + esc(plan.audience) + "</div>" +
      priceHtml +
      '<ul class="pricing-list">' +
      rows.map(function (row) {
        return "<li><span>" + esc(row[0]) + "</span><strong>" + esc(row[1]) + "</strong></li>";
      }).join("") +
      (plan.customDev
        ? '<li class="pricing-special">Готовы разработать дополнительный функционал под ' +
          "задачи вашей компании при наличии технической возможности (включая интеграции " +
          "с 1С и банковскими сервисами)</li>"
        : "") +
      "</ul>" +
      '<button class="btn btn-navy pricing-choose" type="button" data-tariff-choose="' +
      esc(plan.code) + '">Начать бесплатное тестирование</button>' +
      '<button class="btn btn-outline btn-sm pricing-limits" type="button" ' +
      'data-pricing-limits="' + esc(plan.code) + '">Запросить дополнительные лимиты</button>' +
      "</div>";
  }

  function renderPricingGrid(period) {
    var grid = $("#pricing-grid");
    if (!grid) return;
    var yearly = period === "yearly";
    grid.innerHTML = kPaidPlans().map(function (plan) {
      return pricingCardHtml(plan, yearly);
    }).join("");
    $all("[data-tariff-choose]", grid).forEach(function (btn) {
      btn.addEventListener("click", function () {
        // V194.6.5: онлайн-оплаты нет — кнопка ведёт на бесплатную регистрацию.
        openRegistration("company_owner", "", btn.getAttribute("data-tariff-choose"));
      });
    });
    $all("[data-pricing-limits]", grid).forEach(function (btn) {
      btn.addEventListener("click", function () {
        openFeedbackModal("support");
      });
    });
  }

  function kPaidPlans() {
    return TARIFF_MATRIX.filter(function (plan) {
      return plan.code !== "trial";
    });
  }

  function bindPricing(root) {
    renderPricingGrid("monthly");
    $all("[data-pricing-period]", root).forEach(function (btn) {
      btn.addEventListener("click", function () {
        $all("[data-pricing-period]", root).forEach(function (node) {
          node.classList.toggle("active", node === btn);
        });
        renderPricingGrid(btn.getAttribute("data-pricing-period"));
      });
    });
  }


  // ═════════ V194.8.2 (ТЗ §3): установка веб-портала на iPhone (PWA) ═════════
  /// Сайт уже открыт как установленное приложение (Safari «На экран Домой»).
  function isInstalledWebApp() {
    try {
      if (window.navigator && window.navigator.standalone === true) return true;
    } catch (e) { /* Safari без флага standalone */ }
    try {
      return !!(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
    } catch (e) {
      return false;
    }
  }

  /// В установленном приложении кнопки «Установить на iPhone» не показываем.
  function updateIosInstallVisibility() {
    var installed = isInstalledWebApp();
    $all("[data-ios-install]").forEach(function (node) {
      if (installed) node.classList.add("hidden");
      else node.classList.remove("hidden");
    });
  }

  /// Инструкция из трёх шагов: Safari → «Поделиться» → «На экран "Домой"».
  function openIosInstallModal() {
    openModal("Установить на iPhone",
      '<p class="small muted" style="margin:0 0 10px;">Веб-версия НейроПлана ставится на iPhone ' +
      "за минуту — без App Store.</p>" +
      '<ol class="ios-steps">' +
      "<li>Откройте <strong>neyroplan.ru</strong> в браузере <strong>Safari</strong> на iPhone.</li>" +
      "<li>Нажмите кнопку <strong>«Поделиться»</strong> внизу экрана " +
      "(квадрат со стрелкой вверх).</li>" +
      "<li>Прокрутите список и выберите <strong>«На экран \"Домой\"»</strong> → " +
      "<strong>«Добавить»</strong>.</li>" +
      "</ol>" +
      '<div class="ios-note mt-16">Приложение появится на рабочем столе и будет открываться ' +
      "на весь экран. Нативная версия в App Store — в планах.</div>");
  }

  // ─────────────────────────── Публичная главная ───────────────────────────
  function renderLanding(root) {
    root.innerHTML =
      '<section class="hero hero-arch">' +
      '<div class="hero-arch-bg" aria-hidden="true"></div>' +
      '<div class="hero-inner notranslate">' +
      '<div class="hero-badge">ИИ-ПЛАТФОРМА ФИНАНСОВО-ИНЖЕНЕРНОГО АУДИТА СТРОЙКИ</div>' +
      "<h1>НейроПлан — ИИ-аудит смет, расчёт объектов по ПД/РД<br>и контроль прибыли стройки</h1>" +
      "<p>Одна платформа вместо ручной сверки: загрузите смету или тома проекта — получите чистые физические объёмы, " +
      "себестоимость по конструктивам, коммерческое предложение заказчику и финансовую модель объекта. " +
      "Все цифры сходятся до копейки между телефоном, кабинетом и Excel.</p>" +
      '<div class="hero-actions">' +
      '<button class="btn btn-primary" id="hero-try" type="button">Попробовать бесплатно →</button>' +
      // V194.8 (ТЗ §2): заметная кнопка Android-сборки прямо в главном блоке.
      '<a class="btn btn-navy apk-download-btn" id="hero-apk" href="' + APK_DOWNLOAD_URL + '"' +
      ' target="_blank" rel="noopener" download>' +
      '<span class="apk-download-icon" aria-hidden="true">⬇</span>' +
      '<span class="apk-download-label">Скачать для Android (APK)</span></a>' +
      // V194.8.2 (ТЗ §3): установка веб-приложения на iPhone из Safari.
      '<button class="btn btn-ghost ios-install-btn" id="hero-ios" data-ios-install="hero" ' +
      'type="button">Установить на iPhone</button>' +
      '<button class="btn btn-ghost" id="hero-tariffs" type="button">Тарифы и подписка</button>' +
      '<button class="btn btn-ghost" id="hero-partners" type="button">Для партнёров</button>' +
      "</div>" +
      '<div class="apk-hint">' + esc(APK_HINT_TEXT) + "</div>" +
      '<div class="hero-notes notranslate">' +
      '<span class="hero-note">Контур А · смета до копейки</span>' +
      '<span class="hero-note">ПД/РД · ведомость объёмов</span>' +
      '<span class="hero-note">КП и финансовая модель в 1 клик</span>' +
      "</div></div></section>" +
      testingBannerHtml() +

      '<section class="section"><h2 class="section-title">НейроПлан в сравнении с классическими системами управления предприятием</h2>' +
      '<p class="section-sub">Сравнение по тем операциям, которые съедают время сметчика и руководителя.</p>' +
      '<div class="table-wrap"><table class="data"><thead><tr><th>Операция</th>' +
      "<th>Классическая ручная ERP</th><th>НейроПлан</th></tr></thead><tbody>" +
      compareRow("Разбор сметы .xlsx / .gsfx", "Ручной ввод позиций, 4–8 часов", "Контур А и Контур Б автоматически, минуты") +
      compareRow("Расчёт объекта по ПД/РД", "Отдельный сметчик на 2–3 недели", "Параллельный разбор томов КЖ, АР, КМ, ОВ, ВК, ЭОМ + синтез механизации") +
      compareRow("Цены материалов", "Прайсы поставщиков вручную", "База расценок компании + региональный хаб + второе мнение ИИ") +
      compareRow("Коммерческое предложение", "Excel-шаблон и ручные наценки", "Калькулятор КП: % и ₽, моментальный пересчёт и ₽/1 м²") +
      compareRow("Выходные документы", "Сборка вручную", "Финансовая модель для директора + КП (.xlsx и .docx) в 1 клик") +
      "</tbody></table></div></section>" +

      '<section class="section"><h2 class="section-title">Модули платформы — посмотрите в действии</h2>' +
      '<p class="section-sub">Кликните на карточку: короткое демо работы модуля, без регистрации.</p>' +
      '<div class="showcase-grid mt-16">' +
      MODULE_SHOWCASE.map(function (item) {
        return '<button class="showcase-card" data-showcase="' + esc(item.key) + '" type="button">' +
          '<div class="sc-icon">' + item.icon + "</div>" +
          '<div class="sc-title">' + esc(item.title) + "</div>" +
          '<div class="sc-desc">' + esc(item.desc) + "</div></button>";
      }).join("") + "</div></section>" +

      '<section class="section"><h2 class="section-title">Интерактивный пример разбора</h2>' +
      '<p class="section-sub">Переключите налоговый режим — суммы пересчитываются мгновенно, как в кабинете.</p>' +
      '<div class="card" id="demo-box"></div></section>' +

      '<section class="section"><h2 class="section-title">Преимущества для команды</h2>' +
      '<div class="grid grid-4 mt-16">' +
      roleCard("Руководитель", "Видит себестоимость, прибыль и стоимость 1 м² до подписания договора. Финансовая модель объекта в Excel на живых формулах.") +
      roleCard("Сметчик", "Правка любой цифры объёма и цены с мгновенным пересчётом. База расценок компании под рукой на большом экране.") +
      roleCard("Снабженец", "Позиции без подтверждённой цены видны сразу: что докупить, где искать и по какой ссылке.") +
      roleCard("Прораб", "Ведомость объёмов по секциям, техника и смены механизмов, общеплощадочные расходы без двойного счёта.") +
      "</div></section>" +
      // V194.6.1 (ТЗ §1): тарифная сетка и обучение вынесены из потока главной —
      // их открывают верхние кнопки «Тарифы» и «Обучение» (модальные окна).
      pricingTeaserHtml();

    renderDemo($("#demo-box"));
    var pricingTeaser = $("#pricing-teaser-open");
    if (pricingTeaser) pricingTeaser.addEventListener("click", openTariffsModal);
    // V194.6.5: плашка тестирования — переход в форму связи с разработчиком.
    var testingContact = $("#testing-contact");
    if (testingContact) testingContact.addEventListener("click", function () {
      openFeedbackModal("support");
    });
    var heroTry = $("#hero-try");
    if (heroTry) heroTry.addEventListener("click", function () { openRegistration("company_owner"); });
    var heroPartners = $("#hero-partners");
    if (heroPartners) heroPartners.addEventListener("click", function () {
      openFeedbackModal("partnership");
    });
    var heroTariffs = $("#hero-tariffs");
    if (heroTariffs) heroTariffs.addEventListener("click", openTariffsModal);
    var heroIos = $("#hero-ios");
    if (heroIos) heroIos.addEventListener("click", openIosInstallModal);
    updateIosInstallVisibility();
    $all("[data-showcase]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        openModuleDemo(btn.getAttribute("data-showcase"));
      });
    });
  }

  /// V194.6.5: плашка «режим открытого тестирования» + перечень платформ.
  function testingBannerHtml() {
    return '<section class="section testing-banner">' +
      '<div class="testing-card">' +
      '<div class="testing-badge">РЕЖИМ ОТКРЫТОГО ТЕСТИРОВАНИЯ</div>' +
      '<p class="testing-text">Платформа работает в режиме открытого тестирования. ' +
      "Весь основной функционал доступен уже сейчас — регистрируйтесь и тестируйте бесплатно. " +
      "Онлайн-оплата тарифов будет подключена позднее. Если функционал понравился и вы хотите " +
      "продолжить тестирование — свяжитесь с разработчиком, и мы предоставим дополнительные " +
      "лимиты бесплатно. Будем рады обратной связи, вашим вопросам и предложениям по " +
      "функционалу и удобству работы.</p>" +
      '<div class="testing-actions">' +
      '<button class="btn btn-navy" id="testing-contact" type="button">' +
      "Связаться с разработчиком</button>" +
      '<span class="small muted">neyroplan@mail.ru · Telegram-канал НейроПлан</span>' +
      "</div>" +
      '<div class="platform-note">Доступно на Android, iPhone (через Safari — «На экран Домой») ' +
      "и компьютере (веб-портал). Нативная версия в App Store — в планах.</div>" +
      "</div></section>";
  }

  /// V194.6.5: компактная плашка вместо тарифной сетки в потоке главной.
  /// Сама сетка живёт в модальном окне «Тарифы» (верхняя кнопка шапки).
  function pricingTeaserHtml() {
    return '<section class="section pricing-teaser">' +
      '<div class="pricing-teaser-card">' +
      '<div class="pricing-teaser-text">' +
      '<div class="pricing-teaser-title">10 дней бесплатно — попробуйте НейроПлан на реальном объекте</div>' +
      '<div class="pricing-teaser-sub">Тарифы от ' + esc(rubText(TARIFF_PROMO.start.promo)) +
      "/мес по акции −30 % до 31.12.2026. Сайт работает в режиме открытого тестирования: " +
      "онлайн-оплата будет подключена позднее, дополнительные лимиты — бесплатно " +
      "по запросу разработчику.</div>" +
      "</div>" +
      '<button class="btn btn-navy" id="pricing-teaser-open" type="button">Тарифы и подключение</button>' +
      "</div></section>";
  }

  /// V194.6.2 (ТЗ §2): модалка «Обучение» — 5 просторных карточек сценариев
  /// с inline-SVG мини-схемами интерфейса и закреплённой панелью действий.
  function openLearningModal() {
    openModal("Обучение работе в НейроПлане",
      '<p class="learn-lead">Пять практических сценариев — от загрузки сметы до актов и проверки договора. ' +
      "Каждый шаг показывает, что получит сметчик, прораб и руководитель.</p>" +
      '<div class="learn-grid">' +
      learnCard("1. Разбор сметы и сверка с расчётом по ПД/РД",
        "Загрузите смету .xlsx/.gsfx — платформа сверит прямые затраты (ФОТ + материалы + " +
        "машины + оборудование + транспорт) и покажет расхождения. Затем загрузите тома " +
        "проекта: из спецификаций соберётся ведомость объёмов с номерами листов, и вы " +
        "сравните проект с документом до подписания.", learnSvgEstimate()) +
      learnCard("2. Внедрение в ГПР и Рабочую смету",
        "Разделы сметы автоматически становятся этапами графика производства работ. " +
        "Прораб отмечает фактические объёмы, рабочая смета сразу видит остаток и перерасход, " +
        "а материалы списываются пропорционально выполненным работам.", learnSvgGpr()) +
      learnCard("3. Формирование КС-2, КС-3 и АОСР по 344/пр",
        "Отметьте выполненные объёмы — акт КС-2 и справка КС-3 соберутся в .xlsx по форме, " +
        "АОСР — по Приказу № 344/пр в .docx. Черновик можно пересобрать, а закрытые объёмы " +
        "вернутся в остаток при удалении.", learnSvgKs()) +
      learnCard("4. Проверка договора ИИ-юристом",
        "В реестре договоров нажмите «Проверить договор (ИИ-юрист)»: платформа найдёт " +
        "опечатки и ошибки в датах, расхождения суммы прописью и цифрами, перекосы " +
        "неустоек и сроков оплаты — с готовыми формулировками исправлений.", learnSvgLegal()) +
      learnCard("5. Модуль «Чертежи» и чат ИИ-ПТО",
        "Загрузите альбомы РД (АР, КЖ, КМ, ОВ, ВК, ЭОМ и другие): платформа проиндексирует " +
        "листы, спецификации и общие указания. В чате ИИ-ПТО спросите про марки, объёмы и " +
        "узлы — ответ будет со ссылкой на номер листа, а если данных нет или лист нечитаем, " +
        "помощник прямо об этом скажет.", learnSvgDrawings()) +
      "</div>" +
      '<div class="learn-bar">' +
      '<button class="btn btn-navy" id="learn-register" type="button">Попробовать бесплатно (10 дней)</button>' +
      '<button class="btn btn-outline" id="learn-tariffs" type="button">Посмотреть тарифы</button>' +
      "</div>", "wide");
    var regBtn = $("#learn-register");
    if (regBtn) regBtn.addEventListener("click", function () {
      closeModal();
      openRegistration("company_owner");
    });
    var tariffsBtn = $("#learn-tariffs");
    if (tariffsBtn) tariffsBtn.addEventListener("click", function () {
      closeModal();
      openTariffsModal();
    });
  }

  /// Витрина модулей на главной (синхронно с приложением).
  var MODULE_SHOWCASE = [
    { key: "estimate", icon: "📊", title: "Смета ИИ-Аудит",
      desc: "Разбор .xlsx/.gsfx, Контур А и Контур Б, риски и маржа" },
    { key: "calc", icon: "🏗", title: "Расчёт по ПД/РД",
      desc: "Ведомость объёмов, себестоимость и КП по томам проекта" },
    { key: "drawings", icon: "📐", title: "Чертежи ИИ-ПТО",
      desc: "Полистный аудит РД, паспорт чертежа и скрытые работы" },
    { key: "chat", icon: "💬", title: "Штаб стройки",
      desc: "Чаты по объектам и каналам, файлы и фото с площадки" },
    { key: "gpr", icon: "📅", title: "ГПР — КС-2 / КС-3",
      desc: "График производства работ и оформление актов КС-2 / КС-3" },
    { key: "finance", icon: "💰", title: "Финансы",
      desc: "Операции по объектам, счета, оплаты и субсчёт" },
    { key: "object", icon: "📷", title: "Объект + Фотоотчёт + LIVE",
      desc: "Паспорт объекта, обложка в облаке, фотоотчёт и камера" },
  ];

  var MODULE_DEMO_TEXT = {
    estimate: "<strong>Смета ИИ-Аудит.</strong> Загрузите смету — платформа разберёт строки, " +
      "сверит прямые затраты (ФОТ + материалы + машины + оборудование + транспорт) и соберёт " +
      "8-листовой Excel: Контур А, Контур Б, риски, дефициты и маржу.<br><br>" +
      "<em>Пример:</em> смета на 12,4 млн ₽ → найдено 3 позиции с завышением и 2 пропуска работ.",
    calc: "<strong>Расчёт по ПД/РД.</strong> Тома PDF разбираются параллельно, из спецификаций " +
      "собирается ведомость объёмов с номерами листов, затем себестоимость и КП.<br><br>" +
      "<em>Пример:</em> КЖ на 25 листах → бетон В25 52,35 м³, арматура 4,89 т, КП за 1 клик.",
    drawings: "<strong>Чертежи ИИ-ПТО.</strong> Полистный аудит: паспорт чертежа, скрытые работы " +
      "по СП/ПУЭ, закладные и несоответствия.<br><br><em>Пример:</em> найден пропуск гильз " +
      "в фундаментной плите и отсутствие ведомости расхода стали.",
    chat: "<strong>Штаб стройки.</strong> Чаты организации и каналы объектов: сообщения, файлы и фото " +
      "в реальном времени, доступ по правам сотрудника.",
    gpr: "<strong>ГПР — КС-2 / КС-3.</strong> График производства работ с этапами, " +
      "рабочая смета по позициям и оформление актов КС-2 / КС-3 по ГОСТ.",
    finance: "<strong>Финансы.</strong> Приход/расход по объектам, счета и оплаты, субсчёт прораба. " +
      "Фильтры открыты по умолчанию, данные общие с приложением.",
    object: "<strong>Объект, фотоотчёт и камера.</strong> Паспорт объекта, обложка в общем облаке " +
      "организации, фотофиксация по этапам и LIVE-поток с площадки.",
  };

  function openModuleDemo(key) {
    var text = MODULE_DEMO_TEXT[key];
    if (!text) return;
    var item = MODULE_SHOWCASE.filter(function (row) { return row.key === key; })[0] || {};
    openModal((item.icon || "") + " " + (item.title || "Демо"),
      '<div class="demo-shot">' + text + "</div>" +
      '<div class="mt-16 flex"><button class="btn btn-navy" id="demo-register" type="button">' +
      "Попробовать на своём объекте → Регистрация</button></div>");
    $("#demo-register").addEventListener("click", function () {
      closeModal();
      openRegistration("company_owner");
    });
  }

  /// Пробная карточка «Триал 10 дней» в модальном окне тарифов.
  function pricingTrialHtml() {
    return '<div class="pricing-trial-card">' +
      '<div><strong>Триал — 10 дней бесплатно</strong>' +
      '<div class="pricing-trial-sub">1 объект · 2 сотрудника · 2 ИИ-разбора смет · ' +
      "1 том ПД/РД · 15 сообщений чата ИИ-ПТО · 3 проверки договора</div></div>" +
      '<button class="btn btn-outline btn-sm" id="pricing-trial-start" type="button">' +
      "Начать бесплатно</button></div>";
  }

  /// Тарифы и подписка — реальная витрина (V194.6.0 ТЗ §6, V194.6.1 ТЗ §1):
  /// сетка живёт в модальном окне верхней кнопки «Тарифы», а не в потоке главной.
  function openTariffsModal() {
    openModal("Тарифы НейроПлана",
      pricingTestBannerHtml() +
      '<div class="pricing-trial">10 дней бесплатно · ' + esc(TARIFF_PROMO_TITLE) + "</div>" +
      pricingTrialHtml() +
      '<div class="pricing-switch">' +
      '<button type="button" data-pricing-period="monthly" class="active">Помесячно</button>' +
      '<button type="button" data-pricing-period="yearly">За год (−20 %)</button>' +
      "</div>" +
      '<div class="pricing-grid" id="pricing-grid"></div>' +
      '<p class="pricing-options">Онлайн-оплата картой, по СБП или по счёту будет подключена ' +
      "позднее — сейчас платформа работает в режиме открытого тестирования и весь функционал " +
      "доступен бесплатно. Дополнительные лимиты ИИ и облачное хранилище предоставляются " +
      "бесплатно по запросу разработчику.</p>", "tariffs");
    bindPricing($("#modal-body"));
    var trialBtn = $("#pricing-trial-start");
    if (trialBtn) trialBtn.addEventListener("click", function () {
      closeModal();
      openRegistration("company_owner", "", "trial");
    });
    var testContact = $("#pricing-test-contact");
    if (testContact) testContact.addEventListener("click", function () {
      openFeedbackModal("support");
    });
  }

  /// V194.6.5: плашка над карточками тарифов — онлайн-оплата временно недоступна.
  function pricingTestBannerHtml() {
    return '<div class="pricing-test-banner">' +
      "<strong>Онлайн-оплата временно недоступна</strong>" +
      '<p class="small">' + esc(PRICING_TEST_NOTE) + "</p>" +
      '<button class="btn btn-outline btn-sm" id="pricing-test-contact" type="button">' +
      "Запросить дополнительные лимиты</button></div>";
  }

  function compareRow(op, old, neu) {
    return "<tr><td><strong>" + esc(op) + "</strong></td><td>" + esc(old) +
      "</td><td><strong>" + esc(neu) + "</strong></td></tr>";
  }
  function roleCard(title, text) {
    return '<div class="card"><h3>' + esc(title) + "</h3><p>" + esc(text) + "</p></div>";
  }
  /// V194.6.2 (ТЗ §2): карточка сценария обучения с inline-SVG схемой.
  function learnCard(title, text, svg) {
    return '<div class="learn-card">' +
      '<div class="learn-art">' + (svg || "") + "</div>" +
      "<h3>" + esc(title) + "</h3><p>" + esc(text) + "</p></div>";
  }

  // ── Inline-SVG мини-схемы карточек «Обучение» (без внешних картинок) ──
  function learnSvgWrap(inner) {
    return '<svg class="learn-svg" viewBox="0 0 120 72" role="img" aria-hidden="true" ' +
      'xmlns="http://www.w3.org/2000/svg">' + inner + "</svg>";
  }

  function learnSvgEstimate() {
    return learnSvgWrap(
      '<rect x="4" y="10" width="38" height="50" rx="4" fill="#EFF6FF" stroke="#93C5FD"/>' +
      '<rect x="9" y="17" width="28" height="4" rx="2" fill="#BFDBFE"/>' +
      '<rect x="9" y="25" width="22" height="3" rx="1.5" fill="#CBD5E1"/>' +
      '<rect x="9" y="32" width="26" height="3" rx="1.5" fill="#CBD5E1"/>' +
      '<rect x="9" y="39" width="18" height="3" rx="1.5" fill="#CBD5E1"/>' +
      '<rect x="9" y="48" width="12" height="3" rx="1.5" fill="#94A3B8"/>' +
      '<rect x="47" y="26" width="6" height="34" rx="2" fill="#93C5FD"/>' +
      '<rect x="56" y="16" width="6" height="44" rx="2" fill="#60A5FA"/>' +
      '<rect x="65" y="34" width="6" height="26" rx="2" fill="#3B82F6"/>' +
      '<rect x="78" y="10" width="38" height="50" rx="4" fill="#F8FAFC" stroke="#94A3B8"/>' +
      '<path d="M84 46 L96 28 L108 46" fill="none" stroke="#475569" stroke-width="2"/>' +
      '<path d="M84 52 H108" stroke="#CBD5E1" stroke-width="2"/>' +
      '<path d="M92 22 H104" stroke="#CBD5E1" stroke-width="2"/>');
  }

  function learnSvgGpr() {
    return learnSvgWrap(
      '<rect x="4" y="8" width="70" height="56" rx="4" fill="#F8FAFC" stroke="#CBD5E1"/>' +
      '<path d="M4 20 H74" stroke="#CBD5E1"/>' +
      '<rect x="9" y="26" width="34" height="7" rx="3.5" fill="#3B82F6"/>' +
      '<rect x="26" y="37" width="34" height="7" rx="3.5" fill="#60A5FA"/>' +
      '<rect x="17" y="48" width="34" height="7" rx="3.5" fill="#93C5FD"/>' +
      '<rect x="80" y="10" width="36" height="24" rx="4" fill="#ECFDF5" stroke="#6EE7B7"/>' +
      '<text x="84" y="22" font-size="7" font-family="Arial" fill="#047857">ПЛАН</text>' +
      '<text x="104" y="22" font-size="7" font-family="Arial" fill="#047857">ФАКТ</text>' +
      '<rect x="84" y="26" width="8" height="4" rx="2" fill="#10B981"/>' +
      '<rect x="96" y="26" width="12" height="4" rx="2" fill="#34D399"/>' +
      '<rect x="80" y="40" width="36" height="24" rx="4" fill="#EFF6FF" stroke="#BFDBFE"/>' +
      '<rect x="85" y="46" width="18" height="3" rx="1.5" fill="#93C5FD"/>' +
      '<rect x="85" y="52" width="26" height="3" rx="1.5" fill="#CBD5E1"/>' +
      '<rect x="85" y="58" width="14" height="3" rx="1.5" fill="#CBD5E1"/>');
  }

  function learnSvgKs() {
    return learnSvgWrap(
      '<rect x="8" y="8" width="54" height="56" rx="4" fill="#FFFFFF" stroke="#94A3B8"/>' +
      '<rect x="14" y="14" width="30" height="4" rx="2" fill="#CBD5E1"/>' +
      '<path d="M14 26 H56 M14 34 H56 M14 42 H56 M14 50 H48" stroke="#E2E8F0" stroke-width="2"/>' +
      '<circle cx="52" cy="50" r="11" fill="none" stroke="#2563EB" stroke-width="2.5"/>' +
      '<text x="46" y="53" font-size="7" font-family="Arial" fill="#1D4ED8">344</text>' +
      '<rect x="70" y="12" width="44" height="18" rx="4" fill="#ECFDF5" stroke="#34D399"/>' +
      '<text x="76" y="24" font-size="8" font-family="Arial" fill="#047857">.xlsx</text>' +
      '<rect x="70" y="36" width="44" height="18" rx="4" fill="#EFF6FF" stroke="#93C5FD"/>' +
      '<text x="76" y="48" font-size="8" font-family="Arial" fill="#1D4ED8">.docx</text>');
  }

  function learnSvgLegal() {
    return learnSvgWrap(
      '<rect x="12" y="6" width="60" height="60" rx="4" fill="#FFFFFF" stroke="#94A3B8"/>' +
      '<path d="M20 16 H58 M20 24 H64 M20 32 H56 M20 40 H62 M20 48 H50 M20 56 H44" ' +
      'stroke="#E2E8F0" stroke-width="3"/>' +
      '<circle cx="76" cy="44" r="15" fill="rgba(37,99,235,0.10)" stroke="#2563EB" stroke-width="3"/>' +
      '<path d="M87 55 L98 66" stroke="#2563EB" stroke-width="4" stroke-linecap="round"/>' +
      '<path d="M70 40 L75 46 L83 36" fill="none" stroke="#059669" stroke-width="3"/>' +
      '<path d="M62 12 L70 12 L70 20" fill="none" stroke="#F59E0B" stroke-width="2"/>');
  }

  function learnSvgDrawings() {
    return learnSvgWrap(
      '<rect x="6" y="8" width="54" height="56" rx="4" fill="#F8FAFC" stroke="#CBD5E1"/>' +
      '<path d="M12 50 H54 M12 20 H54 M12 20 V50 M54 20 V50" stroke="#94A3B8" stroke-width="1.5"/>' +
      '<path d="M18 50 V34 H30 V50" fill="none" stroke="#3B82F6" stroke-width="2"/>' +
      '<path d="M36 50 V26 H48 V50" fill="none" stroke="#60A5FA" stroke-width="2"/>' +
      '<rect x="62" y="18" width="54" height="40" rx="8" fill="#EFF6FF" stroke="#93C5FD"/>' +
      '<path d="M70 54 L66 62 L78 54" fill="#EFF6FF" stroke="#93C5FD"/>' +
      '<text x="68" y="34" font-size="8" font-family="Arial" fill="#1D4ED8">ИИ-ПТО</text>' +
      '<text x="68" y="47" font-size="8" font-family="Arial" fill="#475569">Лист 12</text>');
  }

  // ═══════════ V194.8.1: единый вход — почта и пароль либо QR-код с телефона ═══════════
  /// Две вкладки модалки входа: «Почта и пароль» открыта по умолчанию.
  var LOGIN_TABS = [
    { code: "email", title: "Почта и пароль" },
    { code: "qr", title: "По QR-коду" },
  ];
  /// Защита от двойного клика по «Войти» и номер поколения панели входа.
  var loginBusy = false;
  var loginPaneSeq = 0;

  /// Прежние точки входа (шапка, #/qr, «Сеанс завершён», гостевой кабинет)
  /// открывают общую модалку — меняется только активная вкладка.
  function openQrLogin() { openLoginModal("qr"); }
  function openEmailLogin() { openLoginModal("email"); }

  function openLoginModal(mode) {
    var tabs = LOGIN_TABS.map(function (tab) {
      return '<button type="button" class="login-tab" role="tab" id="login-tab-' + tab.code +
        '" data-login-tab="' + tab.code + '" aria-selected="false">' + esc(tab.title) + "</button>";
    }).join("");
    openModal("Вход в личный кабинет",
      '<div class="login-tabs" role="tablist" aria-label="Способ входа">' + tabs + "</div>" +
      '<div id="login-pane" class="login-pane"></div>' +
      '<div class="login-foot">' +
      "<span>Нет аккаунта?</span>" +
      '<button type="button" class="login-link" id="login-register">Регистрация компании</button>' +
      '<span class="login-dot">·</span>' +
      '<button type="button" class="login-link" id="login-invite">Код приглашения от руководителя</button>' +
      "</div>");
    $all("[data-login-tab]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        switchLoginMode(btn.getAttribute("data-login-tab") || "email");
      });
    });
    // Прежние ветки регистрации остаются доступными под формой входа.
    var regNode = $("#login-register");
    if (regNode) regNode.addEventListener("click", function () {
      closeModal(true);
      openRegistration("company_owner");
    });
    var inviteNode = $("#login-invite");
    if (inviteNode) inviteNode.addEventListener("click", function () {
      closeModal(true);
      openRegistration("employee");
    });
    switchLoginMode(mode === "qr" ? "qr" : "email");
  }

  /// Переключение вкладок без пересоздания окна: уход с QR гасит опрос и Realtime.
  function switchLoginMode(mode) {
    var code = mode === "qr" ? "qr" : "email";
    $all("[data-login-tab]").forEach(function (btn) {
      var active = btn.getAttribute("data-login-tab") === code;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    var titleNode = $("#modal-title");
    if (titleNode) {
      titleNode.textContent = code === "qr" ? "Вход по QR-коду" : "Вход по почте и паролю";
    }
    loginPaneSeq += 1;
    var pane = $("#login-pane");
    if (!pane) return;
    if (code === "qr") { startQrLoginPane(); return; }
    closeQrTimers();
    renderEmailLoginPane(pane);
  }

  /// Вкладка «По QR-коду»: прежняя логика входа с телефона внутри панели входа.
  async function startQrLoginPane() {
    var pane = $("#login-pane");
    if (!pane) return;
    var seq = loginPaneSeq;
    // Новый код не должен работать параллельно с предыдущим опросом.
    closeQrTimers();
    pane.innerHTML = '<div class="muted">Создаём сессию…</div>';
    var created = await invokeQr({
      action: "create",
      device_label: "Браузер · " + (navigator.platform || "web"),
    });
    // Пока шёл запрос, пользователь мог уйти на вкладку «Почта и пароль».
    if (seq !== loginPaneSeq || !$("#login-pane")) return;
    pane = $("#login-pane");
    if (!created.ok) {
      pane.innerHTML =
        '<div class="warn-box">Не удалось создать QR-сессию (' + esc(created.error || "error") +
        "). Проверьте соединение и повторите." + "</div>" +
        '<div class="mt-16"><button class="btn btn-navy" id="qr-retry" type="button">Повторить</button></div>';
      var retryNode = $("#qr-retry");
      if (retryNode) retryNode.addEventListener("click", function () {
        switchLoginMode("qr");
      });
      return;
    }
    var deepLink = "neyroplan://qr?token=" + created.token;
    pane.innerHTML =
      '<div class="qr-box"><div><div class="qr-canvas" id="qr-canvas"></div>' +
      '<div class="mt-8 small muted">QR-код обновится через ' +
      '<strong id="qr-countdown">180</strong> сек</div></div>' +
      '<div class="qr-steps" style="flex:1;min-width:240px;">' +
      "<strong>Как войти:</strong><ol>" +
      "<li>Откройте НейроПлан на телефоне → Профиль → «Подключить компьютер».</li>" +
      "<li>Наведите камеру на QR-код.</li>" +
      "</ol>" +
      '<div class="mt-16" id="qr-status"><span class="pill pill-warn">Ожидаем подтверждение с телефона</span></div>' +
      '<div class="mt-16"><button class="btn btn-outline btn-sm" id="qr-event" type="button">Открыть в приложении</button></div>' +
      "</div></div>";

    try {
      // В QR-код кладём deep link приложения: камера телефона открывает НейроПлан
      // и сразу подтверждает вход (qr-auth confirm/approve), а не страницу браузера.
      new window.QRCode($("#qr-canvas"), {
        text: deepLink, width: 216, height: 216,
        correctLevel: window.QRCode.CorrectLevel.M,
      });
    } catch (e) {
      $("#qr-canvas").innerHTML =
        '<div class="small mono" style="word-break:break-all;">' + esc(deepLink) + "</div>";
    }
    $("#qr-event").addEventListener("click", function () { location.href = deepLink; });
    startQrCountdown(created.expires_at);

    // Realtime: строка web_qr_sessions меняет статус pending → confirmed.
    try {
      state.qrUnsub = sb.channel("qr-" + created.token)
        .on("postgres_changes", {
          event: "UPDATE", schema: "public", table: "web_qr_sessions",
          filter: "token=eq." + created.token,
        }, function (payload) {
          if (payload && payload.new && payload.new.status === "confirmed") {
            exchangeQr(created.token);
          }
        })
        .subscribe();
    } catch (e) { /* ниже работает резервный опрос статуса */ }

    state.qrTimer = setInterval(function () {
      pollQrStatus(created.token, created.expires_at);
    }, 2000);
  }

  /// Обратный отсчёт жизни QR-кода (визуальный таймер вместо текстового кода).
  function startQrCountdown(expiresAt) {
    var deadline = expiresAt ? Date.parse(expiresAt) : 0;
    if (!deadline) return;
    clearInterval(startQrCountdown._t);
    startQrCountdown._t = setInterval(function () {
      var node = $("#qr-countdown");
      if (!node) { clearInterval(startQrCountdown._t); return; }
      var left = Math.max(0, Math.round((deadline - Date.now()) / 1000));
      node.textContent = String(left);
      if (left <= 0) clearInterval(startQrCountdown._t);
    }, 1000);
  }

  async function pollQrStatus(token, expiresAt) {
    var status = await invokeQr({ action: "status", token: token });
    var node = $("#qr-status");
    if (!node) { closeQrTimers(); return; }
    if (status.ok && status.status === "confirmed") { exchangeQr(token); return; }
    var expired = expiresAt ? Date.parse(expiresAt) <= Date.now() : false;
    if (expired || (status.ok && status.status === "expired")) {
      node.innerHTML = '<span class="pill pill-bad">Код истёк</span> ' +
        '<button class="btn btn-navy btn-sm" id="qr-again" type="button">Новый QR-код</button>';
      var againNode = $("#qr-again");
      if (againNode) againNode.addEventListener("click", openQrLogin);
      closeQrTimers();
    }
  }

  function closeQrTimers() {
    if (state.qrTimer) { clearInterval(state.qrTimer); state.qrTimer = null; }
    if (state.qrUnsub) { try { state.qrUnsub.unsubscribe(); } catch (e) {} state.qrUnsub = null; }
  }

  // ───────────── V192.2 (ТЗ §1): отзыв веб-сессии с телефона ─────────────
  // Браузер хранит token + id своей строки web_qr_sessions, слушает Realtime
  // UPDATE по id=eq.<session_id> и раз в 20 секунд опрашивает строку страховочно.
  // Как только телефон отзывает сеанс (revoked) или он истёк (expired), веб-клиент
  // немедленно делает signOut, чистит локальный токен и уводит на экран входа.

  function readWebSession() {
    try {
      var raw = localStorage.getItem(WEB_SESSION_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch (e) {
      return null;
    }
  }

  function saveWebSession(token, sessionId) {
    try {
      localStorage.setItem(WEB_SESSION_KEY, JSON.stringify({
        token: String(token || ""),
        session_id: String(sessionId || ""),
        saved_at: new Date().toISOString(),
      }));
    } catch (e) { /* приватный режим: слежение продолжится из памяти */ }
  }

  function clearWebSession() {
    try { localStorage.removeItem(WEB_SESSION_KEY); } catch (e) {}
  }

  function stopSessionWatch() {
    var watch = state.sessionWatch;
    if (watch.channel) {
      try { watch.channel.unsubscribe(); } catch (e) {}
      watch.channel = null;
    }
    if (watch.timer) {
      clearInterval(watch.timer);
      watch.timer = null;
    }
  }

  function startSessionWatch(token, sessionId) {
    stopSessionWatch();
    var watch = state.sessionWatch;
    watch.token = String(token || "");
    watch.sessionId = String(sessionId || "");
    if (!watch.token && !watch.sessionId) return;
    var filter = watch.sessionId
      ? "id=eq." + watch.sessionId
      : "token=eq." + watch.token;
    try {
      watch.channel = sb.channel("web-session-" + (watch.sessionId || watch.token))
        .on("postgres_changes", {
          event: "UPDATE", schema: "public", table: "web_qr_sessions", filter: filter,
        }, function (payload) {
          applySessionRow(payload && payload.new);
        })
        .subscribe();
    } catch (e) { /* остаётся страховочный опрос */ }
    watch.timer = setInterval(checkSessionAlive, WEB_SESSION_POLL_MS);
  }

  function applySessionRow(row) {
    if (!row || typeof row !== "object") return;
    var status = String(row.status || "");
    if (status === "revoked") {
      terminateWebSession("revoked");
      return;
    }
    if (status === "expired") {
      terminateWebSession("expired");
      return;
    }
    // V192.6: жёсткий срок жизни веб-устройства — 7 дней с момента QR-входа.
    var expiresTs = Date.parse(String(row.expires_at || ""));
    if (Number.isFinite(expiresTs) && expiresTs <= Date.now()) {
      terminateWebSession("lifetime");
      return;
    }
    
  }

  async function checkSessionAlive() {
    var watch = state.sessionWatch;
    if (!watch.token && !watch.sessionId) return;
    try {
      var query = sb.from("web_qr_sessions").select("id, status, expires_at, purpose");
      query = watch.sessionId ? query.eq("id", watch.sessionId) : query.eq("token", watch.token);
      var res = await query.maybeSingle();
      if (!res.error && res.data) {
        applySessionRow(res.data);
        return;
      }
    } catch (e) { /* сеть/RLS — проверяем через Edge Function ниже */ }
    if (!watch.token) return;
    var status = await invokeQr({ action: "status", token: watch.token });
    if (status && status.ok) {
      applySessionRow({ status: status.status, expires_at: status.expires_at });
    }
  }

  async function terminateWebSession(reason) {
    if (state.sessionTerminating) return;
    state.sessionTerminating = true;
    stopSessionWatch();
    clearWebSession();
    // V193.9: выход ТОЛЬКО локальный — иначе GoTrue (scope=global по умолчанию)
    // отзывает refresh-токены всех устройств, и телефон вылетает на экран входа
    // через час простоя.
    try { await sb.auth.signOut({ scope: "local" }); } catch (e) { /* сессия уже недействительна */ }
    state.profile = null;
    state.userId = null;
    state.userEmail = "";
    state.orgId = 0;
    state.orgName = "";
    state.isSuper = false;
    state.adminVerifiedUntil = 0;
    state.legalV2 = null;
    clearAdminVerified();
    closeQrTimers();
    closeModal();
    renderSessionBadge();
    state.sessionTerminating = false;
    location.hash = "#/";
    renderRoute();
    if (reason === "lifetime") {
      toast("Срок веб-сессии (7 дней) истёк — отсканируйте QR-код заново", 9000);
    } else {
      toast("Сеанс завершён с мобильного устройства", 6000);
    }
    showSessionEndedNotice(reason);
  }

  function showSessionEndedNotice(reason) {
    var title = reason === "lifetime" ? "Срок веб-сессии истёк" : "Сеанс завершён";
    var text = reason === "lifetime"
      ? "Срок веб-сессии (7 дней) истёк — отсканируйте QR-код заново, чтобы продолжить работу в кабинете."
      : "Сеанс завершён с мобильного устройства. Веб-кабинет закрыт — чтобы продолжить, войдите заново.";
    openModal(title,
      '<div class="warn-box">' + text + "</div>" +
      '<div class="mt-16 flex">' +
      '<button class="btn btn-navy" id="session-again" type="button">Войти по QR-коду</button>' +
      '<button class="btn btn-outline" id="session-email" type="button">Вход по Email и паролю</button>' +
      "</div>");
    var qrBtn = $("#session-again");
    if (qrBtn) qrBtn.addEventListener("click", openQrLogin);
    var emailBtn = $("#session-email");
    if (emailBtn) emailBtn.addEventListener("click", openEmailLogin);
  }

  async function exchangeQr(token) {
    closeQrTimers();
    var exchanged = await invokeQr({ action: "exchange", token: token });
    if (!exchanged.ok || !exchanged.access_token) {
      var node = $("#qr-status");
      if (node) {
        node.innerHTML = '<span class="pill pill-bad">' + esc(exchanged.error || "Ошибка входа") + "</span>";
      }
      return;
    }
    var res = await sb.auth.setSession({
      access_token: exchanged.access_token,
      refresh_token: exchanged.refresh_token || "",
    });
    if (res.error) { toast("Не удалось установить сессию: " + res.error.message); return; }
    await loadProfile();
    renderSessionBadge();
    // V192.2 (ТЗ §1): запоминаем id строки web_qr_sessions и включаем наблюдение,
    // чтобы «Завершить сеанс» с телефона мгновенно гасил этот веб-кабинет.
    var sessionId = String(exchanged.session_id || "");
    if (!sessionId) {
      try {
        var rowRes = await sb.from("web_qr_sessions").select("id").eq("token", token).maybeSingle();
        if (rowRes && rowRes.data && rowRes.data.id) sessionId = String(rowRes.data.id);
      } catch (e) { /* fallback: следим по token */ }
    }
    saveWebSession(token, sessionId);
    startSessionWatch(token, sessionId);
    closeModal();
    toast("Вход по QR-коду выполнен");
    location.hash = "#/cabinet";
  }

  // ───────────── V194.8.1: вкладка «Почта и пароль» (Supabase Auth) ─────────────
  /// Форма входа: почта, пароль с переключателем видимости, Enter и индикатор загрузки.
  function renderEmailLoginPane(pane) {
    var seq = loginPaneSeq;
    var supportMail = String((CFG && CFG.supportEmail) || "neyroplan@mail.ru");
    pane.innerHTML =
      '<form class="login-form" id="login-form" novalidate>' +
      '<label class="field"><span>Почта</span>' +
      '<input type="email" id="login-email" autocomplete="username" inputmode="email" ' +
      'placeholder="name@company.ru" spellcheck="false" autocapitalize="off" /></label>' +
      '<label class="field"><span>Пароль</span><span class="pw-wrap">' +
      '<input type="password" id="login-password" autocomplete="current-password" ' +
      'placeholder="Пароль от аккаунта" />' +
      '<button type="button" class="pw-toggle" id="login-pw-toggle" aria-label="Показать пароль" ' +
      'aria-pressed="false">Показать</button></span></label>' +
      '<div class="login-error" id="login-error" role="alert"></div>' +
      '<button type="submit" class="btn btn-navy login-submit" id="login-submit">Войти</button>' +
      '<div class="login-hint">Забыли пароль? Напишите на ' +
      '<a href="mailto:' + esc(supportMail) + '">' + esc(supportMail) + "</a> — восстановим доступ.</div>" +
      "</form>";
    var form = $("#login-form");
    var emailNode = $("#login-email");
    var passNode = $("#login-password");
    var toggle = $("#login-pw-toggle");
    if (!form || !emailNode || !passNode) return;
    if (toggle) {
      toggle.addEventListener("click", function () {
        var visible = passNode.getAttribute("type") === "text";
        passNode.setAttribute("type", visible ? "password" : "text");
        toggle.textContent = visible ? "Показать" : "Скрыть";
        toggle.setAttribute("aria-pressed", visible ? "false" : "true");
        toggle.setAttribute("aria-label", visible ? "Показать пароль" : "Скрыть пароль");
        try { passNode.focus(); } catch (e) { /* поле уже перерисовано */ }
      });
    }
    // Enter в поле почты или пароля отправляет форму так же, как кнопка «Войти».
    form.addEventListener("submit", function (event) {
      if (event && event.preventDefault) event.preventDefault();
      submitPasswordLogin();
    });
    if (window.requestAnimationFrame) {
      window.requestAnimationFrame(function () {
        if (seq !== loginPaneSeq) return;
        try { emailNode.focus(); } catch (e) { /* фокус не критичен */ }
      });
    }
  }

  /// Понятные русские сообщения вместо английских кодов Supabase Auth.
  function loginErrorText(err) {
    var message = String(
      (err && (err.message || err.error_description || err.msg)) || err || ""
    ).trim();
    var lower = message.toLowerCase();
    if (lower.indexOf("invalid login credentials") >= 0 ||
        lower.indexOf("invalid_grant") >= 0 ||
        lower.indexOf("invalid_credentials") >= 0) {
      return "Неверная почта или пароль";
    }
    if (lower.indexOf("email not confirmed") >= 0 ||
        lower.indexOf("email_not_confirmed") >= 0) {
      return "Почта не подтверждена";
    }
    if (lower.indexOf("too many requests") >= 0 || lower.indexOf("rate limit") >= 0 ||
        lower.indexOf("over_email_send_rate_limit") >= 0) {
      return "Слишком много попыток входа — подождите минуту и повторите";
    }
    if (lower.indexOf("invalid email") >= 0 || lower.indexOf("email_address_invalid") >= 0) {
      return "Проверьте адрес почты";
    }
    var network = !message ||
      lower.indexOf("failed to fetch") >= 0 ||
      lower.indexOf("network") >= 0 ||
      lower.indexOf("load failed") >= 0 ||
      lower.indexOf("fetch failed") >= 0 ||
      lower.indexOf("timeout") >= 0 ||
      lower.indexOf("err_") >= 0 ||
      lower.indexOf("econn") >= 0;
    if (network) return "Нет связи с сервером, попробуйте ещё раз";
    return "Не удалось войти: " + message;
  }

  /// Вход по почте и паролю: защита от двойного клика, индикатор загрузки,
  /// вызов sb.auth.signInWithPassword и понятная ошибка на русском.
  async function submitPasswordLogin() {
    if (loginBusy) return;
    var emailNode = $("#login-email");
    var passNode = $("#login-password");
    var errorNode = $("#login-error");
    var submitBtn = $("#login-submit");
    if (!emailNode || !passNode) return;
    var email = String(emailNode.value || "").trim().toLowerCase();
    var password = String(passNode.value || "");
    var showError = function (text) { if (errorNode) errorNode.textContent = text; };
    showError("");
    if (!email || !password) {
      showError(!email ? "Введите почту" : "Введите пароль");
      try { (email ? passNode : emailNode).focus(); } catch (e) { /* нет фокуса */ }
      return;
    }
    loginBusy = true;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Входим…";
      submitBtn.classList.add("is-busy");
    }
    var ok = false;
    try {
      var res = await sb.auth.signInWithPassword({ email: email, password: password });
      if (res && res.error) {
        showError(loginErrorText(res.error));
        return;
      }
      ok = true;
    } catch (err) {
      showError(loginErrorText(err));
      return;
    } finally {
      loginBusy = false;
      if (submitBtn && document.body.contains(submitBtn)) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Войти";
        submitBtn.classList.remove("is-busy");
      }
    }
    if (ok) await completePasswordLogin();
  }

  /// После пароля — та же инициализация, что и после QR-входа: профиль,
  /// организация, роль, права, ФИО в шапке и рендер кабинета.
  async function completePasswordLogin() {
    closeQrTimers();
    closeModal(true);
    try {
      await loadSession();
    } catch (err) {
      console.warn("[login] сессия инициализирована не полностью:", err);
      try {
        await loadProfile();
        renderSessionBadge();
      } catch (fallbackError) {
        console.warn("[login] профиль не прочитан:", fallbackError);
      }
    }
    if (!state.pendingReg) {
      // ensure_my_employee: строка сотрудника подтягивается и при входе по паролю.
      try { await ensureTeamRecord(); } catch (err) { console.warn("[team] ensure_my_employee:", err); }
      toast("Вход выполнен", 4000);
    } else {
      toast("Остался один шаг — задайте пароль для аккаунта", 7000);
    }
    if (String(location.hash || "").indexOf("#/cabinet") !== 0) location.hash = "#/cabinet";
    else renderRoute();
  }

  // ─────────────────────────── Кабинет подрядчика ───────────────────────────
  async function requireAuth(root) {
    if (!state.userId) await loadProfile();
    if (!state.userId) {
      root.innerHTML = '<div class="card"><h3>Нужен вход</h3>' +
        '<p>Кабинет открывается после входа с телефона по QR-коду или по Email и паролю.</p>' +
        '<div class="mt-16 flex"><button class="btn btn-primary" id="auth-qr" type="button">Войти по QR-коду</button>' +
        '<button class="btn btn-outline" id="auth-email" type="button">Вход по Email и паролю</button></div></div>';
      $("#auth-qr").addEventListener("click", openQrLogin);
      $("#auth-email").addEventListener("click", openEmailLogin);
      return false;
    }
    return true;
  }

  // ═════════ V194.5.6-B (ТЗ §2): раздел «Чертежи» — реестр и ИИ-ПТО ═════════
  /// Реестр чертежей объекта: загрузка PDF/сканов, просмотр и ИИ-анализ.
  async function renderDrawings(root) {
    root.innerHTML = '<div class="muted">Загрузка реестра чертежей…</div>';
    if (!(await requireAuth(root))) return;
    if (orgMissing()) {
      renderNoOrgMode(root, { title: "Чертежи доступны после привязки организации" });
      return;
    }
    try {
      if (!(state.projects || []).length) await loadProjectsList();
      var projectId = num(state.activeProjectId);
      var res = await sb.from("project_drawings")
        .select("id, project_id, organization_id, code, title, section, revision, date, " +
          "status, file_path, file_url, file_name, file_size, ai_status, ai_error, created_at")
        .eq("organization_id", state.orgId)
        .order("created_at", { ascending: false })
        .limit(500);
      if (res.error) throw res.error;
      var rows = (res.data || []).filter(function (row) {
        return !projectId || num(row.project_id) === projectId;
      });
      // V194.8.4 (ТЗ §2): карточки нужны обработчикам просмотра/скачивания.
      state.drawingRows = rows;
      var project = activeProject();
      root.innerHTML =
        '<div class="flex-between" style="gap:10px;align-items:flex-start;">' +
        '<div><h2 class="section-title" style="margin:0;">Чертежи</h2>' +
        '<p class="section-sub" style="margin:4px 0 0;">Реестр чертежей объекта «' +
        esc((project && project.name) || "не выбран") + '»: загрузка, просмотр и ИИ-анализ ПТО.</p></div>' +
        '<label class="btn btn-navy" for="drawing-file" style="cursor:pointer;">' +
        "+ Загрузить чертёж</label>" +
        '<input id="drawing-file" type="file" accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.dwg" class="hidden" />' +
        "</div>" +
        '<div id="obj-switcher-slot" class="mt-16"></div>' +
        (rows.length
          ? '<div class="card mt-16"><div class="table-wrap" style="max-height:58vh;overflow:auto;">' +
            '<table class="data"><thead><tr><th>Код</th><th>Наименование</th><th>Раздел</th>' +
            '<th>Рев.</th><th>Статус</th><th>ИИ-ПТО</th><th></th></tr></thead><tbody>' +
            rows.map(drawingRowHtml).join("") + "</tbody></table></div></div>"
          : '<div class="warn-box mt-16">Чертежей пока нет — загрузите первый PDF или скан. ' +
            "Он появится в реестре и в мобильном приложении.</div>");
      mountObjectSwitcher();
      var input = $("#drawing-file");
      if (input) {
        input.addEventListener("change", function (event) {
          uploadDrawings(event.target.files);
          event.target.value = "";
        });
      }
      $all("[data-draw-open]").forEach(function (btn) {
        btn.addEventListener("click", function (event) {
          if (event && event.stopPropagation) event.stopPropagation();
          openDrawingViewer(btn.getAttribute("data-draw-open"));
        });
      });
      // V194.8.4 (ТЗ §2): «Скачать» — файл из Storage под исходным именем.
      $all("[data-draw-save]").forEach(function (btn) {
        btn.addEventListener("click", function (event) {
          if (event && event.stopPropagation) event.stopPropagation();
          downloadDrawingFile(btn.getAttribute("data-draw-save"));
        });
      });
      // V194.8.4 (ТЗ §2): открытие по клику на строку реестра.
      $all("[data-draw-row]").forEach(function (node) {
        node.addEventListener("click", function (event) {
          if (event && event.target && event.target.closest &&
              event.target.closest("button, a, input, select, label")) return;
          openDrawingViewer(node.getAttribute("data-draw-row"));
        });
      });
      $all("[data-draw-ai]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          runDrawingAi(btn.getAttribute("data-draw-ai"));
        });
      });
      $all("[data-draw-chat]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          openDrawingChat(btn.getAttribute("data-draw-chat") || "",
            btn.getAttribute("data-draw-code") || "");
        });
      });
      $all("[data-draw-del]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          deleteDrawingTome(btn.getAttribute("data-draw-del"),
            btn.getAttribute("data-draw-file") || "",
            btn.getAttribute("data-draw-title") || "");
        });
      });
      // V194.8.6: если в реестре есть индексируемые чертежи — автообновление.
      if (rows.some(function (row) {
        return String(row.ai_status || "").toLowerCase() === "indexing";
      })) {
        startDrawingAiPolling();
      } else {
        stopDrawingAiPolling();
      }

    } catch (err) {
      console.error("[drawings] реестр не загрузился:", err);
      renderFailure(root, "Реестр чертежей не загрузился",
        (err && err.message ? err.message : String(err)),
        function () { renderDrawings(root); });
    }
  }

  /// V194.8.6: единый бейдж статуса ИИ + текст ошибки (как во Flutter).
  function drawingAiPillHtml(status) {
    var ai = String(status || "").toLowerCase();
    if (ai === "indexed" || ai === "done") return pill("Проиндексирован", "ok");
    if (ai === "indexing") return pill("Анализ…", "info");
    if (ai === "error") return pill("Ошибка", "bad");
    return pill("Не анализировался", "warn");
  }

  function drawingAiCellHtml(row) {
    var error = String((row && row.ai_error) || "").trim();
    return '<span data-draw-ai-cell="' + esc(row && row.id) + '">' +
      drawingAiPillHtml(row && row.ai_status) +
      (error ? '<div class="small" style="color:#B91C1C;margin-top:4px;max-width:220px;">' +
        esc(error.slice(0, 240)) + "</div>" : "") + "</span>";
  }

  function drawingRowHtml(row) {
    var hasFile = !!(String(row.file_path || "").trim() ||
      String(row.file_url || "").trim());
    var aiStatus = String(row.ai_status || "").toLowerCase();
    var indexing = aiStatus === "indexing";
    // V195.6.3 (ТЗ §2): после индексации главное действие — «Чат с ИИ-ПТО»,
    // а «ИИ-анализ» становится спокойной вторичной «Переиндексировать».
    var indexed = aiStatus === "indexed" || aiStatus === "done";
    return '<tr class="drawing-row" data-draw-row="' + esc(row.id) + '">' +
      "<td><strong>" + esc(row.code || "—") + "</strong></td>" +
      "<td>" + esc(row.title || row.file_name || "Чертёж") + "</td>" +
      '<td class="small">' + esc(row.section || "—") + "</td>" +
      '<td class="small">' + esc(row.revision || "—") + "</td>" +
      '<td class="small">' + esc(row.status || "—") + "</td>" +
      "<td>" + drawingAiCellHtml(row) + "</td>" +
      '<td><div class="flex" style="gap:6px;flex-wrap:wrap;">' +
      '<button class="btn btn-outline btn-sm" data-draw-open="' + esc(row.id) +
      '" type="button"' + (hasFile ? "" : " disabled") + ">Открыть</button>" +
      '<button class="btn btn-outline btn-sm" data-draw-save="' + esc(row.id) +
      '" type="button"' + (hasFile ? "" : " disabled") + ">Скачать</button>" +
      '<button class="btn ' + (indexed ? "btn-navy" : "btn-outline") + ' btn-sm" data-draw-chat="' +
      esc(row.id) + '" data-draw-code="' + esc(row.code || "") +
      '" type="button">Чат с ИИ-ПТО</button>' +
      '<button class="btn ' + (indexed ? "btn-outline" : "btn-navy") + ' btn-sm" data-draw-ai="' +
      esc(row.id) + '" type="button"' + (indexing ? " disabled" : "") + ">" +
      (indexing ? "Анализ идёт…" : (indexed ? "Переиндексировать" : "ИИ-анализ")) + "</button>" +
      '<button class="btn btn-danger btn-sm" data-draw-del="' + esc(row.id) +
      '" data-draw-file="' + esc(row.file_path || "") +
      '" data-draw-title="' + esc(row.title || row.file_name || "том") +
      '" type="button">Удалить</button></div></td></tr>';
  }
  // ═════════ V194.8.4 (ТЗ §2): встроенный просмотр чертежей на портале ═════════
  /// Карточка чертежа из текущего реестра (state.drawingRows).
  function drawingRowById(id) {
    var target = String(id == null ? "" : id);
    var list = state.drawingRows || [];
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].id) === target) return list[i];
    }
    return null;
  }

  /// Расширение файла: по file_name, затем по ключу Storage, затем по URL.
  function drawingExt(row) {
    var name = String((row && (row.file_name || row.title)) || "");
    var source = name || String((row && row.file_path) || row.file_url || "");
    var clean = source.split("?")[0].split("#")[0];
    var dot = clean.lastIndexOf(".");
    return dot >= 0 ? clean.slice(dot + 1).toLowerCase() : "";
  }

  /// V195.3 (ТЗ §3.1): формат определяется не только по расширению, но и по
  /// mime_type/file_name/Content-Type — чертежи с телефона часто приходят
  /// без расширения в ключе Storage, из-за чего веб отказывался их показывать.
  function drawingMime(row) {
    var mime = String((row && (row.mime_type || row.content_type || row.file_type)) || "")
      .toLowerCase().trim();
    if (mime && mime.indexOf("/") > 0) return mime;
    var name = String((row && (row.file_name || row.title)) || "").toLowerCase();
    if (/\.pdf(\b|$)/.test(name)) return "application/pdf";
    if (/\.(jpe?g)(\b|$)/.test(name)) return "image/jpeg";
    if (/\.png(\b|$)/.test(name)) return "image/png";
    if (/\.webp(\b|$)/.test(name)) return "image/webp";
    return "";
  }

  function drawingMimeSaysPdf(row) {
    return drawingMime(row).indexOf("pdf") >= 0;
  }

  function drawingIsPdf(row) {
    var ext = drawingExt(row);
    if (ext === "pdf") return true;
    if (ext) return false;
    // Нет расширения ни в имени, ни в ключе — решает mime_type/file_name.
    return drawingMimeSaysPdf(row);
  }

  function drawingIsImage(row) {
    var ext = drawingExt(row);
    if (["jpg", "jpeg", "png", "webp"].indexOf(ext) >= 0) return true;
    if (ext) return false;
    return ["image/jpeg", "image/png", "image/webp"].indexOf(drawingMime(row)) >= 0;
  }

  /// Ссылка на файл: публичный file_url (drawings с телефона/сайта), затем
  /// file_path, для старых записей — signed URL приватного бакета project_rd.
  async function drawingStorageUrl(row) {
    if (!row) return "";
    var direct = String(row.file_url || "").trim();
    var legacyPublic = /\/storage\/v1\/object\/public\/project_rd\/(.+)$/i.exec(direct);
    if (legacyPublic) {
      var legacy = await sb.storage.from("project_rd")
        .createSignedUrl(decodeURIComponent(legacyPublic[1].split("?")[0]), 3600);
      if (!legacy.error && legacy.data) {
        return String(legacy.data.signedUrl || "");
      }
    }
    if (/^https?:\/\//i.test(direct)) return direct;
    var path = String(row.file_path || "").trim();
    if (!path) return "";
    var legacyPath = /\/storage\/v1\/object\/public\/project_rd\/(.+)$/i.exec(path);
    if (legacyPath) {
      var signedLegacy = await sb.storage.from("project_rd")
        .createSignedUrl(decodeURIComponent(legacyPath[1].split("?")[0]), 3600);
      if (!signedLegacy.error && signedLegacy.data) {
        return String(signedLegacy.data.signedUrl || "");
      }
    }
    if (/^https?:\/\//i.test(path)) return path;
    var signed = await sb.storage.from("project_rd").createSignedUrl(path, 3600);
    if (signed.error || !signed.data) {
      console.warn("[drawings] signed URL:", signed.error && signed.error.message);
      return "";
    }
    return String(signed.data.signedUrl || signed.data.signedURL || "");
  }

  /// «Скачать»: файл из Storage под исходным именем.
  async function downloadDrawingFile(id) {
    var row = drawingRowById(id);
    if (!row) { toast("Чертёж не найден в реестре"); return; }
    var url = await drawingStorageUrl(row);
    if (!url) { toast("У файла нет доступной ссылки в облаке", 7000); return; }
    var fileName = String(row.file_name || row.title ||
      ("chertezh." + (drawingExt(row) || "pdf")));
    try {
      var resp = await fetch(url);
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      var blob = await resp.blob();
      var link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      setTimeout(function () { URL.revokeObjectURL(link.href); link.remove(); }, 1000);
      toast("Файл скачан: " + fileName);
    } catch (e) {
      // Резерв: открыть ссылку — браузер сохранит файл сам.
      window.open(url, "_blank", "noopener");
    }
  }

  /// V194.8.6 (ТЗ §2): полноэкранный просмотр чертежа.
  /// PDF — родной просмотрщик браузера в iframe на всю область, без дублирующих
  /// кнопок масштаба/листания; закладки — компактной строкой чипсов.
  function openDrawingViewer(id) {
    var row = drawingRowById(id);
    if (!row) { toast("Чертёж не найден в реестре"); return; }
    var title = String(row.title || row.file_name || row.code || "Чертёж");
    openModal("Просмотр чертежа",
      '<div class="draw-viewer" id="draw-viewer" style="display:flex;flex-direction:column;height:100%;min-height:0;">' +
      '<div class="draw-viewer-head" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0;">' +
      '<div class="draw-viewer-title" title="' + esc(title) + '">' + esc(title) + "</div>" +
      '<div class="draw-viewer-actions">' +
      '<span class="draw-image-tools" id="draw-image-tools"></span>' +
      '<button class="btn btn-outline btn-sm" id="draw-newtab" type="button">' +
      "Открыть в новой вкладке</button>" +
      '<button class="btn btn-navy btn-sm" id="draw-save" type="button">Скачать</button>' +
      '<button class="btn btn-outline btn-sm" id="draw-close" type="button">Закрыть</button>' +
      "</div></div>" +
      '<div class="draw-bookmarks-bar" id="draw-bookmarks">' +
      '<span class="small muted">Закладки: загрузка…</span></div>' +
      '<div class="draw-stage-wrap" style="flex:1;min-height:0;display:flex;">' +
      '<div id="draw-stage" class="draw-stage" style="flex:1;min-height:0;width:100%;display:flex;">' +
      '<div class="muted" style="margin:auto;">Готовим файл…</div></div></div></div>',
      "draw");
    // Защита от кэша CSS: те же размеры дублируются inline.
    var modal = $("#modal");
    if (modal) {
      modal.style.width = "96vw";
      modal.style.maxWidth = "1600px";
      modal.style.height = "92vh";
      modal.style.maxHeight = "92vh";
      modal.style.display = "flex";
      modal.style.flexDirection = "column";
      modal.style.padding = "12px 16px";
      modal.style.overflow = "hidden";
    }
    var body = $("#modal-body");
    if (body) {
      body.style.display = "flex";
      body.style.flexDirection = "column";
      body.style.flex = "1";
      body.style.minHeight = "0";
      body.style.padding = "10px 0 0";
      body.style.overflow = "hidden";
    }
    state.drawingView = {
      row: row, url: "", page: 1, zoom: 100, pages: 0, title: title,
    };
    var close = $("#draw-close");
    if (close) close.addEventListener("click", function () { closeModal(); });
    var save = $("#draw-save");
    if (save) save.addEventListener("click", function () { downloadDrawingFile(id); });
    var newTab = $("#draw-newtab");
    if (newTab) newTab.addEventListener("click", function () {
      var view = state.drawingView || {};
      if (view.url) window.open(view.url, "_blank", "noopener");
      else toast("Ссылка на файл ещё не получена");
    });
    renderDrawingBookmarks(row);
    drawingViewerLoad(row);
  }

  async function drawingViewerLoad(row) {
    var stage = $("#draw-stage");
    if (!stage) return;
    var url = await drawingStorageUrl(row);
    var view = state.drawingView;
    if (!view) return;
    if (!url) {
      stage.innerHTML = '<div class="warn-box" style="margin:auto;">Файл чертежа недоступен: ' +
        "проверьте, что он загружен в облако и у вас есть доступ к организации.</div>";
      return;
    }
    view.url = url;
    drawingViewerRender();
  }

  /// PDF — iframe на всю область (родной тулбар браузера), изображения —
  /// центрированный просмотр с компактными «−» / «+» / «По экрану».
  ///
  /// V195.5 (ТЗ §3.1): файл всегда забирается `fetch`, проверяется сигнатура
  /// (`%PDF`, PNG, JPEG) и оборачивается в Blob с правильным MIME. Signed URL с
  /// `?token=…` и ответ `application/octet-stream` больше не ломают просмотр;
  /// blob-ссылка освобождается при закрытии окна.
  function releaseDrawingBlob() {
    var view = state.drawingView;
    if (!view || !view.blobUrl) return;
    try { URL.revokeObjectURL(view.blobUrl); } catch (e) { /* уже освобождён */ }
    view.blobUrl = "";
  }

  function drawingFetchFallback(message) {
    var stage = $("#draw-stage");
    if (!stage) return;
    stage.innerHTML = '<div class="draw-download-fallback" style="margin:auto;">' +
      '<p class="small muted">' + esc(message || "Файл не открылся") + "</p>" +
      '<button class="btn btn-navy btn-sm" id="draw-fallback-save" type="button">' +
      "Скачать файл</button></div>";
    var fallback = $("#draw-fallback-save");
    if (fallback) fallback.addEventListener("click", function () {
      downloadDrawingFile((state.drawingView && state.drawingView.row || {}).id);
    });
  }

  /// V195.6.3 (ТЗ §2): тип чертежа — по имени, ключу Storage и URL. Название
  /// без расширения («гараж») больше не отправляет файл в «формат не открыть»:
  /// реальный тип определяется сигнатурой содержимого в `loadDrawingBlob`.
  function drawingKindGuess(row) {
    var candidates = [row && row.file_name, row && row.title,
                      row && row.file_path, row && row.file_url];
    for (var index = 0; index < candidates.length; index++) {
      var ext = drawingExt({ file_name: candidates[index] || "" });
      if (!ext) continue;
      if (ext === "pdf") return "pdf";
      if (["png", "jpg", "jpeg", "webp", "bmp", "gif", "tif", "tiff"]
        .indexOf(ext) >= 0) return "image";
    }
    return "auto";
  }

  async function loadDrawingBlob(kind, page) {
    var view = state.drawingView;
    var stage = $("#draw-stage");
    if (!view || !stage) return;
    var base = String(view.url || "").split("#")[0];
    if (!base) { drawingFetchFallback("У файла нет ссылки в облаке"); return; }
    try {
      var resp = await fetch(base, { credentials: "omit", cache: "no-store" });
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      var buffer = await resp.arrayBuffer();
      var head = new Uint8Array(buffer.slice(0, 5));
      var isPdf = head.length >= 4 && head[0] === 0x25 && head[1] === 0x50 &&
        head[2] === 0x44 && head[3] === 0x46;
      var isPng = head.length >= 2 && head[0] === 0x89 && head[1] === 0x50;
      var isJpg = head.length >= 3 && head[0] === 0xFF && head[1] === 0xD8 &&
        head[2] === 0xFF;
      var headerType = String(resp.headers.get("content-type") || "");
      var mime = isPdf ? "application/pdf"
        : (isPng ? "image/png"
          : (isJpg ? "image/jpeg" : (kind === "pdf" ? "application/pdf" : headerType)));
      releaseDrawingBlob();
      var blobUrl = URL.createObjectURL(new Blob([buffer], { type: mime }));
      view.blobUrl = blobUrl;
      // V195.6.3 (ТЗ §2): PDF определяется по сигнатуре `%PDF`, а не по имени.
      // Если в области просмотра ещё нет нужного элемента (тип был неизвестен),
      // он создаётся на месте — файл «гараж» открывается встроенным PDF-вьюером.
      if (isPdf || (kind === "pdf" && !isPng && !isJpg)) {
        if (!document.getElementById("draw-pdf")) {
          stage.innerHTML = '<iframe id="draw-pdf" class="draw-pdf" ' +
            'title="Просмотр чертежа" style="width:100%;height:100%;border:0;' +
            'display:block;background:#ffffff;" src="about:blank"></iframe>';
        }
        var frame = document.getElementById("draw-pdf");
        if (!frame) { drawingFetchFallback("Просмотрщик PDF закрыт"); return; }
        frame.src = blobUrl + "#page=" + Math.max(1, page || 1);
        return;
      }
      if (isPng || isJpg || mime.indexOf("image/") === 0) {
        if (!document.getElementById("draw-image")) {
          stage.innerHTML = '<div class="draw-image-scroll" id="draw-image-scroll" ' +
            'style="flex:1;min-height:0;width:100%;height:100%;overflow:auto;display:flex;' +
            'align-items:center;justify-content:center;background:#0b1220;border-radius:10px;">' +
            '<img class="draw-image" id="draw-image" alt="' + esc(view.title) + '" ' +
            'style="display:block;max-width:100%;max-height:100%;transform-origin:center center;" ' +
            'src="about:blank" /></div>';
          renderDrawingImageTools();
          applyDrawingImageZoom();
        }
        var image = document.getElementById("draw-image");
        if (!image) { drawingFetchFallback("Просмотрщик изображения закрыт"); return; }
        image.src = blobUrl;
        return;
      }
      drawingFetchFallback("Этот формат нельзя показать в браузере напрямую.");
    } catch (error) {
      console.warn("DRAW_BLOB_ERR:", error && error.message);
      drawingFetchFallback("Файл не открылся: " +
        ((error && error.message) || "ошибка сети"));
    }
  }

  function drawingViewerRender() {
    var stage = $("#draw-stage");
    var view = state.drawingView;
    if (!stage || !view) return;
    var row = view.row;
    // V195.6.3 (ТЗ §2): тип определяется по имени/ключу Storage, а при
    // отсутствии расширения — по сигнатуре файла (fetch → %PDF / PNG / JPEG).
    var guess = drawingKindGuess(row);
    if (guess === "pdf") {
      stage.innerHTML = '<iframe id="draw-pdf" class="draw-pdf" title="Просмотр чертежа" ' +
        'style="width:100%;height:100%;border:0;display:block;background:#ffffff;" ' +
        'src="about:blank"></iframe>';
      loadDrawingBlob("pdf", Math.max(1, view.page));
      return;
    }
    if (guess === "image") {
      stage.innerHTML = '<div class="draw-image-scroll" id="draw-image-scroll" ' +
        'style="flex:1;min-height:0;width:100%;height:100%;overflow:auto;display:flex;' +
        'align-items:center;justify-content:center;background:#0b1220;border-radius:10px;">' +
        '<img class="draw-image" id="draw-image" alt="' + esc(view.title) + '" ' +
        'style="display:block;max-width:100%;max-height:100%;transform-origin:center center;" ' +
        'src="about:blank" /></div>';
      renderDrawingImageTools();
      applyDrawingImageZoom();
      loadDrawingBlob("image", 1);
      return;
    }
    stage.innerHTML = '<div id="draw-auto" style="width:100%;height:100%;display:flex;' +
      'align-items:center;justify-content:center;color:#64748B;font-size:13px;">' +
      "Определяем формат файла…</div>";
    loadDrawingBlob("auto", Math.max(1, view.page));
  }


  function renderDrawingImageTools() {
    var box = $("#draw-image-tools");
    if (!box) return;
    box.innerHTML = '<button class="btn btn-outline btn-sm" id="draw-zoom-out" ' +
      'type="button">−</button>' +
      '<button class="btn btn-outline btn-sm" id="draw-zoom-in" type="button">+</button>' +
      '<button class="btn btn-outline btn-sm" id="draw-zoom-fit" type="button">По экрану</button>';
    var out = $("#draw-zoom-out");
    if (out) out.addEventListener("click", function () {
      var view = state.drawingView; if (!view) return;
      view.zoom = Math.max(50, view.zoom - 25); applyDrawingImageZoom();
    });
    var inn = $("#draw-zoom-in");
    if (inn) inn.addEventListener("click", function () {
      var view = state.drawingView; if (!view) return;
      view.zoom = Math.min(300, view.zoom + 25); applyDrawingImageZoom();
    });
    var fit = $("#draw-zoom-fit");
    if (fit) fit.addEventListener("click", function () {
      var view = state.drawingView; if (!view) return;
      view.zoom = 100; applyDrawingImageZoom();
    });
  }

  function applyDrawingImageZoom() {
    var view = state.drawingView;
    var image = $("#draw-image");
    if (!view || !image) return;
    image.style.transform = "scale(" + (view.zoom / 100) + ")";
    var label = $("#draw-zoom-fit");
    if (label) label.textContent = "По экрану (" + view.zoom + "%)";
  }

  // V194.8.6: отдельные кнопки листания/масштаба PDF удалены — используется
  // родной тулбар браузера; закладки переводят iframe на #page=N.



  // ── Закладки чертежей (общая таблица с мобильным приложением) ──
  function drawingBookmarksPanelHtml(rows, error) {
    if (error) {
      return '<span class="small muted">Закладки недоступны: ' + esc(error) + "</span>";
    }
    if (!rows || !rows.length) {
      return '<span class="small muted">Закладок нет — добавьте нужный лист</span>';
    }
    return rows.map(function (row) {
      var page = esc(row.page_number);
      return '<span class="draw-chip">' +
        '<button class="draw-chip-page" data-bookmark-goto="' + page +
        '" type="button" title="Перейти на лист ' + page + '">Лист ' + page + "</button>" +
        '<button class="draw-chip-del" data-bookmark-del="' + esc(row.id) +
        '" type="button" title="Удалить закладку на листе ' + page + '">Удалить</button>' +
        "</span>";
    }).join("");
  }

  async function renderDrawingBookmarks(row) {
    var panel = $("#draw-bookmarks");
    if (!panel || !row) return;
    var res = await loadDrawingBookmarks(row.id);
    panel.innerHTML = drawingBookmarksPanelHtml(res.rows, res.error) +
      '<span class="draw-bookmark-add">' +
      '<input type="number" min="1" id="draw-bookmark-page" placeholder="№" ' +
      'style="width:68px;min-width:68px;flex:0 0 68px;padding:4px 6px;" />' +
      '<button class="btn btn-outline btn-sm" id="draw-bookmark-save" type="button">' +
      "+ Закладка</button></span>";
    var pageInput = $("#draw-bookmark-page");
    if (pageInput && state.drawingView) pageInput.value = state.drawingView.page;
    $all("[data-bookmark-goto]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var view = state.drawingView;
        if (!view) return;
        view.page = Math.max(1, num(btn.getAttribute("data-bookmark-goto")));
        var pageNode = $("#draw-bookmark-page");
        if (pageNode) pageNode.value = view.page;
        drawingViewerRender();
      });
    });
    $all("[data-bookmark-del]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        deleteDrawingBookmark(btn.getAttribute("data-bookmark-del"), row);
      });
    });
    var save = $("#draw-bookmark-save");
    if (save) save.addEventListener("click", function () {
      var node = $("#draw-bookmark-page");
      var page = Math.max(1, num(node && node.value) ||
        (state.drawingView ? state.drawingView.page : 1));
      saveDrawingBookmark(row, page);
    });
  }

  async function loadDrawingBookmarks(drawingId) {
    try {
      var res = await sb.from("project_drawing_bookmarks")
        .select("id, drawing_id, page_number, title, created_at")
        .eq("organization_id", state.orgId)
        .eq("drawing_id", num(drawingId))
        .order("page_number", { ascending: true });
      if (res.error) {
        return { rows: [], error: res.error.message || "таблица закладок недоступна" };
      }
      return { rows: res.data || [], error: "" };
    } catch (e) {
      return { rows: [], error: (e && e.message) || String(e) };
    }
  }

  async function saveDrawingBookmark(row, page) {
    if (!row || !page) return;
    var title = String(row.code || row.title || "Чертёж").trim();
    try {
      var payload = {
        organization_id: state.orgId,
        project_id: num(row.project_id) || null,
        drawing_id: num(row.id),
        user_id: state.userId || null,
        page_number: page,
        title: title + " · лист " + page,
      };
      var res = await sb.from("project_drawing_bookmarks").insert(payload);
      if (res.error) throw res.error;
      toast("Закладка сохранена: лист " + page);
      await renderDrawingBookmarks(row);
    } catch (e) {
      toast("Закладка не сохранена: " + ((e && e.message) || e), 8000);
    }
  }

  async function deleteDrawingBookmark(id, row) {
    if (!id) return;
    try {
      var res = await sb.from("project_drawing_bookmarks").delete()
        .eq("id", num(id)).eq("organization_id", state.orgId);
      if (res.error) throw res.error;
      await renderDrawingBookmarks(row);
    } catch (e) {
      toast("Закладка не удалена: " + ((e && e.message) || e), 8000);
    }
  }





  /// V194.6.2 (ТЗ §5): удаление тома чертежей — запись + файл Storage.
  async function deleteDrawingTome(id, path, title) {
    var drawingId = num(id);
    if (!drawingId) return;
    var label = String(title || "том").trim();
    if (!window.confirm("Удалить том «" + label + "» из чертежей? Индекс и файл будут удалены.")) return;
    var del = await sb.from("project_drawings").delete()
      .eq("id", drawingId).eq("organization_id", state.orgId);
    if (del.error) {
      toast("Не удалось удалить том: " + del.error.message, 9000);
      return;
    }
    if (path) {
      // V194.8.6: удаляем и из публичного drawings (новый формат), и из старого project_rd.
      var targets = [];
      var match = String(path).match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/(.+)$/);
      if (match) {
        targets.push({ bucket: match[1], path: match[2].split("?")[0] });
      } else if (!/^https?:/i.test(path)) {
        targets.push({ bucket: "project_rd", path: path });
        targets.push({ bucket: "drawings", path: path });
      }
      for (var t = 0; t < targets.length; t++) {
        try {
          await sb.storage.from(targets[t].bucket).remove([targets[t].path]);
        } catch (e) { /* файл мог быть удалён */ }
      }
    }
    toast("Том удалён из чертежей");
    renderRoute();
  }

  /// V194.8.5 (ТЗ §1): ключ Storage чертежа — 1 в 1 с мобильным приложением:
  /// `drawing_<timestamp>_<ASCII-имя>.<ext>` в публичном бакете `drawings`.
  function drawingStorageKey(originalName) {
    return "drawing_" + makeSafeStorageFileName(originalName);
  }

  /// «+ Загрузить чертёж»: бакет `drawings`, ASCII-ключ, публичный file_url.
  async function uploadDrawings(files) {
    if (!files || !files.length) return;
    if (!state.orgId) { toast("Организация не определена"); return; }
    var projectId = num(state.activeProjectId) || null;
    var added = 0;
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      var safeKey = drawingStorageKey(file.name);
      try {
        var up = await sb.storage.from("drawings")
          .upload(safeKey, file, {
            upsert: false,
            contentType: file.type || undefined,
          });
        if (up.error) { toast("Чертёж не загружен: " + up.error.message, 7000); continue; }
        // Полная публичная ссылка — ровно как пишет телефон в file_url/file_path.
        var publicRes = sb.storage.from("drawings").getPublicUrl(safeKey);
        var publicUrl = String((publicRes && publicRes.data && publicRes.data.publicUrl) || "");
        var now = new Date();
        var ins = await sb.from("project_drawings").upsert({
          project_id: projectId,
          organization_id: state.orgId,
          code: String(file.name.replace(/\.[^.]+$/, "")).slice(0, 40),
          title: String(file.name).slice(0, 200),
          section: "",
          revision: "",
          date: now.toISOString().slice(0, 10),
          status: "Загружен",
          file_path: publicUrl,
          file_url: publicUrl,
          file_name: String(file.name).slice(0, 200),
          file_size: file.size || 0,
          // CHECK project_drawings_ai_status_check: uploaded|indexing|indexed|error.
          ai_status: "uploaded",
        }, { onConflict: "code" });
        if (ins.error) {
          toast("Запись чертежа не сохранена: " + ins.error.message, 8000);
          continue;
        }
        added++;
      } catch (e) {
        toast("Ошибка загрузки чертежа: " + ((e && e.message) || e), 8000);
      }
    }
    if (added) {
      toast("Чертежей добавлено: " + added);
      renderRoute();
    }
  }

  /// Перевод старой записи (файл в project_rd, file_url пуст) в единый формат:
  /// копия в публичный `drawings` + заполненные file_path/file_url.
  async function repairDrawingStorage(row) {
    var direct = String((row && row.file_url) || "").trim();
    if (/^https?:\/\//i.test(direct)) return row;
    var source = String((row && row.file_path) || "").trim();
    if (!source) return row;
    var currentUrl = await drawingStorageUrl(row);
    if (!currentUrl) return row;
    try {
      var resp = await fetch(currentUrl);
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      var blob = await resp.blob();
      var key = drawingStorageKey(row.file_name || row.title || source.split("/").pop() || "drawing.pdf");
      var up = await sb.storage.from("drawings").upload(key, blob, {
        upsert: false,
        contentType: blob.type || "application/pdf",
      });
      if (up.error) throw up.error;
      var pub = sb.storage.from("drawings").getPublicUrl(key);
      var url = String((pub && pub.data && pub.data.publicUrl) || "");
      if (!url) throw new Error("публичная ссылка не получена");
      var upd = await sb.from("project_drawings").update({
        file_path: url,
        file_url: url,
      }).eq("id", row.id).eq("organization_id", state.orgId);
      if (upd.error) throw upd.error;
      row.file_path = url;
      row.file_url = url;
      console.info("[drawings] legacy-файл перенесён в bucket drawings");
    } catch (e) {
      console.warn("[drawings] repair:", (e && e.message) || e);
    }
    return row;
  }


  /// Открыть файл чертежа: публичная ссылка либо signed URL из Storage.
  async function openDrawingFile(path, url) {
    if (url) { window.open(url, "_blank", "noopener"); return; }
    if (!path) { toast("У чертежа нет файла в облаке"); return; }
    var signed = await sb.storage.from("project_rd").createSignedUrl(path, 3600);
    if (signed.error) { toast("Не удалось открыть чертёж: " + signed.error.message, 7000); return; }
    window.open(signed.data.signedUrl, "_blank", "noopener");
  }

  /// V194.8.6: обновление статуса ИИ у одного чертежа без перерисовки реестра.
  async function refreshDrawingAiRow(drawingId) {
    try {
      var res = await sb.from("project_drawings")
        .select("id, ai_status, ai_error, updated_at")
        .eq("id", drawingId).eq("organization_id", state.orgId).maybeSingle();
      var fresh = res && res.data ? res.data : null;
      if (!fresh) return "";
      var list = Array.isArray(state.drawingRows) ? state.drawingRows : [];
      for (var i = 0; i < list.length; i++) {
        if (String(list[i].id) === String(drawingId)) {
          list[i] = Object.assign({}, list[i], fresh);
          var cell = document.querySelector('[data-draw-ai-cell="' + drawingId + '"]');
          if (cell) cell.outerHTML = drawingAiCellHtml(list[i]);
          var aiBtn = document.querySelector('[data-draw-ai="' + drawingId + '"]');
          if (aiBtn) {
            var indexing = String(fresh.ai_status || "").toLowerCase() === "indexing";
            var indexed = /^(indexed|done)$/i.test(String(fresh.ai_status || ""));
            aiBtn.disabled = indexing;
            // V195.6.3 (ТЗ §2): после индексации кнопка становится вторичной.
            aiBtn.className = "btn " + (indexed ? "btn-outline" : "btn-navy") + " btn-sm";
            aiBtn.textContent = indexing ? "Анализ идёт…"
              : (indexed ? "Переиндексировать" : "ИИ-анализ");
          }
          var chatBtn = document.querySelector('[data-draw-chat="' + drawingId + '"]');
          if (chatBtn) {
            var chatIndexed = /^(indexed|done)$/i.test(String(fresh.ai_status || ""));
            chatBtn.className = "btn " + (chatIndexed ? "btn-navy" : "btn-outline") + " btn-sm";
          }
          break;
        }
      }
      return String(fresh.ai_status || "").toLowerCase();
    } catch (e) {
      console.warn("[drawings] ai status:", (e && e.message) || e);
      return "";
    }
  }

  function stopDrawingAiPolling() {
    if (state.drawingAiTimer) {
      window.clearInterval(state.drawingAiTimer);
      state.drawingAiTimer = null;
    }
  }

  function startDrawingAiPolling() {
    if (state.drawingAiTimer) return;
    state.drawingAiTimer = window.setInterval(async function () {
      var indexing = (state.drawingRows || []).filter(function (row) {
        return String(row.ai_status || "").toLowerCase() === "indexing";
      });
      if (!indexing.length) { stopDrawingAiPolling(); return; }
      for (var i = 0; i < indexing.length; i++) {
        var status = await refreshDrawingAiRow(indexing[i].id);
        if (status === "indexed" || status === "done") {
          toast("Чертёж проиндексирован: откройте «Чат с ИИ-ПТО»");
        } else if (status === "error") {
          var row = drawingRowById(indexing[i].id);
          toast("ИИ-анализ не выполнен: " +
            String((row && row.ai_error) || "ошибка индексации"), 9000);
        }
      }
      var stillIndexing = (state.drawingRows || []).some(function (row) {
        return String(row.ai_status || "").toLowerCase() === "indexing";
      });
      if (!stillIndexing) stopDrawingAiPolling();
    }, 4000);
  }

  /// V194.8.6 (ТЗ §1): «ИИ-анализ» — единый формат файла (drawings + file_url),
  /// статус indexing, запуск воркера и живое обновление статуса/текста ошибки.
  async function runDrawingAi(id) {
    var drawingId = num(id);
    if (!drawingId) return;
    var row = drawingRowById(id);
    if (!row) { toast("Чертёж не найден в реестре"); return; }
    if (String(row.ai_status || "").toLowerCase() === "indexing") {
      toast("Анализ уже идёт — статус обновится автоматически");
      startDrawingAiPolling();
      return;
    }
    // Старые записи сайта (файл в project_rd, file_url пуст) переводим в drawings.
    if (!/^https?:\/\//i.test(String(row.file_url || "").trim())) {
      row = await repairDrawingStorage(row);
    }
    var source = String(row.file_url || "").trim() || String(row.file_path || "").trim();
    if (!/^https?:\/\//i.test(source)) {
      toast("У чертежа нет публичной ссылки (file_url). Загрузите файл заново — " +
        "он попадёт в бакет drawings как в приложении.", 10000);
      return;
    }
    try {
      var upd = await sb.from("project_drawings").update({
        ai_status: "indexing",
        ai_started_at: new Date().toISOString(),
        ai_error: null,
      }).eq("id", drawingId).eq("organization_id", state.orgId);
      if (upd.error) throw upd.error;
      row.ai_status = "indexing";
      row.ai_error = null;
      var list = Array.isArray(state.drawingRows) ? state.drawingRows : [];
      for (var i = 0; i < list.length; i++) {
        if (String(list[i].id) === String(drawingId)) {
          list[i] = Object.assign({}, list[i], { ai_status: "indexing", ai_error: null });
        }
      }
      var cell = document.querySelector('[data-draw-ai-cell="' + drawingId + '"]');
      if (cell) cell.outerHTML = drawingAiCellHtml(row);
      var aiBtn = document.querySelector('[data-draw-ai="' + drawingId + '"]');
      if (aiBtn) { aiBtn.disabled = true; aiBtn.textContent = "Анализ идёт…"; }
      // Будим оба воркера: у сметного и проектного есть rd_indexer.
      [CFG.engineHealthUrl, CFG.projectWorkerHealthUrl].forEach(function (health) {
        var base = String(health || "").replace(/\/health.*$/, "");
        if (!base || typeof fetch !== "function") return;
        fetch(base + "/health", { mode: "no-cors", cache: "no-store" })
          .catch(function () {});
      });
      startDrawingAiPolling();
      toast("ИИ-ПТО взял чертёж в работу — статус обновится автоматически");
    } catch (e) {
      var text = String((e && e.message) || e);
      toast("ИИ-анализ не запущен: " + text, 8000);
    }
  }

  // ═════════ V195.0 (ТЗ §1): Markdown-ответы ИИ-ПТО, таблицы и экспорт ═════════
  /// Реестр отрендеренных таблиц: кнопки «Копировать» / «CSV» работают по индексу.
  var npMdTables = [];

  /// Экранирование уже сделано, остаются только безопасные inline-маркеры.
  function npMdInline(text) {
    var out = esc(String(text == null ? "" : text));
    out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/__([^_]+)__/g, "<strong>$1</strong>");
    out = out.replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener">$1</a>');
    return out;
  }

  function npMdCells(line) {
    var text = String(line || "").trim().replace(/^\|/, "").replace(/\|$/, "");
    return text.split("|").map(function (cell) { return cell.trim(); });
  }

  function npMdSeparator(line) {
    return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(String(line || ""));
  }

  function npMdTableHtml(rows) {
    var index = npMdTables.length;
    npMdTables.push(rows);
    var head = rows[0] || [];
    var body = rows.slice(2);
    var thead = "<thead><tr>" + head.map(function (cell) {
      return "<th>" + npMdInline(cell) + "</th>";
    }).join("") + "</tr></thead>";
    var tbody = "<tbody>" + body.map(function (row) {
      return "<tr>" + head.map(function (_cell, pos) {
        return "<td>" + npMdInline(row[pos] == null ? "" : row[pos]) + "</td>";
      }).join("") + "</tr>";
    }).join("") + "</tbody>";
    return '<div class="md-table-block" data-md-table="' + index + '">' +
      '<div class="md-table-wrap"><table class="md-table">' + thead + tbody +
      "</table></div>" +
      '<div class="md-table-actions">' +
      '<button class="btn btn-outline btn-sm" type="button" data-md-copy="' + index +
      '">Копировать</button>' +
      '<button class="btn btn-outline btn-sm" type="button" data-md-csv="' + index +
      '">Скачать Excel (.csv)</button></div></div>';
  }

  /// Мини-Markdown: абзацы, списки, жирный/курсив, код, заголовки и таблицы.
  function npMdRender(text) {
    var lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
    var html = [];
    var i = 0;
    while (i < lines.length) {
      var line = lines[i];
      if (!line.trim()) { i += 1; continue; }
      if (/^```/.test(line.trim())) {
        var code = [];
        i += 1;
        while (i < lines.length && !/^```/.test(lines[i].trim())) {
          code.push(lines[i]);
          i += 1;
        }
        i += 1;
        html.push('<pre class="md-pre">' + esc(code.join("\n")) + "</pre>");
        continue;
      }
      var heading = line.match(/^\s*(#{1,6})\s+(.*)$/);
      if (heading) {
        var level = heading[1].length;
        html.push("<h" + level + ' class="md-h">' + npMdInline(heading[2]) +
          "</h" + level + ">");
        i += 1;
        continue;
      }
      if (line.indexOf("|") >= 0 && i + 1 < lines.length &&
          npMdSeparator(lines[i + 1])) {
        var rows = [npMdCells(line), npMdCells(lines[i + 1])];
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].indexOf("|") >= 0) {
          rows.push(npMdCells(lines[i]));
          i += 1;
        }
        html.push(npMdTableHtml(rows));
        continue;
      }
      var itemRe = /^\s*(?:[-*+•]|\d+[.)])\s+/;
      if (itemRe.test(line)) {
        var ordered = /^\s*\d+[.)]\s+/.test(line);
        var items = [];
        while (i < lines.length && lines[i].trim() && itemRe.test(lines[i])) {
          items.push("<li>" + npMdInline(lines[i].replace(itemRe, "")) + "</li>");
          i += 1;
        }
        html.push(ordered ? "<ol>" + items.join("") + "</ol>"
          : "<ul>" + items.join("") + "</ul>");
        continue;
      }
      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
        html.push("<hr />");
        i += 1;
        continue;
      }
      var para = [];
      while (i < lines.length && lines[i].trim() &&
             !/^\s*#{1,6}\s+/.test(lines[i]) &&
             !itemRe.test(lines[i]) &&
             !/^```/.test(lines[i].trim())) {
        para.push(lines[i]);
        i += 1;
      }
      if (para.length) {
        html.push("<p>" + npMdInline(para.join("\n")).replace(/\n/g, "<br />") + "</p>");
      } else {
        i += 1;
      }
    }
    return html.join("");
  }


  function npCsvCell(value) {
    var text = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
    if (/[";\r\n]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
    return text;
  }

  function npTableCsv(rows) {
    return (rows || []).map(function (row) {
      return (row || []).map(npCsvCell).join(";");
    }).join("\r\n");
  }

  function npTableTsv(rows) {
    return (rows || []).map(function (row) {
      return (row || []).map(function (cell) {
        return String(cell == null ? "" : cell).replace(/\s+/g, " ").trim();
      }).join("\t");
    }).join("\n");
  }

  function npCopyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      try {
        var node = document.createElement("textarea");
        node.value = text;
        node.style.position = "fixed";
        node.style.opacity = "0";
        document.body.appendChild(node);
        node.select();
        document.execCommand("copy");
        document.body.removeChild(node);
        resolve();
      } catch (e) {
        reject(e);
      }
    });
  }

  /// CSV для Excel: UTF-8 BOM + разделитель «;» — открывается двойным щелчком.
  function npDownloadCsv(rows, name) {
    var blob = new Blob(["\ufeff" + npTableCsv(rows)],
      { type: "text/csv;charset=utf-8;" });
    var link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = name;
    document.body.appendChild(link);
    link.click();
    setTimeout(function () {
      URL.revokeObjectURL(link.href);
      if (link.parentNode) link.parentNode.removeChild(link);
    }, 1500);
  }

  /// Делегированные кнопки таблиц: живут вне перерисовки модалки.
  function npBindMdActions() {
    if (window.__npMdBound) return;
    window.__npMdBound = true;
    document.addEventListener("click", function (event) {
      var target = event.target && event.target.closest
        ? event.target.closest("[data-md-copy],[data-md-csv]") : null;
      if (!target) return;
      event.preventDefault();
      var index = num(target.getAttribute("data-md-copy") ||
        target.getAttribute("data-md-csv"));
      var rows = npMdTables[index];
      if (!rows) return;
      if (target.getAttribute("data-md-copy") != null) {
        npCopyText(npTableTsv(rows)).then(function () {
          toast("Таблица скопирована в буфер обмена");
        }).catch(function () {
          toast("Не удалось скопировать — скачайте CSV", 6000);
        });
        return;
      }
      var stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
      npDownloadCsv(rows, "neyroplan_table_" + stamp + ".csv");
      toast("CSV сохранён — открывается в Excel без настроек");
    });
  }



  /// V195.0 (ТЗ §1): просторное окно чата ИИ-ПТО, Markdown и таблицы.
  ///
  /// История — общая с телефоном: те же `project_ai_chats` / `project_ai_memory`
  /// через Edge Function `project-ai-assistant` (list_chats → load_chat → ask с chat_id).
  function openDrawingChat(drawingId, drawingCode) {
    var code = String(drawingCode || "").trim();
    var row = drawingRowById(drawingId) || {};
    var projectId = num(row.project_id) || num(state.activeProjectId) || 0;
    var history = [];
    var chatId = 0;
    npMdTables = [];
    npBindMdActions();
    openModal("Чат с ИИ-ПТО" + (code ? " · " + code : ""),
      '<div class="np-chat" id="np-chat">' +
      '<div class="np-chat-toolbar">' +
      '<div class="small muted" id="np-chat-status">История синхронизируется ' +
      "с мобильным приложением по этому чертежу.</div>" +
      '<button class="btn btn-outline btn-sm" id="draw-chat-new" type="button">' +
      "Новый диалог / Очистить</button></div>" +
      '<div class="np-chat-log" id="draw-chat-log">' +
      '<div class="np-chat-empty">Задайте вопрос по этому чертежу: состав работ, узлы, ' +
      "спецификации, ведомости, скрытые работы, риски ПТО.</div></div>" +
      '<div class="np-chat-form">' +
      '<textarea id="draw-chat-q" rows="2" placeholder="Кратко: какие окна и двери ' +
      'по этому листу? Shift+Enter — новая строка"></textarea>' +
      '<button class="btn btn-navy" id="draw-chat-send" type="button">Отправить</button>' +
      "</div>" +
      '<div class="np-chat-hint">Enter — отправить · Shift+Enter — перенос строки. ' +
      "Перечни и ведомости приходят таблицей с кнопками «Копировать» и «Скачать Excel»." +
      "</div></div>",
      "chat");
    // Защитные inline-стили: размер окна не зависит от кэша styles.css.
    var modal = document.getElementById("modal");
    if (modal) {
      modal.style.width = "min(1040px, 94vw)";
      modal.style.height = "86vh";
      modal.style.maxHeight = "86vh";
      modal.style.display = "flex";
      modal.style.flexDirection = "column";
      modal.style.overflow = "hidden";
    }
    var bodyNode = document.getElementById("modal-body");
    if (bodyNode) {
      bodyNode.style.padding = "0";
      bodyNode.style.display = "flex";
      bodyNode.style.flexDirection = "column";
      bodyNode.style.minHeight = "0";
      bodyNode.style.height = "100%";
    }
    var log = $("#draw-chat-log");
    var input = $("#draw-chat-q");
    var button = $("#draw-chat-send");
    var newBtn = $("#draw-chat-new");
    var statusNode = $("#np-chat-status");
    if (!button || !log || !input) return;
    function scrollDown() { log.scrollTop = log.scrollHeight; }
    /// V195.0.1: сбой Markdown-парсера не должен ломать чат и сохранение истории.
    function renderAssistant(text) {
      try {
        return npMdRender(text);
      } catch (e) {
        console.warn("md render:", e);
        return '<pre class="md-pre">' + esc(String(text || "")) + "</pre>";
      }
    }
    function append(role, text) {
      var empty = log.querySelector(".np-chat-empty");
      if (empty) empty.remove();
      var block = document.createElement("div");
      block.className = "np-msg np-msg--" + role;
      if (role === "user") {
        block.innerHTML = '<div class="np-msg-role">Вы</div>' +
          '<div class="np-msg-body">' +
          npMdInline(text).replace(/\n/g, "<br />") + "</div>";
      } else if (role === "assistant") {
        block.innerHTML = '<div class="np-msg-role">ИИ-ПТО</div>' +
          '<div class="np-msg-body">' + renderAssistant(text) + "</div>";
      } else {
        block.innerHTML = '<div class="np-msg-body">' + esc(text) + "</div>";
      }
      log.appendChild(block);
      scrollDown();
      return block;
    }
    function appendTyping() {
      var node = document.createElement("div");
      node.className = "np-msg np-msg--assistant np-msg--typing";
      node.id = "np-chat-typing";
      node.innerHTML = '<div class="np-msg-role">ИИ-ПТО</div>' +
        '<div class="np-msg-body"><span class="np-dot"></span>' +
        '<span class="np-dot"></span><span class="np-dot"></span> ' +
        "анализирую РД…</div>";
      log.appendChild(node);
      scrollDown();
      return node;
    }
    function removeTyping() {
      var node = document.getElementById("np-chat-typing");
      if (node && node.parentNode) node.parentNode.removeChild(node);
    }
    function setStatus(text, warn) {
      if (!statusNode) return;
      statusNode.textContent = text;
      statusNode.style.color = warn ? "#B45309" : "";
    }

    // V194.5.6-E / V195.0: история — общая с телефоном (project_ai_chats).
    async function restoreHistory() {
      if (!projectId || !state.orgId) {
        setStatus("Объект не выбран — история не сохраняется, ответы придут сразу.", true);
        return;
      }
      try {
        var listRes = await sb.functions.invoke("project-ai-assistant", {
          body: { action: "list_chats", project_id: projectId, organization_id: state.orgId },
        });
        var chats = (listRes.data && listRes.data.chats) || [];
        var wanted = String(code || "").trim().replace(/\.(pdf|dwg|dxf|xlsx|xls)$/i, "").trim();
        var found = (chats || []).filter(function (chat) {
          var codes = chat.drawing_codes || [];
          if (typeof codes === "string") {
            try { codes = JSON.parse(codes); } catch (e) { codes = []; }
          }
          if (!wanted || !Array.isArray(codes)) return false;
          return codes.some(function (stored) {
            var norm = String(stored || "").trim()
              .replace(/\.(pdf|dwg|dxf|xlsx|xls)$/i, "").trim();
            return norm === wanted;
          });
        })[0];
        if (!found) {
          setStatus("Новый диалог по чертежу " + code + " · сохранится в истории.");
          return;
        }
        chatId = num(found.id);
        var res = await sb.functions.invoke("project-ai-assistant", {
          body: {
            action: "load_chat", chat_id: chatId,
            project_id: projectId, organization_id: state.orgId,
          },
        });
        var messages = (res.data && res.data.messages) || [];
        if (!messages.length) return;
        var hint = log.querySelector(".np-chat-empty");
        if (hint) hint.remove();
        // V195.0.1: Edge Function отдаёт сообщения в хронологическом порядке
        // (order=created_at.asc) — переворачивать нельзя. Дубли одинаковых пар
        // (повторный ретрай) отбрасываем, чтобы лента 1 в 1 совпадала с телефоном.
        var seen = {};
        messages.forEach(function (message) {
          var q = String(message.question_text || "");
          var a = String(message.answer_text || "");
          var key = q + "\u0000" + a;
          if (!q && !a) return;
          if (seen[key]) return;
          seen[key] = true;
          if (q) append("user", q);
          if (a) append("assistant", a);
          history.push({ question: q, answer: a });
        });
        setStatus("История загружена из облака · она же доступна на телефоне.");
      } catch (e) {
        console.warn("draw-chat history:", e);
        setStatus("История недоступна: " + String((e && e.message) || e), true);
      }
    }
    restoreHistory();
    async function ask() {
      var question = String(input.value || "").trim();
      if (!question) return;
      if (!projectId || !state.orgId) {
        append("error", "Вопрос не отправлен: не выбран объект — ИИ-ПТО работает строго " +
          "в периметре проекта. Выберите объект в шапке сайта.");
        return;
      }
      input.value = "";
      append("user", question);
      button.disabled = true;
      button.textContent = "Думаю…";
      appendTyping();
      try {
        var body = {
          action: "ask",
          question: question,
          organization_id: state.orgId,
          project_id: projectId,
          drawing_codes: code ? [code] : [],
          // V195.1.2: тот же ключ, что и в JWT/телефоне — иначе чат сохранялся
          // с user_id = NULL и не находился при повторном открытии окна.
          asked_by: state.userId || "",
        };
        if (chatId > 0) body.chat_id = chatId;
        var res = await sb.functions.invoke("project-ai-assistant", { body: body });
        if (res.error) {
          throw new Error(await edgeFunctionErrorText(res, "ИИ-ПТО недоступен"));
        }
        var payload = res.data || {};
        if (payload.ok === false) {
          throw new Error(String(payload.error || payload.detail ||
            "ИИ-ПТО не выполнил запрос"));
        }
        var answer = String(payload.answer_text || payload.answer || payload.message || "").trim();
        if (!answer) answer = "Ответ не получен — попробуйте переформулировать вопрос.";
        if (num(payload.chat_id)) chatId = num(payload.chat_id);
        history.push({ question: question, answer: answer });
        removeTyping();
        append("assistant", answer);
        if (payload.is_off_topic === true) {
          setStatus("Вопрос вне периметра РД — ответ ограничен правилами ПТО.", true);
        } else if (payload.chat_saved === false) {
          // V195.1.2: честно сообщаем, что история НЕ записалась (и почему).
          setStatus("Ответ получен, но история не сохранена: " +
            String(payload.chat_save_error || "ошибка записи в project_ai_chats"), true);
        } else if (payload.chat_id) {
          setStatus("Сохранено в облаке · диалог доступен и в мобильном приложении.");
        }
      } catch (e) {
        removeTyping();
        append("error", "Ошибка: " + String((e && e.message) || e));
      } finally {
        button.disabled = false;
        button.textContent = "Отправить";
        if (input.focus) input.focus();
      }
    }
    button.addEventListener("click", ask);
    input.addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        ask();
      }
    });
    if (newBtn) {
      newBtn.addEventListener("click", function () {
        if (!window.confirm("Начать новый диалог? Текущая переписка останется в истории.")) {
          return;
        }
        chatId = 0;
        history = [];
        log.innerHTML = '<div class="np-chat-empty">Новый диалог. Задайте вопрос по ' +
          "этому чертежу — ответ сохранится отдельным тредом.</div>";
        setStatus("Новый диалог по чертежу " + code + " · история прежнего сохранена.");
        if (input.focus) input.focus();
      });
    }
    input.focus();
  }

  // ═════════ V194.5.5-C2: Демо-режим «Без организации» и понятные ошибки ═════════
  /// Канонический код роли текущего профиля (DIRECTOR / GUEST / …).
  function orgRoleCode() {
    return normalizeRoleCode(state.profile && state.profile.role);
  }

  /// Владелец объекта и состава команды — владелец платформы или директор.
  function canManageOrg() {
    if (state.isSuper) return true;
    if (!state.orgId) return false;
    return orgRoleCode() === "DIRECTOR";
  }

  /// Аккаунт вошёл, но организация не привязана (исключён или ещё не вступил).
  /// V194.6.3 (доп.): незавершённая регистрация сюда не попадает — у неё свой экран.
  function orgMissing() {
    return !!state.userId && !state.orgId && !state.isSuper && !state.pendingReg;
  }

  /// Понятный блок ошибки с кнопкой «Повторить» вместо вечной «Загрузка…».
  function renderFailure(root, title, detail, retry) {
    root.innerHTML = '<div class="card fail-box">' +
      "<h3>" + esc(title || "Раздел не загрузился") + "</h3>" +
      '<p class="small">' + esc(detail || "Неизвестная ошибка") + "</p>" +
      '<div class="mt-16 flex"><button class="btn btn-navy" id="fail-retry" type="button">' +
      "Повторить</button>" + '<a class="btn btn-outline" href="#/cabinet">В Кабинет</a></div></div>';
    var btn = $("#fail-retry");
    if (btn) {
      btn.addEventListener("click", function () {
        if (typeof retry === "function") retry();
        else renderRoute();
      });
    }
  }

  /// Демо-режим: аккаунт без организации видит только ограниченный экран.
  function renderNoOrgMode(root, options) {
    var opts = options || {};
    root.innerHTML = '<section class="card no-org-mode">' +
      '<span class="no-org-chip">ДЕМО-РЕЖИМ · БЕЗ ОРГАНИЗАЦИИ</span>' +
      '<h2 class="section-title" style="margin:10px 0 6px;">' +
      esc(opts.title || "Ограниченный доступ") + "</h2>" +
      '<p class="small">' + esc(opts.text ||
        "Аккаунт не привязан к организации: объекты, сметы, финансы и чаты недоступны. " +
        "Введите код приглашения от руководителя или создайте свою организацию.") + "</p>" +
      '<div class="no-org-actions mt-16">' +
      '<button class="btn btn-navy" id="no-org-invite" type="button">Ввести код приглашения</button>' +
      '<button class="btn btn-outline" id="no-org-create" type="button">Создать свою организацию</button>' +
      "</div>" +
      '<p class="small muted mt-16">Пока аккаунт без организации, платформа не показывает данные ' +
      "ни одной компании — это защита от утечки чужих смет и финансов.</p></section>";
    var inviteBtn = $("#no-org-invite");
    if (inviteBtn) inviteBtn.addEventListener("click", function () { openInviteCodeModal(""); });
    var createBtn = $("#no-org-create");
    if (createBtn) createBtn.addEventListener("click", openCreateOrgModal);
  }


  /// Обновление состояния после смены организации (вход по коду / своя компания).
  async function refreshAfterOrgChange() {
    try { await loadProfile(); } catch (e) { /* профиль подтянется позже */ }
    try { await loadMyPermissions(); } catch (e) { /* права не блокируют вход */ }
    applyNavPermissions();
    state.projects = [];
    state.projectsError = "";
    state.activeProjectId = 0;
    try { localStorage.removeItem("np_active_project"); } catch (e) {}
    renderSessionBadge();
    if (state.orgId) {
      try { await loadProjectsList(); } catch (e) { /* список перечитает Кабинет */ }
    }
    renderRoute();
  }

  /// Ввод кода приглашения для аккаунта без организации.
  function openInviteCodeModal(prefill) {
    openModal("Ввод кода приглашения",
      '<p class="small muted">Код выдаёт руководитель организации в разделе «Команда».</p>' +
      '<label class="field"><span>Код приглашения</span>' +
      '<input type="text" id="join-code" autocomplete="off" placeholder="6–12 символов" value="' +
      esc(prefill || "") + '" /></label>' +
      '<div class="small" id="join-error" style="color:#B91C1C;min-height:18px;"></div>' +
      '<div class="mt-16 flex"><button class="btn btn-navy" id="join-submit" type="button">' +
      "Присоединиться</button>" +
      '<button class="btn btn-outline" id="join-create" type="button">Создать свою организацию</button>' +
      "</div>");
    var createBtn = $("#join-create");
    if (createBtn) createBtn.addEventListener("click", openCreateOrgModal);
    var submit = $("#join-submit");
    if (submit) {
      submit.addEventListener("click", function () {
        joinOrganizationByCode($("#join-code") ? $("#join-code").value : "");
      });
    }
    var input = $("#join-code");
    if (input) {
      input.focus();
      input.addEventListener("keydown", function (event) {
        if (event.key === "Enter") joinOrganizationByCode(input.value);
      });
    }
  }

  /// RPC accept_invitation: организация и роль ГОСТЬ подставляются автоматически.
  async function joinOrganizationByCode(code) {
    var clean = String(code || "").trim().toUpperCase();
    var errorNode = $("#join-error");
    var btn = $("#join-submit");
    if (!clean) {
      if (errorNode) errorNode.textContent = "Введите код приглашения";
      return;
    }
    if (btn) { btn.disabled = true; btn.textContent = "Присоединяемся…"; }
    if (errorNode) errorNode.textContent = "";
    try {
      var res = await sb.rpc("accept_invitation", { p_code: clean });
      if (res.error) throw new Error(res.error.message || "RPC недоступен");
      var payload = res.data || {};
      if (payload && payload.success === false) {
        throw new Error(payload.message || "Код приглашения недействителен");
      }
      closeModal();
      toast("Организация подключена — добро пожаловать в команду");
      await refreshAfterOrgChange();
    } catch (e) {
      var text = String((e && e.message) || e);
      if (errorNode) errorNode.textContent = "Не удалось присоединиться: " + text;
      else toast("Не удалось присоединиться: " + text, 7000);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Присоединиться"; }
    }
  }

  /// Создание своей организации прямо из Демо-режима.
  function openCreateOrgModal() {
    openModal("Создание организации",
      '<p class="small muted">Организация, первый объект и профиль директора создаются одной ' +
      "операцией — после этого откроется полный Кабинет.</p>" +
      '<label class="field"><span>Название организации</span>' +
      '<input type="text" id="new-org-name" autocomplete="off" placeholder="ООО «СтройИнвест»" /></label>' +
      '<label class="field"><span>Первый объект</span>' +
      '<input type="text" id="new-org-project" value="Основной объект" /></label>' +
      '<label class="field"><span>ФИО руководителя</span>' +
      '<input type="text" id="new-org-director" value="' +
      esc((state.profile && state.profile.full_name) || "") + '" /></label>' +
      '<div class="small" id="new-org-error" style="color:#B91C1C;min-height:18px;"></div>' +
      '<div class="mt-16 flex"><button class="btn btn-navy" id="new-org-submit" type="button">' +
      "Создать организацию</button></div>");
    var submit = $("#new-org-submit");
    if (submit) submit.addEventListener("click", createMyOrganization);
    var nameInput = $("#new-org-name");
    if (nameInput) nameInput.focus();
  }

  /// RPC create_my_organization: SECURITY DEFINER, user_id всегда auth.uid().
  async function createMyOrganization() {
    var name = String(($("#new-org-name") || {}).value || "").trim();
    var projectName = String(($("#new-org-project") || {}).value || "").trim();
    var director = String(($("#new-org-director") || {}).value || "").trim();
    var errorNode = $("#new-org-error");
    var btn = $("#new-org-submit");
    if (!name) {
      if (errorNode) errorNode.textContent = "Укажите название организации";
      return;
    }
    if (btn) { btn.disabled = true; btn.textContent = "Создаём…"; }
    if (errorNode) errorNode.textContent = "";
    try {
      var res = await sb.rpc("create_my_organization", {
        company_name: name,
        initial_project_name: projectName || "Основной объект",
        director_name: director || null,
      });
      if (res.error) throw new Error(res.error.message || "RPC недоступен");
      closeModal();
      toast("Организация создана");
      await refreshAfterOrgChange();
    } catch (e) {
      var text = String((e && e.message) || e);
      if (errorNode) errorNode.textContent = "Не удалось создать организацию: " + text;
      else toast("Не удалось создать организацию: " + text, 7000);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Создать организацию"; }
    }
  }


  function estimateStatusPill(status) {
    var map = {
      uploaded: ["Загружена", "info"],
      queued: ["В очереди", "warn"], processing: ["Обработка", "info"],
      done: ["Готово", "ok"], failed: ["Ошибка", "bad"], error: ["Ошибка", "bad"],
      cancelled: ["Отменена", "navy"],
    };
    var pair = map[status] || [status || "—", "navy"];
    return pill(pair[0], pair[1]);
  }

  // ═════════ V194.5.5-web (ТЗ §2): Кабинет организации — 3 этажа + сводка ═════════

  /// Сметы организации для Кабинета (таблица живёт в разделе «Сметы»).
  ///
  /// V195.0.2 (ТЗ §2.2): строгий фильтр по организации + активному объекту —
  /// ровно как в приложении (`EstimateQueueMonitor.jobsForScope`). Раньше запрос
  /// тянул ВСЕ строки `estimate_jobs` (RLS и так режет по организации) без
  /// привязки к объекту, поэтому список на сайте не совпадал с телефоном.
  async function cabinetJobs() {
    try {
      var query = sb.from("estimate_jobs").select("*")
        .order("created_at", { ascending: false }).limit(60);
      if (state.orgId) query = query.eq("organization_id", state.orgId);
      var res = await query;
      if (res.error) return [];
      var rows = res.data || [];
      var project = activeProject();
      var projectId = project ? num(project.id) : 0;
      if (!projectId) return rows;
      // Смета принадлежит объекту по object_id (колонки project_id в
      // estimate_jobs нет — проверено по information_schema). Сметы без
      // object_id — наследие старых загрузок: показываем их только если у
      // организации ровно один объект (иначе список не совпал бы с телефоном).
      var singleProject = (state.projects || []).length === 1;
      return rows.filter(function (job) {
        var jobProjectId = num(job.object_id) || num(job.project_id);
        if (!jobProjectId) return singleProject;
        return jobProjectId === projectId;
      });
    } catch (e) {
      return [];
    }
  }

  /// Сметы, относящиеся к активному объекту (V195.0.2: привязка по object_id).
  function cabinetJobsForProject(jobs, projectId) {
    var list = jobs || [];
    var withProject = list.filter(function (job) {
      return !!(num(job.object_id) || num(job.project_id));
    });
    if (!projectId || !withProject.length) return list;
    return withProject.filter(function (job) {
      return (num(job.object_id) || num(job.project_id)) === num(projectId);
    });
  }

  /// Итоги по сметам объекта. V195.0.2 (ТЗ §2.3): маржа — налоговая
  /// (та же формула, что в карточке разбора и в колонке таблицы смет).
  function cabinetMoneyTotals(jobs) {
    var contract = 0, market = 0, profit = 0;
    (jobs || []).forEach(function (job) {
      contract += num(job.contract_total);
      market += num(job.market_total);
      var percent = jobMarginPercentHonest(job);
      profit += num(job.contract_total) * percent / 100;
    });
    var margin = contract > 0 ? (profit / contract) * 100 : 0;
    return { contract: contract, market: market, margin: margin };
  }

  async function cabinetGprPercent(projectId) {
    if (!projectId || !state.orgId) return 0;
    try {
      var res = await sb.from("gpr_stages")
        .select("plan_volume, fact_volume")
        .eq("organization_id", state.orgId)
        .eq("project_id", num(projectId));
      if (res.error || !res.data) return 0;
      var plan = 0, fact = 0;
      res.data.forEach(function (row) {
        plan += num(row.plan_volume);
        fact += num(row.fact_volume);
      });
      if (plan <= 0) return 0;
      return Math.max(0, Math.min(100, Math.round((fact / plan) * 100)));
    } catch (e) {
      return 0;
    }
  }

  async function cabinetTomesCount() {
    if (!state.orgId) return 0;
    try {
      // V194.5.5-C2.1: в public.project_calc_tomes организация хранится в
      // колонке org_id (колонки organization_id в таблице нет) — прежний
      // фильтр давал PostgREST 400 «column ... organization_id does not exist».
      var res = await sb.from("project_calc_tomes")
        .select("id", { count: "exact", head: true })
        .eq("org_id", state.orgId);
      if (res && !res.error) return num(res.count);
      if (res && res.error) {
        console.warn("[tomes] счётчик томов не получен:", res.error.message);
      }
    } catch (e) { /* нет таблицы/доступа — показываем 0 */ }
    return 0;
  }

  async function cabinetShiftsCount(days) {
    var since = new Date(Date.now() - num(days || 7) * 86400000).toISOString().slice(0, 10);
    try {
      var res = await sb.from("shift_items")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", state.orgId)
        .gte("shift_date", since);
      if (res && !res.error) return num(res.count);
    } catch (e) { /* таблица смен ещё не создана */ }
    return 0;
  }

  async function cabinetCounts(jobs) {
    var project = activeProject();
    var projectId = project ? num(project.id) : 0;
    var totals = cabinetMoneyTotals(cabinetJobsForProject(jobs, projectId));
    var counts = {
      jobsReady: (jobs || []).filter(function (job) { return job.status === "done"; }).length,
      jobsActive: (jobs || []).filter(function (job) {
        return job.status === "queued" || job.status === "processing";
      }).length,
      tomes: 0,
      gpr: 0,
      shifts: 0,
      contract: totals.contract,
      market: totals.market,
      margin: totals.margin,
    };
    counts.tomes = await cabinetTomesCount();
    counts.gpr = await cabinetGprPercent(projectId);
    counts.shifts = await cabinetShiftsCount(7);
    return counts;
  }

  async function renderCabinet(root) {
    root.innerHTML = '<div class="muted">Загрузка кабинета…</div>';
    if (!(await requireAuth(root))) return;
    if (orgMissing()) {
      // V194.5.5-C2 (ТЗ §3): исключённый сотрудник видит ограниченный Демо-режим.
      renderNoOrgMode(root, { title: "Кабинет в Демо-режиме" });
      return;
    }
    try {
      await loadProjectsList();
      try { await loadMyPermissions(); } catch (e) { /* права не блокируют кабинет */ }
      var jobs = await cabinetJobs();
      var counts = await cabinetCounts(jobs);
      state.cabinetJobs = jobs;
      state.cabinetCounts = counts;
      renderCabinetShell(root, jobs, counts);
      loadCabinetSubscription();
      try {
        if (typeof refreshChatUnread === "function") {
          refreshChatUnread().then(function () {
            var chatCell = $("#cab-chat-value");
            if (chatCell) chatCell.textContent = String(state.chatUnread || 0);
          }).catch(function () { /* счётчик не критичен */ });
        }
      } catch (badgeError) {
        console.warn("[badges]", badgeError);
      }
    } catch (err) {
      root.innerHTML = '<div class="warn-box">Кабинет не загрузился: ' +
        esc(err && err.message ? err.message : err) + "</div>";
    }
  }

  // ═════════ V194.6.0 (ТЗ §4): «Мой тариф и лимиты» в кабинете ═════════
  async function loadCabinetSubscription() {
    var box = $("#cab-subscription");
    if (!box || !num(state.orgId)) return;
    var res = await sb.rpc("get_org_subscription_summary", { p_org_id: num(state.orgId) });
    if (!box.isConnected) return;
    if (res.error || !res.data) {
      box.innerHTML = '<div class="small muted">Тариф не загрузился: ' +
        esc(res.error ? res.error.message : "нет данных") + "</div>";
      return;
    }
    var summary = res.data;
    box.innerHTML = cabinetSubscriptionHtml(summary);
    bindCabinetSubscription(summary);
  }

  function subLimitValue(limits, usage, limitKey, usedKey) {
    var limit = num(limits && limits[limitKey]);
    var used = num(usage && usage[usedKey]);
    return { limit: limit, used: used };
  }

  function subBarHtml(title, used, limit, suffix) {
    var unlimited = limit < 0;
    var ratio = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
    var color = ratio >= 90 ? "#EF4444" : (ratio >= 70 ? "#F59E0B" : "#38BDF8");
    return '<div class="sub-bar"><div class="sub-bar-head"><span>' + esc(title) +
      "</span><strong>" + (unlimited ? "Безлимит" : used + (suffix || "") + " / " + limit) +
      "</strong></div>" +
      '<div class="sub-bar-track"><i style="width:' + (unlimited ? 0 : ratio) +
      "%;background:" + color + ';"></i></div></div>';
  }

  function cabinetSubscriptionHtml(summary) {
    var limits = summary.limits || {};
    var usage = summary.usage || {};
    var unlimited = !!summary.is_unlimited_override;
    var readOnly = !!summary.is_read_only;
    var days = num(summary.days_left);
    var statusColor = unlimited ? "#0284C7" : (readOnly ? "#DC2626"
      : (summary.plan_code === "trial" ? "#D97706" : "#10B981"));
    var statusText = unlimited ? "Безлимит (активирован администратором)"
      : (readOnly ? "Подписка истекла — только чтение"
        : (summary.plan_code === "trial" ? "Триал" : "Активен"));
    var expires = String(summary.plan_expires_at || "").slice(0, 10);
    var expiresText = expires
      ? "до " + expires.slice(8, 10) + "." + expires.slice(5, 7) + "." + expires.slice(0, 4)
      : "—";
    var metrics = [
      ["Сметы", "estimates_limit", "estimates_used", " / мес"],
      ["Тома ПД/РД", "pd_tomes_limit", "pd_tomes_used", " / мес"],
      ["Вопросы ИИ (ПТО и Юрист)", "ai_chat_limit", "ai_chat_used", " / мес"],
      ["Чеки OCR", "ocr_limit", "ocr_used", " / мес"],
      ["ИИ-юрист (договоры)", "legal_checks_limit", "legal_checks_used", " / мес"],
      ["Биржа объявлений", "marketplace_posts_limit", "marketplace_posts_used", " / мес"],
    ];
    return '<div class="flex-between"><div><div class="small muted">МОЙ ТАРИФ И ЛИМИТЫ</div>' +
      '<div class="sub-plan">' + esc(summary.plan_title || "Триал") +
      ' <span class="sub-status" style="background:' + statusColor + '22;color:' + statusColor +
      ";border:1px solid " + statusColor + '55;">' + esc(statusText) + "</span></div></div>" +
      '<button class="btn btn-outline btn-sm" id="sub-refresh" type="button">Обновить</button></div>' +
      (unlimited
        ? '<div class="sub-days sub-days--unlimited">Безлимит · ' + esc(expiresText) + "</div>"
        : '<div class="sub-days' + (days <= 3 ? " sub-days--warn" : "") + '">Осталось ' +
          days + " дн. <span>" + esc(expiresText) + "</span></div>") +
      (readOnly
        ? '<div class="warn-box mt-8">Данные не удалены: КС-2, КС-3, АОСР, КП и договоры можно ' +
          "открыть и скачать. Новые объекты и ИИ-операции доступны после продления тарифа.</div>"
        : "") +
      '<div class="sub-bars">' +
      metrics.map(function (item) {
        var pair = subLimitValue(limits, usage, item[1], item[2]);
        return subBarHtml(item[0], pair.used, pair.limit, item[3]);
      }).join("") +
      subBarHtml("Объекты", num(summary.objects_used), num(limits.max_objects), "") +
      subBarHtml("Сотрудники", num(summary.employees_used), num(limits.max_employees), "") +
      subBarHtml("Хранилище", num(usage.storage_mb_used), num(limits.storage_mb), " МБ") +
      "</div>" +
      '<div class="flex mt-8" style="flex-wrap:wrap;gap:8px;">' +
      '<button class="btn btn-navy btn-sm" id="sub-plan-btn" type="button">Сменить тариф / Продлить</button>' +
      (summary.ai_topup_available
        ? '<button class="btn btn-outline btn-sm" id="sub-ai-btn" type="button">Обновить лимит ИИ (' +
          num(summary.ai_reset_price_rub) + " ₽)</button>"
        : "") +
      (num(summary.extra_storage_gb_price_rub) > 0
        ? '<button class="btn btn-outline btn-sm" id="sub-storage-btn" type="button">+ Хранилище (' +
          num(summary.extra_storage_gb_price_rub) + " ₽/ГБ)</button>"
        : "") +
      "</div>" +
      ((summary.custom_dev_available || unlimited)
        ? '<div class="sub-extra"><strong>Интеграции (1С / Банк) и индивидуальная доработка</strong>' +
          '<div class="small muted">Разработаем дополнительный функционал под задачи вашей компании ' +
          "при наличии технической возможности — включая обмен с 1С и банковскими сервисами.</div>" +
          '<button class="btn btn-outline btn-sm mt-8" id="sub-dev-btn" type="button">Оставить запрос</button></div>'
        : "");
  }

  function cabinetObjectCard(project) {

  function bindCabinetSubscription(summary) {
    var refresh = $("#sub-refresh");
    if (refresh) refresh.addEventListener("click", loadCabinetSubscription);
    var planBtn = $("#sub-plan-btn");
    if (planBtn) planBtn.addEventListener("click", function () { openPlanRequestModal(summary); });
    var aiBtn = $("#sub-ai-btn");
    if (aiBtn) aiBtn.addEventListener("click", function () {
      submitBillingRequest({
        request_type: "ai_reset",
        target_plan_code: summary.plan_code,
        billing_period: summary.billing_period || "monthly",
        amount_rub: num(summary.ai_reset_price_rub),
        comment: "Обновление месячного лимита ИИ",
      }, "Заявка на обновление лимита ИИ отправлена");
    });
    var storageBtn = $("#sub-storage-btn");
    if (storageBtn) storageBtn.addEventListener("click", function () {
      openStorageRequestModal(summary);
    });
    var devBtn = $("#sub-dev-btn");
    if (devBtn) devBtn.addEventListener("click", function () {
      openCustomDevModal(summary);
    });
  }

  /// Заявка на оплату/счёт + фоновое письмо на neyroplan@mail.ru.
  async function submitBillingRequest(payload, successText) {
    var body = Object.assign({
      org_id: num(state.orgId) || null,
      user_id: state.userId || null,
      status: "new",
      org_name: state.orgName || "",
      contact_email: state.userEmail || "",
    }, payload);
    var res = await sb.from("billing_requests").insert(body);
    if (res.error) { toast("Заявка не сохранена: " + res.error.message, 7000); return false; }
    notifyBilling(body);
    toast(successText || "Заявка отправлена — счёт придёт на e-mail организации", 7000);
    return true;
  }

  function notifyBilling(body) {
    var endpoint = supportEndpoint();
    if (!endpoint) return;
    var message = "Заявка: " + (body.request_type || "") +
      "\nТариф: " + (body.target_plan_code || "—") +
      "\nПериод: " + (body.billing_period || "monthly") +
      "\nДоп. ГБ: " + (body.extra_gb || 0) +
      "\nСумма: " + (body.amount_rub || 0) + " ₽" +
      "\nОрганизация: " + (body.org_name || "—") +
      "\nКомментарий: " + (body.comment || "—");
    try {
      fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: "support",
          name: body.org_name || "",
          email: body.contact_email || SUPPORT_EMAIL,
          org_name: body.org_name || "",
          message: message,
          app_version: String(CFG.release || ""),
          platform: "web",
          page_url: String(location.href || "").slice(0, 500),
          user_id: state.userId || null,
          organization_id: num(state.orgId) || null,
        }),
      }).catch(function () {});

  function openPlanRequestModal(summary) {
    var options = TARIFF_MATRIX.map(function (plan) {
      return '<option value="' + esc(plan.code) + '"' +
        ((summary.plan_code || "trial") === plan.code ? " selected" : "") + ">" +
        esc(plan.title) + " — " + rubText(plan.price) + "/мес</option>";
    }).join("");
    openModal("Сменить тариф / Продлить",
      '<label class="field"><span>Тариф</span><select id="pr-plan">' + options + "</select></label>" +
      '<label class="field mt-8"><span>Период</span><select id="pr-period">' +
      '<option value="monthly"' + (summary.billing_period !== "yearly" ? " selected" : "") +
      ">Помесячно</option>" +
      '<option value="yearly"' + (summary.billing_period === "yearly" ? " selected" : "") +
      ">За год (−20 %)</option></select></label>" +
      '<label class="field mt-8"><span>Комментарий для счёта</span>' +
      '<input type="text" id="pr-comment" placeholder="Реквизиты, пожелания" /></label>' +
      '<p class="small muted mt-8">Оплата картой, по СБП или по счёту для ООО и ИП. ' +
      "Счёт придёт на e-mail организации.</p>" +
      '<div class="flex mt-16"><button class="btn btn-navy" id="pr-send" type="button">' +
      "Оформить заявку</button></div>");
    $("#pr-send").addEventListener("click", async function () {
      var plan = tariffPlan($("#pr-plan").value);
      var period = $("#pr-period").value;
      var comment = String($("#pr-comment") ? $("#pr-comment").value : "").trim();
      closeModal();
      await submitBillingRequest({
        request_type: summary.is_expired ? "renew" : "upgrade",
        target_plan_code: plan.code,
        billing_period: period,
        amount_rub: period === "yearly" ? plan.yearlyTotal : plan.price,
        comment: comment,
      }, "Заявка на тариф «" + plan.title + "» отправлена");
    });
  }

  function openStorageRequestModal(summary) {
    var price = num(summary.extra_storage_gb_price_rub) || 50;
    openModal("Дополнительное хранилище",
      '<label class="field"><span>Сколько ГБ добавить</span>' +
      '<input type="number" min="1" step="1" id="st-gb" value="5" /></label>' +
      '<p class="small muted mt-8">' + esc(summary.storage_label || "") +
      " · " + price + " ₽ за 1 ГБ/мес</p>" +
      '<div class="flex mt-16"><button class="btn btn-navy" id="st-send" type="button">' +
      "Отправить заявку</button></div>");
    $("#st-send").addEventListener("click", async function () {
      var gb = Math.max(1, Math.round(num($("#st-gb") ? $("#st-gb").value : 0)));
      closeModal();
      await submitBillingRequest({
        request_type: "storage_addon",
        target_plan_code: summary.plan_code,
        billing_period: summary.billing_period || "monthly",
        extra_gb: gb,
        amount_rub: gb * price,
        comment: "Расширение хранилища на " + gb + " ГБ",
      }, "Заявка на " + gb + " ГБ отправлена");
    });
  }

  function openCustomDevModal(summary) {
    openModal("Индивидуальная доработка / интеграции",
      '<p class="small">Опишите задачу: интеграция с 1С, банковские сервисы, отчёты под вашу ' +
      "компанию. Ответим с neyroplan@mail.ru и предложим решение.</p>" +
      '<label class="field mt-8"><span>Задача</span>' +
      '<textarea id="cd-comment" rows="3" placeholder="Что нужно доработать"></textarea></label>' +
      '<div class="flex mt-16"><button class="btn btn-navy" id="cd-send" type="button">' +
      "Оставить запрос</button></div>");
    $("#cd-send").addEventListener("click", async function () {
      var comment = String($("#cd-comment") ? $("#cd-comment").value : "").trim();
      closeModal();
      await submitBillingRequest({
        request_type: "custom_dev",
        target_plan_code: summary.plan_code,
        billing_period: summary.billing_period || "monthly",
        amount_rub: 0,
        comment: comment,
      }, "Запрос на доработку отправлен");
    });
  }

    } catch (e) { /* письмо не должно ломать заявку */ }
  }

    // V194.8.2 (ТЗ §2): своё фото объекта → тёмный оверлей и белый текст;
    // без фото → класс .project-card--default-cover (светлая стеклянная обложка).
    var ownCover = objectCoverUrl(project);
    var active = num(project.id) === num(state.activeProjectId);
    var camera = String(project.camera_stream_url || "").trim();
    var address = [project.city, project.address].filter(function (value) {
      return String(value || "").trim();
    }).join(" · ");
    return '<div class="cab-object' + (active ? " is-active" : "") +
      (ownCover ? "" : " project-card--default-cover") + '"' +
      ' data-cab-object="' + esc(project.id) + '"' +
      (ownCover ? ' style="background-image:url(\'' + esc(ownCover) + '\');"' : "") + ">" +
      '<div class="cab-object-shade"></div>' +
      '<div class="cab-object-body">' +
      (active ? '<span class="cab-active-flag">АКТИВНЫЙ ОБЪЕКТ</span>' : "") +
      '<div class="cab-object-title">' + esc(project.name || "Объект без названия") + "</div>" +
      '<div class="cab-object-sub">' + esc(address || "адрес не задан") + "</div>" +
      '<div class="cab-object-actions">' +
      '<button class="btn btn-glass btn-sm" data-cab-passport="' + esc(project.id) +
      '" type="button">Паспорт</button>' +
      '<button class="btn btn-glass btn-sm" data-cab-photos="' + esc(project.id) +
      '" type="button">Фотоотчёт</button>' +
      '<button class="btn btn-glass btn-sm" data-cab-camera="' + esc(project.id) +
      '" type="button"' + (camera ? "" : " disabled") + ">Камера</button>" +
      "</div></div></div>";
  }

  // ═════════ V194.5.5-C1 (ТЗ §1.4): объёмные плитки Кабинета ═════════
  // Иконки — инлайновый SVG (без внешних спрайтов): белая обводка, без заливки.

  /// Медальоны ИИ-плиток (правый верхний угол, 44×44).
  var AI_MEDAL_ICONS = {
    estimates: '<rect x="4" y="3" width="16" height="18" rx="2.6"/>' +
      '<path d="M8 8h8M8 12h8M8 16h4"/>',
    project: '<rect x="3.5" y="4" width="17" height="16" rx="1.8"/>' +
      '<path d="M3.5 9.5h17M9.5 4v16"/><path d="M13 20l7.5-7.5V20z"/>',
    contracts: '<path d="M12 3l7.2 3.1v5.6c0 4.1-2.9 7.3-7.2 9.3-4.3-2-7.2-5.2-7.2-9.3V6.1z"/>' +
      '<path d="M8.8 12.1l2.3 2.3 4.3-4.4"/>',
    rates: '<path d="M11.2 3.5h6.6a2.2 2.2 0 0 1 2.2 2.2v6.6L11.6 20.8 3.2 12.4z"/>' +
      '<path d="M15.4 7.6v5.2M13.8 9.1h3a1.3 1.3 0 0 1 0 2.6h-3M13.8 11.7h3.2"/>',
    // V194.5.6-B (ТЗ §2): карточка «Чертежи» — лист с рамкой и осевыми линиями.
    drawings: '<rect x="3.5" y="4" width="17" height="16" rx="1.6"/>' +
      '<path d="M3.5 8.5h17M3.5 15.5h17M8.6 4v16M15.4 4v16"/>' +
      '<path d="M5.8 6.2h1.4M16.8 17.8h1.4"/>'
  };

  function aiMedalHtml(kind) {
    return '<span class="ai-medal" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24" focusable="false">' +
      (AI_MEDAL_ICONS[kind] || "") + "</svg></span>";
  }

  /// Бейджи нижних плиток (левый верхний угол, 38×38).
  var OPS_BADGE_ICONS = {
    gpr: '<path d="M4 19.5V4.5"/><path d="M4 19.5h16"/>' +
      '<path d="M7.5 15.5l3.6-3.9 3 2.9 4.4-5.2"/>',
    works: '<path d="M6.5 3.5h8l4 4v13h-12z"/><path d="M14.5 3.5v4h4"/>' +
      '<path d="M9 13l2.2 2.2 4-4.2"/>',
    shifts: '<path d="M5.5 4.5h10a2 2 0 0 1 2 2v13h-10a2 2 0 0 1-2-2z"/>' +
      '<path d="M8.5 8.5h6.5M8.5 12h6.5M8.5 15.5h4"/>',
    finance: '<path d="M3.5 7.5h13a3 3 0 0 1 3 3v6a2 2 0 0 1-2 2h-12a2 2 0 0 1-2-2z"/>' +
      '<path d="M3.5 7.5l3-3.5h9"/><path d="M16.5 13.5h1.5"/>' +
      '<path d="M9 11v5M7.6 12.4h2.8M7.6 14.2h2.8"/>',
    team: '<circle cx="9" cy="8.5" r="3"/>' +
      '<path d="M3.5 20c0-3.2 2.5-5.6 5.5-5.6s5.5 2.4 5.5 5.6"/>' +
      '<circle cx="17.4" cy="10" r="2.3"/><path d="M15.6 20c0-2.4 1-4.2 2.5-5"/>',
    // V194.5.6-B (ТЗ §2): компактная плашка «База расценок компании».
    rates: '<path d="M11.2 3.5h6.6a2.2 2.2 0 0 1 2.2 2.2v6.6L11.6 20.8 3.2 12.4z"/>' +
      '<path d="M15.4 7.6v5.2M13.8 9.1h3a1.3 1.3 0 0 1 0 2.6h-3"/>'
  };

  function opsBadgeHtml(kind) {
    return '<span class="ops-badge" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24" focusable="false">' +
      (OPS_BADGE_ICONS[kind] || "") + "</svg></span>";
  }

  function cabinetFloorsHtml(jobs, counts) {
    var projects = state.projects || [];
    var canEstimates = can("can_view_estimates") || canUseProjectCalc();
    var canProjectCalc = can("can_view_project_calc") || canUseProjectCalc();
    // V194.5.6-B (ТЗ §2): «Чертежи» — полноценная карточка ИИ-модулей (реестр
    // чертежей и ПТО-анализ), «База расценок» переехала в «Производство».
    var canDrawings = canProjectCalc || can("can_view_estimates");
    var canContracts = can("can_view_marketplace") || can("can_manage_users") || canUseProjectCalc();
    return "" +
      '<section class="cab-floor">' +
      '<div class="cab-floor-head"><h2 class="cab-floor-title">Объекты организации</h2>' +
      '<button class="btn btn-outline btn-sm" id="cab-object-new" type="button">+ Создать объект</button></div>' +
      (projects.length
        ? '<div class="cab-objects">' + projects.map(cabinetObjectCard).join("") + "</div>"
        : (state.projectsError
          ? '<div class="warn-box">' + esc(state.projectsError) +
            '<div class="small muted mt-8">Обратитесь к администратору организации: ' +
            "проверьте привязку объектов к организации.</div></div>"
          : '<div class="warn-box">Объектов пока нет — создайте первый, чтобы вести сметы, ГПР и смены.</div>')) +
      "</section>" +

      '<section class="cab-floor">' +
      '<div class="cab-floor-head"><h2 class="cab-floor-title">ИИ-модули</h2>' +
      '<span class="small muted">четыре контура платформы</span></div>' +
      '<div class="ai-tiles">' +
      (canEstimates
        ? '<a class="ai-tile ai-tile--sapphire" href="#/cabinet/estimates">' +
          aiMedalHtml("estimates") +
          '<span class="ai-badge">ИИ · АУДИТ СМЕТ</span>' +
          '<span class="ai-title">Сметы</span>' +
          '<span class="ai-note">Готово: ' + counts.jobsReady + " · в работе: " + counts.jobsActive + "</span>" +
          '<span class="ai-go">Открыть таблицу смет →</span></a>'
        : "") +
      (canProjectCalc
        ? '<a class="ai-tile ai-tile--emerald" href="#/cabinet/project">' +
          aiMedalHtml("project") +
          '<span class="ai-badge">ИИ · РАСЧЁТ ПД/РД</span>' +
          '<span class="ai-title">Расчёт объекта по ПД/РД</span>' +
          '<span class="ai-note">Томов в реестре: ' + counts.tomes + "</span>" +
          '<span class="ai-go">Открыть расчёт →</span></a>'
        : "") +
      (canContracts
        ? '<a class="ai-tile ai-tile--amethyst" href="#/cabinet/contractors">' +
          aiMedalHtml("contracts") +
          '<span class="ai-badge">ИИ · ЮРИСТ</span>' +
          '<span class="ai-title">Договоры и Контрагенты</span>' +
          '<span class="ai-note">База бригад · реестр договоров</span>' +
          '<span class="ai-go">Открыть реестр →</span></a>'
        : "") +
      (canDrawings
        ? '<a class="ai-tile ai-tile--steel" href="#/cabinet/drawings">' +
          aiMedalHtml("drawings") +
          '<span class="ai-badge">ИИ · ПТО</span>' +
          '<span class="ai-title">Чертежи</span>' +
          '<span class="ai-note">Загрузка, просмотр и ИИ-анализ чертежей объекта</span>' +
          '<span class="ai-go">Открыть реестр чертежей →</span></a>'
        : "") +
      "</div></section>";
  }


  function cabinetOpsTilesHtml(counts, canWorks, canShifts, canFinance, canTeam, activeName,
                               canRates) {
    var gprPercent = Math.max(0, Math.min(100, num(counts.gpr)));
    return '<section class="cab-floor">' +
      '<div class="cab-floor-head"><h2 class="cab-floor-title">Производство и управление</h2>' +
      '<span class="small muted">' + esc(activeName) + "</span></div>" +
      '<div class="ops-tiles">' +
      '<a class="ops-tile ops-tile--gpr" href="#/cabinet/gpr">' +
      '<span class="ops-head">' + opsBadgeHtml("gpr") +
      '<span class="ops-title">График ГПР</span></span>' +
      '<span class="ops-note">Выполнение: ' + num(counts.gpr) + "%</span>" +
      '<span class="ops-progress"><i style="width:' + gprPercent + '%"></i></span>' +
      '<span class="ops-arrow" aria-hidden="true">→</span></a>' +
      (canWorks
        ? '<a class="ops-tile ops-tile--works" href="#/cabinet/works">' +
          '<span class="ops-head">' + opsBadgeHtml("works") +
          '<span class="ops-title">Рабочая смета · КС-2/КС-3</span></span>' +
          '<span class="ops-note">Позиции, объёмы и акты по объекту</span>' +
          '<span class="ops-arrow" aria-hidden="true">→</span></a>'
        : "") +
      (canShifts
        ? '<a class="ops-tile ops-tile--shifts" href="#/cabinet/shifts">' +
          '<span class="ops-head">' + opsBadgeHtml("shifts") +
          '<span class="ops-title">Журнал смен (КС-6а)</span></span>' +
          '<span class="ops-note">Смен за 7 дней: ' + counts.shifts +
          " · сдать смену</span>" +
          '<span class="ops-arrow" aria-hidden="true">→</span></a>'
        : "") +
      (canFinance
        ? '<a class="ops-tile ops-tile--finance" href="#/cabinet/finance">' +
          '<span class="ops-head">' + opsBadgeHtml("finance") +
          '<span class="ops-title">Финансы</span></span>' +
          '<span class="ops-note">Приход/расход, счета и субсчёт</span>' +
          '<span class="ops-arrow" aria-hidden="true">→</span></a>'
        : "") +
      (canTeam
        ? '<a class="ops-tile ops-tile--team" href="#/cabinet/team">' +
          '<span class="ops-head">' + opsBadgeHtml("team") +
          '<span class="ops-title">Команда</span></span>' +
          '<span class="ops-note">Сотрудники, должности и права</span>' +
          '<span class="ops-arrow" aria-hidden="true">→</span></a>'
        : "") +
      // V194.5.6-B (ТЗ §2): «База расценок компании» — компактная плашка
      // в блоке «Производство и управление» рядом с «Командой».
      (canRates
        ? '<a class="ops-tile ops-tile--rates" href="#/cabinet/rates">' +
          '<span class="ops-head">' + opsBadgeHtml("rates") +
          '<span class="ops-title">База расценок компании</span></span>' +
          '<span class="ops-note">Тарифы компании для ИИ-расчётов</span>' +
          '<span class="ops-arrow" aria-hidden="true">→</span></a>'
        : "") +
      "</div></section>";
  }

  function cabinetSummaryHtml(counts) {
    return '<section class="cab-summary">' +
      '<div class="cab-sum"><span>Общий прогресс</span><strong>' + num(counts.gpr) + "%</strong></div>" +
      '<div class="cab-sum"><span>Смета</span><strong>' + money(counts.contract) + "</strong></div>" +
      '<div class="cab-sum"><span>Рыночная стоимость</span><strong>' + money(counts.market) + "</strong></div>" +
      '<div class="cab-sum"><span>Маржа</span><strong>' + pct(counts.margin) + "</strong></div>" +
      '<div class="cab-sum"><span>Чат (новые)</span><strong id="cab-chat-value">' +
      num(state.chatUnread) + "</strong></div></section>";
  }

  function renderCabinetShell(root, jobs, counts) {
    var project = activeProject();
    var activeName = project ? (project.name || "активный объект") : "объект не выбран";
    var canWorks = can("can_view_work_statement") || canUseProjectCalc();
    var canShifts = can("can_edit_gpr") || can("can_submit_reports") || canUseProjectCalc();
    var canFinance = can("can_view_finance_all") || can("can_view_subaccount") || canUseProjectCalc();
    var canTeam = can("can_manage_users") || state.isSuper;
    // V194.5.6-B (ТЗ §2): база расценок компании — плашка «Производства».
    var canRates = can("can_view_estimates") || canUseProjectCalc();
    root.innerHTML =
      '<div class="card cab-org-strip">' +
      '<div class="cab-org-main"><div class="small muted">Организация</div>' +
      '<div class="cab-org-name">' + esc(state.orgName || "Организация") + "</div>" +
      '<div class="small muted">' + esc(roleTitleJs()) + "</div></div>" +
      '<div class="cab-org-actions">' +
      '<button class="btn btn-outline btn-sm" id="cab-qr" type="button">QR-вход</button>' +
      '<label class="btn btn-navy" for="estimate-file" style="cursor:pointer;">' +
      "+ Загрузить смету / чертёж</label>" +
      '<input id="estimate-file" type="file" accept=".xlsx,.xlsm,.gsfx,.xml,.pdf" class="hidden" /></div>' +
      "</div>" +
      '<div class="card mt-16" id="cab-subscription"><div class="small muted">Загружаем тариф…</div></div>' +
      cabinetFloorsHtml(jobs, counts) +
      cabinetOpsTilesHtml(counts, canWorks, canShifts, canFinance, canTeam, activeName,
        canRates) +
      cabinetSummaryHtml(counts);

    var qrBtn = $("#cab-qr");
    if (qrBtn) qrBtn.addEventListener("click", openQrLogin);
    var createBtn = $("#cab-object-new");
    if (createBtn) createBtn.addEventListener("click", function () { openObjectEditor(null); });
    var fileInput = $("#estimate-file");
    if (fileInput) {
      fileInput.addEventListener("change", async function (event) {
        var file = event.target.files && event.target.files[0];
        if (!file) return;
        await uploadEstimate(file);
      });
    }
    $all("[data-cab-object]").forEach(function (node) {
      node.addEventListener("click", function (event) {
        if (event.target && event.target.closest && event.target.closest("button")) return;
        setActiveProject(node.getAttribute("data-cab-object"));
        renderRoute();
      });
    });
    $all("[data-cab-passport]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var id = btn.getAttribute("data-cab-passport");
        setActiveProject(id);
        location.hash = "#/cabinet/object?id=" + encodeURIComponent(id);
      });
    });
    $all("[data-cab-photos]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var id = btn.getAttribute("data-cab-photos");
        setActiveProject(id);
        location.hash = "#/cabinet/object?id=" + encodeURIComponent(id) + "&tab=photos";
      });
    });
    $all("[data-cab-camera]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var row = (state.projects || []).filter(function (item) {
          return String(item.id) === String(btn.getAttribute("data-cab-camera"));
        })[0];
        var url = String((row && row.camera_stream_url) || "").trim();
        if (!url) { toast("У этого объекта LIVE-камера не настроена"); return; }
        window.open(url, "_blank", "noopener");
      });
    });
  }


  /// Раздел «Сметы»: таблица смет и правка цен (открывается из плитки ИИ).
  async function renderEstimates(root) {
    root.innerHTML = '<div class="muted">Загрузка смет…</div>';
    if (!(await requireAuth(root))) return;
    try {
      // V195.0.2 (ТЗ §2.2): список смет строится по активному объекту —
      // список проектов нужен до запроса, иначе фильтр не применится.
      if (!(state.projects || []).length) {
        try { await loadProjectsList(); } catch (e) { /* кабинет покажет ошибку */ }
      }
      var jobs = await cabinetJobs();
      state.cabinetJobs = jobs;
      root.innerHTML =
        '<div class="flex-between"><div><h2 class="section-title" style="margin:0;">Сметы</h2>' +
        '<p class="section-sub" style="margin:4px 0 0;">ИИ-аудит смет Контура А и Б, правка цен и Excel-отчёт.</p></div>' +
        '<label class="btn btn-navy" for="estimate-file" style="cursor:pointer;">' +
        "Загрузить смету (.xlsx / .gsfx / .pdf)</label>" +
        '<input id="estimate-file" type="file" accept=".xlsx,.xlsm,.gsfx,.xml,.pdf" class="hidden" /></div>' +
        '<div class="card mt-16" id="cabinet-jobs"></div>';
      renderJobsTable($("#cabinet-jobs"), jobs);
      var fileInput = $("#estimate-file");
      if (fileInput) {
        fileInput.addEventListener("change", async function (event) {
          var file = event.target.files && event.target.files[0];
          if (!file) return;
          await uploadEstimate(file);
        });
      }
    } catch (err) {
      root.innerHTML = '<div class="warn-box">Сметы не загрузились: ' +
        esc(err && err.message ? err.message : err) + "</div>";
    }
  }

  /// Раздел «График ГПР»: прогресс по этапам активного объекта.
  async function renderGpr(root) {
    root.innerHTML = '<div class="muted">Загрузка графика ГПР…</div>';
    if (!(await requireAuth(root))) return;
    try {
      if (!(state.projects || []).length) await loadProjectsList();
      var project = activeProject();
      var stages = [];
      if (project && state.orgId) {
        try {
          var res = await sb.from("gpr_stages").select("*")
            .eq("organization_id", state.orgId)
            .eq("project_id", num(project.id))
            .order("id");
          if (!res.error) stages = res.data || [];
        } catch (e) { stages = []; }
      }
      var plan = 0, fact = 0;
      stages.forEach(function (row) {
        plan += num(row.plan_volume);
        fact += num(row.fact_volume);
      });
      var total = plan > 0 ? Math.max(0, Math.min(100, Math.round((fact / plan) * 100))) : 0;
      var rowsHtml = stages.length
        ? stages.map(function (row) {
            var stagePlan = num(row.plan_volume);
            var percent = stagePlan > 0
              ? Math.max(0, Math.min(100, Math.round(num(row.fact_volume) / stagePlan * 100)))
              : 0;
            return "<tr><td><strong>" + esc(row.name || "Этап") + "</strong>" +
              '<div class="small muted">' + esc(row.dates || "") + "</div></td>" +
              "<td>" + esc(row.unit || "") + "</td>" +
              '<td class="num">' + num(row.plan_volume) + "</td>" +
              '<td class="num">' + num(row.fact_volume) + "</td>" +
              '<td class="num">' + percent + "%</td></tr>";
          }).join("")
        : '<tr><td colspan="5" class="muted">Этапов пока нет — ГПР ведётся в приложении НейроПлан.</td></tr>';
      root.innerHTML =
        objectSectionNav("gpr") +
        '<div class="flex-between"><div><h2 class="section-title" style="margin:0;">График ГПР</h2>' +
        '<p class="section-sub" style="margin:4px 0 0;">' +
        esc(project ? (project.name || "объект") : "объект не выбран") +
        " · выполнение " + total + "%</p></div>" +
        '<a class="btn btn-outline btn-sm" href="#/cabinet/shifts">Сдать смену</a></div>' +
        '<div class="card mt-16"><div class="bar"><i style="width:' + total + '%"></i></div>' +
        '<div class="table-wrap mt-16"><table class="data"><thead><tr><th>Этап</th><th>Ед.</th>' +
        '<th class="num">План</th><th class="num">Факт</th><th class="num">%</th></tr></thead><tbody>' +
        rowsHtml + "</tbody></table></div></div>";
    } catch (err) {
      root.innerHTML = '<div class="warn-box">ГПР не загрузился: ' +
        esc(err && err.message ? err.message : err) + "</div>";
    }
  }


  // ═════════ V194.5.5-web (ТЗ §2.3): Журнал смен КС-6а — сдача смены с ноутбука ═════════

  async function loadProjectStages(projectId) {
    if (!projectId || !state.orgId) return [];
    try {
      var res = await sb.from("gpr_stages").select("*")
        .eq("organization_id", state.orgId)
        .eq("project_id", num(projectId))
        .order("id");
      if (res.error) return [];
      return res.data || [];
    } catch (e) {
      return [];
    }
  }

  async function loadStageWorks(projectId, stageId) {
    if (!projectId || !stageId || !state.orgId) return [];
    try {
      var res = await sb.from("work_statement_items").select("*")
        .eq("organization_id", state.orgId)
        .eq("project_id", num(projectId))
        .eq("gpr_stage_id", String(stageId))
        .eq("item_type", "work")
        .order("sort_order");
      if (res.error) return [];
      return res.data || [];
    } catch (e) {
      return [];
    }
  }

  function shiftWorksHtml(works) {
    if (!works.length) {
      return '<p class="small muted">По этому этапу нет позиций в Рабочей смете — ' +
        'загрузите смету или расчёт ПД/РД, затем вернитесь к сдаче смены.</p>';
    }
    return '<div class="shift-works">' + works.map(function (row) {
      var plan = num(row.plan_qty);
      var done = num(row.completed_qty);
      var remaining = Math.max(0, round2(plan - done));
      return '<label class="shift-work">' +
        '<input type="checkbox" data-shift-pick="' + esc(row.id) + '" />' +
        '<span class="shift-work-name"><strong>' + esc(row.name || "Работа") + "</strong>" +
        '<span class="small muted">План ' + plan + " " + esc(row.unit || "") +
        " · выполнено " + done + " " + esc(row.unit || "") + "</span></span>" +
        '<input type="number" step="0.001" min="0" class="shift-qty" data-shift-qty="' +
        esc(row.id) + '" value="' + remaining + '" disabled />' +
        "</label>";
    }).join("") + "</div>";
  }

  async function loadShiftWorksForStage(stageId) {
    var project = activeProject();
    var box = $("#shift-works");
    if (!box) return;
    box.innerHTML = '<div class="muted small">Загружаем работы этапа…</div>';
    state.shiftStageId = String(stageId || "");
    try {
      var works = await loadStageWorks(project ? num(project.id) : 0, stageId);
      state.shiftWorks = works;
      box.innerHTML = shiftWorksHtml(works);
      $all("[data-shift-pick]").forEach(function (checkbox) {
        checkbox.addEventListener("change", function () {
          var qty = document.querySelector('[data-shift-qty="' +
            checkbox.getAttribute("data-shift-pick") + '"]');
          if (qty) qty.disabled = !checkbox.checked;
        });
      });
    } catch (e) {
      state.shiftWorks = [];
      box.innerHTML = '<div class="warn-box">Работы этапа не загрузились: ' +
        esc(e && e.message ? e.message : e) + "</div>";
    }
  }


  async function submitShiftForm() {
    var project = activeProject();
    var stageId = String(($("#shift-stage") && $("#shift-stage").value) || "");
    var stage = (state.shiftStages || []).filter(function (row) {
      return String(row.id) === stageId;
    })[0] || null;
    var picks = [];
    $all("[data-shift-pick]").forEach(function (checkbox) {
      if (!checkbox.checked) return;
      var id = checkbox.getAttribute("data-shift-pick");
      var qtyNode = document.querySelector('[data-shift-qty="' + id + '"]');
      var qty = num(qtyNode && qtyNode.value);
      if (qty <= 0) return;
      var row = (state.shiftWorks || []).filter(function (item) {
        return String(item.id) === String(id);
      })[0];
      if (!row) return;
      picks.push({
        work_item_id: String(row.id),
        name: String(row.name || "Работа"),
        unit: String(row.unit || ""),
        qty: qty,
      });
    });
    if (!project) { toast("Сначала выберите активный объект"); return; }
    if (!stage) { toast("Выберите этап ГПР"); return; }
    if (!picks.length) { toast("Отметьте выполненные работы и объём"); return; }
    var fileNode = $("#shift-photo");
    var file = fileNode && fileNode.files && fileNode.files[0] ? fileNode.files[0] : null;
    if (!file) { toast("Приложите фото с площадки — без него смена не сдаётся"); return; }

    var button = $("#shift-submit");
    var statusNode = $("#shift-status");
    if (button) { button.disabled = true; button.textContent = "Сдаём смену…"; }
    if (statusNode) statusNode.textContent = "Загрузка фото в облако…";
    try {
      var stamp = new Date().toISOString();
      var path = state.orgId + "/" + num(project.id) + "/shift_" +
        makeSafeStorageFileName(file.name || "shift.jpg");
      var up = await sb.storage.from("project_media").upload(path, file, {
        upsert: true, contentType: file.type || undefined,
      });
      if (up.error) throw up.error;
      var signed = await sb.storage.from("project_media")
        .createSignedUrl(path, 60 * 60 * 24 * 365);
      var photoUrl = signed && !signed.error ? String(signed.data.signedUrl || "") : "";
      if (statusNode) statusNode.textContent = "Запись журнала смен…";

      var note = String(($("#shift-note") && $("#shift-note").value) || "").trim();
      var totalQty = picks.reduce(function (sum, item) { return sum + num(item.qty); }, 0);
      var description = "Смена по этапу «" + String(stage.name || "этап") + "»: " +
        picks.length + " поз., " + round2(totalQty) + " " + String(stage.unit || "");
      if (note) description += ". " + note;

      var reportRes = await sb.from("daily_reports").insert({
        project_id: num(project.id),
        organization_id: state.orgId,
        stage: String(stage.name || "Смена"),
        description: description,
        photo_path: path,
        timestamp: stamp,
        coordinates: "",
      });
      if (reportRes.error) throw reportRes.error;

      var shiftRes = await sb.from("shift_items").insert(picks.map(function (item) {
        return {
          organization_id: state.orgId,
          project_id: num(project.id),
          gpr_stage_id: String(stage.id),
          work_item_id: item.work_item_id,
          shift_date: stamp.slice(0, 10),
          shift_ref: stamp,
          name: item.name,
          unit: item.unit,
          qty: item.qty,
          photo_path: photoUrl || path,
          coordinates: "",
          note: note,
        };
      }));
      if (shiftRes.error) throw shiftRes.error;

      // «Выполнено» рабочей сметы: прирост строго по фактическим объёмам смены.
      for (var i = 0; i < picks.length; i++) {
        var pick = picks[i];
        var currentRes = await sb.from("work_statement_items")
          .select("completed_qty").eq("id", pick.work_item_id).limit(1);
        var current = currentRes && !currentRes.error && currentRes.data &&
          currentRes.data.length ? num(currentRes.data[0].completed_qty) : 0;
        await sb.from("work_statement_items")
          .update({ completed_qty: round2(current + num(pick.qty)) })
          .eq("id", pick.work_item_id);
      }
      if (statusNode) statusNode.textContent = "";
      toast("Смена сдана: " + picks.length + " поз., " + round2(totalQty) + " " +
        String(stage.unit || ""));
      renderRoute();
    } catch (err) {
      var message = err && err.message ? err.message : String(err);
      if (statusNode) statusNode.textContent = "";
      toast("Смена не сдана: " + message, 8000);
    } finally {
      if (button) { button.disabled = false; button.textContent = "Сдать смену"; }
    }
  }


  async function renderShifts(root) {
    root.innerHTML = '<div class="muted">Загрузка журнала смен…</div>';
    if (!(await requireAuth(root))) return;
    try {
      if (!(state.projects || []).length) await loadProjectsList();
      var project = activeProject();
      if (!project) {
        root.innerHTML = '<div class="warn-box">Сначала создайте объект — смены ведутся по объекту.</div>' +
          '<button class="btn btn-navy mt-16" id="shift-new-object" type="button">+ Создать объект</button>';
        var createBtn = $("#shift-new-object");
        if (createBtn) createBtn.addEventListener("click", function () { openObjectEditor(null); });
        return;
      }
      var stages = await loadProjectStages(num(project.id));
      state.shiftStages = stages;
      var stageOptions = stages.length
        ? stages.map(function (row) {
            return '<option value="' + esc(row.id) + '">' + esc(row.name || "Этап") + "</option>";
          }).join("")
        : '<option value="">Этапы не найдены</option>';
      var since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
      var shiftsRes = await sb.from("shift_items").select("*")
        .eq("organization_id", state.orgId)
        .eq("project_id", num(project.id))
        .gte("shift_date", since)
        .order("shift_date", { ascending: false })
        .limit(300);
      var shifts = shiftsRes && !shiftsRes.error ? (shiftsRes.data || []) : [];
      var groups = {};
      shifts.forEach(function (row) {
        var key = String(row.shift_date || "") + "|" + String(row.shift_ref || "");
        if (!groups[key]) groups[key] = [];
        groups[key].push(row);
      });
      var shiftRows = Object.keys(groups).map(function (key) {
        var rows = groups[key];
        var firstName = rows[0];
        var qty = rows.reduce(function (sum, row) { return sum + num(row.qty); }, 0);
        var units = {};
        rows.forEach(function (row) { units[String(row.unit || "")] = true; });
        return "<tr><td>" + esc(String(firstName.shift_date || "")) +
          '<div class="small muted">' + esc(String(firstName.shift_ref || "").slice(11, 19)) +
          "</div></td><td>" + rows.length + ' поз.</td><td class="num">' + round2(qty) + " " +
          esc(Object.keys(units).join("/")) + '</td><td class="small">' +
          esc(rows.map(function (row) { return row.name; }).join(", ").slice(0, 120)) +
          "</td></tr>";
      }).join("");
      root.innerHTML =
        '<div class="flex-between"><div><h2 class="section-title" style="margin:0;">Журнал смен (КС-6а)</h2>' +
        '<p class="section-sub" style="margin:4px 0 0;">' + esc(project.name || "объект") +
        " · сдача смены по позициям Рабочей сметы</p></div>" +
        '<button class="btn btn-outline btn-sm" id="shift-refresh" type="button">Обновить</button></div>' +
        '<div class="card mt-16"><h3>Сдать смену</h3>' +
        '<div class="form-row mt-8"><label class="field"><span>Этап ГПР</span>' +
        '<select id="shift-stage">' + stageOptions + "</select></label>" +
        '<label class="field"><span>Фото с площадки (обязательно)</span>' +
        '<input type="file" id="shift-photo" accept="image/*" /></label></div>' +
        '<label class="field mt-8"><span>Комментарий прораба</span>' +
        '<input type="text" id="shift-note" placeholder="Состав звена, техника, замечания" /></label>' +
        '<div id="shift-works" class="mt-8"></div>' +
        '<div class="flex mt-16"><button class="btn btn-navy" id="shift-submit" type="button">Сдать смену</button>' +
        '<span class="small muted" id="shift-status"></span></div></div>' +
        '<div class="card mt-16"><h3>Смены за 30 дней</h3>' +
        '<div class="table-wrap mt-8"><table class="data"><thead><tr><th>Дата</th><th>Позиций</th>' +
        '<th class="num">Объём</th><th>Работы</th></tr></thead><tbody>' +
        (shiftRows || '<tr><td colspan="4" class="muted">Смен пока нет — сдайте первую выше.</td></tr>') +
        "</tbody></table></div></div>";

      var stageSelect = $("#shift-stage");
      if (stageSelect) {
        stageSelect.addEventListener("change", function () {
          loadShiftWorksForStage(stageSelect.value);
        });
      }
      var submitBtn = $("#shift-submit");
      if (submitBtn) submitBtn.addEventListener("click", submitShiftForm);
      var refreshBtn = $("#shift-refresh");
      if (refreshBtn) refreshBtn.addEventListener("click", function () { renderRoute(); });
      if (stageSelect && stageSelect.value) {
        await loadShiftWorksForStage(stageSelect.value);
      } else if ($("#shift-works")) {
        $("#shift-works").innerHTML =
          '<p class="small muted">Этапов ГПР нет — создайте этапы в приложении НейроПлан.</p>';
      }
    } catch (err) {
      root.innerHTML = '<div class="warn-box">Журнал смен не загрузился: ' +
        esc(err && err.message ? err.message : err) + "</div>";
    }
  }

  /// V195.0.2 (ТЗ §2.1): кнопки таблицы строго по статусу сметы.
  ///  • «Загружена» — Разобрать (ИИ-аудит) / Скачать исходник / Удалить;
  ///  • «В очереди», «Обработка» — прогресс + Отменить / Сбросить;
  ///  • «Готово» — Открыть разбор / Скачать Excel / Правка цен / Удалить;
  ///  • «Ошибка» — Повторить разбор / Скачать исходник / Удалить.
  function jobActionsHtml(job) {
    var id = esc(job.id);
    var status = String(job.status || "");
    var awaiting = jobAwaitingAnalysis(job);
    var running = status === "queued" || status === "processing" || status === "running";
    var failed = status === "failed" || status === "error";
    var done = status === "done";
    var buttons = [];
    if (awaiting) {
      buttons.push('<button class="btn btn-navy btn-sm" data-estimate-run="' + id +
        '" type="button">Разобрать (ИИ-аудит)</button>');
      buttons.push('<button class="btn btn-outline btn-sm" data-estimate-source="' + id +
        '" data-path="' + esc(job.source_path || "") +
        '" type="button">Скачать исходник</button>');
    } else if (failed) {
      buttons.push('<button class="btn btn-navy btn-sm" data-estimate-run="' + id +
        '" type="button">Повторить разбор</button>');
      buttons.push('<button class="btn btn-outline btn-sm" data-estimate-source="' + id +
        '" data-path="' + esc(job.source_path || "") +
        '" type="button">Скачать исходник</button>');
    } else if (running) {
      buttons.push('<span class="small muted">' + esc(calcRunningLabel(job)) + "</span>");
      buttons.push('<button class="btn btn-outline btn-sm" data-estimate-reset="' + id +
        '" type="button">Отменить / Сбросить</button>');
    } else if (done) {
      buttons.push('<button class="btn btn-navy btn-sm" data-audit-open="' + id +
        '" type="button">Открыть разбор</button>');
      buttons.push('<button class="btn btn-outline btn-sm" data-report="' + id +
        '" data-path="' + esc(job.report_path || "") +
        '" type="button">Скачать Excel</button>');
      buttons.push('<button class="btn btn-outline btn-sm" data-prices="' + id +
        '" type="button">Правка цен</button>');
    }
    buttons.push('<button class="btn btn-danger btn-sm" data-estimate-del="' + id +
      '" type="button">Удалить</button>');
    return '<div class="job-actions">' + buttons.join("") + "</div>";
  }

  function jobProgressHtml(job) {
    var status = String((job && job.status) || "");
    if (status !== "queued" && status !== "processing" && status !== "running") return "";
    var percent = calcPercent(job);
    return '<div class="job-progress"><span class="bar"><i style="width:' + percent +
      '%"></i></span><span class="small muted">' + esc(calcRunningLabel(job)) +
      "</span></div>";
  }

  function renderJobsTable(container, jobs) {
    if (!jobs.length) {
      container.innerHTML = '<h3>Смет пока нет</h3><p>Загрузите файл сметы — он сохранится ' +
        "без автозапуска анализа. Разбор запускается кнопкой «Разобрать (ИИ-аудит)».</p>";
      return;
    }
    var rows = jobs.map(function (job) {
      var status = String(job.status || "");
      return '<tr class="job-row" data-job-row="' + esc(job.id) +
        '" data-job-status="' + esc(status) + '">' +
        "<td><strong>" + esc(job.source_name || job.source_path || "смета") + "</strong>" +
        '<div class="small muted">' + esc((job.created_at || "").slice(0, 16).replace("T", " ")) + "</div></td>" +
        "<td>" + estimateStatusPill(status) + jobProgressHtml(job) + "</td>" +
        '<td class="num">' + money(job.contract_total || 0) + "</td>" +
        '<td class="num">' + money(job.market_total || 0) + "</td>" +
        '<td class="num">' + pct(jobMarginPercentHonest(job)) + "</td>" +
        "<td>" + jobActionsHtml(job) + "</td></tr>";
    }).join("");
    container.innerHTML =
      '<h3>Сметы</h3><div class="table-wrap table-scroll mt-8"><table class="data"><thead><tr>' +
      "<th>Файл</th><th>Статус</th><th class=\"num\">Смета, ₽</th><th class=\"num\">Рынок, ₽</th>" +
      "<th class=\"num\">Маржа</th><th>Действия</th></tr></thead><tbody>" + rows + "</tbody></table></div>" +
      '<p class="small muted mt-8">«Маржа» считается по налоговому режиму сметы (как в разборе). ' +
      "«Правка цен» и «База расценок» пересчитывают итоги и Excel без повторного запуска ИИ.</p>";

    // V194.8.4 (ТЗ §4.2): открытие разбора по клику на строку и по кнопке.
    $all("[data-audit-open]", container).forEach(function (btn) {
      btn.addEventListener("click", function (event) {
        if (event && event.stopPropagation) event.stopPropagation();
        openEstimateAudit(btn.getAttribute("data-audit-open"));
      });
    });
    $all("[data-job-row]", container).forEach(function (node) {
      node.addEventListener("click", function (event) {
        if (event && event.target && event.target.closest &&
            event.target.closest("button, a, input, select, label")) return;
        // Разбор открываем только для готовых смет: у «Загружена»/«Очередь»
        // паспорта Контура А/Б ещё нет.
        if (String(node.getAttribute("data-job-status") || "") !== "done") return;
        openEstimateAudit(node.getAttribute("data-job-row"));
      });
    });
    $all("[data-report]", container).forEach(function (btn) {
      btn.addEventListener("click", async function () {
        var path = btn.getAttribute("data-path");
        if (!path) { toast("Отчёт ещё не сформирован"); return; }
        var signed = await sb.storage.from("estimates").createSignedUrl(path, 3600);
        if (signed.error) { toast("Не удалось получить ссылку: " + signed.error.message); return; }
        window.open(signed.data.signedUrl, "_blank");
      });
    });

    $all("[data-estimate-source]", container).forEach(function (btn) {
      btn.addEventListener("click", function () {
        downloadEstimateSource(btn.getAttribute("data-path"));
      });
    });
    $all("[data-estimate-run]", container).forEach(function (btn) {
      btn.addEventListener("click", function () {
        startEstimateAnalysis(btn.getAttribute("data-estimate-run"));
      });
    });
    $all("[data-estimate-reset]", container).forEach(function (btn) {
      btn.addEventListener("click", function () {
        resetEstimateJob(btn.getAttribute("data-estimate-reset"));
      });
    });
    $all("[data-prices]", container).forEach(function (btn) {
      btn.addEventListener("click", function () { openPriceEditor(btn.getAttribute("data-prices")); });
    });
    $all("[data-estimate-del]", container).forEach(function (btn) {
      btn.addEventListener("click", function () {
        deleteEstimateJob(btn.getAttribute("data-estimate-del"));
      });
    });
  }

  // ═════════ V194.8.4 (ТЗ §4): интерактивный разбор аудита сметы ═════════
  /// Переход на полноширинный экран разбора (маршрут `#/cabinet/estimate?id=…`).
  function openEstimateAudit(jobId) {
    var id = String(jobId || "").trim();
    if (!id) return;
    location.hash = "#/cabinet/estimate?id=" + encodeURIComponent(id);
  }

  /// Смета «ВСЕГО с НДС»: колонка джобы либо паспорт Контура А.
  function auditContractTotal(job, summary) {
    return num(job.contract_total) || num(summary.contract_price) ||
      num(summary.doc_total_with_vat);
  }

  /// Рыночная себестоимость Контура Б с фолбэком на сумму разделов.
  function auditMarketTotal(job, summary) {
    var direct = num(job.market_total) || num(summary.market_total) ||
      num(summary.market_cost_no_vat) || num(summary.market_cost);
    if (direct > 0) return direct;
    var total = 0;
    (Array.isArray(summary.sections) ? summary.sections : []).forEach(function (section) {
      total += num(section.market_total) || num(section.market_price);
    });
    return total;
  }

  /// Все риски аудита из паспорта: risk_items, risk_zones, missing_works, qualitative.
  function auditRiskList(summary) {
    var list = [];
    var push = function (item, missing) {
      if (!item) return;
      if (typeof item === "string") { list.push({ text: item, missing: !!missing }); return; }
      if (typeof item === "object") list.push(Object.assign({}, item, { missing: !!missing }));
    };
    (Array.isArray(summary.risk_items) ? summary.risk_items : [])
      .forEach(function (item) { push(item, false); });
    (Array.isArray(summary.risk_zones) ? summary.risk_zones : [])
      .forEach(function (item) { push(item, false); });
    (Array.isArray(summary.missing_works) ? summary.missing_works : [])
      .forEach(function (item) { push(item, true); });
    (Array.isArray(summary.qualitative_risks) ? summary.qualitative_risks : [])
      .forEach(function (item) { push(item, false); });
    return list;
  }
  /// V194.8.6: переключение вкладок разбора — защищённый обработчик.
  function activateAuditTab(key) {
    var target = String(key || "summary");
    var tabs = document.querySelectorAll("[data-audit-tab]");
    for (var i = 0; i < tabs.length; i++) {
      var active = tabs[i].getAttribute("data-audit-tab") === target;
      tabs[i].classList.toggle("is-active", active);
      tabs[i].setAttribute("aria-selected", active ? "true" : "false");
    }
    var panels = document.querySelectorAll("[data-audit-panel]");
    for (var j = 0; j < panels.length; j++) {
      var show = panels[j].getAttribute("data-audit-panel") === target;
      panels[j].classList.toggle("hidden", !show);
      panels[j].style.display = show ? "block" : "none";
    }
  }

  /// Один делегированный обработчик на документ: работает даже если прямой
  /// bind не выполнился из-за ошибки ниже по коду.
  function ensureAuditTabsDelegation() {
    if (window.__auditTabsDelegated) return;
    window.__auditTabsDelegated = true;
    document.addEventListener("click", function (event) {
      var tab = event.target && event.target.closest
        ? event.target.closest("[data-audit-tab]") : null;
      if (!tab) return;
      event.preventDefault();
      activateAuditTab(tab.getAttribute("data-audit-tab"));
    });
  }

  // ═════════ V195.0 (ТЗ §3.1): налоговая маржа и покрытие цен ═════════
  /// Ставки УСН — зеркало python_engine/net_profit.py (закон РФ, не «коэффициент
  /// маржи»): клиент показывает те же 4 сценария, что и Excel-отчёт.
  var NP_USN6_RATE = 0.06;
  var NP_USN15_RATE = 0.15;
  var NP_TAX_TITLES = {
    osno: "ОСНО (с НДС)", usn_6: "УСН 6%", usn_15: "УСН 15%", no_tax: "Без налога",
  };

  function npRound2(value) {
    return Math.round((num(value) + Number.EPSILON) * 100) / 100;
  }

  /// Четыре налоговых сценария: паспорт `net_profit` приоритетен, иначе — те же
  /// формулы, что в python_engine (ОСНО = смета без НДС − рынок).
  function auditTaxScenarios(job, summary) {
    var contract = npRound2(auditContractTotal(job, summary));
    var market = npRound2(auditMarketTotal(job, summary));
    var docVat = npRound2(summary.doc_vat_amount || summary.vat ||
      summary.vat_cost || 0);
    var noVat = npRound2(summary.subtotal_no_vat || 0);
    var rateRaw = num(summary.vat_rate);
    var rate = rateRaw > 1 ? rateRaw / 100 : rateRaw;
    if (!(rate > 0) && docVat > 0 && contract - docVat > 0) {
      rate = docVat / (contract - docVat);
    }
    var passport = summary.net_profit && typeof summary.net_profit === "object"
      ? summary.net_profit : null;
    if (passport && passport.scenarios && passport.scenarios.osno) {
      var active = String(passport.active_scenario || (rate > 0 ? "osno" : "no_tax"));
      if (!passport.scenarios[active]) active = rate > 0 ? "osno" : "no_tax";
      return {
        active: active, scenarios: passport.scenarios, source: "passport",
        contract: contract, market: market, docVat: docVat, rate: rate,
      };
    }
    function scenario(tax) {
      var net = npRound2(contract - market - tax);
      return {
        tax: npRound2(tax), net_profit: net,
        margin_percent: contract > 0 ? npRound2((net / contract) * 100) : 0,
      };
    }
    var osnoTax = docVat > 0 ? docVat
      : (rate > 0 ? npRound2((contract * rate) / (1 + rate)) : 0);
    var usn15Base = Math.max(0, npRound2(contract - market));
    return {
      active: rate > 0 ? "osno" : "no_tax",
      source: "computed",
      contract: contract, market: market, docVat: docVat, rate: rate,
      scenarios: {
        osno: scenario(osnoTax),
        usn_6: scenario(npRound2(contract * NP_USN6_RATE)),
        usn_15: scenario(npRound2(usn15Base * NP_USN15_RATE)),
        no_tax: scenario(0),
      },
    };
  }

  function auditMarginCardHtml(data) {
    var key = data.active in data.scenarios ? data.active : "no_tax";
    var scenario = data.scenarios[key] || { tax: 0, net_profit: 0, margin_percent: 0 };
    var profit = num(scenario.net_profit) >= 0;
    var taxNote = key === "osno"
      ? "в т.ч. НДС: " + money(num(scenario.tax))
      : (key === "no_tax" ? "налог не вычитается" : "налог: " + money(num(scenario.tax)));
    var tabs = ["osno", "usn_6", "usn_15", "no_tax"].map(function (code) {
      var activeClass = code === key ? " is-active" : "";
      return '<button class="tax-btn' + activeClass + '" type="button" ' +
        'data-tax-scenario="' + code + '">' + esc(NP_TAX_TITLES[code]) + "</button>";
    }).join("");
    return '<div class="card kpi audit-margin ' + (profit ? "is-profit" : "is-loss") +
      '" id="audit-margin-card">' +
      '<span class="kpi-label">Чистая прибыль / маржа</span>' +
      '<span class="kpi-value">' + money(num(scenario.net_profit)) + "</span>" +
      '<span class="audit-margin-badge">' + (profit ? "+" : "−") +
      pct(Math.abs(num(scenario.margin_percent))) + "</span>" +
      '<span class="kpi-note">' + esc(NP_TAX_TITLES[key]) + " · " + taxNote +
      " · " + pct(num(scenario.margin_percent)) + " от цены сметы</span>" +
      '<div class="tax-switch" role="group" aria-label="Налоговый сценарий">' +
      tabs + "</div></div>";
  }

  function auditCoverageBadge(summary) {
    var cov = summary.price_coverage && typeof summary.price_coverage === "object"
      ? summary.price_coverage : {};
    var total = num(cov.rows_total);
    var priced = num(cov.rows_priced);
    var deficit = num(cov.rows_deficit);
    var percent = cov.percent != null ? num(cov.percent)
      : (total > 0 ? npRound2((priced / total) * 100) : 0);
    if (!total) return "";
    var deficitMoney = num(cov.deficit_total);
    return '<div class="price-coverage-badge">' +
      '<strong>Рыночные цены найдены: ' + priced + " из " + total + " (" +
      percent.toFixed(1) + "%)</strong>" +
      '<span> · дефицит: ' + deficit + " поз." +
      (deficitMoney > 0 ? " на " + money(deficitMoney) : "") +
      " · поиск " + num(cov.rows_search) + " · книга " + num(cov.rows_book) +
      "</span></div>";
  }


  /// V195.0 (ТЗ §3.1): переключатель 4 налоговых сценариев пересчитывает карточку
  /// мгновенно (данные уже посчитаны — без запроса к серверу).
  function applyAuditTaxScenario(key) {
    var data = state.auditTax;
    if (!data || !data.scenarios || !data.scenarios[key]) return;
    data.active = key;
    var card = document.getElementById("audit-margin-card");
    if (!card) return;
    var wrapper = document.createElement("div");
    wrapper.innerHTML = auditMarginCardHtml(data);
    var next = wrapper.firstChild;
    if (next) card.replaceWith(next);
  }

  function ensureAuditTaxDelegation() {
    if (window.__auditTaxDelegated) return;
    window.__auditTaxDelegated = true;
    document.addEventListener("click", function (event) {
      var btn = event.target && event.target.closest
        ? event.target.closest("[data-tax-scenario]") : null;
      if (!btn) return;
      event.preventDefault();
      applyAuditTaxScenario(btn.getAttribute("data-tax-scenario"));
    });
  }

  /// Полноширинный экран разбора: KPI, 4 вкладки, таблицы с горизонтальным скроллом.
  async function renderEstimateAudit(root, jobId) {
    root.innerHTML = '<div class="muted">Загружаем разбор сметы…</div>';
    if (!(await requireAuth(root))) return;
    var id = String(jobId || "").trim();
    if (!id) {
      root.innerHTML = '<div class="warn-box">Смета не выбрана. ' +
        '<a href="#/cabinet/estimates">← К списку смет</a></div>';
      return;
    }
    var res = await sb.from("estimate_jobs").select("*").eq("id", id).maybeSingle();
    if (res.error || !res.data) {
      root.innerHTML = '<div class="warn-box">Разбор не загрузился: ' +
        esc((res.error && res.error.message) || "смета не найдена") +
        ' · <a href="#/cabinet/estimates">← К списку смет</a></div>';
      return;
    }
    var job = res.data || {};
    var summary = (job.summary && typeof job.summary === "object") ? job.summary : {};
    state.auditJob = job;
    state.auditSummary = summary;
    var contract = auditContractTotal(job, summary);
    var noVat = num(summary.subtotal_no_vat);
    var market = auditMarketTotal(job, summary);
    var taxData = auditTaxScenarios(job, summary);
    state.auditTax = taxData;
    var risks = auditRiskList(summary);
    var engineeringRisks = auditEngineeringRisks(summary);
    var region = String(summary.region || "").trim();
    var name = String(job.source_name || summary.source_name || job.source_path || "Смета");
    var created = String(job.created_at || "").slice(0, 16).replace("T", " ");
    var kpiRisks = risks.length + engineeringRisks.length;
    var positionsCount = auditSupplyRows(summary).length;
    var donorsCount = Math.max(
      Array.isArray(summary.overpriced_items) ? summary.overpriced_items.length : 0,
      Array.isArray(summary.underpriced_items) ? summary.underpriced_items.length : 0);
    root.innerHTML =
      '<div class="audit-screen">' +
      '<div class="audit-head">' +
      '<a class="btn btn-outline btn-sm" href="#/cabinet/estimates">← К списку смет</a>' +
      '<div class="audit-head-main"><h2 class="section-title">' + esc(name) + "</h2>" +
      '<div class="small muted">Расчёт: ' + esc(created || "—") + " · Регион: " +
      esc(region || "не определён") + "</div></div>" +
      '<div class="audit-head-actions">' +
      // V195.0.2 (ТЗ §3.1): «База расценок» прямо в разобранной смете.
      '<button class="btn btn-outline btn-sm" id="audit-rates" type="button">' +
      "База расценок</button>" +
      '<button class="btn btn-navy btn-sm" id="audit-download" type="button">' +
      "Скачать Excel</button>" +
      (num(job.project_id)
        ? '<a class="btn btn-outline btn-sm" href="#/cabinet/gpr">Открыть ГПР</a>' : "") +
      "</div></div>" +
      (summary.contour_b_gate === "off"
        ? '<div class="warn-box">Контур Б на пересборке: вердикты ИИ отключены, ' +
          "показаны фактические данные документа.</div>" : "") +
      '<div class="grid grid-4 mt-16 audit-kpi">' +
      kpi("Смета (Контур А)", money(contract),
        "без НДС: " + (noVat > 0 ? money(noVat) : "нет данных")) +
      kpi("Себестоимость (Контур Б)", market > 0 ? money(market) : "Нет данных",
        "материалы " + money(summary.market_materials_cost || summary.market_materials_sum) +
        " · работы " + money(summary.market_labor_cost)) +
      auditMarginCardHtml(taxData) +
      kpi("Инженерные риски", String(kpiRisks),
        "комплектность " + engineeringRisks.length + " · прочие " + risks.length) +
      "</div>" +
      auditCoverageBadge(summary) +
      '<div class="audit-tabs mt-16" role="tablist">' +
      '<button class="audit-tab is-active" data-audit-tab="summary" type="button" ' +
      'role="tab" aria-selected="true">Сводка (Контур А / Б)</button>' +
      '<button class="audit-tab" data-audit-tab="positions" type="button" role="tab" ' +
      'aria-selected="false">Позиции и цены (' + positionsCount + ")</button>" +
      '<button class="audit-tab" data-audit-tab="risks" type="button" role="tab" ' +
      'aria-selected="false">Инженерные риски (' + kpiRisks + ")</button>" +
      '<button class="audit-tab" data-audit-tab="donors" type="button" role="tab" ' +
      'aria-selected="false">Доноры маржи (' + donorsCount + ")</button>" +
      "</div>" +
      '<div class="audit-panels mt-8">' +
      '<div class="audit-panel" id="audit-panel-summary" data-audit-panel="summary" role="tabpanel">' +
      auditSummaryTabHtml(job, summary) + "</div>" +
      '<div class="audit-panel hidden" id="audit-panel-positions" data-audit-panel="positions" ' +
      'style="display:none;" role="tabpanel">' + auditPositionsTabHtml(summary) + "</div>" +
      '<div class="audit-panel hidden" id="audit-panel-risks" data-audit-panel="risks" ' +
      'style="display:none;" role="tabpanel">' + auditRisksTabHtml(summary) + "</div>" +
      '<div class="audit-panel hidden" id="audit-panel-donors" data-audit-panel="donors" ' +
      'style="display:none;" role="tabpanel">' + auditDonorsTabHtml(summary) + "</div>" +
      "</div></div>";
    bindEstimateAudit(job, summary);
    ensureAuditTabsDelegation();
    ensureAuditTaxDelegation();
    activateAuditTab("summary");
  }

  /// Вкладка 1: структура затрат Контура А + сводка по разделам сметы.
  function auditSummaryTabHtml(job, summary) {
    var rows = [
      ["Прямые затраты (ПЗ)", summary.direct_costs, "справочно по документу"],
      ["ФОТ рабочих (ОЗП)", summary.labor_workers, "оплата труда рабочих"],
      ["ЭММ (эксплуатация машин)", summary.machinery, "включая ЗПМ"],
      ["Материалы", summary.materials, "по документу"],
      ["Перевозка", summary.transport, "транспорт и погрузка"],
      ["Оборудование", summary.equipment || summary.equipment_cost, "маркеры 351 О"],
      ["Накладные расходы (НР)", summary.overhead, "по смете"],
      ["Сметная прибыль (СП)", summary.profit, "по смете"],
      ["Всего без НДС", summary.subtotal_no_vat, "база сравнения"],
      ["НДС", summary.doc_vat_amount || summary.vat || summary.vat_cost, "из документа"],
      ["ВСЕГО с НДС", summary.contract_price || job.contract_total, "цена сметы"],
    ];
    var body = rows.map(function (row) {
      var value = num(row[1]);
      return "<tr><td>" + esc(row[0]) + '</td><td class="num">' +
        (value ? money(value) : '<span class="muted">Нет данных</span>') +
        '</td><td class="small muted">' + esc(row[2]) + "</td></tr>";
    }).join("");
    var contourB = [
      ["Рыночные материалы", summary.market_materials_cost || summary.market_materials_sum],
      ["Работы бригад (сдельный ФОТ)", summary.market_labor_cost],
      ["Логистика и механизмы", summary.market_machinery_cost || summary.market_machinery_realistic],
      ["Накладные расходы рынка", summary.market_overhead_cost],
      ["Рыночная себестоимость", auditMarketTotal(job, summary)],
    ];
    var contourBody = contourB.map(function (row) {
      var value = num(row[1]);
      return "<tr><td>" + esc(row[0]) + '</td><td class="num">' +
        (value ? money(value) : '<span class="muted">Нет данных</span>') + "</td></tr>";
    }).join("");
    var sections = Array.isArray(summary.sections) ? summary.sections : [];
    var sectionRows = sections.length
      ? sections.map(function (section) {
        var no = section.no == null ? "—" : section.no;
        var docTotal = num(section.total) || num(section.total_price);
        var marketTotal = num(section.market_total) || num(section.market_price);
        var sectionMargin = round2(docTotal - marketTotal);
        var marginPct = docTotal ? round2(sectionMargin / docTotal * 100) : 0;
        var marginClass = sectionMargin >= 0 ? "audit-save" : "audit-over";
        return "<tr><td>" + esc(no) + "</td><td>" + esc(section.name || "Раздел") +
          '</td><td class="num">' + (docTotal ? money(docTotal) : "—") +
          '</td><td class="num">' + (marketTotal ? money(marketTotal) : "—") +
          '</td><td class="num ' + marginClass + '">' +
          (docTotal || marketTotal ? money(sectionMargin) : "—") +
          (docTotal ? '<div class="small ' + marginClass + '">' + pct(marginPct) + "</div>" : "") +
          '</td><td class="num">' + num(section.positions) + "</td></tr>";
      }).join("")
      : '<tr><td colspan="6" class="muted">Разделы не переданы в паспорте сметы.</td></tr>';
    return '<div class="audit-cols">' +
      '<div class="card"><h3>Структура затрат (Контур А)</h3>' +
      '<div class="table-wrap table-scroll"><table class="data"><thead><tr>' +
      '<th>Показатель</th><th class="num">Сумма</th><th>Комментарий</th></tr></thead><tbody>' +
      body + "</tbody></table></div></div>" +
      '<div class="card"><h3>Рыночная себестоимость (Контур Б)</h3>' +
      '<div class="table-wrap table-scroll"><table class="data"><thead><tr>' +
      '<th>Статья</th><th class="num">Сумма</th></tr></thead><tbody>' + contourBody +
      '</tbody></table></div><p class="small muted mt-8">Вердикт: ' +
      esc(summary.verdict || "нет данных") + " · " +
      esc(summary.price_coverage_note || "покрытие цен не указано") + "</p></div></div>" +
      '<div class="card mt-16"><h3>Разделы сметы (' + sections.length + ")</h3>" +
      '<div class="table-wrap table-scroll"><table class="data"><thead><tr>' +
      '<th>№</th><th>Наименование раздела</th><th class="num">Смета, ₽</th>' +
      '<th class="num">Рынок, ₽</th><th class="num">Маржа (₽ / %)</th>' +
      '<th class="num">Позиций</th></tr></thead><tbody>' +
      sectionRows + "</tbody></table></div></div>";
  }



  /// Ведомость материалов/позиций: supply_materials (паспорт) с фолбэком на positions.
  function auditSupplyRows(summary) {
    var list = Array.isArray(summary.supply_materials) ? summary.supply_materials : [];
    if (!list.length && Array.isArray(summary.positions)) list = summary.positions;
    return (list || []).filter(function (item) {
      return item && typeof item === "object";
    });
  }

  function auditRowDiff(item) {
    var qty = num(item.quantity != null ? item.quantity : item.qty);
    var docUnit = num(item.doc_unit_price != null ? item.doc_unit_price
      : (item.unit_price != null ? item.unit_price : item.price));
    var docTotal = num(item.doc_total);
    if (!docTotal) docTotal = round2(qty * docUnit);
    var marketUnit = num(item.market_unit_price);
    var marketTotal = num(item.market_total);
    if (!marketTotal) marketTotal = round2(qty * marketUnit);
    if (!marketTotal) marketTotal = docTotal;
    return {
      qty: qty, docUnit: docUnit, marketUnit: marketUnit,
      docTotal: docTotal, marketTotal: marketTotal,
      diff: round2(marketTotal - docTotal),
      percent: docTotal ? round2((marketTotal - docTotal) / Math.abs(docTotal) * 100) : 0,
    };
  }

  /// Вкладка 2: интерактивная таблица позиций (поиск, раздел, быстрые фильтры).
  function auditPositionsTabHtml(summary) {
    var items = auditSupplyRows(summary);
    // V195.0.2 (ТЗ §3.1): позиции доступны обработчику «В свою базу».
    state.auditPositions = items;
    if (!items.length) {
      return '<div class="card"><h3>Позиции и цены</h3>' +
        '<p class="muted">В паспорте нет ведомости материалов — данные появятся после ' +
        "полного аудита Контура Б.</p></div>";
    }
    var sections = [];
    items.forEach(function (item) {
      var name = String(item.section_name || "").trim();
      var no = item.section_no;
      var key = name || (no == null ? "" : "Раздел " + no);
      if (key && sections.indexOf(key) < 0) sections.push(key);
    });
    var rows = items.map(function (item, index) {
      var calc = auditRowDiff(item);
      var name = String(item.name || item.title || "позиция");
      var code = String(item.code || item.cipher || "");
      var section = String(item.section_name || "").trim() ||
        (item.section_no == null ? "" : "Раздел " + item.section_no);
      var url = String(item.price_url || item.url || "").trim();
      var hasUrl = /^https?:\/\//i.test(url);
      var diffClass = calc.diff > 0 ? "audit-over" : (calc.diff < 0 ? "audit-save" : "");
      return '<tr data-pos-row data-name="' + esc((name + " " + code).toLowerCase()) +
        '" data-section="' + esc(section) +
        '" data-diff="' + (calc.diff > 0 ? "over" : (calc.diff < 0 ? "save" : "zero")) +
        '" data-url="' + (hasUrl ? "1" : "0") + '">' +
        "<td>" + (index + 1) + (code ? '<div class="small muted">' + esc(code) + "</div>" : "") + "</td>" +
        "<td>" + esc(name) + "</td>" +
        '<td class="small">' + esc(item.unit || "—") + "</td>" +
        '<td class="num">' + (calc.qty ? qty(calc.qty) : "—") + "</td>" +
        '<td class="num">' + (calc.docUnit ? money(calc.docUnit) : "—") + "</td>" +
        '<td class="num">' + (calc.marketUnit ? money(calc.marketUnit) : "—") + "</td>" +
        '<td class="num ' + diffClass + '">' + (calc.diff ? money(calc.diff) : "0,00 ₽") + "</td>" +
        '<td class="num ' + diffClass + '">' + (calc.diff ? pct(calc.percent) : "0,00%") + "</td>" +
        " <td>" + (hasUrl
          ? '<a class="audit-price-link" href="' + esc(url) +
            '" target="_blank" rel="noopener noreferrer">Открыть цену ↗</a>'
          : '<span class="muted">документ</span>') +
        '</td><td class="audit-pos-rate"><button class="btn btn-outline btn-sm" ' +
        'data-rate-from-pos="' + index + '" type="button">В свою базу</button></td></tr>';
    }).join("");
    var options = '<option value="">Все разделы</option>' + sections.map(function (name) {
      return '<option value="' + esc(name) + '">' + esc(name) + "</option>";
    }).join("");
    return '<div class="card"><div class="audit-tools">' +
      '<label class="field audit-search"><span>Поиск по названию или шифру</span>' +
      '<input type="search" id="audit-pos-search" placeholder="кабель, бетон, 12-01-001" /></label>' +
      '<label class="field audit-section-filter"><span>Раздел сметы</span>' +
      '<select id="audit-pos-section">' + options + "</select></label>" +
      '<div class="audit-filters">' +
      '<button class="btn btn-navy btn-sm is-active" data-audit-filter="all" type="button">Все</button>' +
      '<button class="btn btn-outline btn-sm" data-audit-filter="over" type="button">Перерасход</button>' +
      '<button class="btn btn-outline btn-sm" data-audit-filter="save" type="button">Экономия</button>' +
      '<button class="btn btn-outline btn-sm" data-audit-filter="url" type="button">С ценой из интернета</button>' +
      "</div></div>" +
      '<div class="small muted mt-8" id="audit-pos-count">Позиций: ' + items.length + "</div>" +
      '<div class="table-wrap table-scroll audit-table mt-8"><table class="data"><thead><tr>' +
      '<th>№ / Шифр</th><th>Наименование</th><th>Ед. изм.</th><th class="num">Объём</th>' +
      '<th class="num">Цена по смете</th><th class="num">Рыночная цена</th>' +
      '<th class="num">Разница, ₽</th><th class="num">Разница, %</th><th>Источник</th>' +
      "<th>База</th></tr></thead><tbody>" + rows + "</tbody></table></div>" +
      '<p class="small muted mt-8" id="audit-pos-empty" hidden>По выбранным условиям позиций нет.</p>' +
      "</div>";
  }


  /// V195.6 (ТЗ §1.3/§3.2): инженерные риски комплектности — отдельный блок.
  function auditEngineeringRisks(summary) {
    var raw = summary && Array.isArray(summary.engineering_risks)
      ? summary.engineering_risks : [];
    return raw.filter(function (item) { return item && typeof item === "object"; });
  }

  function auditEngineeringTotal(items) {
    return (items || []).reduce(function (sum, item) {
      return sum + num(item.estimated_impact_rub);
    }, 0);
  }

  function auditEngineeringRisksHtml(summary) {
    var items = auditEngineeringRisks(summary);
    if (!items.length) return "";
    var total = auditEngineeringTotal(items);
    var cards = items.map(function (item) {
      var severity = String(item.severity || "medium").toLowerCase();
      var levelClass = severity === "high" ? "is-critical"
        : (severity === "medium" ? "is-warning" : "is-info");
      var levelPill = severity === "high" ? "pill-bad"
        : (severity === "medium" ? "pill-warn" : "pill-info");
      var levelLabel = severity === "high" ? "Высокий риск"
        : (severity === "medium" ? "Средний риск" : "Оформление");
      var impact = num(item.estimated_impact_rub);
      return '<div class="audit-eng-card ' + levelClass + '">' +
        '<div class="audit-eng-head"><span class="pill ' + levelPill + '">' + levelLabel +
        "</span>" +
        (item.section ? '<span class="small muted">' + esc(item.section) + "</span>" : "") +
        (impact > 0 ? '<span class="audit-eng-cost">' + money(impact) + "</span>" : "") +
        "</div>" +
        '<div class="audit-eng-title">' + esc(item.title || "Инженерный риск") + "</div>" +
        (item.details ? '<div class="audit-eng-details">' + esc(item.details) + "</div>" : "") +
        (item.recommendation
          ? '<div class="audit-eng-rec"><span>Рекомендация ГИПа</span>' +
            esc(item.recommendation) + "</div>" : "") +
        "</div>";
    }).join("");
    return '<div class="audit-eng-block">' +
      '<div class="flex-between" style="gap:10px;"><h3 style="margin:0;">Инженерные риски: ' +
      "комплектность и технология</h3>" +
      '<span class="small muted">Оценка устранения: ' + money(total) + "</span></div>" +
      '<p class="small muted" style="margin:6px 0 10px;">Баланс ресурсов сметы: щиты, ' +
      "автоматика и УЗО при проложенном кабеле; фреоновые трассы при сплит-системах; " +
      "арматура обвязки баков/насосов; крепёж, расходники и пусконаладка.</p>" +
      '<div class="audit-eng-grid">' + cards + "</div></div>";
  }

  /// Вкладка 3: инженерные риски и пропуски с оценкой устранения.
  function auditRisksTabHtml(summary) {
    var risks = auditRiskList(summary);
    var engineeringHtml = auditEngineeringRisksHtml(summary);
    if (!risks.length) {
      return engineeringHtml + '<div class="card"><h3>Прочие риски и пропуски</h3>' +
        '<p class="muted">Инженерных рисков не выявлено — аудит не нашёл дефицитов ' +
        "и коллизий по ресурсам сметы.</p></div>";
    }
    var sections = Array.isArray(summary.sections) ? summary.sections : [];
    var cards = risks.map(function (item) {
      var text = String(item.text || item.reason || item.description || item.name || "").trim();
      if (!text) return "";
      var amount = num(item.amount) || num(item.estimated_add_cost) ||
        num(item.cost_impact_rub) || num(item.risk_amount);
      var severity = String(item.severity || item.level || "").toLowerCase();
      var critical = severity === "high" || severity === "critical" ||
        /критич|авар|пожар|несущ|обруш|просад/i.test(text);
      var important = !critical && (severity === "medium" || severity === "warning" ||
        /важн|риск|несоотв|дефицит|коллиз/i.test(text));
      var levelClass = critical ? "is-critical" : (important ? "is-warning" : "is-info");
      var levelPill = critical ? "pill-bad" : (important ? "pill-warn" : "pill-info");
      var levelLabel = critical ? "Критично" : (important ? "Важно" : "Инфо");
      var sectionName = String(item.section_name || "").trim();
      if (!sectionName && item.section_no != null) {
        for (var i = 0; i < sections.length; i++) {
          if (String(sections[i].no) === String(item.section_no)) {
            sectionName = String(sections[i].name || "");
            break;
          }
        }
        if (!sectionName) sectionName = "Раздел " + item.section_no;
      }
      return '<div class="audit-risk-card ' + levelClass + '">' +
        '<div class="audit-risk-head">' +
        '<span class="pill ' + levelPill + '">' + levelLabel + "</span>" +
        (sectionName ? '<span class="small muted">' + esc(sectionName) + "</span>" : "") +
        (item.missing ? '<span class="pill pill-info">вне сметы</span>' : "") +
        (amount > 0 ? '<span class="audit-risk-cost">' + money(amount) + "</span>" : "") +
        "</div>" +
        '<div class="audit-risk-text">' + esc(text) + "</div>" +
        (item.fix ? '<div class="small audit-risk-fix">Как устранить: ' + esc(item.fix) + "</div>" : "") +
        "</div>";
    }).join("");
    return engineeringHtml + '<div class="card"><h3>Прочие риски и пропуски (' + risks.length +
      ")</h3>" +
      '<div class="audit-risk-list">' + (cards || '<p class="muted">Описания рисков пусты.</p>') +
      "</div></div>";
  }

  /// Вкладка 4: доноры маржи и убыточные позиции.
  function auditDonorsTabHtml(summary) {
    var savings = Array.isArray(summary.underpriced_items) ? summary.underpriced_items.slice() : [];
    var overspend = Array.isArray(summary.overpriced_items) ? summary.overpriced_items.slice() : [];
    var supply = auditSupplyRows(summary);
    if ((!savings.length || !overspend.length) && supply.length) {
      var derived = supply.map(function (item) {
        var calc = auditRowDiff(item);
        return {
          name: item.name || item.title || "позиция", unit: item.unit || "",
          quantity: calc.qty, doc_total: calc.docTotal,
          market_total: calc.marketTotal, diff: calc.diff,
          diff_percent: calc.percent,
        };
      }).filter(function (row) { return Math.abs(num(row.diff)) >= 3000; });
      if (!savings.length) {
        savings = derived.filter(function (row) { return num(row.diff) < 0; })
          .sort(function (a, b) { return num(a.diff) - num(b.diff); }).slice(0, 10);
      }
      if (!overspend.length) {
        overspend = derived.filter(function (row) { return num(row.diff) > 0; })
          .sort(function (a, b) { return num(b.diff) - num(a.diff); }).slice(0, 10);
      }
    }
    function block(title, rows, emptyText, tone) {
      var body = rows.length
        ? rows.map(function (row) {
          return "<tr><td>" + esc(row.name || "позиция") +
            '</td><td class="small">' + esc(row.unit || "—") + "</td>" +
            '<td class="num">' + money(row.doc_total) + "</td>" +
            '<td class="num">' + money(row.market_total) + "</td>" +
            '<td class="num ' + tone + '">' + money(row.diff) + "</td>" +
            '<td class="num ' + tone + '">' + pct(row.diff_percent) + "</td></tr>";
        }).join("")
        : '<tr><td colspan="6" class="muted">' + esc(emptyText) + "</td></tr>";
      return '<div class="card"><h3>' + esc(title) + "</h3>" +
        '<div class="table-wrap table-scroll"><table class="data"><thead><tr>' +
        "<th>Позиция</th><th>Ед.</th><th class=\"num\">Смета, ₽</th>" +
        "<th class=\"num\">Рынок, ₽</th><th class=\"num\">Разница, ₽</th>" +
        '<th class="num">Разница, %</th></tr></thead><tbody>' + body +
        "</tbody></table></div></div>";
    }
    return '<div class="audit-donors">' +
      block("Топ экономии (доноры маржи)", savings,
        "Экономии по значимым позициям не найдено.", "audit-save") +
      block("Топ перерасхода (убыточные позиции)", overspend,
        "Перерасхода по значимым позициям не найдено.", "audit-over") +
      "</div>";
  }


  /// Переключение вкладок, фильтры позиций и скачивание Excel.
  function bindEstimateAudit(job, summary) {
    $all("[data-audit-tab]").forEach(function (tab) {
      tab.addEventListener("click", function (event) {
        if (event && event.preventDefault) event.preventDefault();
        activateAuditTab(tab.getAttribute("data-audit-tab"));
      });
    });
    var download = $("#audit-download");
    if (download) download.addEventListener("click", async function () {
      var path = String(job.report_path || "").trim();
      if (!path) { toast("Excel-отчёт ещё не сформирован"); return; }
      var signed = await sb.storage.from("estimates").createSignedUrl(path, 3600);
      if (signed.error) { toast("Ссылка не получена: " + signed.error.message); return; }
      window.open(signed.data.signedUrl, "_blank");
    });
    // V195.0.2 (ТЗ §3.1): «База расценок» открывается поверх разобранной сметы,
    // итоги и Excel пересчитываются без повторного запуска ИИ.
    var ratesBtn = $("#audit-rates");
    if (ratesBtn) {
      ratesBtn.addEventListener("click", function () {
        openRateBaseModal(job, summary, null);
      });
    }
    $all("[data-rate-from-pos]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var index = num(btn.getAttribute("data-rate-from-pos"));
        var position = (state.auditPositions || [])[index] || null;
        openRateBaseModal(job, summary, position);
      });
    });
    var rows = $all("[data-pos-row]");
    if (!rows.length) return;
    var filterMode = "all";
    var searchNode = $("#audit-pos-search");
    var sectionNode = $("#audit-pos-section");
    var applyFilters = function () {
      var query = String(searchNode && searchNode.value || "").trim().toLowerCase();
      var section = String(sectionNode && sectionNode.value || "");
      var visible = 0;
      rows.forEach(function (row) {
        var ok = true;
        if (query && String(row.getAttribute("data-name") || "").indexOf(query) < 0) ok = false;
        if (ok && section && row.getAttribute("data-section") !== section) ok = false;
        var kind = row.getAttribute("data-diff");
        if (ok && filterMode === "over" && kind !== "over") ok = false;
        if (ok && filterMode === "save" && kind !== "save") ok = false;
        if (ok && filterMode === "url" && row.getAttribute("data-url") !== "1") ok = false;
        row.classList.toggle("hidden", !ok);
        if (ok) visible += 1;
      });
      var counter = $("#audit-pos-count");
      if (counter) counter.textContent = "Позиций: " + visible + " из " + rows.length;
      var empty = $("#audit-pos-empty");
      if (empty) empty.hidden = visible > 0;
    };
    if (searchNode) searchNode.addEventListener("input", applyFilters);
    if (sectionNode) sectionNode.addEventListener("change", applyFilters);
    $all("[data-audit-filter]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        filterMode = btn.getAttribute("data-audit-filter") || "all";
        $all("[data-audit-filter]").forEach(function (node) {
          node.classList.toggle("is-active", node === btn);
          node.classList.toggle("btn-navy", node === btn);
          node.classList.toggle("btn-outline", node !== btn);
        });
        applyFilters();
      });
    });
    applyFilters();
  }




  /// V194.6.2 (ТЗ §5): удаление сметы из `estimate_jobs` вместе с файлами Storage.
  /// V195.0.2 (ТЗ §2.2): удаление через SECURITY DEFINER RPC — прямой DELETE под
  /// RLS мог вернуть 0 строк без ошибки (смета оставалась в облаке), поэтому
  /// результат проверяется и ошибка показывается явно.
  async function deleteEstimateJob(jobId) {
    var id = String(jobId || "");
    if (!id) return;
    if (!window.confirm("Удалить смету и её Excel-отчёт? Действие необратимо.")) return;
    var row = await sb.from("estimate_jobs")
      .select("id, organization_id, source_path, report_path")
      .eq("id", id).maybeSingle();
    if (row.error) { toast("Смета не найдена: " + row.error.message, 7000); return; }
    var paths = [row.data && row.data.source_path, row.data && row.data.report_path]
      .filter(function (path) { return !!path; });

    var deleted = false;
    var rpcRes = await sb.rpc("delete_estimate_job", { p_job_id: id });
    if (!rpcRes.error && rpcRes.data && rpcRes.data.ok) {
      deleted = true;
    } else {
      if (rpcRes.error) console.warn("[estimate delete rpc]", rpcRes.error.message);
      var del = await sb.from("estimate_jobs").delete().eq("id", id);
      if (del.error) {
        toast("Не удалось удалить смету: " + del.error.message, 9000);
        return;
      }
      var check = await sb.from("estimate_jobs").select("id").eq("id", id).maybeSingle();
      deleted = !check.data;
    }
    if (!deleted) {
      toast("Смета не удалена: нет прав на удаление заявок организации", 9000);
      return;
    }
    if (paths.length) {
      try { await sb.storage.from("estimates").remove(paths); } catch (e) { /* файл мог быть удалён */ }
    }
    toast("Смета удалена на сайте и в приложении");
    renderRoute();
  }

  /// V195.0.2 (ТЗ §2.1): загрузка БЕЗ автозапуска анализа.
  ///
  /// Задача создаётся в статусе простой загрузки `uploaded` (ровно тот же
  /// статус использует Flutter до нажатия «Провести ИИ-анализ»), поэтому лимит
  /// «Сметы» НЕ списывается — считается только хранилище в МБ.
  async function uploadEstimate(file) {
    var orgId = state.orgId || 0;
    var project = activeProject();
    var objectId = project ? num(project.id) : 0;
    // V194.8.2 (ТЗ §1): в Storage — ASCII-ключ, русское имя — в source_name.
    var path = (orgId > 0 ? orgId : "org") + "/" + makeSafeStorageFileName(file.name);
    toast("Загружаем смету…");
    var up = await sb.storage.from("estimates").upload(path, file, { upsert: true });
    if (up.error) { toast("Ошибка загрузки: " + up.error.message); return; }
    var payload = {
      status: "uploaded",
      source_path: path,
      source_name: file.name,
      organization_id: orgId > 0 ? orgId : null,
      user_id: state.userId,
      summary: { analysis_requested: false, region: "", user_rates: [] },
    };
    if (objectId > 0) payload.object_id = objectId;
    var ins = await sb.from("estimate_jobs").insert(payload).select("id").maybeSingle();
    if (ins.error) {
      // Файл не должен оставаться «сиротой» в Storage.
      try { await sb.storage.from("estimates").remove([path]); } catch (e) {}
      var reason = String(ins.error.message || ins.error);
      if (reason.indexOf("quota_") >= 0) {
        toast(reason.indexOf("expired") >= 0
          ? "Подписка истекла — новые сметы доступны после продления тарифа"
          : "Месячный лимит смет исчерпан — обновите тариф в разделе «Мой тариф»",
          9000);
        return;
      }
      toast("Смета загружена, но заявка не создана: " + reason);
      return;
    }
    toast("Смета загружена. Нажмите «Разобрать (ИИ-аудит)», когда будете готовы", 6000);
    renderRoute();
  }

  async function uploadEstimate(file) {
    var orgId = state.orgId || 0;
    // V194.8.2 (ТЗ §1): в Storage — ASCII-ключ, русское имя — в source_name.
    var path = (orgId > 0 ? orgId : "org") + "/" + makeSafeStorageFileName(file.name);
    toast("Загружаем смету…");
    var up = await sb.storage.from("estimates").upload(path, file, { upsert: true });
    if (up.error) { toast("Ошибка загрузки: " + up.error.message); return; }
    var ins = await sb.from("estimate_jobs").insert({
      status: "queued",
      source_path: path,
      source_name: file.name,
      organization_id: orgId > 0 ? orgId : null,
      user_id: state.userId,
      summary: {},
    }).select("id").maybeSingle();
    if (ins.error) {
      // V195.0 (ТЗ §2): триггер БД списывает квоту «Сметы»; при исчерпании лимита
      // строку не создаём и убираем уже загруженный файл, чтобы не копить сирот.
      var reason = String(ins.error.message || ins.error);
      try { await sb.storage.from("estimates").remove([path]); } catch (e) {}
      if (reason.indexOf("quota_") >= 0) {
        toast(reason.indexOf("expired") >= 0
          ? "Подписка истекла — новые сметы доступны после продления тарифа"
          : "Месячный лимит смет исчерпан — обновите тариф в разделе «Мой тариф»",
          9000);
        return;
      }
      toast("Смета загружена, но заявка не создана: " + reason);
      return;
    }
    toast("Смета отправлена в очередь аудита");
    renderRoute();
  }

  /// V195.0.2 (ТЗ §2.1): постановка загруженной сметы в очередь ИИ-аудита.
  async function startEstimateAnalysis(jobId) {
    var id = String(jobId || "");
    if (!id) return;
    var row = await sb.from("estimate_jobs").select("id, summary, status").eq("id", id).maybeSingle();
    if (row.error || !row.data) { toast("Смета не найдена", 7000); return; }
    var summary = (row.data.summary && typeof row.data.summary === "object")
      ? Object.assign({}, row.data.summary) : {};
    summary.analysis_requested = true;
    delete summary.recalc_only;
    toast("Ставим смету в очередь ИИ-аудита…");
    var upd = await sb.from("estimate_jobs").update({
      status: "queued",
      summary: summary,
      error_message: null,
      attempts: 0,
    }).eq("id", id);
    if (upd.error) {
      var reason = String(upd.error.message || upd.error);
      if (reason.indexOf("quota_") >= 0) {
        toast(reason.indexOf("expired") >= 0
          ? "Подписка истекла — новые сметы доступны после продления тарифа"
          : "Месячный лимит смет исчерпан — обновите тариф в разделе «Мой тариф»",
          9000);
        return;
      }
      toast("Не удалось запустить разбор: " + reason, 9000);
      return;
    }
    toast("Смета в очереди: воркер начнёт разбор в ближайшие секунды", 6000);
    renderRoute();
  }

  /// V195.0.2 (ТЗ §2.1): «Отменить / Сбросить» — возвращаем смету в «Загружена».
  /// Триггер БД возвращает списанный лимит, поэтому повторный запуск честный.
  async function resetEstimateJob(jobId) {
    var id = String(jobId || "");
    if (!id) return;
    if (!window.confirm("Остановить разбор и вернуть смету в статус «Загружена»?")) return;
    var row = await sb.from("estimate_jobs").select("summary").eq("id", id).maybeSingle();
    var summary = (row.data && row.data.summary && typeof row.data.summary === "object")
      ? Object.assign({}, row.data.summary) : {};
    summary.analysis_requested = false;
    delete summary.recalc_only;
    var upd = await sb.from("estimate_jobs").update({
      status: "uploaded",
      summary: summary,
      error_message: null,
      locked_by: null,
      locked_at: null,
      attempts: 0,
    }).eq("id", id);
    if (upd.error) { toast("Не удалось сбросить: " + upd.error.message, 8000); return; }
    toast("Смета возвращена в «Загружена», лимит не израсходован");
    renderRoute();
  }

  /// Скачивание исходника сметы из бакета estimates (подписанная ссылка).
  async function downloadEstimateSource(path) {
    var key = String(path || "").trim();
    if (!key) { toast("У сметы нет исходного файла"); return; }
    var signed = await sb.storage.from("estimates").createSignedUrl(key, 3600);
    if (signed.error) { toast("Ссылка не получена: " + signed.error.message); return; }
    window.open(signed.data.signedUrl, "_blank");
  }

  async function openPriceEditor(jobId) {
    openModal("Правка цен · instant recalc_only", '<div class="muted">Читаем ведомость…</div>');
    var row = await sb.from("estimate_jobs").select("summary").eq("id", jobId).maybeSingle();
    var summary = (row.data && row.data.summary) || {};
    var supply = summary.supply || summary.market_supply || summary.positions || [];
    if (!Array.isArray(supply) || !supply.length) {
      $("#modal-body").innerHTML =
        '<div class="warn-box">В этой смете нет ведомости ресурсов для правки цен. ' +
        "Дождитесь завершения аудита или загрузите смету в формате ГРАНД-Сметы.</div>";
      return;
    }
    var items = supply.slice(0, 60);
    $("#modal-body").innerHTML =
      '<p class="small muted">Измените цену — сумма и Excel пересоберутся без вызова ИИ.</p>' +
      '<div class="table-wrap" style="max-height:46vh;overflow:auto;"><table class="data"><thead><tr>' +
      '<th>Позиция</th><th>Ед.</th><th class="num">Кол-во</th><th class="num">Цена, ₽</th></tr></thead><tbody>' +
      items.map(function (item, index) {
        var price = num(item.market_unit_price || item.unit_price || item.price);
        return "<tr><td>" + esc(item.name || item.title || "позиция") + "</td><td>" + esc(item.unit || "") +
          '</td><td class="num">' + qty(item.quantity || item.qty || 0) + "</td>" +
          '<td class="num"><input type="number" step="0.01" style="width:110px;text-align:right;" ' +
          'data-idx="' + index + '" value="' + (price || 0) + '" /></td></tr>';
      }).join("") +
      "</tbody></table></div>" +
      '<div class="mt-16 flex"><button class="btn btn-navy" id="patch-apply" type="button">Пересчитать без ИИ</button>' +
      '<span class="small muted">recalc_only · 1–2 секунды</span></div>';

    $("#patch-apply").addEventListener("click", async function () {
      var patches = [];
      $all("[data-idx]", $("#modal-body")).forEach(function (input) {
        var item = items[num(input.getAttribute("data-idx"))];
        var price = num(input.value);
        if (!item || price <= 0) return;
        var original = num(item.market_unit_price || item.unit_price || item.price);
        if (Math.abs(original - price) < 0.01) return;
        patches.push({ name: item.name || item.title, unit: item.unit || "", price: price });
      });
      if (!patches.length) { toast("Цены не изменены"); return; }
      var pending = Array.isArray(summary.price_patches) ? summary.price_patches.slice() : [];
      var nextSummary = Object.assign({}, summary, {
        recalc_only: true,
        price_patches: pending.concat(patches),
      });
      var upd = await sb.from("estimate_jobs")
        .update({ status: "queued", summary: nextSummary, error_message: null }).eq("id", jobId);
      if (upd.error) { toast("Не удалось поставить пересчёт: " + upd.error.message); return; }
      closeModal();
      toast("Пересчёт без ИИ запущен (" + patches.length + " поз.)");
      renderRoute();
    });
  }

  // ═════════ V195.0.2 (ТЗ §3.1): «База расценок» внутри разобранной сметы ═════════
  /// Модалка «База расценок»: добавить проблемную позицию в базу, поправить цену
  /// и применить к смете. Итоги и Excel пересчитываются воркером в режиме
  /// `recalc_only` (1–2 секунды, без вызова ИИ).
  async function openRateBaseModal(job, summary, position) {
    var jobId = String((job && job.id) || "");
    if (!jobId) { toast("Смета не выбрана"); return; }
    openModal("База расценок · применить к смете",
      '<div class="muted">Загружаем расценки компании…</div>', "wide");

    var rates = [];
    var res = await sb.from("company_unit_rates")
      .select("id, region, category, work_name, unit, unit_price, included_works")
      .order("work_name", { ascending: true }).limit(500);
    if (res.error && /included_works/i.test(String(res.error.message || ""))) {
      res = await sb.from("company_unit_rates")
        .select("id, region, category, work_name, unit, unit_price")
        .order("work_name", { ascending: true }).limit(500);
    }
    if (!res.error) rates = res.data || [];

    var presetName = position
      ? String(position.name || position.title || "").trim() : "";
    var presetUnit = position ? String(position.unit || "").trim() : "";
    var presetPrice = position
      ? (num(position.market_unit_price) || num(position.doc_unit_price) ||
         num(position.unit_price) || num(position.price))
      : 0;

    var rateRows = rates.length
      ? rates.map(function (row) {
        var checked = presetName && String(row.work_name || "").toLowerCase() ===
          presetName.toLowerCase();
        var composition = rateCompParts(row.included_works);
        return "<tr>" +
          '<td><label class="rate-pick"><input type="checkbox" data-rate-apply="' +
          esc(row.id) + '"' + (checked ? " checked" : "") + " /> <strong>" +
          esc(row.work_name) + "</strong></label>" +
          (composition.length
            ? '<div class="rate-comp-badge">' + esc(composition.join(" · ")) + "</div>"
            : "") + "</td>" +
          "<td>" + esc(row.category || "") + "</td>" +
          "<td>" + esc(row.unit || "") + "</td>" +
          '<td class="num"><input type="number" step="0.01" class="rate-price-input" ' +
          'data-rate-newprice="' + esc(row.id) + '" value="' + num(row.unit_price) + '" /></td>' +
          "<td>" + esc(row.region || "") + "</td></tr>";
      }).join("")
      : '<tr><td colspan="5" class="muted">База расценок пуста — добавьте первую позицию выше.</td></tr>';

    $("#modal-body").innerHTML =
      '<p class="small muted">Отметьте расценки, поправьте цены и нажмите ' +
      "«Применить к смете»: итоги и Excel пересчитаются без повторного запуска ИИ. " +
      "Цены в базе — чистые, без НДС.</p>" +
      '<div class="card"><h3>Добавить позицию в свою базу</h3>' +
      '<div class="form-row mt-8">' +
      '<label class="field"><span>Наименование</span><input type="text" id="rate-base-name" value="' +
      esc(presetName) + '" placeholder="Монтаж кровли из черепицы" /></label>' +
      '<label class="field"><span>Единица</span><input type="text" id="rate-base-unit" value="' +
      esc(presetUnit) + '" placeholder="м2" /></label>' +
      '<label class="field"><span>Категория</span><select id="rate-base-category">' +
      "<option>Работы</option><option>Материалы</option><option>Механизмы</option></select></label>" +
      '<label class="field"><span>Цена без НДС, ₽</span><input type="number" step="0.01" ' +
      'id="rate-base-price" value="' + (presetPrice || 0) + '" /></label>' +
      '<label class="field"><span>Регион</span><input type="text" id="rate-base-region" value="' +
      esc(rateRegionDefault(summary)) + '" /></label></div>' +
      rateCompBoxHtml("rate-base-comp", "", presetName) +
      '<button class="btn btn-navy" id="rate-base-add" type="button">Добавить в базу</button></div>' +
      '<div class="card mt-16"><h3>Расценки организации (' + rates.length + ")</h3>" +
      '<div class="table-wrap" style="max-height:38vh;overflow:auto;"><table class="data"><thead><tr>' +
      '<th>Применить / Наименование</th><th>Категория</th><th>Ед.</th>' +
      '<th class="num">Цена без НДС, ₽</th><th>Регион</th></tr></thead><tbody>' + rateRows +
      "</tbody></table></div></div>" +
      '<div class="flex mt-16"><button class="btn btn-navy" id="rate-base-apply" type="button">' +
      "Применить к смете</button>" +
      '<button class="btn btn-outline" id="rate-base-close" type="button">Закрыть</button>' +
      '<span class="small muted">Пересчёт без ИИ · 1–2 секунды</span></div>';

    rateCompBindName("rate-base-comp", "rate-base-name");
    $("#rate-base-close").addEventListener("click", closeModal);
    bindRateBaseActions(job, summary, rates);
  }

  /// Обработчики кнопок модалки «База расценок».
  function bindRateBaseActions(job, summary, rates) {
    $("#rate-base-add").addEventListener("click", async function () {
      var name = String(($("#rate-base-name") || {}).value || "").trim();
      var unit = String(($("#rate-base-unit") || {}).value || "").trim();
      var price = num(($("#rate-base-price") || {}).value);
      if (!name || !unit || price <= 0) {
        toast("Заполните наименование, единицу и цену");
        return;
      }
      var ins = await sb.from("company_unit_rates").insert({
        organization_id: state.orgId,
        region: String(($("#rate-base-region") || {}).value || "").trim() || "Общий",
        category: ($("#rate-base-category") || {}).value || "Работы",
        work_name: name,
        unit: unit,
        unit_price: price,
        rate_type: "work_only",
        vat_included: false,
        included_works: rateCompValue("rate-base-comp"),
      });
      if (ins.error) { toast("Не добавлено: " + ins.error.message, 8000); return; }
      toast("Расценка добавлена в базу");
      openRateBaseModal(job, summary, null);
    });

    $("#rate-base-apply").addEventListener("click", function () {
      var patches = [];
      $all("[data-rate-apply]", $("#modal-body")).forEach(function (box) {
        if (!box.checked) return;
        var id = box.getAttribute("data-rate-apply");
        var row = rates.filter(function (item) { return String(item.id) === String(id); })[0];
        if (!row) return;
        var input = document.querySelector('[data-rate-newprice="' + id + '"]');
        var price = num(input && input.value);
        if (price <= 0) return;
        patches.push({
          name: String(row.work_name || ""),
          unit: String(row.unit || ""),
          price: price,
          source: "company_rate_base",
        });
      });
      if (!patches.length) {
        toast("Отметьте хотя бы одну расценку для применения");
        return;
      }
      applyRatesToEstimate(job.id, patches);
    });
  }

  /// Регион по умолчанию для новой расценки — из паспорта сметы.
  function rateRegionDefault(summary) {
    var region = String((summary && summary.region) || "").trim();
    return region || "Общий";
  }

  /// Применение цен базы расценок к смете: `price_patches` + `recalc_only`.
  async function applyRatesToEstimate(jobId, patches) {
    var id = String(jobId || "");
    if (!id || !patches.length) return;
    var row = await sb.from("estimate_jobs").select("summary").eq("id", id).maybeSingle();
    if (row.error) { toast("Смета не найдена: " + row.error.message, 8000); return; }
    var summary = (row.data && row.data.summary && typeof row.data.summary === "object")
      ? Object.assign({}, row.data.summary) : {};
    var pending = Array.isArray(summary.price_patches) ? summary.price_patches.slice() : [];
    var nextSummary = Object.assign({}, summary, {
      recalc_only: true,
      price_patches: pending.concat(patches),
    });
    var upd = await sb.from("estimate_jobs")
      .update({ status: "queued", summary: nextSummary, error_message: null }).eq("id", id);
    if (upd.error) { toast("Не удалось применить цены: " + upd.error.message, 9000); return; }
    closeModal();
    toast("Пересчёт без ИИ запущен: " + patches.length + " поз.", 6000);
    var refreshed = await pollEstimateRecalc(id, 60000);
    renderRoute();
    toast(refreshed
      ? "Итоги сметы и Excel-отчёт пересчитаны"
      : "Пересчёт ещё идёт — обновите разбор через несколько секунд", 7000);
  }

  /// Ожидание фонового пересчёта (`recalc_only`) без блокировки интерфейса.
  function pollEstimateRecalc(jobId, timeoutMs) {
    var started = Date.now();
    return new Promise(function (resolve) {
      var tick = async function () {
        if (Date.now() - started > timeoutMs) { resolve(false); return; }
        try {
          var res = await sb.from("estimate_jobs").select("status, summary").eq("id", jobId).maybeSingle();
          var summary = (res.data && res.data.summary) || {};
          var status = String((res.data && res.data.status) || "");
          if (summary.recalc_only !== true && status !== "queued" && status !== "processing") {
            resolve(true);
            return;
          }
        } catch (e) { /* нет сети — продолжаем ждать */ }
        window.setTimeout(tick, 2000);
      };
      window.setTimeout(tick, 1500);
    });
  }

  // ───────────────────────── База расценок компании ─────────────────────────
  async function renderRates(root) {
    root.innerHTML = '<div class="muted">Загрузка базы расценок…</div>';
    if (!(await requireAuth(root))) return;
    // V193.10: «Прайсы партнёров (Книга цен)» — только суперадминка.
    // Обычный пользователь не видит вкладку ни в UI, ни по прямому переходу.
    if (state.ratesTab === "partner") {
      if (!state.isSuper) {
        state.ratesTab = "base";
        root.innerHTML = '<div class="warn-box">Раздел «Прайсы партнёров (Книга цен)» доступен ' +
          'только владельцу платформы в суперадминке. <a href="#/cabinet/rates">К базе расценок</a></div>';
        return;
      }
      await renderPartnerPrices(root);
      return;
    }
    if (!state.isSuper && state.ratesTab === "partner") state.ratesTab = "base";
    // V194.6.2 (ТЗ §6): состав комплексной расценки (`included_works`).
    var RATE_COLUMNS = "id, region, category, work_name, unit, unit_price, rate_type, is_turnkey";
    var res = await sb.from("company_unit_rates")
      .select(RATE_COLUMNS + ", included_works")
      .order("work_name", { ascending: true }).limit(1000);
    if (res.error && /included_works/i.test(String(res.error.message || ""))) {
      // Миграция ещё не применена — база расценок остаётся доступной.
      res = await sb.from("company_unit_rates")
        .select(RATE_COLUMNS)
        .order("work_name", { ascending: true }).limit(1000);
    }
    var rows = res.data || [];
    if (res.error) {
      root.innerHTML = '<div class="warn-box">Не удалось прочитать базу расценок: ' +
        esc(res.error.message) + "</div>";
      return;
    }
    var byCategory = { Материалы: 0, Работы: 0, Механизмы: 0 };
    rows.forEach(function (row) { byCategory[row.category] = (byCategory[row.category] || 0) + 1; });

    root.innerHTML =
      ratesTabs("base") +
      '<div class="flex-between"><div><h2 class="section-title" style="margin:0;">База расценок компании</h2>' +
      '<p class="section-sub" style="margin:4px 0 0;">Чистые цены БЕЗ НДС. Именно отсюда расчёт объекта по ПД/РД берёт стоимость материалов, работ и техники.</p></div></div>' +
      '<div class="grid grid-4 mt-16">' +
      kpi("Материалы", String(byCategory["Материалы"] || 0), "позиций в базе") +
      kpi("Работы", String(byCategory["Работы"] || 0), "позиций в базе") +
      kpi("Механизмы", String(byCategory["Механизмы"] || 0), "смены техники") +
      kpi("Всего", String(rows.length), "строк расценок") +
      "</div>" +
      '<div class="card mt-16"><h3>Добавить расценку</h3>' +
      '<div class="form-row mt-8">' +
      '<label class="field"><span>Наименование</span><input type="text" id="rate-name" placeholder="Кладка газобетон D500" /></label>' +
      '<label class="field"><span>Единица</span><input type="text" id="rate-unit" placeholder="м3" /></label>' +
      '<label class="field"><span>Категория</span><select id="rate-category">' +
      "<option>Материалы</option><option>Работы</option><option>Механизмы</option></select></label>" +
      '<label class="field"><span>Цена без НДС, ₽</span><input type="number" step="0.01" id="rate-price" value="0" /></label>' +
      '<label class="field"><span>Регион</span><input type="text" id="rate-region" value="Общий" /></label>' +
      "</div>" +
      rateCompBoxHtml("rate-add-comp", "", "") +
      '<button class="btn btn-navy" id="rate-add" type="button">Добавить в базу</button></div>' +
      '<div class="card mt-16"><h3>Расценки организации</h3><div class="table-wrap mt-8" style="max-height:56vh;overflow:auto;">' +
      '<table class="data"><thead><tr><th>Наименование</th><th>Категория</th><th>Ед.</th>' +
      '<th class="num">Цена без НДС, ₽</th><th>Регион</th><th></th></tr></thead><tbody>' +
      (rows.length ? rows.map(rateRow).join("") :
        '<tr><td colspan="6" class="muted">База пуста — добавьте первые расценки.</td></tr>') +
      "</tbody></table></div></div>";

    bindRatesTabs(root);
    rateCompBindName("rate-add-comp", "rate-name");
    $("#rate-add").addEventListener("click", async function () {
      var name = $("#rate-name").value.trim();
      var unit = $("#rate-unit").value.trim();
      var price = num($("#rate-price").value);
      if (!name || !unit || price <= 0) { toast("Заполните наименование, единицу и цену"); return; }
      var ins = await sb.from("company_unit_rates").insert({
        organization_id: state.orgId,
        region: $("#rate-region").value.trim() || "Общий",
        category: $("#rate-category").value,
        work_name: name,
        unit: unit,
        unit_price: price,
        rate_type: "work_only",
        vat_included: false,
        included_works: rateCompValue("rate-add-comp"),
      });
      if (ins.error) { toast("Ошибка добавления: " + ins.error.message); return; }
      toast("Расценка добавлена");
      renderRates(root);
    });

    $all("[data-rate-save]", root).forEach(function (btn) {
      btn.addEventListener("click", async function () {
        var id = btn.getAttribute("data-rate-save");
        var input = $('[data-rate-price="' + id + '"]', root);
        var price = num(input.value);
        if (price <= 0) { toast("Цена должна быть больше нуля"); return; }
        var upd = await sb.from("company_unit_rates").update({ unit_price: price }).eq("id", id);
        if (upd.error) { toast("Ошибка сохранения: " + upd.error.message); return; }
        toast("Цена обновлена");
      });
    });
    $all("[data-rate-edit]", root).forEach(function (btn) {
      btn.addEventListener("click", function () {
        var id = btn.getAttribute("data-rate-edit");
        var picked = rows.filter(function (item) {
          return String(item.id) === String(id);
        })[0];
        openRateEditModal(picked);
      });
    });
    $all("[data-rate-del]", root).forEach(function (btn) {
      btn.addEventListener("click", async function () {
        var id = btn.getAttribute("data-rate-del");
        var del = await sb.from("company_unit_rates").delete().eq("id", id);
        if (del.error) { toast("Ошибка удаления: " + del.error.message); return; }
        toast("Расценка удалена");
        renderRates(root);
      });
    });
  }

  /// V195.0.2 (ТЗ §3.2): состав расценки БОЛЬШЕ НЕ «бетонный».
  ///
  /// • Универсальные опции (для любой работы): режим «Только работа / С материалами»,
  ///   «Расходники включены», «Механизмы / инструмент».
  /// • Контекстные галочки подставляются по ключевым словам в наименовании:
  ///   кровля и монолит/фундамент. Фасад, кладка, отделка, инженерия и прочее
  ///   получают только универсальные опции + поле примечания.
  var RATE_MODE_WORK_ONLY = "Только работа (без материалов)";
  var RATE_MODE_WITH_MATERIALS = "С материалами";
  var RATE_UNIVERSAL_FLAGS = ["Расходники включены", "Механизмы / инструмент"];

  var RATE_CONTEXT_GROUPS = [
    {
      key: "roof",
      title: "Кровельные работы",
      keywords: ["кровл", "черепиц", "стропил", "профлист", "фальц", "мягк"],
      options: [
        "Стропильная система",
        "Обрешётка / контробрешётка",
        "Паро-/гидроизоляция",
        "Утепление",
        "Кровельное покрытие",
        "Доборные элементы / водосток",
      ],
    },
    {
      key: "concrete",
      title: "Монолит / бетон / фундамент",
      keywords: ["бетон", "монолит", "фундамент", "плит", "армир", "опалуб", "ростверк"],
      options: [
        "Опалубка",
        "Армирование / вязка каркаса",
        "Бетонирование",
        "Гидроизоляция",
        "Утепление",
      ],
    },
  ];

  function rateCompParts(value) {
    return String(value || "").split(/[,;]+/).map(function (part) {
      return part.trim();
    }).filter(function (part) { return !!part; });
  }

  /// Контекстная группа состава по наименованию работы (или null).
  function rateCompContext(workName) {
    var text = String(workName || "").toLowerCase();
    if (!text) return null;
    for (var i = 0; i < RATE_CONTEXT_GROUPS.length; i++) {
      var group = RATE_CONTEXT_GROUPS[i];
      for (var j = 0; j < group.keywords.length; j++) {
        if (text.indexOf(group.keywords[j]) >= 0) return group;
      }
    }
    return null;
  }

  function rateCompKnownLabels(workName) {
    var labels = [RATE_MODE_WORK_ONLY, RATE_MODE_WITH_MATERIALS].concat(RATE_UNIVERSAL_FLAGS);
    var ctx = rateCompContext(workName);
    if (ctx) labels = labels.concat(ctx.options);
    return labels.map(function (label) { return label.toLowerCase(); });
  }

  /// Чекбоксы контекстной группы (перерисовываются при смене наименования).
  function rateCompContextHtml(scopeId, workName, picked) {
    var ctx = rateCompContext(workName);
    if (!ctx) {
      return '<div class="rate-comp-hint">Контекстных пунктов нет: для этой работы ' +
        "доступны универсальные опции и примечание.</div>";
    }
    var values = picked || [];
    return '<div class="rate-comp-group" data-rate-context="' + esc(ctx.key) + '">' +
      '<div class="rate-comp-group-title">' + esc(ctx.title) + "</div>" +
      '<div class="rate-comp-grid">' +
      ctx.options.map(function (label) {
        var checked = values.indexOf(label.toLowerCase()) >= 0;
        return '<label class="rate-comp-item"><input type="checkbox" data-rate-comp="' +
          esc(label) + '"' + (checked ? " checked" : "") + " /> <span>" +
          esc(label) + "</span></label>";
      }).join("") + "</div></div>";
  }

  /// Блок «Состав расценки (что включено)»: универсальные опции + контекст.
  function rateCompBoxHtml(scopeId, value, workName) {
    var parts = rateCompParts(value);
    var picked = parts.map(function (part) { return part.toLowerCase(); });
    var known = rateCompKnownLabels(workName);
    var mode = RATE_MODE_WORK_ONLY;
    if (picked.indexOf(RATE_MODE_WITH_MATERIALS.toLowerCase()) >= 0) {
      mode = RATE_MODE_WITH_MATERIALS;
    }
    var note = parts.filter(function (part) {
      return known.indexOf(part.toLowerCase()) < 0;
    }).join(", ");
    var universal = RATE_UNIVERSAL_FLAGS.map(function (label) {
      var checked = picked.indexOf(label.toLowerCase()) >= 0;
      return '<label class="rate-comp-item"><input type="checkbox" data-rate-comp="' +
        esc(label) + '"' + (checked ? " checked" : "") + " /> <span>" +
        esc(label) + "</span></label>";
    }).join("");
    return '<div class="rate-comp" id="' + esc(scopeId) + '">' +
      '<div class="rate-comp-title">Состав расценки (что включено)</div>' +
      '<label class="field rate-comp-mode"><span>Комплектность</span>' +
      '<select data-rate-mode>' +
      [RATE_MODE_WORK_ONLY, RATE_MODE_WITH_MATERIALS].map(function (label) {
        return '<option value="' + esc(label) + '"' +
          (label === mode ? " selected" : "") + ">" + esc(label) + "</option>";
      }).join("") + "</select></label>" +
      '<div class="rate-comp-grid">' + universal + "</div>" +
      '<div data-rate-context-slot>' +
      rateCompContextHtml(scopeId, workName, picked) + "</div>" +
      '<input type="text" data-rate-comp-note placeholder="Дополнительный состав / примечание" ' +
      'value="' + esc(note) + '" /></div>';
  }

  /// Перерисовка контекстных галочек при редактировании наименования.
  function rateCompBindName(scopeId, nameInputId) {
    var box = $('#' + scopeId);
    var input = nameInputId ? $('#' + nameInputId) : null;
    if (!box || !input) return;
    var refresh = function () {
      var slot = box.querySelector("[data-rate-context-slot]");
      if (!slot) return;
      var picked = [];
      $all("[data-rate-comp]", box).forEach(function (node) {
        if (node.checked) picked.push(node.getAttribute("data-rate-comp").toLowerCase());
      });
      slot.innerHTML = rateCompContextHtml(scopeId, input.value, picked);
    };
    input.addEventListener("input", refresh);
    input.addEventListener("change", refresh);
  }

  function rateCompValue(scopeId) {
    var box = $('#' + scopeId);
    if (!box) return "";
    var picked = [];
    var modeNode = box.querySelector("[data-rate-mode]");
    if (modeNode && modeNode.value) picked.push(modeNode.value);
    $all("[data-rate-comp]", box).forEach(function (input) {
      if (input.checked) picked.push(input.getAttribute("data-rate-comp"));
    });
    var note = String((box.querySelector("[data-rate-comp-note]") || {}).value || "").trim();
    if (note) picked.push(note);
    return picked.join(", ");
  }

  function rateRow(row) {
    var composition = rateCompParts(row.included_works);
    return "<tr><td><strong>" + esc(row.work_name) + "</strong>" +
      (composition.length
        ? '<div class="rate-comp-badge" title="' + esc(composition.join(", ")) + '">' +
          esc(composition.join(" · ")) + "</div>"
        : "") + "</td><td>" + esc(row.category) + "</td><td>" + esc(row.unit) +
      '</td><td class="num"><input type="number" step="0.01" style="width:120px;text-align:right;" data-rate-price="' +
      esc(row.id) + '" value="' + num(row.unit_price) + '" /></td><td>' + esc(row.region || "") + "</td>" +
      '<td><div class="flex" style="flex-wrap:wrap;">' +
      '<button class="btn btn-outline btn-sm" data-rate-save="' + esc(row.id) + '">Сохранить</button>' +
      '<button class="btn btn-outline btn-sm" data-rate-edit="' + esc(row.id) + '">Изменить</button>' +
      '<button class="btn btn-danger btn-sm" data-rate-del="' + esc(row.id) + '">Удалить</button>' +
      "</div></td></tr>";
  }

  /// V194.6.2 (ТЗ §6): редактирование всех полей расценки и её состава.
  function openRateEditModal(row) {
    if (!row) return;
    openModal("Изменить расценку",
      '<div class="form-row">' +
      '<label class="field"><span>Наименование</span><input type="text" id="rate-edit-name" value="' +
      esc(row.work_name || "") + '" /></label>' +
      '<label class="field"><span>Категория</span><select id="rate-edit-category">' +
      ["Материалы", "Работы", "Механизмы"].map(function (value) {
        return '<option value="' + value + '"' +
          (String(row.category || "") === value ? " selected" : "") + ">" + value + "</option>";
      }).join("") + "</select></label>" +
      '<label class="field"><span>Единица</span><input type="text" id="rate-edit-unit" value="' +
      esc(row.unit || "") + '" /></label>' +
      '<label class="field"><span>Цена без НДС, ₽</span><input type="number" step="0.01" ' +
      'id="rate-edit-price" value="' + num(row.unit_price) + '" /></label>' +
      '<label class="field"><span>Регион</span><input type="text" id="rate-edit-region" value="' +
      esc(row.region || "Общий") + '" /></label>' +
      "</div>" +
      rateCompBoxHtml("rate-edit-comp", row.included_works, row.work_name) +
      '<div class="small" id="rate-edit-error" style="color:#B91C1C;min-height:18px;"></div>' +
      '<div class="flex mt-8"><button class="btn btn-navy" id="rate-edit-save" type="button">' +
      "Сохранить</button>" +
      '<button class="btn btn-outline" id="rate-edit-cancel" type="button">Отмена</button></div>');
    rateCompBindName("rate-edit-comp", "rate-edit-name");
    $("#rate-edit-cancel").addEventListener("click", closeModal);
    $("#rate-edit-save").addEventListener("click", async function () {
      var name = String($("#rate-edit-name").value || "").trim();
      var unit = String($("#rate-edit-unit").value || "").trim();
      var price = num($("#rate-edit-price").value);
      var errorNode = $("#rate-edit-error");
      if (!name || !unit) {
        if (errorNode) errorNode.textContent = "Заполните наименование и единицу";
        return;
      }
      if (price <= 0) {
        if (errorNode) errorNode.textContent = "Цена должна быть больше нуля";
        return;
      }
      var patch = {
        work_name: name,
        category: $("#rate-edit-category").value,
        unit: unit,
        unit_price: price,
        region: String($("#rate-edit-region").value || "").trim() || "Общий",
        included_works: rateCompValue("rate-edit-comp"),
      };
      var upd = await sb.from("company_unit_rates").update(patch).eq("id", row.id);
      if (upd.error) {
        if (errorNode) errorNode.textContent = "Не сохранено: " + upd.error.message;
        return;
      }
      closeModal();
      toast("Расценка обновлена");
      renderRoute();
    });
  }

  // ───────────────────── Расчёт объекта по ПД/РД [PRO AI] ─────────────────────
  // V192.5 (Этап 3): единый реестр томов project_calc_tomes с привязкой к объекту.
  // Загрузка в Storage + реестр выполняются СРАЗУ при выборе файла (без запуска
  // расчёта); анализ запускается только по отмеченным чекбоксами томам.
  // Реестр общий: загрузил на ПК — видно на телефоне, и наоборот.
  function calcParamsDefaults() {
    return {
      materials_percent: 0, tooling_percent: 0, travel_rub: 0,
      travel_people: 0, travel_days: 0, travel_per_person_day: 0,
      overhead_percent: 0, profit_percent: 0, tax_mode: "none",
      // V194.5.4 (ТЗ §3.2): режим объёма работ ПТО по умолчанию — ПОЛНЫЙ
      // строительный цикл. Иначе «Работы / Техника / Общеплощадочные» = 0 ₽.
      calc_scope: "full_cycle",
      calc_scope_explicit: false,
    };
  }

  /// Подписи режимов ПТО (синхронно с приложением).
  var CALC_SCOPE_LABELS = {
    strict_spec: "Строго по спецификации проекта",
    full_cycle: "Полный строительный цикл (ИИ-ПТО)",
  };

  // ═════════ V194.8.5: устойчивый прогресс расчёта ПД/РД на портале ═════════
  // Причина «В работе 0%»: UI ждал только Realtime-событие Supabase, а стартовый
  // payload не содержит percent. Если websocket-событие не дошло (RLS/сеть),
  // карточка навсегда оставалась на 0%. Теперь есть polling-фолбэк.
  var CALC_RUNNING_STATUSES = ["queued", "parsing", "pricing", "processing", "running"];

  function calcIsRunning(job) {
    return !!job && CALC_RUNNING_STATUSES.indexOf(String(job.status || "")) >= 0;
  }

  /// Процент: сначала progress_json.percent, затем done/total (как в Flutter).
  function calcPercent(job) {
    var progress = (job && job.progress_json) || {};
    var percent = num(progress.percent);
    if (percent > 0) return Math.max(0, Math.min(100, Math.round(percent)));
    var done = num(progress.done), total = num(progress.total);
    if (total > 0) return Math.max(0, Math.min(100, Math.round(done / total * 100)));
    return 0;
  }

  /// Человеческий этап вместо «0%» на старте очереди.
  function calcStageLabel(job) {
    var status = String((job && job.status) || "");
    if (status === "queued") return "В очереди";
    if (status === "parsing") return "Разбор томов";
    if (status === "pricing") return "Расчёт стоимости";
    if (status === "processing" || status === "running") return "В работе";
    if (status === "done") return "Готово";
    if (status === "error") return "Ошибка";
    if (status === "cancelled") return "Отменён";
    return "—";
  }

  function calcRunningLabel(job) {
    var percent = calcPercent(job);
    var stage = calcStageLabel(job);
    return percent > 0 ? stage + " " + percent + "%" : stage;
  }

  var CALC_LIST_COLUMNS =
    "id, status, project_title, region, total_area_m2, sections_count, floors_count, " +
    "progress_json, files_json, commercial_params, cost_xlsx_path, kp_xlsx_path, " +
    "kp_docx_path, error_message, updated_at, created_at, project_id";

  /// Слияние лёгкой строки списка с уже загруженной тяжёлой карточкой:
  /// volumes_json/cost_model_json не теряются при polling.
  function mergeCalcJob(previous, fresh) {
    var merged = Object.assign({}, previous || {}, fresh || {});
    ["volumes_json", "cost_model_json"].forEach(function (key) {
      var freshValue = fresh && fresh[key];
      var empty = freshValue == null ||
        (typeof freshValue === "object" && Object.keys(freshValue).length === 0);
      if (empty && previous && previous[key]) merged[key] = previous[key];
    });
    if (fresh && fresh.commercial_params && previous && previous.commercial_params) {
      merged.commercial_params = Object.assign({}, previous.commercial_params,
        fresh.commercial_params);
    }
    return merged;
  }

  /// V195.6 (ТЗ §1.3): отпечаток «живых» полей задач. Если данные не изменились,
  /// блок расчёта не перерисовывается (раньше мигал каждые 4 секунды).
  function calcJobsSignature() {
    return JSON.stringify((state.calcJobs || []).map(function (job) {
      var progress = job.progress_json || {};
      return [String(job.id), String(job.status || ""), calcPercent(job),
        String(progress.line || ""), String(job.cost_xlsx_path || ""),
        String(job.kp_xlsx_path || ""), String(job.error_message || ""),
        String(job.updated_at || "")];
    }));
  }

  /// Отпечаток тяжёлых данных вкладок: пересобираем их только при реальном
  /// изменении (готов новый этап/документы), а не на каждом тике polling.
  function calcTabsSignature() {
    var job = state.calcJob || {};
    var volumes = job.volumes_json || {};
    var cost = job.cost_model_json || {};
    return JSON.stringify([String(job.id || ""), String(job.status || ""),
      (volumes.atoms || []).length, (volumes.derived || []).length,
      (volumes.machinery || []).length, (volumes.services || []).length,
      (cost.rows || []).length, volumes.priced === true,
      String(job.kp_xlsx_path || ""), String(job.cost_xlsx_path || "")]);
  }

  function calcFocusInsideTabs() {
    var node = document.activeElement;
    return !!(node && node.closest && node.closest("#pj-tabs"));
  }

  function captureInnerScroll(selector) {
    var box = $(selector);
    if (!box) return [];
    return $all(".table-wrap", box).map(function (node) {
      return { top: node.scrollTop, left: node.scrollLeft };
    });
  }

  function restoreInnerScroll(selector, snapshot) {
    var box = $(selector);
    if (!box || !snapshot || !snapshot.length) return;
    $all(".table-wrap", box).forEach(function (node, index) {
      var item = snapshot[index];
      if (!item) return;
      node.scrollTop = item.top;
      node.scrollLeft = item.left;
    });
  }

  /// Точечное обновление только изменившихся бейджей/прогресса.
  function paintCalcLive() {
    if (calcFocusInsideTabs()) { state.calcPaintPending = true; return; }
    state.calcPaintPending = false;
    renderCalcCards();
    renderProjectProgress();
    // V195.6.2 (ТЗ §1.4): строка тома сама показывает «OCR сканов: X / Y · Z%»
    // и «✓ Рассчитан · ₽» — перерисовываем её при изменении статуса/процента.
    var tomeSig = JSON.stringify((state.calcJobs || []).map(function (job) {
      var result = (job.commercial_params || {}).__result__ || {};
      return [String(job.id), String(job.status || ""), calcPercent(job),
        num(result.total)];
    }));
    if (tomeSig !== state.calcTomeSig) {
      state.calcTomeSig = tomeSig;
      renderCalcTomes();
    }
    var signature = calcTabsSignature();
    if (signature !== state.calcTabsSignature) {
      state.calcTabsSignature = signature;
      var scroll = captureInnerScroll("#pj-tabs");
      renderProjectTabs();
      restoreInnerScroll("#pj-tabs", scroll);
    }
  }

  function stopCalcPolling() {
    if (state.calcPollTimer) {
      window.clearInterval(state.calcPollTimer);
      state.calcPollTimer = null;
    }
  }

  function startCalcPolling() {
    if (state.calcPollTimer) return;
    state.calcPollTimer = window.setInterval(pollCalcJobs, 4000);
  }

  /// Лёгкий опрос очереди (без тяжёлых JSON) + обновление активной карточки.
  async function pollCalcJobs() {
    if (!state.orgId || document.hidden) return;
    try {
      var res = await sb.from("project_calc_jobs").select(CALC_LIST_COLUMNS)
        .eq("org_id", state.orgId)
        .order("created_at", { ascending: false }).limit(40);
      if (!res.error) {
        var freshRows = res.data || [];
        var previous = state.calcJobs || [];
        state.calcJobs = freshRows.map(function (row) {
          var old = null;
          for (var i = 0; i < previous.length; i++) {
            if (String(previous[i].id) === String(row.id)) { old = previous[i]; break; }
          }
          return mergeCalcJob(old, row);
        });
        if (state.calcJobId) {
          var active = calcJobById(state.calcJobId);
          if (active) state.calcJob = mergeCalcJob(state.calcJob, active);
        }
        // V195.6 (ТЗ §1.3): обновляем бейджи/прогресс ТОЛЬКО если данные
        // реально изменились — без перерисовки списка и потери скролла.
        var signature = calcJobsSignature();
        if (signature !== state.calcJobsSignature) {
          state.calcJobsSignature = signature;
          paintCalcLive();
        }
      }
    } catch (e) {
      console.warn("[calc poll]", e);
    }
    // V195.6: пока есть отложенная перерисовка (фокус в #pj-tabs), polling
    // не останавливаем — иначе финальный статус не доедет до экрана.
    if (!(state.calcJobs || []).some(calcIsRunning) && !state.calcPaintPending) {
      stopCalcPolling();
    }
  }


  async function renderProjectCalc(root) {
    root.innerHTML = '<div class="muted">Загрузка расчётов…</div>';
    if (!(await requireAuth(root))) return;
    // V194.8.5: новый вход в раздел — чистый таймер polling и watchdog.
    stopCalcPolling();
    state.calcProgressWatch = null;
    state.calcParams = Object.assign(calcParamsDefaults(), state.calcParams || {});
    // V195.6 (ТЗ §1.3): выбор томов сбрасывается только при смене раздела/объекта,
    // а не при каждом повторном рендере того же экрана.
    var calcTomesToken = String(location.hash || "") + "|" + String(state.activeProjectId || 0);
    if (state.calcTomesToken !== calcTomesToken) {
      state.selectedTomes = {};
      state.calcTomesToken = calcTomesToken;
    }
    state.calcProjectId = 0;
    if (!(state.projects || []).length) await loadProjectsList();

    // V193.10.1: реестр томов организации + отдельная кнопка загрузки;
    // расчёт запускается только по выбранным томам (или папке/всем).
    root.innerHTML =
      '<div class="flex-between" style="gap:10px;align-items:flex-start;">' +
      '<div><h2 class="section-title" style="margin:0;">Расчёт по ПД/РД</h2>' +
      '<p class="section-sub" style="margin:4px 0 0;">Загрузите тома PDF/XLSX в папку объекта, ' +
      "отметьте нужные и запустите расчёт — получите ведомость, себестоимость и КП.</p></div>" +
      '<button class="btn btn-navy" id="pj-upload" type="button">+ Загрузить тома</button></div>' +
      '<div id="obj-switcher-slot" class="mt-16" data-hero="1"></div>' +
      '<div class="card mt-16"><div class="flex-between">' +
      '<strong class="small" id="pj-tomes-count">Тома и папки организации</strong>' +
      '<div class="flex" style="gap:6px;">' +
      '<button class="btn btn-outline btn-sm" id="pj-tomes-refresh" type="button">Обновить список</button>' +
      '<button class="btn btn-outline btn-sm" id="pj-folder-add" type="button">+ Папка</button></div></div>' +
      '<div id="pj-tomes" class="mt-8"></div>' +
      '<div id="pj-tomes-actions"></div></div>' +
      '<div id="pj-cards" class="mt-16"></div>' +
      '<div id="pj-price-prompt" class="hidden"></div>' +
      '<div id="pj-progress" class="mt-8"></div><div id="pj-tabs" class="mt-8"></div>';

    var uploadBtn = $("#pj-upload");
    if (uploadBtn) uploadBtn.addEventListener("click", openCalcUploadModal);
    var folderBtn = $("#pj-folder-add");
    if (folderBtn) folderBtn.addEventListener("click", openCalcFolderModal);
    var refreshTomes = $("#pj-tomes-refresh");
    if (refreshTomes) refreshTomes.addEventListener("click", async function () {
      refreshTomes.disabled = true;
      refreshTomes.textContent = "Обновляем…";
      await renderCalcTomes();
      await pollCalcJobs();
      refreshTomes.disabled = false;
      refreshTomes.textContent = "Обновить список";
      toast("Список томов обновлён");
    });
    mountObjectSwitcher();
    wakeProjectWorker();
    await loadCalcProject(0);
  }

  /// Состояние объекта: последняя задача расчёта + реестр томов (ПК ↔ телефон).
  async function loadCalcProject(projectId) {
    // V193.3: расчёт живёт без объекта — последняя задача организации без project_id.
    state.calcProjectId = 0;
    state.calcJob = null;
    state.calcJobId = null;
    state.calcTomes = [];
    state.calcFolders = [];
    state.calcFolderId = "";
    state.calcCollapsedFolders = {};
    if (state.orgId) {
      // V194.8.5: показываем ВСЕ расчёты организации (и объектные, и без объекта).
      // Раньше стоял фильтр `.is("project_id", null)` — задачи, созданные
      // приложением с привязкой к объекту, на портале были невидимы.
      var jobsRes = await sb.from("project_calc_jobs").select(CALC_LIST_COLUMNS)
        .eq("org_id", state.orgId)
        .order("created_at", { ascending: false }).limit(40);
      if (jobsRes.error) {
        console.warn("[calc jobs]", jobsRes.error.message);
      }
      var jobs = jobsRes.data || [];
      // V193.9: список карточек расчётов (Master-Detail, как вкладка «Сметы»).
      state.calcJobs = jobs;
      state.calcJob = null;
      state.calcJobId = null;
      state.calcOpen = false;
      var first = jobs[0] || null;
      if (first && first.commercial_params) {
        state.calcParams = Object.assign(state.calcParams, first.commercial_params);
      }
      // V194.8.5: если в очереди есть живая задача — сразу включаем polling.
      if (jobs.some(calcIsRunning)) startCalcPolling();
    }
    renderCalcCards();
    renderProjectProgress();
    renderProjectTabs();
    // V195.6 (ТЗ §1.3): отпечатки «как сейчас на экране» — polling не будет
    // перерисовывать то, что не изменилось.
    state.calcJobsSignature = calcJobsSignature();
    state.calcTabsSignature = calcTabsSignature();
    subscribeCalcJob();
    await renderCalcTomes();
  }

  function calcJobById(jobId) {
    var jobs = Array.isArray(state.calcJobs) ? state.calcJobs : [];
    for (var i = 0; i < jobs.length; i++) {
      if (String(jobs[i].id) === String(jobId)) return jobs[i];
    }
    return null;
  }

  /// Открыть расчёт: карточки остаются сверху, ниже — 3 вкладки результата.
  async function openCalcJob(jobId) {
    var job = calcJobById(jobId);
    if (!job) return;
    // V194.8.5: список грузится ЛЁГКИМИ полями; полная карточка (volumes/cost)
    // читается по клику — иначе вкладки ведомости были пустыми.
    try {
      var full = await sb.from("project_calc_jobs").select("*")
        .eq("id", jobId).maybeSingle();
      if (full && full.data) {
        job = mergeCalcJob(job, full.data);
        var list = Array.isArray(state.calcJobs) ? state.calcJobs : [];
        for (var index = 0; index < list.length; index++) {
          if (String(list[index].id) === String(jobId)) {
            list[index] = mergeCalcJob(list[index], job);
            break;
          }
        }
      }
    } catch (e) {
      console.warn("[calc open]", e);
    }
    state.calcJob = job;
    state.calcJobId = job.id;
    state.calcTab = "volumes";
    // V194.5.4 (ТЗ §3.2): «Открыть расчёт» разворачивает таблицу и вкладки.
    state.calcOpen = true;
    if (job.commercial_params) {
      state.calcParams = Object.assign(state.calcParams, job.commercial_params);
    }
    if (job.region) {
      state.calcParams = Object.assign({}, state.calcParams || {}, {
        region: String(job.region),
      });
    }
    subscribeCalcJob();
    if (calcIsRunning(job)) startCalcPolling();
    renderProjectProgress();
    renderProjectTabs();
    var tabs = $("#pj-tabs");
    if (tabs && tabs.scrollIntoView) {
      tabs.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  /// V194.5.4 (ТЗ §3.2): «Свернуть» — таблица и вкладки ведомости скрываются,
  /// остаётся компактный список томов и готовых расчётов.
  function collapseCalcJob() {
    state.calcOpen = false;
    renderCalcCards();
    renderProjectProgress();
    renderProjectTabs();
  }

  /// Предпросмотр тома: подписанный URL в модальном окне.
  async function previewCalcTome(tome) {
    if (!tome || !tome.path) { toast("У тома нет файла"); return; }
    var signed = await sb.storage.from(tome.bucket || "project_rd")
      .createSignedUrl(tome.path, 3600);
    if (signed.error) { toast("Не удалось открыть файл: " + signed.error.message); return; }
    var url = signed.data.signedUrl;
    var previewName = String(tome.name || tome.label || "");
    var isPdf = /\.pdf(\b|$)/i.test(previewName) ||
      /pdf/i.test(String(tome.mime_type || tome.type || ""));
    openModal("Предпросмотр: " + (tome.name || tome.label || "том"),
      (isPdf
        ? '<iframe class="calc-tome-frame" src="' + esc(url) +
          '#toolbar=1&view=FitH" title="Просмотр тома" type="application/pdf"></iframe>'
        : '<div class="warn-box">Формат XLSX/CSV браузер не отображает — откройте файл отдельно.</div>') +
      '<div class="flex mt-16 calc-tome-actions"><a class="btn btn-navy btn-sm" href="' + esc(url) +
      '" target="_blank" rel="noopener">Открыть в новой вкладке</a></div>',
      isPdf ? "tome" : "");
  }

  async function openCalcJobTomes(jobId) {
    var job = calcJobById(jobId);
    var files = (job && Array.isArray(job.files_json)) ? job.files_json : [];
    if (!files.length) { toast("В заявке нет томов — загрузите PDF/XLSX", 6000); return; }
    if (files.length === 1) { previewCalcTome(files[0]); return; }
    openModal("Тома PDF (" + files.length + ")",
      '<div class="table-wrap" style="max-height:56vh;overflow:auto;"><table class="data"><thead><tr>' +
      "<th>Том</th><th>Папка</th><th></th></tr></thead><tbody>" +
      files.map(function (file, index) {
        return "<tr><td>" + esc(file.name || file.label || ("Том " + (index + 1))) +
          "</td><td>" + esc(file.folder || "Общие тома") +
          '</td><td><button class="btn btn-outline btn-sm" data-tome-preview="' + index +
          '" type="button">Открыть</button></td></tr>';
      }).join("") + "</tbody></table></div>");
    $all("[data-tome-preview]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        previewCalcTome(files[num(btn.getAttribute("data-tome-preview"))]);
      });
    });
  }

  async function openCalcJobDocs(jobId) {
    var job = calcJobById(jobId);
    if (!job) return;
    // V194.8.5: список грузится без volumes/cost — для проверки готовности
    // документов читаем полную карточку по клику.
    if (!job.volumes_json || !job.cost_model_json) {
      try {
        var full = await sb.from("project_calc_jobs").select("*")
          .eq("id", jobId).maybeSingle();
        if (full && full.data) {
          job = mergeCalcJob(job, full.data);
          var list = Array.isArray(state.calcJobs) ? state.calcJobs : [];
          for (var i = 0; i < list.length; i++) {
            if (String(list[i].id) === String(jobId)) {
              list[i] = mergeCalcJob(list[i], job);
              break;
            }
          }
        }
      } catch (e) {
        console.warn("[calc docs]", e);
      }
    }
    var volumes = job.volumes_json || {};
    var rowsCount = ((job.cost_model_json || {}).rows || []).length;
    if (String(job.status) !== "done" || volumes.priced !== true || rowsCount === 0) {
      toast("Документы ещё не сформированы: сначала нажмите «Рассчитать»", 6000);
      return;
    }
    // V194.6.2 (ТЗ §4): вместо трёх узких полосок — понятные карточки файлов.
    function docCard(badgeKind, badge, title, note, path) {
      var ready = String(path || "") !== "";
      return '<div class="doc-card">' +
        '<div class="doc-card-head">' +
        '<span class="doc-badge doc-badge--' + badgeKind + '">' + esc(badge) + "</span>" +
        "<strong>" + esc(title) + "</strong></div>" +
        '<p class="doc-card-note">' + esc(note) + "</p>" +
        '<button class="btn btn-navy btn-sm" data-doc="' + esc(path || "") +
        '" type="button"' + (ready ? "" : " disabled") + ">Скачать</button></div>";
    }
    openModal("Документы расчёта",
      '<div class="doc-cards">' +
      docCard("xlsx", "XLSX", "Финансовая модель",
        "Себестоимость, свод материалов, ведомость объёмов и калькулятор накруток",
        job.cost_xlsx_path) +
      docCard("xlsx", "XLSX", "Коммерческое предложение (таблица)",
        "Укрупнённая смета для заказчика с разбивкой Работа / Материалы",
        job.kp_xlsx_path) +
      docCard("docx", "DOCX", "Коммерческое предложение (документ)",
        "Готовый текстовый документ КП для отправки клиенту",
        job.kp_docx_path) +
      "</div>" +
      '<div class="flex mt-16"><button class="btn btn-outline" id="calc-docs-close" ' +
      'type="button">Закрыть</button></div>');
    var docsClose = $("#calc-docs-close");
    if (docsClose) docsClose.addEventListener("click", closeModal);
    $all("[data-doc]").forEach(function (btn) {
      btn.addEventListener("click", function () { openCalcDoc(btn.getAttribute("data-doc")); });
    });
  }

  async function deleteCalcJob(jobId) {
    if (!jobId) return;
    if (!window.confirm("Удалить расчёт? Тома останутся в реестре организации.")) return;
    var res = await sb.from("project_calc_jobs").delete().eq("id", jobId);
    // V193.10: ошибка RLS/сети больше не глотается — пользователь видит причину.
    if (res.error) {
      toast("Не удалось удалить расчёт: " + res.error.message, 9000);
      return;
    }
    try {
      await sb.from("project_calc_tomes").update({ job_id: null }).eq("job_id", jobId);
    } catch (e) { /* тома не критичны для удаления задачи */ }
    state.calcJobs = (Array.isArray(state.calcJobs) ? state.calcJobs : []).filter(function (job) {
      return String(job.id) !== String(jobId);
    });
    if (String(state.calcJobId) === String(jobId)) {
      state.calcJob = null;
      state.calcJobId = null;
      state.calcOpen = false;
      state.calcProgressWatch = null;
      stopCalcPolling();
    }
    toast("Расчёт удалён");
    renderCalcCards();
    renderProjectProgress();
    renderProjectTabs();
  }

  /// V193.9: карточки расчётов ПД/РД (статус, 2×2 показателей, 3 кнопки).
  function renderCalcCards() {
    var box = $("#pj-cards");
    if (!box) return;
    var jobs = Array.isArray(state.calcJobs) ? state.calcJobs : [];
    if (!jobs.length) { box.innerHTML = ""; return; }
    // V195.6.3 (ТЗ §1.3): расчёт, привязанный к одному тому, живёт В СТРОКЕ
    // ЭТОГО ТОМА (статус, сумма, «Открыть расчёт», «Пересчитать», «Удалить»).
    // Отдельная дублирующая карточка под папкой не рендерится.
    var tomeJobIds = {};
    (Array.isArray(state.calcTomes) ? state.calcTomes : []).forEach(function (tome) {
      if (tome && tome.job_id) tomeJobIds[String(tome.job_id)] = true;
    });
    box.innerHTML = jobs.map(function (job) {
      var filesCount = Array.isArray(job.files_json) ? job.files_json.length : 0;
      if (job.id && tomeJobIds[String(job.id)] && filesCount <= 1) return "";
      var volumes = job.volumes_json || {};
      var atoms = Array.isArray(volumes.atoms) ? volumes.atoms.length : 0;
      var derived = Array.isArray(volumes.derived) ? volumes.derived.length : 0;
      var machinery = Array.isArray(volumes.machinery) ? volumes.machinery.length : 0;
      var services = Array.isArray(volumes.services) ? volumes.services.length : 0;
      var positions = atoms + derived + machinery + services;
      var costModel = job.cost_model_json || {};
      var cost = num((costModel.totals || {}).total_cost);
      var rowsCount = (costModel.rows || []).length;
      var progress0 = job.progress_json || {};
      // V194.8.5: список грузится БЕЗ volumes_json/cost_model_json — готовность
      // определяем по статусу, stage и путям документов, иначе done-задача
      // выглядела как «В очереди», а кнопки были неверными.
      var volumesReady = positions > 0 || String(progress0.stage || "") === "volumes" ||
        (String(job.status) === "done" && !!String(job.cost_xlsx_path || "").length);
      var priced = (job.volumes_json || {}).priced === true ||
        (String(job.status) === "done" && !!String(job.cost_xlsx_path || "").length);
      var docsReady = String(job.status) === "done" && !!String(job.kp_xlsx_path || "").length &&
        (priced || rowsCount > 0);
      var running = calcIsRunning(job);
      var progress = job.progress_json || {};
      var percent = calcPercent(job);
      var badge = docsReady ? "Готово"
        : priced ? "Готово"
        : running ? calcRunningLabel(job)
        : String(job.status) === "error" ? "Ошибка"
        : String(job.status) === "cancelled" ? "Отменён"
        : volumesReady ? "Объёмы готовы" : "В очереди";
      var cls = String(job.status) === "error" ? "bad"
        : String(job.status) === "cancelled" ? "off"
        : (docsReady || priced ? "ok" : "run");
      // V194.5.4 (ТЗ §3.2): показываем фактический режим, по умолчанию — полный цикл.
      var scope = String((job.commercial_params || {}).calc_scope || volumes.calc_scope || "full_cycle");
      var kpResult = (job.commercial_params || {}).__result__ || {};
      var kpTotal = num(kpResult.total);
      var files = Array.isArray(job.files_json) ? job.files_json.length : 0;
      var updated = String(job.updated_at || job.created_at || "").slice(0, 10);
      // Реальное имя: название задачи → имя файла тома (без безликих заглушек).
      var firstName = files && job.files_json && job.files_json[0]
        ? String(job.files_json[0].name || job.files_json[0].label || "") : "";
      var title = String(job.project_title || "").trim();
      if (!title || title === "Объект строительства" || title === "Расчёт по ПД/РД") {
        title = firstName.replace(/\.[^.]+$/, "") || "Расчёт по ПД/РД";
      }
      var amount = kpTotal > 0 ? money(kpTotal) : (cost > 0 ? money(cost) : "");
      // V194.5.4 (ТЗ §3.2): без дублирующих «₽» и «Excel / КП» — у расчёта
      // ровно четыре понятных действия, у готового — «Пересчитать стоимость»
      // и «Документы (.xlsx / .docx)».
      var actions = '<button class="btn btn-outline btn-sm" data-job-tomes="' +
        esc(job.id) + '" type="button">Тома (PDF)</button>';
      if (docsReady) {
        actions += '<button class="btn btn-navy btn-sm" data-job-docs="' + esc(job.id) +
          '" type="button">Документы (.xlsx / .docx)</button>' +
          '<button class="btn btn-outline btn-sm" data-job-price="' + esc(job.id) +
          '" type="button">Пересчитать стоимость</button>';
      } else if (running) {
        // V194.8.5: у живой задачи — понятные действия вместо заблокированной кнопки.
        actions += '<button class="btn btn-outline btn-sm" data-job-refresh="' + esc(job.id) +
          '" type="button">Обновить статус</button>' +
          '<button class="btn btn-danger btn-sm" data-job-cancel="' + esc(job.id) +
          '" type="button">Отменить</button>';
      } else if (!volumesReady) {
        actions += '<button class="btn btn-navy btn-sm" data-job-reparse="' + esc(job.id) +
          '" type="button">Разобрать объёмы</button>';
      } else {
        actions += '<button class="btn btn-navy btn-sm" data-job-price="' + esc(job.id) +
          '" type="button">Рассчитать стоимость</button>';
      }
      actions += '<button class="btn btn-outline btn-sm" data-job-del="' +
        esc(job.id) + '" type="button">Удалить</button>';
      var openLabel = (state.calcJobId && String(state.calcJobId) === String(job.id) &&
        state.calcOpen) ? "Свернуть" : "Открыть расчёт";
      return '<div class="calc-row is-' + cls + '" data-job="' + esc(job.id) + '">' +
        '<div class="cr-icon">' + (String(job.status) === "error" ? "!" :
          (running ? "⏳" : (docsReady ? "✓" : "📄"))) + "</div>" +
        '<div class="cr-main" data-job-open="' + esc(job.id) + '" style="cursor:pointer;">' +
        '<div class="cr-title">' + esc(title) + "</div>" +
        '<div class="cr-sub">' + esc(updated + " · " + files + " том(ов)") +
        (scope === "full_cycle" ? " · ИИ-ПТО" : "") +
        (running ? " · " + esc(calcRunningLabel(job)) : "") + "</div></div>" +
        '<div class="cr-right">' + pill(badge, cls === "bad" ? "bad" : (cls === "ok" ? "ok" : "info")) +
        (amount ? '<span class="cr-sum">' + amount + "</span>" : "") +
        actions +
        '<button class="btn btn-outline btn-sm" data-job-open-btn="' + esc(job.id) +
        '" type="button">' + openLabel + "</button>" +
        "</div></div>";
    }).join("");
    $all("[data-job-open]", box).forEach(function (btn) {
      btn.addEventListener("click", function () { openCalcJob(btn.getAttribute("data-job-open")); });
    });
    $all("[data-job-open-btn]", box).forEach(function (btn) {
      btn.addEventListener("click", function () {
        var jobId = btn.getAttribute("data-job-open-btn");
        if (state.calcOpen && String(state.calcJobId) === String(jobId)) {
          collapseCalcJob();
        } else {
          openCalcJob(jobId);
        }
      });
    });
    $all("[data-job-tomes]", box).forEach(function (btn) {
      btn.addEventListener("click", function () { openCalcJobTomes(btn.getAttribute("data-job-tomes")); });
    });
    $all("[data-job-docs]", box).forEach(function (btn) {
      btn.addEventListener("click", function () { openCalcJobDocs(btn.getAttribute("data-job-docs")); });
    });
    $all("[data-job-price]", box).forEach(function (btn) {
      btn.addEventListener("click", function () { requestCalcPricing(btn.getAttribute("data-job-price")); });
    });
    // V194.8.5: действия живой задачи и повторный разбор объёмов.
    $all("[data-job-refresh]", box).forEach(function (btn) {
      btn.addEventListener("click", async function () {
        await refreshCalcJob(btn.getAttribute("data-job-refresh"));
        toast("Статус расчёта обновлён");
      });
    });
    $all("[data-job-cancel]", box).forEach(function (btn) {
      btn.addEventListener("click", function () { cancelProjectCalc(btn.getAttribute("data-job-cancel")); });
    });
    $all("[data-job-reparse]", box).forEach(function (btn) {
      btn.addEventListener("click", function () { reparseCalcVolumes(btn.getAttribute("data-job-reparse")); });
    });
    $all("[data-job-del]", box).forEach(function (btn) {
      btn.addEventListener("click", function () { deleteCalcJob(btn.getAttribute("data-job-del")); });
    });
  }

  // V192.0 (ТЗ §4): мгновенное пробуждение проектного воркера (fire-and-forget).
  // Render spin-down: первый входящий запрос поднимает контейнер, и задача из
  // очереди project_calc_jobs подхватывается сразу после старта. Ответ не нужен,
  // поэтому mode: "no-cors" — ошибки глушим, постановку задачи они не ломают.
  function wakeProjectWorker() {
    var base = String(CFG.projectWorkerUrl || "").trim().replace(/\/+$/, "");
    if (!base) return;
    try {
      fetch(base + "/health", {
        mode: "no-cors",
        cache: "no-store",
        keepalive: true,
      }).catch(function () { /* контейнер ещё спит — дожмёт keep-alive пинг */ });
    } catch (e) { /* fire-and-forget: пробуждение не влияет на заявку */ }
  }

  // V192.4 (Этап 2): ключ объекта Storage — только латиница/цифры/«_»/«-»/«.».
  // Оригинальное русское имя остаётся в БД (file_name / title), а не в пути.
  function sanitizeStorageKey(name) {
    var raw = String(name || "").trim();
    var dot = raw.lastIndexOf(".");
    var base = dot > 0 ? raw.slice(0, dot) : raw;
    var ext = dot > 0 ? raw.slice(dot + 1) : "";
    var map = {
      "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e",
      "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
      "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
      "ф": "f", "х": "kh", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "sch",
      "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
    };
    var slug = base.toLowerCase().split("").map(function (ch) {
      return map[ch] !== undefined ? map[ch] : ch;
    }).join("");
    slug = slug.replace(/[^a-z0-9._-]+/g, "_").replace(/_+/g, "_")
      .replace(/^[_\-.]|[_\-.]+$/g, "");
    if (!slug) slug = "tome";
    var cleanExt = ext.toLowerCase().replace(/[^a-z0-9]+/g, "");
    return cleanExt ? slug + "." + cleanExt : slug;
  }

  // ═════════ V194.8.2 (ТЗ §1): единый безопасный ключ Supabase Storage ═════════
  /// Любое имя файла → строго ASCII-ключ `${Date.now()}_${safeBase}.${safeExt}`.
  /// Причина ошибки Storage «Invalid key»: кириллица, пробелы, «№», скобки и «/»
  /// внутри ключа. Оригинальное имя в БД не меняется (source_name / file_name).
  var STORAGE_TRANSLIT = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e",
    "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
    "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
    "ф": "f", "х": "kh", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "shch",
    "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
  };

  function makeSafeStorageFileName(originalName) {
    var raw = String(originalName == null ? "" : originalName).trim();
    // Расширение: только [a-z0-9], иначе «bin» (архивы, сканы без расширения).
    var dot = raw.lastIndexOf(".");
    var base = dot > 0 ? raw.slice(0, dot) : raw;
    var extRaw = dot > 0 ? raw.slice(dot + 1) : "";
    var safeExt = extRaw.toLowerCase().replace(/[^a-z0-9]+/g, "") || "bin";
    // Транслитерация кириллицы в латиницу (регистр сохраняем до финальной замены).
    var translit = "";
    for (var i = 0; i < base.length; i++) {
      var ch = base.charAt(i);
      var lower = ch.toLowerCase();
      translit += STORAGE_TRANSLIT[lower] !== undefined ? STORAGE_TRANSLIT[lower] : ch;
    }
    var safeBase = translit
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^[_\-]+|[_\-]+$/g, "")
      .slice(0, 50)
      .replace(/^[_\-]+|[_\-]+$/g, "");
    if (!safeBase) safeBase = "file";
    return Date.now() + "_" + safeBase + "." + safeExt;
  }

  /// V193.10.1: ASCII-ключ Storage `<uuid>.<ext>` — кириллица, пробелы и скобки
  /// остаются только в БД (file_name/title) и больше не ломают загрузку.
  function tomeStorageKey(name) {
    var raw = String(name || "").trim();
    var dot = raw.lastIndexOf(".");
    var ext = dot > 0 ? raw.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]+/g, "") : "";
    if (!ext) ext = "bin";
    var hex = "";
    try {
      var bytes = new Uint8Array(16);
      window.crypto.getRandomValues(bytes);
      for (var i = 0; i < bytes.length; i++) {
        hex += ("0" + bytes[i].toString(16)).slice(-2);
      }
    } catch (e) {
      hex = (Date.now().toString(16) + Math.random().toString(16).slice(2, 10)).slice(0, 32);
    }
    return hex + "." + ext;
  }

  function calcSpinner(text) {
    var node = $("#pj-spinner");
    if (!node) return;
    if (!text) { node.classList.add("hidden"); node.textContent = ""; return; }
    node.classList.remove("hidden");
    node.innerHTML = '<span class="pill pill-info">' + esc(text) + "</span>";
  }


  /// V193.3: загрузка томов без привязки к объекту (сразу в список расчёта).
  async function uploadCalcTomes(fileList, options) {
    var opts = options || {};
    var silent = opts.silent === true;
    if (!fileList || !fileList.length) return 0;
    if (!state.orgId) {
      toast("Организация не определена — перезайдите в аккаунт");
      return 0;
    }
    var files = Array.prototype.slice.call(fileList);
    // Папка по умолчанию создаётся до загрузки, чтобы тома не «повисали» без папки.
    if (!state.calcFolderId) {
      await loadCalcFolders(0);
    }
    calcSpinner("Загрузка томов: " + files.length + "…");
    var folder = state.orgId + "/calc/free/" + Date.now();
    var rows = [];
    var errors = [];
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      // V194.8.2 (ТЗ §1): единый ASCII-ключ Storage, имя — в file_name/title.
      var path = folder + "/" + (i + 1) + "_" + makeSafeStorageFileName(file.name);
      var up = await sb.storage.from("project_rd")
        .upload(path, file, { upsert: true, contentType: file.type || undefined });
      if (up.error) {
        // V193.10.1: ошибка Storage проговаривается вслух и копится для итога.
        console.error("[calc upload] Storage", file.name, up.error);
        errors.push(file.name + ": " + up.error.message);
        continue;
      }
      rows.push({
        project_id: null,
        org_id: state.orgId,
        user_id: state.userId,
        bucket: "project_rd",
        storage_path: path,
        folder_id: state.calcFolderId || null,
        // Оригинальное русское имя хранится в БД, ключ Storage — латиница.
        file_name: file.name,
        title: String(file.name.replace(/\.[^.]+$/, "")).slice(0, 200),
        mime_type: file.type || "",
        size_bytes: file.size || 0,
      });
    }
    calcSpinner("");
    if (!rows.length) {
      toast(errors.length
        ? "Не удалось загрузить: " + errors[0]
        : "Файлы не выбраны", 9000);
      return { added: 0, errors: errors };
    }
    var ins = await sb.from("project_calc_tomes").insert(rows).select("id");
    if (ins.error) {
      console.error("[calc upload] register", ins.error);
      toast("Файлы загружены, но реестр не обновлён: " + ins.error.message, 9000);
      return { added: 0, errors: errors.concat([ins.error.message]) };
    }
    // V194.8.5: только что загруженные тома сразу отмечаются выбранными,
    // чтобы кнопка «Рассчитать выбранные (N)» соответствовала списку.
    (ins.data || []).forEach(function (row) {
      if (row && row.id) {
        if (!state.selectedTomes) state.selectedTomes = {};
        state.selectedTomes[String(row.id)] = true;
      }
    });
    if (!silent) {
      toast("Томов добавлено: " + rows.length);
      var titleNode = $("#pj-new-title");
      if (titleNode && !titleNode.value.trim() && files.length === 1) {
        titleNode.value = String(files[0].name.replace(/\.[^.]+$/, "")).slice(0, 200);
      }
    }
    if (!silent) {
      await renderCalcTomes();
      toast(errors.length
        ? "Томов добавлено: " + rows.length + ", ошибок: " + errors.length +
          " (" + errors[0] + ")"
        : "Томов добавлено: " + rows.length, errors.length ? 9000 : 5000);
    }
    return { added: rows.length, errors: errors };
  }

  function updateCalcStartLabel() {
    var btn = $("#pj-start");
    if (!btn) return;
    var count = Object.keys(state.selectedTomes || {}).length;
    if (count > 0) {
      btn.textContent = "Разобрать объёмы выбранных томов (" + count + ")";
      return;
    }
    if (state.calcFolderId) {
      var folderCount = (state.calcTomes || []).filter(function (tome) {
        return String(tome.folder_id || "") === String(state.calcFolderId);
      }).length;
      if (folderCount > 0) {
        btn.textContent = "Разобрать объёмы папки «" + calcFolderName(state.calcFolderId) + "» (" + folderCount + ")";
        return;
      }
    }
    btn.textContent = "Разобрать объёмы всех томов (" + (state.calcTomes || []).length + ")";
  }

  /// V193.3: папки расчёта живут на уровне организации (без привязки к объекту).
  async function loadCalcFolders(projectId) {
    state.calcFolders = [];
    if (!state.orgId) return [];
    var res = await sb.from("project_calc_folders").select("*")
      .eq("org_id", state.orgId)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });
    if (res.error) {
      console.warn("[calc folders]", res.error.message);
      return [];
    }
    var folders = res.data || [];
    if (!folders.length) {
      var ins = await sb.from("project_calc_folders").insert({
        project_id: null,
        org_id: state.orgId,
        name: "Общие тома",
        sort_order: 0,
      }).select().maybeSingle();
      if (ins.data) folders = [ins.data];
    }
    state.calcFolders = folders;
    var known = folders.some(function (folder) {
      return String(folder.id) === String(state.calcFolderId || "");
    });
    if (!known) state.calcFolderId = folders.length ? String(folders[0].id) : "";
    var label = $("#pj-folder-name");
    if (label) label.textContent = calcFolderName(state.calcFolderId);
    return folders;
  }

  function calcFolderName(folderId) {
    var hit = (state.calcFolders || []).filter(function (folder) {
      return String(folder.id) === String(folderId || "");
    })[0];
    return hit ? hit.name : "Общие тома";
  }

  function openCalcFolderModal() {
    if (!state.orgId) { toast("Организация не определена — перезайдите в аккаунт"); return; }
    openModal("Новая папка томов",
      '<label class="field"><span>Название папки</span>' +
      '<input type="text" id="cf-name" placeholder="Секция 1 МКД" /></label>' +
      '<div class="flex mt-8">' +
      ["Секция 1 МКД", "Секция 2 МКД", "Паркинг", "Наружные сети"].map(function (preset) {
        return '<button class="btn btn-outline btn-sm" data-preset="' + esc(preset) +
          '" type="button">' + esc(preset) + "</button>";
      }).join("") + "</div>" +
      '<div class="flex mt-16"><button class="btn btn-navy" id="cf-create" type="button">Создать</button></div>');
    $all("[data-preset]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var input = $("#cf-name");
        if (input) input.value = btn.getAttribute("data-preset");
      });
    });
    var createBtn = $("#cf-create");
    if (createBtn) createBtn.addEventListener("click", async function () {
      var name = String(($("#cf-name") && $("#cf-name").value) || "").trim();
      if (!name) { toast("Укажите название папки"); return; }
      var ins = await sb.from("project_calc_folders").insert({
        project_id: null,
        org_id: state.orgId || null,
        name: name,
        sort_order: Math.floor(Date.now() / 1000) % 1000000,
      }).select().maybeSingle();
      if (ins.error) { toast("Папка не создана: " + ins.error.message, 7000); return; }
      if (ins.data) state.calcFolderId = String(ins.data.id);
      closeModal();
      toast("Папка создана: " + name);
      await renderCalcTomes();
    });
  }

  async function moveCalcTome(tomeId) {
    var folders = state.calcFolders || [];
    if (!folders.length) { toast("Сначала создайте папку"); return; }
    var body = folders.map(function (folder) {
      return '<button class="btn btn-outline btn-sm mt-8" data-move-to="' + esc(folder.id) +
        '" type="button">' + esc(folder.name) + "</button>";
    }).join("");
    openModal("Переместить том", '<div class="flex" style="flex-wrap:wrap;gap:8px;">' + body + "</div>");
    $all("[data-move-to]").forEach(function (btn) {
      btn.addEventListener("click", async function () {
        var upd = await sb.from("project_calc_tomes")
          .update({ folder_id: btn.getAttribute("data-move-to") }).eq("id", tomeId);
        if (upd.error) { toast("Не перемещено: " + upd.error.message, 7000); return; }
        closeModal();
        toast("Том перемещён в папку «" + calcFolderName(btn.getAttribute("data-move-to")) + "»");
        await renderCalcTomes();
      });
    });
  }

  /// V195.0.1 (ТЗ §3.2): удаление пользовательской папки. Системная
  /// «Общие тома» защищена; тома из удаляемой папки переезжают в «Общие тома».
  async function deleteCalcFolder(folderId) {
    if (!state.orgId || !folderId) return;
    var folder = (state.calcFolders || []).filter(function (item) {
      return String(item.id) === String(folderId);
    })[0];
    if (!folder) { toast("Папка не найдена — обновите список"); return; }
    if (String(folder.name || "").trim().toLowerCase() === "общие тома") {
      toast("Системную папку «Общие тома» удалить нельзя");
      return;
    }
    var inFolder = (state.calcTomes || []).filter(function (tome) {
      return String(tome.folder_id || "") === String(folderId);
    });
    var question = "Удалить папку «" + folder.name + "»?" +
      (inFolder.length
        ? "\n" + inFolder.length + " том(ов) будут перенесены в «Общие тома»."
        : "");
    if (!window.confirm(question)) return;
    if (inFolder.length) {
      var moved = await sb.from("project_calc_tomes")
        .update({ folder_id: null })
        .eq("org_id", state.orgId)
        .eq("folder_id", folderId);
      if (moved.error) {
        toast("Тома не перенесены, папка не удалена: " + moved.error.message, 8000);
        return;
      }
    }
    var del = await sb.from("project_calc_folders")
      .delete().eq("id", folderId).eq("org_id", state.orgId);
    if (del.error) {
      toast("Папка не удалена: " + del.error.message, 8000);
      return;
    }
    if (String(state.calcFolderId || "") === String(folderId)) state.calcFolderId = "";
    if (state.calcCollapsedFolders) delete state.calcCollapsedFolders[String(folderId)];
    toast(inFolder.length
      ? "Папка удалена, тома перенесены в «Общие тома»"
      : "Папка удалена");
    await loadCalcFolders();
    await renderCalcTomes();
  }

  /// V193.10.1: панель действий по выбранным томам.
  function updateCalcSelectionBar() {
    var box = $("#pj-tomes-actions");
    if (!box) return;
    var selected = (state.calcTomes || []).filter(function (tome) {
      return state.selectedTomes && state.selectedTomes[tome.id];
    });
    if (!selected.length) { box.innerHTML = ""; return; }
    box.innerHTML = '<div class="calc-run mt-8">' +
      '<button class="btn btn-navy" id="pj-run-selected" type="button">Рассчитать выбранные (' +
      selected.length + ")</button>" +
      '<button class="btn btn-outline" id="pj-move-selected" type="button">В папку</button>' +
      '<button class="btn btn-danger" id="pj-del-selected" type="button">Удалить</button></div>';
    var runBtn = $("#pj-run-selected");
    if (runBtn) runBtn.addEventListener("click", function () {
      openCalcRunModal(selected, "выбранные тома");
    });
    var moveBtn = $("#pj-move-selected");
    if (moveBtn) moveBtn.addEventListener("click", function () { batchMoveTomes(selected); });
    var delBtn = $("#pj-del-selected");
    if (delBtn) delBtn.addEventListener("click", function () { batchDeleteTomes(selected); });
  }

  /// «+ Загрузить тома»: папка + файлы, БЕЗ запуска расчёта.
  function openCalcUploadModal() {
    if (!state.orgId) { toast("Организация не определена — перезайдите в аккаунт"); return; }
    var folders = state.calcFolders || [];
    var options = folders.map(function (folder) {
      return '<option value="' + esc(folder.id) + '">' + esc(folder.name) + "</option>";
    }).join("");
    openModal("Загрузить тома",
      '<p class="small muted">Файлы попадут в общий реестр организации. Расчёт запускается ' +
      "отдельно — по выбранным томам.</p>" +
      '<label class="field"><span>Папка объекта</span><select id="up-folder">' +
      (options || '<option value="">Общие тома</option>') + "</select></label>" +
      '<label class="field"><span>Файлы PDF/XLSX</span>' +
      '<input type="file" id="up-files" multiple accept=".pdf,.xlsx,.xlsm,.csv" /></label>' +
      '<div class="flex mt-16"><button class="btn btn-navy" id="up-go" type="button">Загрузить</button>' +
      '<button class="btn btn-outline btn-sm" id="up-folder-new" type="button">+ Новая папка</button>' +
      '<span class="small muted">Расчёт не запускается автоматически</span></div>');
    var newFolderBtn = $("#up-folder-new");
    if (newFolderBtn) {
      newFolderBtn.addEventListener("click", function () {
        closeModal();
        openCalcFolderModal();
      });
    }
    var goBtn = $("#up-go");
    if (goBtn) {
      goBtn.addEventListener("click", async function () {
        var input = $("#up-files");
        var files = input && input.files ? input.files : null;
        if (!files || !files.length) { toast("Выберите файлы PDF/XLSX", 6000); return; }
        var folderSelect = $("#up-folder");
        state.calcFolderId = folderSelect ? String(folderSelect.value || "") : "";
        goBtn.disabled = true;
        goBtn.textContent = "Загрузка…";
        var result = await uploadCalcTomes(files);
        closeModal();
        await renderCalcTomes();
        if (result && result.added) {
          toast("Томов добавлено: " + result.added +
            ". Отметьте нужные и нажмите «Рассчитать выбранные»", 8000);
        }
      });
    }
  }

  /// Окно запуска расчёта: регион + режим ПТО.
  function openCalcRunModal(tomes, scopeLabel) {
    var list = tomes || [];
    if (!list.length) { toast("Нет томов для расчёта"); return; }
    openModal("Рассчитать: " + scopeLabel,
      '<p class="small muted">Томов в задаче: ' + list.length +
      ". Разбор идёт в фоновом воркере, результат появится в карточке расчёта.</p>" +
      '<label class="field"><span>Регион (обязателен для цен на этапе 2)</span>' +
      '<input type="text" id="run-region" value="' +
      esc((state.calcParams && state.calcParams.region) || "") +
      '" placeholder="Краснодарский край" /></label>' +
      '<label class="field"><span>Режим объёма работ</span><select id="run-scope">' +
      '<option value="full_cycle">Полный строительный цикл (ИИ-ПТО)</option>' +
      '<option value="strict_spec">Строго по спецификации проекта</option></select></label>' +
      '<div class="flex mt-16"><button class="btn btn-navy" id="run-go" type="button">' +
      "Разобрать объёмы</button></div>");
    var scopeSelect = $("#run-scope");
    if (scopeSelect) {
      scopeSelect.value = (state.calcParams && state.calcParams.calc_scope === "strict_spec")
        ? "strict_spec" : "full_cycle";
    }
    var goBtn = $("#run-go");
    if (goBtn) {
      goBtn.addEventListener("click", function () {
        var regionField = $("#run-region");
        var region = String((regionField && regionField.value) || "").trim();
        state.calcParams = Object.assign({}, state.calcParams || {}, {
          region: region,
          calc_scope: scopeSelect ? scopeSelect.value : "full_cycle",
          // V194.5.4: метка явного выбора — без неё воркер считает полный цикл.
          calc_scope_explicit: !!(scopeSelect && scopeSelect.value === "strict_spec"),
        });
        closeModal();
        startCalcJob(list, scopeLabel);
      });
    }
  }

  /// Массовое удаление выбранных томов (Storage + реестр), с явными ошибками.
  async function batchDeleteTomes(tomes) {
    var list = tomes || [];
    if (!list.length) return;
    if (!window.confirm("Удалить томов: " + list.length +
        "? Файлы удаляются из Storage безвозвратно.")) return;
    var errors = [];
    for (var i = 0; i < list.length; i++) {
      var tome = list[i];
      var rem = await sb.storage.from(tome.bucket || "project_rd")
        .remove([tome.storage_path]);
      if (rem.error) {
        errors.push((tome.file_name || tome.title || "том") + ": " + rem.error.message);
      }
      var del = await sb.from("project_calc_tomes").delete().eq("id", tome.id);
      if (del.error) {
        errors.push((tome.file_name || tome.title || "том") + ": " + del.error.message);
      }
      if (state.selectedTomes) delete state.selectedTomes[tome.id];
    }
    toast(errors.length ? "Не всё удалено: " + errors[0] : "Удалено томов: " + list.length, 9000);
    await renderCalcTomes();
  }

  /// Объединение выбранных томов в одну папку.
  async function batchMoveTomes(tomes) {
    var list = tomes || [];
    if (!list.length) return;
    var folders = state.calcFolders || [];
    if (!folders.length) { toast("Сначала создайте папку"); return; }
    var body = folders.map(function (folder) {
      return '<button class="btn btn-outline btn-sm mt-8" data-move-batch="' +
        esc(folder.id) + '" type="button">' + esc(folder.name) + "</button>";
    }).join("");
    openModal("В папку: " + list.length + " том(ов)",
      '<div class="flex" style="flex-wrap:wrap;gap:8px;">' + body + "</div>");
    $all("[data-move-batch]").forEach(function (btn) {
      btn.addEventListener("click", async function () {
        var folderId = btn.getAttribute("data-move-batch");
        var upd = await sb.from("project_calc_tomes")
          .update({ folder_id: folderId })
          .in("id", list.map(function (tome) { return tome.id; }));
        if (upd.error) { toast("Не перемещено: " + upd.error.message, 9000); return; }
        closeModal();
        toast("Томов перемещено: " + list.length);
        state.selectedTomes = {};
        await renderCalcTomes();
      });
    });
  }

  /// V193.6: компактная строка тома (≈50 px) вместо белой карточки на файл.
  /// V195.6.2 (ТЗ §1.4): прогресс/статус расчёта — ПРЯМО В СТРОКЕ тома:
  /// «OCR сканов: X / Y · Z%», кнопка «Рассчитать» → «Отменить», по завершении
  /// строка становится зелёной (`is-calculated`) с бейджем «✓ Рассчитан · ₽».
  function calcTomeRow(tome) {
    var checked = state.selectedTomes && state.selectedTomes[tome.id] ? " checked" : "";
    var kb = Math.round(num(tome.size_bytes) / 1024);
    var size = kb >= 1024 ? (kb / 1024).toFixed(1) + " МБ" : kb + " КБ";
    var job = tome.job_id ? calcJobById(tome.job_id) : null;
    var running = calcIsRunning(job);
    var result = ((job || {}).commercial_params || {}).__result__ || {};
    var total = num(result.total);
    var priced = total > 0 || !!String((job || {}).cost_xlsx_path || "").trim();
    var done = !!job && !running && String(job.status || "") === "done" && priced;
    var volumesDone = !!job && !running && String(job.status || "") === "done" && !priced;
    var failed = !!job && String(job.status || "") === "error";
    var cancelled = !!job && String(job.status || "") === "cancelled";
    var percent = job ? calcPercent(job) : 0;
    var line = String(((job || {}).progress_json || {}).line || "");
    var meta = [size];
    if (job) {
      meta.push(done ? "✓ рассчитан" : volumesDone ? "✓ объёмы готовы"
        : running ? calcRunningLabel(job)
        : failed ? "ошибка расчёта" : cancelled ? "расчёт отменён" : "в очереди");
    }
    var progressHtml = "";
    if (running) {
      progressHtml = '<div class="tome-progress">' +
        '<span class="tome-progress-line">' + esc(line || calcStageLabel(job)) + "</span>" +
        '<span class="bar"><i style="width:' + (percent > 0 ? percent : 6) + '%"></i></span>' +
        '<span class="tome-progress-pct">' + percent + "%</span></div>";
    }
    var badgeHtml = done
      ? '<span class="tome-badge tome-badge--done">✓ Рассчитан' +
        (total > 0 ? " · " + money(total) : "") + "</span>"
      : volumesDone
        ? '<span class="tome-badge tome-badge--volumes">✓ Объёмы готовы</span>'
        : failed ? '<span class="tome-badge tome-badge--bad">Ошибка расчёта</span>' : "";
    var runAction = running
      ? '<button class="btn btn-danger btn-sm" data-tome-cancel="' + esc(job.id) +
        '" type="button">Отменить</button>'
      : done
        ? '<button class="btn btn-navy btn-sm" data-tome-open-job="' + esc(job.id) +
          '" type="button">Открыть расчёт</button>' +
          '<button class="btn btn-outline btn-sm" data-tome-run="' + esc(tome.id) +
          '" type="button">Пересчитать</button>'
        : volumesDone
          ? '<button class="btn btn-navy btn-sm" data-tome-open-job="' + esc(job.id) +
            '" type="button">Открыть расчёт</button>' +
            '<button class="btn btn-outline btn-sm" data-tome-price="' + esc(job.id) +
            '" type="button">Рассчитать стоимость</button>'
          : '<button class="btn btn-navy btn-sm" data-tome-run="' + esc(tome.id) +
            '" type="button">' + (failed ? "Повторить расчёт" : "Рассчитать") + "</button>";
    return '<div class="tome-row' + (checked ? " is-selected" : "") +
      (done ? " is-calculated" : running ? " is-running" : "") +
      (failed ? " is-failed" : "") + '">' +
      '<input type="checkbox" class="tome-check" data-tome-check="' +
      esc(tome.id) + '"' + checked + " />" +
      '<div class="tome-main"><span class="tome-name">' +
      esc(tome.file_name || tome.title || "том") + "</span>" +
      '<span class="tome-meta">' + esc(meta.join(" · ")) + "</span>" +
      progressHtml + "</div>" +
      '<div class="tome-actions">' + badgeHtml +
      '<button class="btn btn-outline btn-sm" data-tome-open="' + esc(tome.id) +
      '" type="button">Открыть</button>' +
      runAction +
      '<button class="btn btn-outline btn-sm" data-tome-move="' + esc(tome.id) +
      '" type="button">В папку</button>' +
      '<button class="btn btn-danger btn-sm" data-tome-del="' + esc(tome.id) +
      '" type="button">Удалить</button></div>' +
      "</div>";
  }

  /// Убирает из выбора id, которых больше нет в реестре (удалён/чужая папка).
  function pruneCalcSelection(tomes) {
    if (!state.selectedTomes) state.selectedTomes = {};
    var alive = {};
    (tomes || []).forEach(function (tome) { alive[String(tome.id)] = true; });
    Object.keys(state.selectedTomes).forEach(function (key) {
      if (!alive[String(key)]) delete state.selectedTomes[key];
    });
  }

  /// Список томов объекта, сгруппированный по папкам (секциям), с чекбоксами.
  async function renderCalcTomes() {
    var box = $("#pj-tomes");
    if (!box) return;
    if (!state.orgId) {
      box.innerHTML = '<p class="small muted">Организация не определена — перезайдите в аккаунт.</p>';
      state.calcTomes = [];
      pruneCalcSelection([]);
      updateCalcSelectionBar();
      updateCalcStartLabel();
      return;
    }
    var folders = await loadCalcFolders(0);
    var res = await sb.from("project_calc_tomes").select("*")
      .eq("org_id", state.orgId)
      .order("created_at", { ascending: true });
    if (res.error) {
      // V194.8.5: ошибка реестра больше не оставляет «висящую» кнопку выбора.
      state.calcTomes = [];
      pruneCalcSelection([]);
      updateCalcSelectionBar();
      box.innerHTML = '<div class="warn-box">Реестр томов недоступен: ' +
        esc(res.error.message) + '</div><button class="btn btn-outline btn-sm mt-8" ' +
        'id="pj-tomes-retry" type="button">Повторить загрузку списка</button>';
      var retry = $("#pj-tomes-retry");
      if (retry) retry.addEventListener("click", function () { renderCalcTomes(); });
      updateCalcStartLabel();
      return;
    }
    var tomes = res.data || [];
    state.calcTomes = tomes;
    // V194.8.5: выбранные id синхронизируются со списком (никаких «(1)» без тома).
    pruneCalcSelection(tomes);

    // V193.2: пустой реестр — старая ошибка удалённого тома не должна висеть.
    if (!tomes.length && state.calcJob &&
        (state.calcJob.status === "error" || state.calcJob.status === "cancelled")) {
      autoResetCalcJob(state.calcJob.id);
      state.calcJob = null;
      state.calcJobId = null;
      renderProjectProgress();
    }
    var countNode = $("#pj-tomes-count");
    if (countNode) {
      countNode.textContent = tomes.length
        ? "всего: " + tomes.length + " · папок: " + folders.length +
          " · выбрано: " + Object.keys(state.selectedTomes || {}).length
        : "";
    }
    renderCalcFolderSelect(folders);
    if (!tomes.length) {
      // V194.8.5: пустой список + синхронизированная панель выбора (без «(1)»).
      pruneCalcSelection([]);
      updateCalcSelectionBar();
      box.innerHTML = '<p class="small muted">Томов пока нет: нажмите «+ Загрузить тома» ' +
        "(PDF/XLSX) — список появится здесь.</p>" +
        '<button class="btn btn-navy btn-sm mt-8" id="pj-empty-upload" type="button">' +
        "+ Загрузить тома</button>";
      var emptyUpload = $("#pj-empty-upload");
      if (emptyUpload) emptyUpload.addEventListener("click", openCalcUploadModal);
      updateCalcStartLabel();
      return;
    }
    // V193.6: компактные строки томов и папок — без громоздких белых карточек.
    var collapsed = state.calcCollapsedFolders || (state.calcCollapsedFolders = {});
    var html = "";
    folders.forEach(function (folder) {
      var folderId = String(folder.id);
      var list = tomes.filter(function (tome) {
        return String(tome.folder_id || "") === folderId;
      });
      var isCollapsed = !!collapsed[folderId];
      var isActive = String(state.calcFolderId || "") === folderId;
      var isSystem = String(folder.name || "").trim().toLowerCase() === "общие тома";
      html += '<div class="folder-row' + (isActive ? " is-active" : "") + '">' +
        '<button class="folder-toggle" data-folder-toggle="' + esc(folderId) + '" type="button">' +
        '<span class="folder-caret">' + (isCollapsed ? "▸" : "▾") + "</span>" +
        '<span class="folder-name">📁 ' + esc(folder.name) + " (" + list.length + ")</span></button>" +
        '<button class="folder-pick" data-folder-select="' + esc(folderId) + '" type="button">' +
        (isActive ? "выбрана ✓" : "выбрать") + "</button>" +
        (isSystem ? "" :
          '<button class="folder-del" data-folder-del="' + esc(folderId) + '" type="button" ' +
          'title="Удалить папку">Удалить</button>') + "</div>";
      if (!isCollapsed) {
        html += list.length
          ? list.map(function (tome) { return calcTomeRow(tome); }).join("")
          : '<div class="tome-empty">В папке нет томов — загрузите PDF/XLSX в эту папку.</div>';
      }
    });
    // V193.1: тома без папки не теряются — видимая секция «Без папки».
    var knownFolderIds = {};
    folders.forEach(function (folder) { knownFolderIds[String(folder.id)] = true; });
    var orphans = tomes.filter(function (tome) {
      return !knownFolderIds[String(tome.folder_id || "")];
    });
    if (orphans.length) {
      html += '<div class="folder-row is-orphan"><span class="folder-name">📁 Без папки (' +
        orphans.length + ")</span><span class=\"small muted\">переместите в папку</span></div>" +
        orphans.map(function (tome) { return calcTomeRow(tome); }).join("");
    }
    box.innerHTML = html;
    updateCalcSelectionBar();

    function pick(attr) {
      return tomes.filter(function (t) { return String(t.id) === attr; })[0];
    }
    $all("[data-folder-toggle]", box).forEach(function (el) {
      el.addEventListener("click", function () {
        var id = el.getAttribute("data-folder-toggle");
        collapsed[id] = !collapsed[id];
        renderCalcTomes();
      });
    });
    $all("[data-folder-select]", box).forEach(function (el) {
      el.addEventListener("click", function () {
        state.calcFolderId = el.getAttribute("data-folder-select");
        var label = $("#pj-folder-name");
        if (label) label.textContent = calcFolderName(state.calcFolderId);
        renderCalcTomes();
      });
    });
    $all("[data-folder-del]", box).forEach(function (el) {
      el.addEventListener("click", function () {
        deleteCalcFolder(el.getAttribute("data-folder-del"));
      });
    });
    $all("[data-tome-move]", box).forEach(function (el) {
      el.addEventListener("click", function () { moveCalcTome(el.getAttribute("data-tome-move")); });
    });
    $all("[data-tome-check]", box).forEach(function (el) {
      el.addEventListener("change", function () {
        var id = el.getAttribute("data-tome-check");
        if (!state.selectedTomes) state.selectedTomes = {};
        if (el.checked) state.selectedTomes[id] = true;
        else delete state.selectedTomes[id];
        var row = el.closest(".tome-row");
        if (row) row.classList.toggle("is-selected", !!el.checked);
        updateCalcStartLabel();
        updateCalcSelectionBar();
      });
    });
    $all("[data-tome-open]", box).forEach(function (el) {
      el.addEventListener("click", function () { openCalcTome(pick(el.getAttribute("data-tome-open"))); });
    });
    $all("[data-tome-draw]", box).forEach(function (el) {
      el.addEventListener("click", function () { promoteTomeToDrawings(pick(el.getAttribute("data-tome-draw"))); });
    });
    $all("[data-tome-del]", box).forEach(function (el) {
      el.addEventListener("click", function () { deleteCalcTome(pick(el.getAttribute("data-tome-del"))); });
    });
    $all("[data-tome-run]", box).forEach(function (el) {
      el.addEventListener("click", function () {
        var tome = pick(el.getAttribute("data-tome-run"));
        if (tome) {
          openCalcRunModal([tome], "том «" + (tome.file_name || tome.title || "том") + "»");
        }
      });
    });
    // V195.6.2 (ТЗ §1.4): «Отменить» и «Открыть расчёт» — прямо в строке тома.
    $all("[data-tome-cancel]", box).forEach(function (el) {
      el.addEventListener("click", function () {
        cancelProjectCalc(el.getAttribute("data-tome-cancel"));
      });
    });
    $all("[data-tome-open-job]", box).forEach(function (el) {
      el.addEventListener("click", function () {
        openCalcJob(el.getAttribute("data-tome-open-job"));
      });
    });
    $all("[data-tome-price]", box).forEach(function (el) {
      el.addEventListener("click", function () {
        requestCalcPricing(el.getAttribute("data-tome-price"));
      });
    });
    updateCalcStartLabel();
  }


  /// Выбор папки, в которую уйдёт следующая загрузка томов.
  function renderCalcFolderSelect(folders) {
    var select = $("#pj-folder");
    if (!select) return;
    select.innerHTML = (folders || []).map(function (folder) {
      return '<option value="' + esc(folder.id) + '"' +
        (String(folder.id) === String(state.calcFolderId || "") ? " selected" : "") +
        ">" + esc(folder.name) + "</option>";
    }).join("");
    if (!select.innerHTML) {
      select.innerHTML = '<option value="">Общие тома</option>';
    }
  }

  /// V193.3: одна кнопка «Рассчитать»: выбранные тома → папка → все тома.
  async function startCalcSmart() {
    var selected = (state.calcTomes || []).filter(function (t) {
      return state.selectedTomes && state.selectedTomes[t.id];
    });
    if (selected.length) {
      openCalcRunModal(selected, "выбранные тома");
      return;
    }
    var all = state.calcTomes || [];
    if (!all.length) {
      toast("Сначала загрузите тома PDF/XLSX");
      return;
    }
    if (state.calcFolderId) {
      var inFolder = all.filter(function (tome) {
        return String(tome.folder_id || "") === String(state.calcFolderId);
      });
      if (inFolder.length) {
        openCalcRunModal(inFolder, "папка «" + calcFolderName(state.calcFolderId) + "»");
        return;
      }
    }
    openCalcRunModal(all, "все тома");
  }

  /// Постановка задачи в очередь project_calc_jobs (без привязки к объекту).
  async function startCalcJob(tomes, scopeLabel) {
    var allSelected = tomes || [];
    // V194.8.5: в заявку попадают только тома с реальным файлом в Storage.
    var selected = allSelected.filter(function (tome) {
      return String(tome.storage_path || "").trim().length > 0;
    });
    if (selected.length < allSelected.length) {
      toast("Пропущено томов без файла в Storage: " + (allSelected.length - selected.length), 7000);
    }
    if (!selected.length) {
      toast("Нет томов для расчёта: у выбранных файлов нет storage_path", 8000);
      return;
    }
    if (!state.orgId) {
      toast("Организация не определена — перезайдите в аккаунт");
      return;
    }
    wakeProjectWorker();
    var btn = $("#pj-start");
    if (btn) { btn.disabled = true; btn.textContent = "Создание задачи…"; }
    calcSpinner("Создание задачи…");
    var titleInput = "";
    var title = titleInput ||
      String(selected[0].file_name || selected[0].title || "Расчёт по ПД/РД")
        .replace(/\.[^.]+$/, "");
    var ins = await sb.from("project_calc_jobs").insert({
      org_id: state.orgId,
      user_id: state.userId,
      project_id: null,
      project_title: title.slice(0, 200),
      region: String((state.calcParams && state.calcParams.region) || "").trim(),
      sections_count: 1,
      floors_count: 1,
      total_area_m2: 0,
      status: "queued",
      files_json: selected.map(function (tome) {
        return {
          name: tome.file_name || tome.title || "том",
          path: tome.storage_path,
          bucket: tome.bucket || "project_rd",
          label: tome.title || tome.file_name || "том",
          folder: calcFolderName(tome.folder_id),
          folder_id: tome.folder_id || "",
        };
      }),
      commercial_params: Object.assign({}, calcParamsDefaults(), state.calcParams || {}, {
        scope_label: scopeLabel,
        // V193.9: режим объёма работ по умолчанию — строго по спецификации.
        calc_scope: (state.calcParams && state.calcParams.calc_scope === "strict_spec")
          ? "strict_spec" : "full_cycle",
        // V193.7: этап 1 — только ведомость объёмов, без рыночных цен.
        mode: "volumes_only",
      }),
      progress_json: { line: "заявка создана", done: 0, total: selected.length, percent: 0 },
    }).select().maybeSingle();
    calcSpinner("");
    if (btn) {
      btn.disabled = false;
      updateCalcStartLabel();
    }
    if (ins.error) {
      toast("Не удалось создать заявку: " + ins.error.message +
        " — проверьте организацию и сессию", 9000);
      return;
    }
    state.calcJob = ins.data;
    state.calcJobId = ins.data.id;
    // V194.8.5: новая задача сразу раскрыта — видно живой прогресс, а не «0%».
    state.calcOpen = true;
    state.calcTab = "volumes";
    // V193.9: новый расчёт сразу появляется карточкой в списке.
    state.calcJobs = [ins.data].concat(Array.isArray(state.calcJobs) ? state.calcJobs : []);
    renderCalcCards();
    renderProjectProgress();
    renderProjectTabs();
    var ids = selected.map(function (tome) { return tome.id; });
    var linked = await sb.from("project_calc_tomes").update({ job_id: state.calcJobId }).in("id", ids);
    if (linked.error) {
      console.warn("[calc link]", linked.error.message);
    }
    state.selectedTomes = {};
    // Задача уже в очереди — повторный пинг гарантирует, что воркер не спит.
    wakeProjectWorker();
    toast("Расчёт поставлен в очередь (" + scopeLabel + ", томов: " + selected.length + ")");
    subscribeCalcJob();
    // V194.8.5: polling каждые 4 с — прогресс идёт даже без Realtime.
    startCalcPolling();
    await renderCalcTomes();
    var progressBox = $("#pj-progress");
    if (progressBox && progressBox.scrollIntoView) {
      progressBox.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }


  async function openCalcTome(tome) {
    if (!tome) return;
    var signed = await sb.storage.from(tome.bucket || "project_rd")
      .createSignedUrl(tome.storage_path, 3600);
    if (signed.error) { toast("Не удалось открыть файл: " + signed.error.message); return; }
    window.open(signed.data.signedUrl, "_blank");
  }

  /// Привязка тома к разделу «Чертежи» без дублирования файла в Storage.
  async function promoteTomeToDrawings(tome) {
    if (!tome) return;
    if (tome.drawing_id) { toast("Том уже связан с разделом «Чертежи»"); return; }
    var projectId = num(state.calcProjectId) || num(state.calcJob && state.calcJob.project_id);
    if (!projectId) {
      toast("Выберите объект раздела «Чертежи» в форме расчёта");
      return;
    }
    var ins = await sb.from("project_drawings").insert({
      project_id: projectId,
      organization_id: state.orgId || null,
      code: String(tome.title || tome.file_name || "ПД").slice(0, 40),
      title: String(tome.file_name || tome.title || "Том ПД/РД").slice(0, 200),
      section: "ПР",
      status: "В производстве работ",
      file_path: tome.storage_path,
    }).select("id").maybeSingle();
    if (ins.error) { toast("Не удалось привязать к «Чертежам»: " + ins.error.message); return; }
    await sb.from("project_calc_tomes").update({ drawing_id: ins.data.id }).eq("id", tome.id);
    toast("Том добавлен в раздел «Чертежи» (файл не дублируется)");
    await renderCalcTomes();
  }

  async function deleteCalcTome(tome) {
    if (!tome) return;
    var removed = await sb.storage.from(tome.bucket || "project_rd").remove([tome.storage_path]);
    if (removed.error) toast("Файл не удалён: " + removed.error.message);
    var del = await sb.from("project_calc_tomes").delete().eq("id", tome.id);
    if (del.error) { toast("Не удалось удалить том: " + del.error.message); return; }
    if (state.selectedTomes) delete state.selectedTomes[tome.id];
    // V193.3: удаление тома гасит старую ошибку расчёта — таймаут не всплывает.
    if (state.calcJob && (state.calcJob.status === "error" || state.calcJob.status === "cancelled")) {
      await autoResetCalcJob(state.calcJob.id);
      state.calcJob = null;
      state.calcJobId = null;
      subscribeCalcJob();
      renderProjectProgress();
      renderProjectTabs();
    }
    toast("Том удалён");
    await renderCalcTomes();
  }


  /// V192.4 (Этап 2): выбор готовых томов из раздела «Чертежи» (облако, с поиском).
  /// V192.5: выбранные чертежи попадают в реестр томов объекта, расчёт не стартует.
  async function openDrawingsPicker() {
    var projectId = num(state.calcProjectId) || num(state.calcJob && state.calcJob.project_id);
    if (!projectId) { toast("Сначала выберите объект в форме расчёта"); return; }
    openModal("Выбрать из Чертежей", '<div class="muted">Загрузка чертежей объекта…</div>');
    var res = await sb.from("project_drawings")
      .select("id, code, title, section, file_path, date")
      .eq("project_id", projectId).order("created_at", { ascending: false }).limit(300);
    if (res.error) {
      $("#modal-body").innerHTML =
        '<div class="warn-box">Не удалось прочитать «Чертежи»: ' + esc(res.error.message) + "</div>";
      return;
    }
    var rows = res.data || [];
    if (!rows.length) {
      $("#modal-body").innerHTML =
        '<div class="warn-box">В разделе «Чертежи» этого объекта пока нет документов.</div>';
      return;
    }
    $("#modal-body").innerHTML =
      '<label class="field"><span>Поиск по шифру или названию</span>' +
      '<input type="text" id="dw-search" placeholder="КЖ, АР, план этажа…" /></label>' +
      '<div class="table-wrap" style="max-height:46vh;overflow:auto;"><table class="data"><thead><tr>' +
      "<th></th><th>Шифр</th><th>Наименование</th><th>Раздел</th><th>Файл</th>" +
      '</tr></thead><tbody id="dw-rows">' + rows.map(function (row) {
        var hasFile = String(row.file_path || "").trim().length > 0;
        return '<tr data-text="' +
          esc(((row.code || "") + " " + (row.title || "") + " " + (row.section || "")).toLowerCase()) + '">' +
          '<td><input type="checkbox" data-dw="' + esc(row.id) + '"' + (hasFile ? "" : " disabled") + " /></td>" +
          "<td>" + esc(row.code || "") + "</td>" +
          "<td>" + esc(row.title || "") + "</td>" +
          "<td>" + esc(row.section || "") + "</td>" +
          '<td class="small">' + (hasFile ? esc(row.file_path) :
            '<span class="pill pill-warn">нет файла</span>') + "</td></tr>";
      }).join("") + "</tbody></table></div>" +
      '<div class="mt-16 flex"><button class="btn btn-navy" id="dw-add" type="button">Добавить в реестр томов</button>' +
      '<span class="small muted">Файл копируется в бакет расчёта один раз</span></div>';

    var search = $("#dw-search");
    if (search) {
      search.addEventListener("input", function () {
        var q = search.value.trim().toLowerCase();
        $all("#dw-rows tr").forEach(function (tr) {
          tr.style.display = !q || tr.getAttribute("data-text").indexOf(q) >= 0 ? "" : "none";
        });
      });
    }
    var addBtn = $("#dw-add");
    if (addBtn) {
      addBtn.addEventListener("click", function () {
        var ids = $all("[data-dw]:checked").map(function (el) {
          return el.getAttribute("data-dw");
        });
        if (!ids.length) { toast("Отметьте хотя бы один документ"); return; }
        addDrawingsAsTomes(rows.filter(function (row) {
          return ids.indexOf(String(row.id)) >= 0;
        }));
      });
    }
  }

  /// V192.5: выбранные «Чертежи» копируются в бакет расчёта один раз и сразу
  /// попадают в общий реестр томов объекта (расчёт при этом НЕ запускается).
  async function addDrawingsAsTomes(rows) {
    var projectId = num(state.calcProjectId) || num(state.calcJob && state.calcJob.project_id);
    if (!projectId) { toast("Сначала выберите объект в форме расчёта"); return; }
    var folder = state.orgId + "/calc/" + projectId + "/" + Date.now() + "_drawings";
    var uploaded = [];
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var source = String(row.file_path || "").trim();
      if (!source || /^https?:/i.test(source)) {
        toast("«" + (row.title || row.code) +
          "»: файла нет в Storage — добавьте его в «Чертежи» заново", 6000);
        continue;
      }
      var safeName = makeSafeStorageFileName(source.split("/").pop() || (row.code || "doc"));
      var target = folder + "/" + (i + 1) + "_" + safeName;
      var dl = await sb.storage.from("stroyka-files").download(source);
      if (dl.error) {
        toast("Не удалось скачать «" + (row.title || row.code) + "»: " + dl.error.message, 6000);
        continue;
      }
      var up = await sb.storage.from("project_rd").upload(target, dl.data, { upsert: true });
      if (up.error) {
        toast("Не удалось скопировать «" + (row.title || row.code) + "»: " + up.error.message, 6000);
        continue;
      }
      uploaded.push({
        project_id: projectId,
        org_id: state.orgId || null,
        user_id: state.userId,
        bucket: "project_rd",
        storage_path: target,
        folder_id: state.calcFolderId || null,
        file_name: (row.title || row.code || safeName) + "." + (safeName.split(".").pop() || "pdf"),
        title: String(row.code || row.title || safeName).slice(0, 200),
        mime_type: (dl.data && dl.data.type) || "",
        size_bytes: (dl.data && dl.data.size) || 0,
      });
    }
    if (!uploaded.length) return;
    var ins = await sb.from("project_calc_tomes").insert(uploaded);
    if (ins.error) {
      toast("Файлы скопированы, но реестр не обновлён: " + ins.error.message, 7000);
    } else {
      toast("Добавлено томов в реестр: " + uploaded.length);
    }
    closeModal();
    await renderCalcTomes();
  }



  function subscribeCalcJob() {
    if (state.calcChannel) {
      try { sb.removeChannel(state.calcChannel); } catch (e) { /* канал уже закрыт */ }
      state.calcChannel = null;
    }
    if (!state.calcJobId) return;
    try {
      state.calcChannel = sb.channel("pj-" + state.calcJobId)
        .on("postgres_changes", {
          event: "UPDATE", schema: "public", table: "project_calc_jobs",
          filter: "id=eq." + state.calcJobId,
        }, function (payload) {
          if (payload && payload.new) {
            state.calcJob = mergeCalcJob(state.calcJob, payload.new);
            var cp = payload.new.commercial_params || {};
            // V193.9: параметры (включая calc_scope) синхронизируются с карточкой.
            if (cp && typeof cp === "object") {
              state.calcParams = Object.assign({}, calcParamsDefaults(),
                state.calcParams, cp);
            }
            var list = Array.isArray(state.calcJobs) ? state.calcJobs : [];
            var replaced = false;
            for (var i = 0; i < list.length; i++) {
              if (String(list[i].id) === String(payload.new.id)) {
                list[i] = mergeCalcJob(list[i], payload.new); replaced = true; break;
              }
            }
            if (!replaced && list.length) list.unshift(mergeCalcJob({}, payload.new));
            state.calcJobs = list;
            if (calcIsRunning(payload.new)) startCalcPolling();
            // V195.6 (ТЗ §1.3): точечное обновление вместо трёх полных рендеров.
            paintCalcLive();
          }
        })
        .subscribe();
    } catch (e) { /* статус обновляется кнопкой */ }
  }

  /// V193.4: компактная полоска «что считается сейчас» — прямо над кнопкой
  /// «Рассчитать». Список томов и папок при этом остаётся на экране, даже если
  /// расчёт идёт (queued/parsing/pricing): отдельного окна «Реестр томов» нет.
  function renderCalcNowStrip() {
    var box = $("#pj-now");
    if (!box) return;
    var job = state.calcJob;
    var running = calcIsRunning(job);
    if (!running) {
      box.innerHTML = "";
      return;
    }
    // V195.6.2 (ТЗ §1.4): для одного тома прогресс уже в его строке — полоска
    // над кнопкой не дублируется. Для сводного расчёта (2+ тома) остаётся одна
    // компактная строка прогресса.
    var filesInJob = Array.isArray(job.files_json) ? job.files_json.length : 0;
    if (filesInJob <= 1) {
      box.innerHTML = "";
      return;
    }
    var progress = job.progress_json || {};
    var percent = calcPercent(job);
    var line = String(progress.line || "ожидание освобождения воркера");
    box.innerHTML = '<div class="calc-now">' +
      '<span class="pill pill-info">' + (percent > 0 ? percent + "%" : esc(calcStageLabel(job))) + "</span>" +
      '<span class="calc-now-line">' + esc(line) + "</span>" +
      '<span class="bar"><i style="width:' + (percent > 0 ? percent : 6) + '%"></i></span>' +
      "</div>";
  }

  /// V193.7: плашка «Объёмы определены…» — DEPRECATED с V195.6.3.
  /// ТЗ §1.3: «гигантская синяя полоса "Пересчитать стоимость"» убрана. Действие
  /// живёт в компактной стеклянной шапке расчёта («Пересчитать стоимость»),
  /// а факт готовности объёмов показывают строка тома и шапка.
  function renderPricePrompt() {
    var box = $("#pj-price-prompt");
    if (!box) return;
    box.classList.add("hidden");
    box.innerHTML = "";
  }

  /// V193.7: этап 2 — «Рассчитать стоимость» по сохранённой ведомости объёмов.
  async function requestCalcPricing(jobId) {
    if (!jobId) return;
    var job = calcJobById(jobId) || state.calcJob || {};
    var region = String(
      (state.calcParams && state.calcParams.region) || job.region || "").trim();
    // V193.9: регион — обязательное условие рыночных цен.
    if (!region) {
      region = String(window.prompt(
        "Регион строительства (обязателен для рыночных цен):", "") || "").trim();
      if (!region) {
        toast("Без региона рыночные цены не ищутся — расчёт стоимости не запущен", 7000);
        return;
      }
    }
    var params = Object.assign({}, job.commercial_params || {}, state.calcParams || {}, {
      mode: "price_only",
      __result__: null,
      // V194.5.4 (ТЗ §3.2): «Рассчитать стоимость» не залипает на старом
      // strict_spec — по умолчанию полный строительный цикл.
      calc_scope: (state.calcParams && state.calcParams.calc_scope) || "full_cycle",
      calc_scope_explicit: !!(state.calcParams && state.calcParams.calc_scope_explicit),
      region: region,
    });
    var res = await sb.from("project_calc_jobs").update({
      status: "queued",
      error_message: null,
      region: region,
      commercial_params: params,
      progress_json: {
        line: "расчёт стоимости поставлен в очередь",
        done: 0, total: 1, percent: 0,
      },
    }).eq("id", jobId);
    if (res.error) {
      toast("Не удалось запустить расчёт стоимости: " + res.error.message, 7000);
      return;
    }
    state.calcJobId = jobId;
    state.calcJob = mergeCalcJob(job, {
      status: "queued", region: region,
      error_message: null,
      progress_json: { line: "расчёт стоимости поставлен в очередь",
        done: 0, total: 1, percent: 0 },
    });
    // V194.8.5: этап 2 тоже сразу раскрыт и обновляется polling-ом.
    state.calcOpen = true;
    toast("Стоимость считается по готовой ведомости объёмов (" + region + ")");
    wakeProjectWorker();
    subscribeCalcJob();
    startCalcPolling();
    renderCalcCards();
    renderProjectProgress();
    renderProjectTabs();
  }

  function renderProjectProgress() {
    var box = $("#pj-progress");
    // V193.4: полоска над «Разобрать объёмы» синхронизирована с той же задачей.
    renderCalcNowStrip();
    // V193.7: плашка «Объёмы определены — рассчитать стоимость?».
    renderPricePrompt();
    if (!box) return;
    var job = state.calcJob;
    if (!job) {
      // V195.6.2 (ТЗ §1.4): жёлтая плашка «Расчётов пока нет» — только если в
      // организации действительно нет ни одной задачи, а не когда карточка не выбрана.
      var knownJobs = Array.isArray(state.calcJobs) ? state.calcJobs : [];
      box.innerHTML = knownJobs.length ? "" :
        '<div class="warn-box">Расчётов пока нет. Загрузите тома ПД/РД для разбора объёмов.</div>';
      return;
    }
    // V194.5.4 (ТЗ §3.2): детальный прогресс раскрывается только кнопкой
    // «Открыть расчёт» — при входе во вкладку виден компактный список.
    if (!state.calcOpen) { box.innerHTML = ""; return; }
    var progress = job.progress_json || {};
    var percent = calcPercent(job);
    var progressLine = String(progress.line || "ожидание");
    // V194.8.5: watchdog по фактическому движению прогресса. Heartbeat воркера
    // двигает updated_at, поэтому «зависание» по нему не определить.
    var signature = String(job.status || "") + "|" + percent + "|" + progressLine;
    var watch = state.calcProgressWatch;
    if (!watch || String(watch.id) !== String(job.id) || watch.signature !== signature) {
      watch = { id: job.id, signature: signature, at: Date.now() };
      state.calcProgressWatch = watch;
    }
    var stalledMinutes = Math.floor((Date.now() - watch.at) / 60000);
    // V192.9: задача «зависла», если воркер давно не обновлял строку.
    var updatedTs = Date.parse(String(job.updated_at || ""));
    var stuckMinutes = Number.isFinite(updatedTs)
      ? Math.floor((Date.now() - updatedTs) / 60000) : 0;
    var isRunning = calcIsRunning(job);
    var isStalled = isRunning && stalledMinutes >= 5;
    var isStuck = isRunning && (stuckMinutes >= 10 || isStalled);
    // V195.6.2 (ТЗ §1.4): пока идёт расчёт, подробная карточка с кнопками
    // «Обновить статус / Свернуть / Отменить расчёт» НЕ дублируется: живой
    // прогресс уже в строке тома и в компактной карточке блока расчётов.
    if (isRunning && !isStuck) {
      box.innerHTML = "";
      return;
    }
    // V195.6.3 (ТЗ §1.3): одна компактная стеклянная шапка расчёта — название,
    // дата, сумма, действия. Никаких вторых полос прогресса (прогресс живёт в
    // строке тома / в полоске сводного расчёта) и никакой гигантской синей
    // полосы «Пересчитать стоимость».
    var costRows = ((job.cost_model_json || {}).rows || []).length;
    var atomsCount = (((job.volumes_json || {}).atoms) || []).length;
    var takeoff = (job.volumes_json || {}).takeoff || {};
    var positionsCount = num(takeoff.positions_total) || atomsCount || costRows;
    var kpResult = (job.commercial_params || {}).__result__ || {};
    var amount = num(kpResult.total) ||
      num(((job.cost_model_json || {}).totals || {}).total_cost);
    var docsReady = job.status === "done" &&
      (job.volumes_json || {}).priced === true && costRows > 0;
    var filesCount = Array.isArray(job.files_json) ? job.files_json.length : 0;
    var metaLine = [
      String(job.updated_at || job.created_at || "").slice(0, 10),
      amount > 0 ? money(amount) : "",
      positionsCount ? positionsCount + " поз." : "",
      String(job.region || ""),
      filesCount ? filesCount + " том(ов)" : "",
    ].filter(Boolean).join(" · ");
    var kpDocxReady = String(job.kp_docx_path || "").length > 0;
    var kpXlsxReady = String(job.kp_xlsx_path || "").length > 0;
    var finReady = String(job.cost_xlsx_path || "").length > 0;
    var headActions =
      (atomsCount > 0 || costRows > 0
        ? '<button class="btn btn-outline btn-sm" id="pj-to-gpr" type="button">Внедрить в ГПР</button>'
        : "") +
      '<button class="btn btn-glass btn-sm" data-kp-docx="1" type="button"' +
      (kpDocxReady ? "" : " disabled") + ">Скачать КП (.docx)</button>" +
      '<button class="btn btn-glass btn-sm" data-kp-xlsx="1" type="button"' +
      (kpXlsxReady ? "" : " disabled") + ">Скачать КП (.xlsx)</button>" +
      '<button class="btn btn-glass btn-sm" id="pj-finmodel" type="button"' +
      (finReady ? "" : " disabled") + ">Финмодель (.xlsx)</button>" +
      (isRunning
        ? '<button class="btn btn-danger btn-sm" id="pj-cancel" type="button">Отменить расчёт</button>'
        : '<button class="btn btn-navy btn-sm" id="pj-price-again" type="button"' +
          (docsReady || atomsCount > 0 ? "" : " disabled") +
          ">Пересчитать стоимость</button>") +
      (job.status === "error" || isStuck
        ? '<button class="btn btn-navy btn-sm" id="pj-retry" type="button">Повторить расчёт</button>'
        : "") +
      '<button class="btn btn-outline btn-sm" id="pj-collapse" type="button">Свернуть</button>';
    var warns =
      (isStalled
        ? '<div class="warn-box mt-8">Прогресс не меняется ' + stalledMinutes +
          " мин на этапе «" + esc(progressLine) + "». Нажмите «Повторить расчёт».</div>"
        : (isStuck
          ? '<div class="warn-box mt-8">Расчёт не отвечает ' + stuckMinutes +
            " мин. Нажмите «Повторить расчёт».</div>"
          : "")) +
      (job.error_message ? '<div class="warn-box mt-8">' + esc(job.error_message) + "</div>" : "") +
      (job.status === "error" && !job.error_message
        ? '<div class="warn-box mt-8">Расчёт не завершён. Нажмите «Повторить расчёт».</div>'
        : "");
    box.innerHTML = '<div class="calc-head">' +
      '<div class="calc-head-main">' +
      '<div class="calc-head-title"><strong>' +
      esc(job.project_title || "Расчёт по ПД/РД") + "</strong>" +
      pill(job.status === "done" ? "Расчёт готов" : job.status === "error" ? "Ошибка"
        : (isRunning ? calcRunningLabel(job) : calcStageLabel(job)),
        job.status === "done" ? "ok" : job.status === "error" ? "bad" : "info") +
      "</div>" +
      '<div class="calc-head-meta">' + esc(metaLine) + "</div>" +
      warns + "</div>" +
      '<div class="calc-head-actions">' + headActions + "</div></div>";
    if ($("#pj-collapse")) {
      $("#pj-collapse").addEventListener("click", collapseCalcJob);
    }
    var gprBtn = $("#pj-to-gpr");
    if (gprBtn) {
      gprBtn.addEventListener("click", function () { injectCalcIntoGpr(job); });
    }
    var kpDocxBtn = $("[data-kp-docx]");
    if (kpDocxBtn && kpDocxReady) {
      kpDocxBtn.addEventListener("click", function () {
        openCalcDoc(String(job.kp_docx_path || ""));
      });
    }
    var kpXlsxBtn = $("[data-kp-xlsx]");
    if (kpXlsxBtn && kpXlsxReady) {
      kpXlsxBtn.addEventListener("click", function () {
        openCalcDoc(String(job.kp_xlsx_path || ""));
      });
    }
    var finBtn = $("#pj-finmodel");
    if (finBtn && finReady) {
      finBtn.addEventListener("click", function () {
        openCalcDoc(String(job.cost_xlsx_path || ""));
      });
    }
    var priceAgain = $("#pj-price-again");
    if (priceAgain) {
      priceAgain.addEventListener("click", function () { requestCalcPricing(job.id); });
    }
    if (job.status === "error" || isStuck) {
      $("#pj-retry").addEventListener("click", function () { retryProjectCalc(job.id); });
    }
    if (isRunning && $("#pj-cancel")) {
      $("#pj-cancel").addEventListener("click", function () { cancelProjectCalc(job.id); });
    }
  }

  var _calcResetInFlight = {};

  /// V193.2: тихий сброс устаревшей ошибочной задачи (реестр томов пуст).
  async function autoResetCalcJob(jobId) {
    if (!jobId || _calcResetInFlight[jobId]) return;
    _calcResetInFlight[jobId] = true;
    try {
      await sb.from("project_calc_jobs").update({
        status: "cancelled",
        error_message: null,
        progress_json: { line: "статус сброшен: реестр томов пуст", done: 0, total: 0 },
      }).eq("id", jobId);
    } catch (e) {
      console.warn("[calc reset]", e);
    } finally {
      setTimeout(function () { delete _calcResetInFlight[jobId]; }, 5000);
    }
  }

  /// V193.2: «Сбросить статус» — ошибка/зависание убираются сразу.
  async function resetProjectCalc(jobId) {
    if (!jobId) return;
    var upd = await sb.from("project_calc_jobs").update({
      status: "cancelled",
      error_message: null,
      progress_json: { line: "статус сброшен пользователем", done: 0, total: 0 },
    }).eq("id", jobId);
    if (upd.error) { toast("Не удалось сбросить: " + upd.error.message, 7000); return; }
    state.calcJob = null;
    state.calcJobId = null;
    toast("Статус сброшен — можно загружать тома заново");
    renderProjectProgress();
    renderProjectTabs();
  }

  /// V192.9: повторная постановка расчёта в очередь (после ошибки/таймаута).
  /// V194.8.5: повторный разбор объёмов без создания новой карточки.
  async function reparseCalcVolumes(jobId) {
    if (!jobId) return;
    var job = calcJobById(jobId) || state.calcJob || {};
    var params = Object.assign({}, job.commercial_params || {}, {
      mode: "volumes_only",
      __result__: null,
      calc_scope: (state.calcParams && state.calcParams.calc_scope) || "full_cycle",
      calc_scope_explicit: !!(state.calcParams && state.calcParams.calc_scope_explicit),
    });
    var upd = await sb.from("project_calc_jobs").update({
      status: "queued",
      error_message: null,
      commercial_params: params,
      progress_json: { line: "повторный разбор объёмов поставлен в очередь",
        done: 0, total: 0, percent: 0 },
    }).eq("id", jobId);
    if (upd.error) {
      toast("Не удалось перезапустить разбор: " + upd.error.message, 8000);
      return;
    }
    state.calcJob = mergeCalcJob(job, {
      status: "queued", error_message: null,
      progress_json: { line: "повторный разбор объёмов поставлен в очередь",
        done: 0, total: 0, percent: 0 },
    });
    state.calcJobId = jobId;
    state.calcOpen = true;
    wakeProjectWorker();
    subscribeCalcJob();
    startCalcPolling();
    renderCalcCards();
    renderProjectProgress();
    renderProjectTabs();
    toast("Разбор объёмов поставлен в очередь");
  }

  async function retryProjectCalc(jobId) {
    if (!jobId) return;
    var job = calcJobById(jobId) || state.calcJob || {};
    var params = Object.assign({}, job.commercial_params || {}, {
      mode: "volumes_only",
      __result__: null,
    });
    var upd = await sb.from("project_calc_jobs").update({
      status: "queued",
      error_message: null,
      commercial_params: params,
      progress_json: { line: "заявка создана", done: 0, total: 0, percent: 0 },
    }).eq("id", jobId);
    if (upd.error) { toast("Не удалось перезапустить: " + upd.error.message, 7000); return; }
    state.calcJob = mergeCalcJob(job, {
      status: "queued", error_message: null,
      progress_json: { line: "заявка создана", done: 0, total: 0, percent: 0 },
    });
    state.calcJobId = jobId;
    wakeProjectWorker();
    subscribeCalcJob();
    startCalcPolling();
    toast("Расчёт поставлен в очередь повторно");
    renderCalcCards();
    renderProjectProgress();
    renderProjectTabs();
  }

  async function refreshCalcJob(jobId) {
    var id = jobId || state.calcJobId;
    if (!id) return;
    var res = await sb.from("project_calc_jobs").select("*").eq("id", id).maybeSingle();
    if (res.data) {
      var fresh = res.data;
      state.calcJob = mergeCalcJob(state.calcJob, fresh);
      state.calcJobId = id;
      var list = Array.isArray(state.calcJobs) ? state.calcJobs : [];
      var replaced = false;
      for (var i = 0; i < list.length; i++) {
        if (String(list[i].id) === String(id)) {
          list[i] = mergeCalcJob(list[i], fresh);
          replaced = true;
          break;
        }
      }
      if (!replaced) list.unshift(mergeCalcJob({}, fresh));
      state.calcJobs = list;
      if (calcIsRunning(fresh)) startCalcPolling();
      else stopCalcPolling();
      renderCalcCards();
      renderProjectProgress();
      renderProjectTabs();
    }
  }

  /// V194.8.5 (ТЗ §1.1): «Внедрить в ГПР» — этапы и позиции из расчёта ПД/РД.
  /// Идемпотентно: старые этапы этого расчёта (project_id + source_id = pd_<id>)
  /// заменяются, этапы других смет не затрагиваются.
  async function injectCalcIntoGpr(job) {
    if (!job) return;
    var projectId = num(state.activeProjectId) || num(job.project_id);
    if (!projectId) {
      toast("Выберите активный объект в шапке — ГПР ведётся по объекту", 8000);
      return;
    }
    var sourceId = "pd_" + String(job.id);
    var sourceName = String(job.project_title || "Расчёт по ПД/РД");
    var cost = job.cost_model_json || {};
    var rows = Array.isArray(cost.rows) ? cost.rows : [];
    var volumes = job.volumes_json || {};
    var atoms = (volumes.atoms || []).concat(volumes.derived || []);
    var groups = {};
    // V195.6.3 (ТЗ §5.3): этап ГПР — РАЗДЕЛ сметы (`section`), а не папка тома.
    // Раньше группировка шла по `folder`, поэтому 10 разделов от «Демонтажных
    // работ» до «Мусора» схлопывались в один этап.
    function gprStageName(row) {
      return String(row.section || row.folder || "Общие тома").trim() || "Общие тома";
    }
    if (rows.length) {
      rows.forEach(function (row) {
        var name = gprStageName(row);
        if (!groups[name]) groups[name] = [];
        groups[name].push({
          name: String(row.title || "Позиция"),
          unit: String(row.unit || ""),
          qty: num(row.qty),
          price: num(row.unit_price),
          kind: String(row.kind || "material"),
        });
      });
    } else {
      atoms.forEach(function (row) {
        var name = gprStageName(row);
        if (!groups[name]) groups[name] = [];
        groups[name].push({
          name: String(row.title || "Позиция"),
          unit: String(row.unit || ""),
          qty: num(row.qty),
          price: num(row.unit_price),
          kind: String(row.kind || "material"),
        });
      });
    }
    var names = Object.keys(groups);
    if (!names.length) {
      toast("В расчёте нет позиций для внедрения в ГПР", 8000);
      return;
    }
    var positions = names.reduce(function (sum, key) { return sum + groups[key].length; }, 0);
    if (!window.confirm("Внедрить расчёт «" + sourceName + "» в ГПР объекта?\n" +
        "Этапов: " + names.length + ", позиций: " + positions +
        ". Ранее внедрённые этапы этого расчёта будут заменены.")) return;
    // Удаляем прежние этапы именно этого расчёта (как Flutter по source_id).
    var del = await sb.from("gpr_stages").delete()
      .eq("project_id", projectId).eq("source_id", sourceId);
    if (del.error) {
      console.warn("[calc gpr] delete:", del.error.message);
    }
    var baseId = Date.now() * 1000;
    var stages = [];
    var items = [];
    var sort = 0;
    names.forEach(function (name, index) {
      var group = groups[name];
      var stageId = String(baseId + index);
      var costSum = group.reduce(function (sum, row) {
        return sum + (row.qty > 0 && row.price > 0 ? row.qty * row.price : 0);
      }, 0);
      stages.push({
        id: baseId + index,
        project_id: projectId,
        organization_id: state.orgId || null,
        name: name,
        unit: "компл.",
        plan_volume: group.length,
        fact_volume: 0,
        dates: "",
        planned_cost: round2(costSum),
        is_synced: 1,
        source_id: sourceId,
        source_name: sourceName,
        source_estimate_id: String(job.id),
        source_estimate_name: sourceName,
      });
      group.forEach(function (row) {
        if (!row.name) return;
        items.push({
          organization_id: state.orgId || null,
          project_id: projectId,
          gpr_stage_id: stageId,
          section_name: name,
          item_type: row.kind === "work" ? "work" : "material",
          name: row.name,
          unit: row.unit,
          plan_qty: row.qty,
          unit_price_cost: row.price,
          unit_price_client: row.price,
          sort_order: sort,
          source_id: sourceId,
          source_name: sourceName,
        });
        sort += 1;
      });
    });
    var stageIns = await sb.from("gpr_stages").insert(stages);
    if (stageIns.error) {
      toast("ГПР не обновлён: " + stageIns.error.message, 9000);
      return;
    }
    var added = 0;
    for (var start = 0; start < items.length; start += 200) {
      var chunk = items.slice(start, start + 200);
      var ins = await sb.from("work_statement_items").insert(chunk);
      if (ins.error) {
        toast("Этапы созданы, но позиции импортированы не все: " + ins.error.message, 9000);
        break;
      }
      added += chunk.length;
    }
    toast("В ГПР внедрено: этапов " + stages.length + ", позиций " + added +
      ". Откройте раздел «ГПР».", 9000);
  }

  async function openCalcDoc(path) {

    if (!path) { toast("Документ ещё не сформирован"); return; }
    var signed = await sb.storage.from("project_docs").createSignedUrl(path, 3600);
    if (signed.error) { toast("Не удалось получить ссылку: " + signed.error.message); return; }
    window.open(signed.data.signedUrl, "_blank");
  }

  function renderProjectTabs() {
    var box = $("#pj-tabs");
    if (!box) return;
    var job = state.calcJob;
    // V194.5.4 (ТЗ §3.2): вкладки ведомости свёрнуты до «Открыть расчёт».
    if (!job || !state.calcOpen) { box.innerHTML = ""; return; }
    var volumes = job.volumes_json || {};
    var cost = job.cost_model_json || {};
    var atoms = (volumes.atoms || []).concat(volumes.derived || [],
      volumes.machinery || [], volumes.services || []);
    var costRows = cost.rows || [];
    var totals = cost.totals || {};
    var area = num(job.total_area_m2) || num(cost.area_m2);
    var commercial = computeCommercial(cost, state.calcParams, area);
    // V193.9: три полноценные вкладки (единый стандарт с приложением).
    if (!state.calcTab) state.calcTab = "volumes";
    var tabs = [
      ["volumes", "Ведомость объёмов"],
      ["cost", "Себестоимость"],
      ["materials", "Свод материалов"],
      ["kp", "Калькулятор КП"],
    ];
    var tabsHtml = '<div class="calc-params-row mt-8" style="display:flex;gap:8px;flex-wrap:wrap;">' +
      tabs.map(function (item) {
        var active = state.calcTab === item[0];
        return '<button class="btn btn-sm ' + (active ? "btn-navy" : "btn-outline") +
          '" data-calc-tab="' + item[0] + '" type="button">' + item[1] + "</button>";
      }).join("") + "</div>";

    // V194.3 (ТЗ §1.4): ведомость группируется по конструктивам (раздел → позиции),
    // чтобы не было плоской простыни из 109 строк; в приложении это сворачиваемые карточки.
    // V195.6.3 (ТЗ §1.3): счётчик позиций — по фактически выведенным строкам,
    // а объём ведомости ПД/РД после дедупликации подписан отдельно (раньше
    // «6 позиций» стояло рядом с 27 строками ведомости).
    var takeoffTotal = num((volumes.takeoff || {}).positions_total);
    var volumesHtml = '<div class="card mt-8"><h3>Ведомость объёмов (' + atoms.length + ')</h3>' +
      '<p class="small muted">Позиции спецификаций, у каждой указан лист PDF. Строки с меткой «ИИ-ПТО» синтезированы по нормам.' +
      (takeoffTotal > atoms.length
        ? " В ведомости ПД/РД после дедупликации: " + takeoffTotal + " позиций."
        : "") + "</p>" +
      '<div class="table-wrap mt-8" style="max-height:52vh;overflow:auto;"><table class="data"><thead><tr>' +
      "<th>Раздел</th><th>Конструктив</th><th>Вид</th><th>Ед.</th><th class=\"num\">Кол-во</th><th>Лист / источник</th>" +
      "</tr></thead><tbody>" +
      (atoms.length ? volumesGroupedHtml(atoms.slice(0, 400)) :
        '<tr><td colspan="6" class="muted">Объёмы появятся после разбора томов.</td></tr>') +
      "</tbody></table></div></div>";

    var costHtml = '<div class="card mt-8"><h3>Себестоимость (Материалы / Работы / Техника)</h3>' +
      '<div class="grid grid-4 mt-8">' +
      kpi("Материалы", money(totals.materials), "без НДС") +
      kpi("Работы", money(totals.works), "без НДС") +
      kpi("Техника", money(totals.machinery), "маш-смены") +
      kpi("Общеплощадочные", money(totals.services), "геодезия, лаборатория, СИЗ") +
      "</div>" +
      '<div class="table-wrap mt-8" style="max-height:50vh;overflow:auto;"><table class="data"><thead><tr>' +
      '<th>Этап / позиция</th><th>Ед.</th><th class="num">Кол-во</th><th class="num">Цена</th>' +
      '<th class="num">Сумма</th><th>Источник цены</th></tr></thead><tbody>' +
      (costRows.length ? costRows.slice(0, 400).map(costRowHtml).join("") :
        '<tr><td colspan="6" class="muted">Себестоимость появится после этапа ценообразования.</td></tr>') +
      "</tbody></table></div>" +
      ((cost.unpriced && cost.unpriced.length)
        ? '<div class="warn-box mt-8">Без подтверждённой цены: ' + cost.unpriced.length +
          " позиций. Добавьте их в Базе расценок компании — расчёт подхватит цены при пересчёте.</div>"
        : "") +
      "</div>";

    // V194.3 (ТЗ §1.4): «Свод материалов» — одинаковые материалы одной строкой,
    // арматура раскрыта по классам; тот же блок, что на листе Excel «Свод материалов».
    var summary = cost.materials_summary || {};
    var summaryItems = summary.items || [];
    var summaryRebar = summary.rebar || [];
    var materialsHtml = '<div class="card mt-8"><div class="flex-between">' +
      '<h3 style="margin:0;">Свод материалов</h3>' +
      '<span class="small muted">групп: ' + (summary.groups || summaryItems.length) +
      " · " + money(summary.total || 0) + "</span></div>" +
      '<div class="table-wrap mt-8" style="max-height:50vh;overflow:auto;"><table class="data"><thead><tr>' +
      '<th>Материал</th><th>Ед.</th><th class="num">Объём</th>' +
      '<th class="num">Сумма, ₽</th><th class="num">Доля</th></tr></thead><tbody>' +
      (summaryItems.length ? summaryItems.map(function (item) {
        return "<tr><td>" + esc(item.title || item.key || "") + "</td><td>" +
          esc(item.unit || "") + '</td><td class="num">' + num(item.qty) + "</td>" +
          '<td class="num">' + money(item.total) + "</td>" +
          '<td class="num">' + num(item.share_percent).toFixed(1) + "%</td></tr>";
      }).join("") : '<tr><td colspan="5" class="muted">Свод появится после «Рассчитать стоимость».</td></tr>') +
      "</tbody></table></div>" +
      (summaryRebar.length
        ? '<h4 class="mt-16">Арматура по классам</h4>' +
          '<div class="table-wrap mt-8"><table class="data"><thead><tr><th>Класс</th>' +
          '<th class="num">Тоннаж</th><th class="num">Сумма, ₽</th></tr></thead><tbody>' +
          summaryRebar.map(function (row) {
            return "<tr><td>" + esc(row.key || "") + '</td><td class="num">' +
              num(row.qty_t) + '</td><td class="num">' + money(row.total) + "</td></tr>";
          }).join("") + "</tbody></table></div>"
        : "") +
      "</div>";

    var kpHtml = '<div class="card mt-8"><h3>Калькулятор КП</h3>' +
      '<div class="grid grid-2 mt-8"><div>' +
      commercialField("materials_percent", "Расходные материалы, %", "%") +
      commercialField("tooling_percent", "Инструмент и логистика, %", "%") +
      commercialField("travel_rub", "Командировочные, ₽", "₽") +
      commercialField("travel_people", "Командировка: человек", "чел.") +
      commercialField("travel_days", "Командировка: дней", "дн.") +
      commercialField("travel_per_person_day", "Ставка за день, ₽", "₽/день") +
      commercialField("overhead_percent", "Накладные расходы, %", "%") +
      commercialField("profit_percent", "Плановая прибыль ГП, %", "%") +
      '<label class="field"><span>Налоговый режим</span><select id="cc-tax">' +
      Object.keys(TAX_MODES).map(function (key) {
        return '<option value="' + key + '"' +
          (state.calcParams.tax_mode === key ? " selected" : "") + ">" +
          esc(TAX_MODES[key].title) + "</option>";
      }).join("") + "</select></label>" +
      '<button class="btn btn-navy" id="cc-save" type="button">Сохранить КП и пересчитать документы</button>' +
      "</div><div>" +
      '<div class="kpi"><span class="kpi-label">Предложение заказчику</span>' +
      '<span class="kpi-value" id="cc-total">' + money(commercial.total) + "</span>" +
      '<span class="kpi-note" id="cc-per-m2">' + money(commercial.pricePerM2) +
      " за 1 м² · " + esc(commercial.taxTitle) + "</span></div>" +
      '<div class="table-wrap mt-8"><table class="data"><tbody id="cc-body">' +
      commercialRowsHtml(commercial) + "</tbody></table></div>" +
      "</div></div></div>";

    var activeHtml = state.calcTab === "cost" ? costHtml
      : state.calcTab === "materials" ? materialsHtml
        : state.calcTab === "kp" ? kpHtml : volumesHtml;
    // V195.6.1 (ТЗ Блок 4 §3): плашка «листов/дублей/сверок» над вкладками.
    box.innerHTML = pdDedupPlateHtml(volumes.takeoff) + tabsHtml + activeHtml;

    $all("[data-calc-tab]", box).forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.calcTab = btn.getAttribute("data-calc-tab");
        renderProjectTabs();
      });
    });

    // V195.6.1 (ТЗ Блок 4 §3): скачивание обоих форматов КП из шапки расчёта.
    var kpDocxBtn = $("[data-kp-docx]", box);
    if (kpDocxBtn) {
      kpDocxBtn.addEventListener("click", function () {
        openCalcDoc(String(job.kp_docx_path || ""));
      });
    }
    var kpXlsxBtn = $("[data-kp-xlsx]", box);
    if (kpXlsxBtn) {
      kpXlsxBtn.addEventListener("click", function () {
        openCalcDoc(String(job.kp_xlsx_path || ""));
      });
    }

    $all("[data-cc]", box).forEach(function (input) {
      input.addEventListener("input", function () {
        state.calcParams[input.getAttribute("data-cc")] = num(input.value);
        updateCommercialPreview();
      });
    });
    var taxSelect = $("#cc-tax");
    if (taxSelect) {
      taxSelect.addEventListener("change", function () {
        state.calcParams.tax_mode = taxSelect.value;
        updateCommercialPreview();
      });
    }
    var saveBtn = $("#cc-save");
    if (saveBtn) saveBtn.addEventListener("click", saveCalcParams);
    // V195.6 (ТЗ §1.3): отпечаток отрисованных данных — следующий polling
    // не пересобирает те же вкладки (никакого мигания и сброса скролла).
    state.calcTabsSignature = calcTabsSignature();
  }

  /// V194.3: строки ведомости с заголовками конструктивных разделов
  /// (Фундаментная плита, Фундаментные стены, Механизация…) — без плоской простыни.
  function volumesGroupedHtml(list) {
    var groups = {};
    var order = [];
    (list || []).forEach(function (atom) {
      var section = String(atom.section || "").trim() || "Прочее";
      if (!groups[section]) { groups[section] = []; order.push(section); }
      groups[section].push(atom);
    });
    return order.map(function (section) {
      var rows = groups[section];
      var header = '<tr><td colspan="6" style="background:#EEF2FF;font-weight:700;">' +
        esc(section) + " · " + rows.length + " поз.</td></tr>";
      return header + rows.map(atomRowHtml).join("");
    }).join("");
  }

  function atomRowHtml(atom) {
    var synthesized = String(atom.origin || "") === "pto_synthesis";
    var source = atom.sheet_ref || atom.source || "";
    var sheets = Array.isArray(atom.source_sheets) ? atom.source_sheets : [];
    var sourceBadge = sheets.length
      ? ' <span class="pd-src-badge" title="' + esc(sheets.join("; ")) + '">' +
        esc(String(sheets[0]).slice(0, 32)) + (sheets.length > 1 ? " +" + (sheets.length - 1) : "") +
        "</span>"
      : (source ? ' <span class="pd-src-badge">' + esc(String(source).slice(0, 32)) + "</span>" : "");
    var dedupeNote = String(atom.dedupe_note || "").trim();
    return "<tr><td>" + esc(atom.section || "") + "</td><td>" + esc(atom.title || "") +
      (synthesized ? ' <span class="pill pill-info small">ИИ-ПТО</span>' : "") +
      (dedupeNote ? ' <span class="pill pill-warn small" title="' + esc(dedupeNote) +
        '">дедуп</span>' : "") +
      "</td><td>" + esc(atom.kind || "") + "</td><td>" + esc(atom.unit || "") +
      '</td><td class="num">' + qty(atom.qty) + ' </td><td class="small">' +
      esc(source) + sourceBadge + "</td></tr>";
  }

  /// V195.6.1 (ТЗ Блок 4 §3): плашка дедупликации ПД/РД — прозрачность цифр.
  function pdDedupPlateHtml(takeoff) {
    var data = (takeoff && typeof takeoff === "object") ? takeoff : {};
    var stats = (data.stats && typeof data.stats === "object") ? data.stats : {};
    var sheets = num(stats.sheets_total);
    var duplicates = num(stats.duplicates_filtered);
    var controls = num(stats.summary_controls);
    var notes = Array.isArray(data.discrepancy_notes) ? data.discrepancy_notes : [];
    var logRows = Array.isArray(data.dedup_log) ? data.dedup_log : [];
    if (!sheets && !duplicates && !notes.length && !logRows.length) return "";
    var plate = '<div class="pd-dedup-plate">' +
      '<div class="pd-dedup-head"><strong>Дедупликация объёмов ПД/РД</strong>' +
      '<span class="small">Обработано листов: ' + sheets +
      " · Отфильтровано дублей: " + duplicates +
      (controls ? " · Контрольных сверок: " + controls : "") + "</span></div>";
    if (notes.length) {
      plate += '<details class="pd-dedup-details"><summary>Расхождения сводных и ' +
        "поэлементных ведомостей (" + notes.length + ")</summary>" +
        notes.slice(0, 30).map(function (note) {
          return '<div class="pd-dedup-note">' + esc(note.title || note.key || "") +
            ": сводная " + num(note.summary_qty).toFixed(2) + " " + esc(note.unit || "") +
            ", детальная " + num(note.detail_qty).toFixed(2) +
            " (разница " + num(note.diff).toFixed(2) + ", " +
            num(note.diff_percent).toFixed(1) + "%" +
            (Array.isArray(note.source_sheets) && note.source_sheets.length
              ? " · " + esc(note.source_sheets.join("; ")) : "") + ")</div>";
        }).join("") + "</details>";
    }
    if (logRows.length) {
      plate += '<details class="pd-dedup-details"><summary>Журнал дедупликации (' +
        logRows.length + ")</summary>" +
        logRows.slice(0, 30).map(function (entry) {
          return '<div class="pd-dedup-note">[' + esc(entry.level || "") + "/" +
            esc(entry.rule || "") + "] " + esc(entry.reason || "") + "</div>";
        }).join("") + "</details>";
    }
    return plate + "</div>";
  }

  function costRowHtml(row) {
    return "<tr><td>" + esc(row.title || "") + '<div class="small muted">' + esc(row.section || "") + "</div></td><td>" +
      esc(row.unit || "") + '</td><td class="num">' + qty(row.qty) + '</td><td class="num">' +
      money(row.unit_price) + '</td><td class="num">' + money(row.total) + "</td><td class=\"small\">" +
      esc(row.price_source || "") + "</td></tr>";
  }

  function commercialField(key, label, suffix) {
    return '<label class="field"><span>' + esc(label) + "</span>" +
      '<input type="number" step="0.01" data-cc="' + key + '" value="' + num(state.calcParams[key]) + '" />' +
      '<span class="small muted">' + esc(suffix) + "</span></label>";
  }

  function commercialRowsHtml(c) {
    // V193.2: при режиме с НДС 22 % строка «Налог по режиму» не выводится —
    // в сводке остаются только НДС и итоговая цена.
    var vatPercent = num(c.vatPercent);
    var showModeTax = !(vatPercent >= 22);
    var rows = [
      ["Себестоимость без НДС", c.costTotal],
      ["Расходные материалы", c.materialsMarkup],
      ["Инструмент и логистика", c.tooling],
      ["Командировочные", c.travel],
      ["Накладные расходы", c.overhead],
      ["Полная себестоимость", c.prime],
      ["Плановая прибыль ГП", c.profit],
      ["База без НДС", c.base],
      ["НДС", c.vat],
    ];
    if (showModeTax) rows.push(["Налог по режиму", c.revenueTax]);
    rows.push(["ИТОГО предложение", c.total]);
    rows.push(["Стоимость 1 м²", c.pricePerM2]);
    var boldLabels = ["Полная себестоимость", "База без НДС", "ИТОГО предложение", "Стоимость 1 м²"];
    return rows.map(function (pair) {
      var bold = boldLabels.indexOf(pair[0]) >= 0;
      return "<tr" + (bold ? ' class="row-stage"' : "") + "><td>" + esc(pair[0]) +
        '</td><td class="num">' + money(pair[1]) + "</td></tr>";
    }).join("");
  }

  function updateCommercialPreview() {
    var job = state.calcJob;
    if (!job) return;
    var cost = job.cost_model_json || {};
    var area = num(job.total_area_m2) || num(cost.area_m2);
    var commercial = computeCommercial(cost, state.calcParams, area);
    var totalNode = $("#cc-total");
    if (totalNode) totalNode.textContent = money(commercial.total);
    var perNode = $("#cc-per-m2");
    if (perNode) perNode.textContent = money(commercial.pricePerM2) + " за 1 м² · " + commercial.taxTitle;
    var body = $("#cc-body");
    if (body) body.innerHTML = commercialRowsHtml(commercial);
  }

  async function saveCalcParams() {
    var job = state.calcJob;
    if (!job) { toast("Сначала создайте расчёт объекта"); return; }
    // V194.5.4 (ТЗ §3.2): сохраняем все поля commercial_params и режим объёма
    // работ. По умолчанию — full_cycle; strict_spec только при явном выборе.
    var payload = Object.assign({}, calcParamsDefaults(), state.calcParams, {
      calc_scope: state.calcParams.calc_scope === "strict_spec"
        ? "strict_spec" : "full_cycle",
      calc_scope_explicit: state.calcParams.calc_scope === "strict_spec",
      recalc_only: true,
    });
    var upd = await sb.from("project_calc_jobs").update({ commercial_params: payload }).eq("id", job.id);
    if (upd.error) { toast("Не удалось сохранить КП: " + upd.error.message); return; }
    toast("Параметры КП сохранены: документы пересчитает воркер без ИИ");
    refreshCalcJob();
  }

// ═════════ V192.9: наглядный мониторинг и заявки поставщиков ═════════
  // V194.6.0 (ТЗ §5.1): детектор рассинхрона версий двух воркеров.
  function evaluateWorkerSync(main, project) {
    var mainOk = !!(main && (main.ok === true || main.status === "ok"));
    var projectOk = !!(project && (project.ok === true || project.status === "ok"));
    var mainRelease = String((main && main.release) || "").trim();
    var projectRelease = String((project && project.release) || "").trim();
    if (!mainOk || !projectOk) {
      return {
        state: "offline", mainOk: mainOk, projectOk: projectOk,
        mainRelease: mainRelease, projectRelease: projectRelease,
        badge: "Воркер недоступен",
        details: (mainOk ? "" : "Сметный не отвечает. ") +
          (projectOk ? "" : "Проектный не отвечает."),
      };
    }
    if (mainRelease !== projectRelease) {
      return {
        state: "warning", mainOk: true, projectOk: true,
        mainRelease: mainRelease, projectRelease: projectRelease,
        badge: "Рассинхрон версий",
        details: "Сметный: " + (mainRelease || "—") +
          " · Проектный: " + (projectRelease || "—"),
      };
    }
    return {
      state: "ok", mainOk: true, projectOk: true,
      mainRelease: mainRelease, projectRelease: projectRelease,
      badge: "Работает · " + (mainRelease || "—"),
      details: "Сметный: " + (mainRelease || "—") +
        " · Проектный: " + (projectRelease || "—"),
    };
  }

  function adminStatusCard(title, state, details) {
    var ok = state === "ok";
    var warn = state === "warn";
    var color = ok ? "#10B981" : (warn ? "#F59E0B" : "#EF4444");
    var label = ok ? "Онлайн" : (warn ? "Внимание" : "Офлайн");
    return '<div class="card" style="padding:12px;">' +
      '<div class="flex-between"><strong style="font-size:13px;">' + esc(title) + "</strong>" +
      '<span class="pill" style="background:' + color + '22;color:' + color +
      ';border:1px solid ' + color + '55;">' + label + "</span></div>" +
      '<div class="small muted mt-8">' + details + "</div></div>";
  }

  async function loadAdminStatus() {
    var cards = $("#admin-cards");
    var raw = $("#admin-status");
    if (cards) cards.innerHTML = '<div class="muted">Проверяем сервисы…</div>';
    var bust = "?ts=" + Date.now() + "&force=1";
    var health = null;
    var providers = null;
    try {
      health = CFG.engineHealthUrl
        ? await (await fetch(CFG.engineHealthUrl + bust, { cache: "no-store" })).json()
        : { error: "engine_health_url_not_set" };
    } catch (e) {
      health = { error: "health_unreachable: " + String((e && e.message) || e) };
    }
    try {
      providers = CFG.engineProvidersUrl
        ? await (await fetch(CFG.engineProvidersUrl + bust, { cache: "no-store" })).json()
        : { error: "engine_providers_url_not_set" };
    } catch (e) {
      providers = { error: "providers_unreachable: " + String((e && e.message) || e) };
    }
    var dbOk = true;
    var dbError = "";
    try {
      var ping = await sb.from("organizations").select("id").limit(1);
      dbOk = !ping.error;
      dbError = ping.error ? ping.error.message : "";
    } catch (e) {
      dbOk = false;
      dbError = String((e && e.message) || e);
    }
    state.adminHealth = health;
    state.adminProviders = providers;
    // V194.1 (ТЗ §4): второй воркер (расчёт ПД/РД) — отдельный сервис Render.
    var projectHealth = null;
    try {
      projectHealth = CFG.projectWorkerHealthUrl
        ? await (await fetch(CFG.projectWorkerHealthUrl + bust, { cache: "no-store" })).json()
        : { error: "project_worker_health_url_not_set" };
    } catch (e) {
      projectHealth = { error: "project_worker_unreachable: " + String((e && e.message) || e) };
    }
    state.adminProjectHealth = projectHealth;
    if (cards) {
      var workerOk = !!(health && health.ok === true);
      var sync = evaluateWorkerSync(health, projectHealth);
      var workerState = sync.state === "warning" ? "warn" : (workerOk ? "ok" : "bad");
      var workerDetails = (workerOk
        ? "релиз " + esc(health.release || "—") + " · аптайм " +
          Math.round(num(health.uptime_s) / 60) + " мин"
        : esc((health && (health.error || health.status)) || "нет ответа")) +
        '<div class="mt-8" style="color:' + (sync.state === "warning" ? "#B45309" :
          (sync.state === "ok" ? "#047857" : "#B91C1C")) + ';">' +
        esc(sync.badge) + " · " + esc(sync.details) + "</div>";
      var routerai = (providers && providers.routerai) || {};
      var artemox = (providers && providers.artemox) || {};
      var deepseek = (providers && providers.deepseek) || {};
      // V194.7.1: баланс RouterAI больше не «пропадает молча»: если ключ не задан
      // на сервере или запрос к /credits не удался, карточка показывает причину
      // (без ключа и без секретов — только статус и URL эндпоинта).
      var routeraiReason = String(routerai.error_reason || routerai.error || "").trim();
      var routeraiBalance = routerai.balance == null
        ? (routerai.configured ? "баланс недоступен" : "ключ не задан на сервере")
        : "баланс " + esc(routerai.balance) + " " + esc(routerai.currency || "RUB");
      var routeraiDetails = esc(routerai.label || "RouterAI (routerai.ru)") + " · " +
        routeraiBalance +
        (routeraiReason ? '<div class="mt-8">' + esc(routeraiReason) + "</div>" : "") +
        '<div class="mt-8">ключ: ' + (routerai.configured ? "задан" : "нет") +
        " · эндпоинт: " + esc(routerai.endpoint || "/credits") + "</div>";
      // V194.1 (ТЗ §4): воркер ПД/РД отдаёт status: ok (без поля ok).
      var projectOk = !!(projectHealth &&
        (projectHealth.status === "ok" || projectHealth.ok === true));
      var projectDetails = projectOk
        ? "релиз " + esc(projectHealth.release || "—") + " · аптайм " +
          Math.round(num(projectHealth.uptime_s) / 60) + " мин" +
          '<div class="mt-8">разбор: ' + esc(projectHealth.parse_provider || "—") +
          " · " + esc(projectHealth.parse_model || "—") + "</div>" +
          '<div>второе мнение: ' + esc(projectHealth.second_opinion_provider || "—") +
          " · " + esc(projectHealth.second_opinion_model || "—") + "</div>" +
          // V195.4 (ТЗ §3.3): статус OCR сканов ПД/РД прямо в суперадминке.
          (projectHealth.ocr
            ? '<div class="mt-8">OCR (ENABLE_LOCAL_OCR): ' +
              (projectHealth.ocr.enabled ? "включён" : "ВЫКЛЮЧЕН") +
              (projectHealth.ocr.available ? " · распознавание доступно"
                : " · " + esc(projectHealth.ocr.reason || "недоступен")) +
              "</div>"
            : "")
        : esc(projectHealth && (projectHealth.error || projectHealth.status) || "нет ответа");
      var deepseekOk = !!(deepseek.configured && deepseek.status === "ok");
      // V195.6.2 (ТЗ §4): модель основного разбора — РЕАЛЬНАЯ из /health
      // (прямой DeepSeek `deepseek-flash`); старое имя V4.1 давало HTTP 400.
      var healthModels = (health && health.models) || {};
      var parseModel = String((health && (health.parse_model || health.deepseek_model))
        || healthModels.parse_model || deepseek.model
        || "deepseek-flash").trim();
      var parseProvider = String((health && health.parse_provider)
        || healthModels.parse_provider || deepseek.search_provider
        || "deepseek_direct").trim();
      var deepseekDetails = "модель " + esc(parseModel) + " · роль «Основной разбор смет и ПД/РД»" +
        '<div class="mt-8">ключ: ' + (deepseekOk ? "активен" : "не активен") +
        " · провайдер: " + esc(parseProvider) + "</div>" +
        '<div>баланс: ' + (deepseek.balance == null ? "—" :
          esc(deepseek.balance) + " " + esc(deepseek.currency || "")) + "</div>";
      // Единое «второе мнение»: активный шлюз (artemox_gemini → routerai_gemini),
      // модель gemini-3.8-flash. Значения берутся из /health, не из подписи в коде.
      var secondProvider = String((health && health.second_opinion_provider)
        || (projectHealth && projectHealth.second_opinion_provider)
        || (providers && providers.second_opinion && providers.second_opinion.provider)
        || "").trim();
      var secondModel = String((health && health.second_opinion_model)
        || (projectHealth && projectHealth.second_opinion_model)
        || (providers && providers.second_opinion && providers.second_opinion.model)
        || "gemini-3.8-flash").trim();
      var secondGatewayLabel = secondProvider === "routerai_gemini" ? "RouterAI (routerai.ru)"
        : (secondProvider === "artemox_gemini" ? "Artemox (шлюз Gemini)" : (secondProvider || "не активен"));
      var secondDetails = "модель " + esc(secondModel) +
        '<div class="mt-8">активный шлюз: ' + esc(secondGatewayLabel) + "</div>" +
        '<div class="small muted">второе мнение смет, поиска расценок и стоимости ПД/РД</div>';
      cards.innerHTML = '<div class="grid grid-4">' +
        adminStatusCard("Python-воркер", workerState, workerDetails) +
        adminStatusCard("Воркер ПД/РД", projectOk ? "ok" : "bad", projectDetails) +
        adminStatusCard("RouterAI · gemini-3.8-flash",
          routerai.configured && routerai.status === "ok" ? "ok" : (routerai.configured ? "warn" : "bad"),
          routeraiDetails) +
        adminStatusCard("DeepSeek Direct", deepseekOk ? "ok" : (deepseek.configured ? "warn" : "bad"),
          deepseekDetails) +
        adminStatusCard("Второе мнение · " + (secondModel || "gemini-3.8-flash"),
          secondProvider ? "ok" : "warn", secondDetails) +
        adminStatusCard("База данных платформы", dbOk ? "ok" : "bad",
          dbOk ? "REST отвечает" : esc(dbError || "ошибка подключения")) +
        "</div>";
    }
    if (raw) {
      raw.textContent = JSON.stringify(
        { health: health, providers: providers, project_worker: projectHealth }, null, 2);
    }
  }

  // ═════════ V195.7 (ТЗ Блок 4): маршрутизация моделей ИИ ═════════
  var AI_MODULE_CARDS = [
    {
      key: "contracts_legal", title: "ИИ-юрист (Договоры)",
      desc: "Аудит рисков договора и чат правок",
      presets: [
        { label: "GigaChat 4 (РФ, 9 ₽/1М)", provider: "routerai", model: "sber/gigachat-4" },
        { label: "DeepSeek Flash (прямой)", provider: "deepseek_direct", model: "deepseek-flash" },
        { label: "Gemini 3.8 Flash", provider: "routerai", model: "google/gemini-3.8-flash" },
        { label: "Gemini 4 Hydrogen", provider: "routerai", model: "google/gemini-4-hydrogen" },
      ],
    },
    {
      key: "pd_rd_parse", title: "ПД/РД (Разбор объёмов и КП)",
      desc: "Ведомости объёмов по всем листам тома",
      presets: [
        { label: "Muse Ember (Единый PDF, ~1–2 ₽)", provider: "routerai", model: "meta/muse-ember", pdf: "native_pdf" },
        { label: "Gemini 3.8 Flash (Единый PDF)", provider: "routerai", model: "google/gemini-3.8-flash", pdf: "native_pdf" },
        { label: "Gemini 4 Hydrogen (Единый PDF)", provider: "routerai", model: "google/gemini-4-hydrogen", pdf: "native_pdf" },
        { label: "DeepSeek Flash (батчи)", provider: "deepseek_direct", model: "deepseek-flash", pdf: "batches" },
        { label: "Hy4 Flash (батчи)", provider: "routerai", model: "tencent/hy4-flash", pdf: "batches" },
      ],
    },
    {
      key: "ai_pto_chat", title: "Чат с ИИ-ПТО (Чертежи)",
      desc: "Ответы по самому PDF-чертежу, точность до листа",
      presets: [
        { label: "Muse Ember (Единый PDF)", provider: "routerai", model: "meta/muse-ember", pdf: "native_pdf" },
        { label: "Gemini 3.8 Flash (Единый PDF)", provider: "routerai", model: "google/gemini-3.8-flash", pdf: "native_pdf" },
        { label: "Gemini 4 Hydrogen (Единый PDF)", provider: "routerai", model: "google/gemini-4-hydrogen", pdf: "native_pdf" },
        { label: "DeepSeek Flash", provider: "deepseek_direct", model: "deepseek-flash", pdf: "batches" },
      ],
    },
    {
      key: "estimates_main", title: "Сметы (анализ, поиск цен, риски)",
      desc: "Основной текстовый анализ смет",
      presets: [
        { label: "DeepSeek Flash (прямой)", provider: "deepseek_direct", model: "deepseek-flash" },
        { label: "Gemini 3.8 Flash", provider: "routerai", model: "google/gemini-3.8-flash" },
      ],
    },
    {
      key: "second_opinion", title: "Второе мнение (Ревизор цен)",
      desc: "Независимая проверка цен и расценок",
      presets: [
        { label: "Artemox (Gemini)", provider: "artemox", model: "google/gemini-3.8-flash" },
        { label: "RouterAI (Gemini 3.8 Flash)", provider: "routerai", model: "google/gemini-3.8-flash" },
        { label: "Выкл", provider: "off", model: "" },
      ],
    },
  ];

  function aiDefaultRoutes() {
    return {
      contracts_legal: { provider: "routerai", model: "sber/gigachat-4", fallback_provider: "deepseek_direct", fallback_model: "deepseek-flash" },
      pd_rd_parse: { provider: "routerai", model: "meta/muse-ember", pdf_mode: "native_pdf", fallback_provider: "deepseek_direct", fallback_model: "deepseek-flash" },
      ai_pto_chat: { provider: "routerai", model: "meta/muse-ember", pdf_mode: "native_pdf", fallback_provider: "deepseek_direct", fallback_model: "deepseek-flash" },
      estimates_main: { provider: "deepseek_direct", model: "deepseek-flash", fallback_provider: "routerai", fallback_model: "google/gemini-3.8-flash" },
      second_opinion: { provider: "artemox", model: "google/gemini-3.8-flash", fallback_provider: "routerai", fallback_model: "google/gemini-3.8-flash" },
    };
  }

  function aiParseRoutes(raw) {
    var routes = aiDefaultRoutes();
    var parsed = raw;
    if (typeof raw === "string") {
      try { parsed = JSON.parse(raw); } catch (e) { parsed = null; }
    }
    if (parsed && typeof parsed === "object") {
      Object.keys(routes).forEach(function (key) {
        var source = parsed[key];
        if (source && typeof source === "object") {
          routes[key] = Object.assign({}, routes[key], source);
        }
      });
    }
    return routes;
  }

  function aiIsPdfModule(key) {
    return key === "pd_rd_parse" || key === "ai_pto_chat";
  }

  function aiNativeModel(model) {
    var value = String(model || "").trim().toLowerCase();
    if (!value) return false;
    if (value === "meta/muse-ember" || value === "google/gemini-3.8-flash" ||
        value === "google/gemini-4-hydrogen") return true;
    return value.indexOf("google/gemini-") === 0 ||
      value.indexOf("anthropic/claude-") === 0 || value.indexOf("meta/muse-") === 0;
  }

  function aiProviderTitle(provider) {
    if (provider === "deepseek_direct") return "DeepSeek Direct";
    if (provider === "routerai") return "RouterAI";
    if (provider === "artemox") return "Artemox";
    if (provider === "off") return "Выкл";
    return provider || "—";
  }

  function aiRouteActive(route, preset) {
    return String(route.provider || "") === preset.provider &&
      String(route.model || "") === preset.model;
  }

  function aiRouteStatusText(route, key) {
    if (String(route.provider) === "off") return "Модуль отключён";
    var native = aiNativeModel(route.model);
    if (aiIsPdfModule(key)) {
      var mode = native && String(route.pdf_mode || "") === "native_pdf"
        ? "Единый PDF" : "Батчи";
      return (native ? "Нативный PDF + Vision" : "Только текст") + " · режим: " + mode;
    }
    return "Только текст";
  }

  function aiRouteCardHtml(card, routes) {
    var route = routes[card.key] || {};
    var presets = card.presets.map(function (preset) {
      var active = aiRouteActive(route, preset);
      return '<button class="np-seg-btn' + (active ? " is-active" : "") +
        '" data-ai-preset="' + esc(card.key) + '" data-ai-provider="' + esc(preset.provider) +
        '" data-ai-model="' + esc(preset.model) + '" data-ai-pdf="' + esc(preset.pdf || "") +
        '" type="button" role="radio" aria-checked="' + (active ? "true" : "false") + '">' +
        esc(preset.label) + "</button>";
    }).join("");
    var fallback = route.fallback_provider
      ? "Авто-резерв: " + aiProviderTitle(route.fallback_provider) + " · " +
        esc(route.fallback_model || "—")
      : "Авто-резерв не задан";
    var customValue = String(route.model || "").indexOf("/") >= 0 ? route.model : "";
    return '<div class="np-glass-card np-ai-route-card" data-ai-card="' + esc(card.key) + '">' +
      '<div class="np-ai-route-head"><div><strong>' + esc(card.title) + "</strong>" +
      '<div class="small muted">' + esc(card.desc) + "</div></div>" +
      pill(aiProviderTitle(route.provider) + (route.model ? " · " + route.model : ""),
        route.provider === "off" ? "warn" : "ok") + "</div>" +
      '<div class="np-seg mt-8" role="radiogroup" aria-label="' + esc(card.title) + '">' +
      presets + "</div>" +
      '<label class="np-ai-custom mt-8"><span class="small muted">Своя модель (RouterAI ID)</span>' +
      '<input class="input" data-ai-custom-model="' + esc(card.key) +
      '" placeholder="например, meta/muse-ember" value="' + esc(customValue) + '" /></label>' +
      '<div class="small mt-8"><span class="np-ai-badge">' +
      esc(aiRouteStatusText(route, card.key)) + "</span></div>" +
      '<div class="small muted mt-8">' + fallback + "</div>" +
      '<div class="flex mt-8" style="gap:8px;align-items:center;">' +
      '<button class="btn btn-outline btn-sm" data-ai-test="' + esc(card.key) +
      '" type="button">Тест связи</button>' +
      '<span class="small muted" data-ai-test-result="' + esc(card.key) + '"></span></div>' +
      "</div>";
  }

  function aiRoutesHtml(routes) {
    var cards = AI_MODULE_CARDS.map(function (card) {
      return aiRouteCardHtml(card, routes);
    }).join("");
    return '<div class="np-glass-card"><div class="flex-between" ' +
      'style="gap:10px;flex-wrap:wrap;">' +
      '<div><strong>Маршрутизация моделей ИИ</strong>' +
      '<div class="small muted">Применяется мгновенно, перезапуск контейнеров не требуется.</div>' +
      "</div>" +
      '<button class="btn btn-primary btn-sm" id="ai-routes-save" type="button">Сохранить маршруты</button>' +
      "</div></div>" +
      '<div class="np-ai-route-grid mt-8">' + cards + "</div>";
  }

  async function loadAiRoutes() {
    var box = $("#admin-ai-routes");
    if (!box) return;
    box.innerHTML = '<div class="small muted">Читаем маршруты моделей…</div>';
    var routes = aiDefaultRoutes();
    try {
      var res = await sb.from("app_settings").select("key,value")
        .in("key", ["ai_module_routes", "second_opinion_provider"]);
      (res && res.data ? res.data : []).forEach(function (row) {
        if (row && row.key === "ai_module_routes") {
          routes = aiParseRoutes(row.value);
        } else if (row && row.key === "second_opinion_provider") {
          var mode = String(row.value || "").trim().toLowerCase();
          if (mode === "off" || mode === "none") {
            routes.second_opinion.provider = "off";
            routes.second_opinion.model = "";
          } else if (mode === "routerai" || mode === "routerai_gemini") {
            routes.second_opinion.provider = "routerai";
          } else if (mode === "artemox" || mode === "artemox_gemini") {
            routes.second_opinion.provider = "artemox";
          }
        }
      });
    } catch (e) {
      console.warn("[ai routes] setting:", (e && e.message) || e);
    }
    state.aiRoutes = routes;
    box.innerHTML = aiRoutesHtml(routes);
    aiBindRoutes(box);
  }

  function aiBindRoutes(box) {
    $all("[data-ai-preset]", box).forEach(function (btn) {
      btn.addEventListener("click", function () {
        var key = btn.getAttribute("data-ai-preset");
        var route = state.aiRoutes[key] || {};
        route.provider = btn.getAttribute("data-ai-provider");
        route.model = btn.getAttribute("data-ai-model");
        var pdf = btn.getAttribute("data-ai-pdf");
        if (pdf) route.pdf_mode = pdf;
        if (route.provider !== "routerai" && aiIsPdfModule(key)) route.pdf_mode = "batches";
        state.aiRoutes[key] = route;
        box.innerHTML = aiRoutesHtml(state.aiRoutes);
        aiBindRoutes(box);
      });
    });
    $all("[data-ai-custom-model]", box).forEach(function (input) {
      input.addEventListener("change", function () {
        var key = input.getAttribute("data-ai-custom-model");
        var model = String(input.value || "").trim();
        if (!model) return;
        var route = state.aiRoutes[key] || {};
        route.model = model;
        route.provider = /deepseek/i.test(model) ? "deepseek_direct" : "routerai";
        if (aiIsPdfModule(key)) {
          route.pdf_mode = aiNativeModel(model) && route.provider === "routerai"
            ? "native_pdf" : "batches";
        }
        state.aiRoutes[key] = route;
        box.innerHTML = aiRoutesHtml(state.aiRoutes);
        aiBindRoutes(box);
      });
    });
    $all("[data-ai-test]", box).forEach(function (btn) {
      btn.addEventListener("click", function () {
        aiTestRoute(btn.getAttribute("data-ai-test"), btn);
      });
    });
    var save = $("#ai-routes-save", box);
    if (save) save.addEventListener("click", function () { saveAiRoutes(save); });
  }

  async function aiTestRoute(key, btn) {
    var route = (state.aiRoutes || {})[key] || {};
    var result = $('[data-ai-test-result="' + key + '"]');
    if (!route.provider || route.provider === "off" || !route.model) {
      if (result) result.textContent = "Модуль выключен или модель не задана";
      return;
    }
    var base = String(CFG.engineHealthUrl || "").replace(/\/health(?:\?.*)?$/, "");
    var token = "";
    try {
      var session = await sb.auth.getSession();
      token = (session && session.data && session.data.session &&
        session.data.session.access_token) || "";
    } catch (e) { token = ""; }
    if (btn) btn.disabled = true;
    if (result) result.textContent = "Проверяем связь…";
    try {
      var resp = await fetch(base + "/api/admin/ai-routes/test", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
        body: JSON.stringify({ module: key, provider: route.provider, model: route.model }),
      });
      var data = await resp.json();
      if (!resp.ok || data.ok === false) {
        throw new Error(data.error || data.detail || ("HTTP " + resp.status));
      }
      if (result) result.textContent = "ОК · " + Math.round(num(data.latency_ms)) + " мс";
    } catch (e) {
      if (result) result.textContent = "Ошибка: " + String((e && e.message) || e);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function aiShortSecondProvider(provider) {
    if (provider === "off") return "off";
    if (provider === "routerai") return "routerai";
    if (provider === "artemox") return "artemox";
    return "";
  }

  async function saveAiRoutes(btn) {
    if (btn) btn.disabled = true;
    var stamp = new Date().toISOString();
    var second = (state.aiRoutes || {}).second_opinion || {};
    var rows = [
      { key: "ai_module_routes", value: JSON.stringify(state.aiRoutes || {}), updated_at: stamp },
      { key: "second_opinion_provider",
        value: aiShortSecondProvider(second.provider) || "artemox",
        updated_at: stamp },
    ];
    try {
      var upd = await sb.from("app_settings").upsert(rows, { onConflict: "key" });
      if (upd.error) throw upd.error;
      toast("Маршруты сохранены. Применено мгновенно, перезапуск контейнеров не требуется.", 7000);
      await loadAiRoutes();
      loadAdminStatus();
    } catch (e) {
      toast("Не сохранено: " + String((e && e.message) || e), 8000);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function partnerApplicationsHtml(apps) {
    if (!apps || !apps.length) {
      return '<tr><td colspan="7" class="muted">Заявок пока нет.</td></tr>';
  /// V195.6 (ТЗ §3.1): переключатель шлюза «второго мнения» (Artemox / RouterAI).
  function secondOpinionGatewayTitle(value) {
    if (value === "routerai") return "RouterAI (routerai.ru)";
    if (value === "off") return "Выключено";
    return "Artemox (шлюз Gemini)";
  }

  async function loadSecondOpinionSwitch() {
    var box = $("#admin-second-opinion");
    if (!box) return;
    box.innerHTML = '<div class="small muted">Читаем настройку второго мнения…</div>';
    var current = "artemox";
    try {
      var res = await sb.from("app_settings").select("key,value")
        .eq("key", "second_opinion_provider").maybeSingle();
      if (res && res.data && res.data.value) {
        var raw = String(res.data.value).trim().toLowerCase();
        current = raw === "routerai" || raw === "routerai_gemini"
          ? "routerai" : (raw === "off" || raw === "none" ? "off" : "artemox");
      }
    } catch (e) {
      console.warn("[second opinion] setting:", (e && e.message) || e);
    }
    var health = state.adminHealth || {};
    var projectHealth = state.adminProjectHealth || {};
    var providers = state.adminProviders || {};
    var activeProvider = String(health.second_opinion_provider
      || projectHealth.second_opinion_provider
      || (providers.second_opinion && providers.second_opinion.provider) || "").trim();
    var activeModel = String(health.second_opinion_model
      || projectHealth.second_opinion_model
      || (providers.second_opinion && providers.second_opinion.model) || "").trim();
    var routerai = providers.routerai || {};
    var artemox = providers.artemox || {};
    var options = [
      { key: "artemox", label: "Artemox", note: "шлюз Gemini 3.8 Flash" },
      { key: "routerai", label: "RouterAI", note: "routerai.ru · Gemini 3.8 Flash" },
      { key: "off", label: "Выкл", note: "второе мнение не выполняется" },
    ];
    box.innerHTML = '<div class="np-glass-card">' +
      '<div class="flex-between" style="gap:10px;align-items:flex-start;">' +
      '<div><strong>Второе мнение: шлюз проверки</strong>' +
      '<div class="small muted">DeepSeek сам себя не проверяет. Выбор сохраняется в ' +
      "public.app_settings и применяется воркером перед каждой сметой — без " +
      "перезапуска контейнеров.</div></div>" +
      pill("сейчас: " + secondOpinionGatewayTitle(current), current === "off" ? "warn" : "ok") +
      "</div>" +
      '<div class="np-seg mt-8" role="radiogroup" aria-label="Шлюз второго мнения">' +
      options.map(function (opt) {
        return '<button class="np-seg-btn' + (opt.key === current ? " is-active" : "") +
          '" data-second-opinion="' + opt.key + '" type="button" role="radio" aria-checked="' +
          (opt.key === current ? "true" : "false") + '">' + esc(opt.label) +
          '<span class="np-seg-note">' + esc(opt.note) + "</span></button>";
      }).join("") + "</div>" +
      '<div class="small muted mt-8">Активный на воркере: <strong>' +
      esc(activeProvider || "—") + "</strong>" +
      (activeModel ? " · модель " + esc(activeModel) : "") +
      "<div>RouterAI: " + (routerai.configured ? "ключ задан" : "ключа нет") +
      (routerai.balance != null
        ? " · баланс " + esc(routerai.balance) + " " + esc(routerai.currency || "") : "") +
      " · Artemox: " + (artemox.configured ? "ключ задан" : "ключа нет") +
      "</div></div></div>";
    $all("[data-second-opinion]", box).forEach(function (btn) {
      btn.addEventListener("click", function () {
        saveSecondOpinionGateway(btn.getAttribute("data-second-opinion"), btn);
      });
    });
  }

  /// Мгновенная запись выбора в app_settings (RLS: is_superadmin).
  async function saveSecondOpinionGateway(value, button) {
    var next = ["artemox", "routerai", "off"].indexOf(String(value)) >= 0
      ? String(value) : "artemox";
    if (button) button.disabled = true;
    var upd = await sb.from("app_settings").upsert({
      key: "second_opinion_provider",
      value: next,
      updated_at: new Date().toISOString(),
    }, { onConflict: "key" });
    if (upd.error) {
      toast("Не сохранено: " + upd.error.message, 8000);
      if (button) button.disabled = false;
      return;
    }
    toast("Второе мнение: " + secondOpinionGatewayTitle(next), 5000);
    await loadSecondOpinionSwitch();
    loadAdminStatus();
  }


    }
    return apps.map(function (app) {
      var fileLink = app.price_file_url
        ? '<a class="btn btn-outline btn-sm" href="' + esc(app.price_file_url) +
          '" target="_blank" rel="noopener">Прайс</a>'
        : '<span class="muted small">нет файла</span>';
      var actions = app.status === "new"
        ? '<button class="btn btn-outline btn-sm" data-partner-approve="' + esc(app.id) +
          '" type="button">Одобрить</button>' +
          '<button class="btn btn-danger btn-sm" data-partner-reject="' + esc(app.id) +
          '" type="button">Отклонить</button>'
        : '<span class="muted small">' + esc(app.status) + "</span>";
      return "<tr><td><strong>" + esc(app.org_name) + "</strong>" +
        '<div class="small muted">ИНН ' + esc(app.inn || "—") + "</div></td>" +
        "<td>" + esc(app.city) + "</td>" +
        "<td>" + esc(app.contact_name) + '<div class="small muted">' + esc(app.phone) +
        (app.email ? " · " + esc(app.email) : "") + "</div></td>" +
        "<td>" + fileLink + "</td>" +
        '<td class="small">' + esc(app.comment || "") + "</td>" +
        "<td>" + pill(app.status, app.status === "new" ? "info" : (app.status === "approved" ? "ok" : "warn")) + "</td>" +
        '<td><div class="flex">' + actions + "</div></td></tr>";
    }).join("");
  }

  async function moderatePartnerApplication(appId, status) {
    var upd = await sb.from("partner_applications").update({ status: status }).eq("id", appId);
    if (upd.error) { toast("Решение не сохранено: " + upd.error.message, 7000); return; }
    if (status === "approved") {
      try {
        var app = await sb.from("partner_applications").select("inn").eq("id", appId).maybeSingle();
        var inn = app && app.data ? String(app.data.inn || "").replace(/\D+/g, "") : "";
        if (inn) {
          var org = await sb.from("organizations").select("id").eq("inn", inn).maybeSingle();
          if (org && org.data) {
            await sb.from("organizations").update({ is_price_partner: true }).eq("id", org.data.id);
          }
        }
      } catch (e) { /* привязка партнёра не критична */ }
    }
    toast(status === "approved" ? "Заявка одобрена" : "Заявка отклонена");
    renderRoute();
  }

  // ═════════ V193.3: посещаемость сайта (анонимно, 152-ФЗ) ═════════
  function visitsSummary(rows) {
    var now = Date.now();
    var day = 24 * 3600 * 1000;
    var todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    function windowStats(sinceMs) {
      var users = {};
      var visits = 0;
      (rows || []).forEach(function (row) {
        var ts = Date.parse(String(row.created_at || ""));
        if (!Number.isFinite(ts) || ts < sinceMs) return;
        visits++;
        if (row.visitor_id) users[String(row.visitor_id)] = true;
      });
      return { users: Object.keys(users).length, visits: visits };
    }
    return {
      today: windowStats(todayStart.getTime()),
      week: windowStats(now - 7 * day),
      month: windowStats(now - 30 * day),
      sources: (rows || []).slice(0, 20).map(function (row) {
        return String(row.referrer || "").trim() || "прямой заход";
      }),
    };
  }

  function visitsCardHtml(rows) {
    var stats = visitsSummary(rows);
    function cell(label, data) {
      return '<div class="visits-cell"><div class="v-label">' + esc(label) + "</div>" +
        '<div class="v-value">' + data.users + ' <span class="v-note">уник.</span></div>' +
        '<div class="v-note">' + data.visits + ' визитов</div></div>';
    }
    var sources = {};
    (stats.sources || []).forEach(function (src) {
      var key = src.length > 70 ? src.slice(0, 70) + "…" : src;
      sources[key] = (sources[key] || 0) + 1;
    });
    var srcHtml = Object.keys(sources).map(function (key) {
      return '<span class="src">' + esc(key) + " · " + sources[key] + "</span>";
    }).join("") || '<span class="src">пока нет данных</span>';
    return '<div class="flex-between"><h3 style="margin:0;">Посещаемость сайта (neyroplan.ru)</h3>' +
      '<button class="btn btn-outline btn-sm" id="admin-visits-refresh" type="button">Обновить</button></div>' +
      '<p class="small muted">Анонимно: только случайный visitor_id в браузере. Без ФИО, e-mail и телефонов — 152-ФЗ.</p>' +
      '<div class="visits-grid">' +
      cell("Сегодня", stats.today) + cell("За 7 дней", stats.week) + cell("За 30 дней", stats.month) +
      "</div>" +
      '<div class="visits-sources"><strong>Последние источники перехода:</strong><br>' + srcHtml + "</div>";
  }

  // V194.6.0 (ТЗ §5.2): входящие заявки billing_requests.
  var BILLING_TYPE_TITLES = {
    upgrade: "Смена тарифа",
    renew: "Продление подписки",
    ai_reset: "Обновление лимита ИИ",
    storage_addon: "Дополнительное хранилище",
    custom_dev: "Индивидуальная доработка / интеграции",
  };

  function billingRequestsCardHtml(rows) {
    var list = rows || [];
    var body = list.length
      ? list.map(function (row) {
        var status = String(row.status || "new");
        var kind = status === "done" ? "ok" : (status === "rejected" ? "bad" : "warn");
        return "<tr><td>" + esc(row.org_name || ("Организация " + (row.org_id || "—"))) +
          '<div class="small muted">' + esc(row.contact_email || "") + "</div></td>" +
          "<td>" + esc(BILLING_TYPE_TITLES[row.request_type] || row.request_type) + "</td>" +
          "<td>" + esc(row.target_plan_code || "—") +
          '<div class="small muted">' + esc(row.billing_period || "monthly") +
          ((num(row.extra_gb) > 0) ? " · +" + num(row.extra_gb) + " ГБ" : "") + "</div></td>" +
          '<td class="num">' + money(row.amount_rub) + "</td>" +
          '<td class="small">' + esc(row.comment || "") + "</td>" +
          "<td>" + pill(status, kind) + "</td>" +
          '<td><div class="flex">' +
          '<button class="btn btn-outline btn-sm" data-billing-status="done" data-billing-id="' +
          esc(row.id) + '" type="button">Обработана</button>' +
          '<button class="btn btn-outline btn-sm" data-billing-status="rejected" data-billing-id="' +
          esc(row.id) + '" type="button">Отклонена</button>' +
          "</div></td></tr>";
      }).join("")
      : '<tr><td colspan="7" class="muted">Заявок пока нет.</td></tr>';
    return '<div class="card mt-16"><h3>Заявки на тарифы, лимиты ИИ и счета</h3>' +
      '<p class="small muted">Смена статуса «Новая» → «Обработана» после оплаты и продления тарифа.</p>' +
      '<div class="table-wrap mt-8" style="max-height:46vh;overflow:auto;"><table class="data"><thead><tr>' +
      "<th>Организация</th><th>Тип заявки</th><th>Тариф / период</th><th class=\"num\">Сумма</th>" +
      "<th>Комментарий</th><th>Статус</th><th>Действия</th>" +
      "</tr></thead><tbody>" + body + "</tbody></table></div></div>";
  }

  async function setBillingRequestStatus(id, status) {
    var res = await sb.from("billing_requests").update({ status: status, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (res.error) { toast("Статус не изменён: " + res.error.message, 7000); return; }
    toast("Заявка: " + status);
    renderRoute();
  }

  async function renderAdminDashboard(root) {
    // V194.5 (ТЗ §5.1): полноэкранная плашка «Загрузка данных платформы…»
    // показывается ТОЛЬКО при первой отрисовке. Фоновое автообновление идёт
    // тихо, поверх уже загруженных таблиц (без моргания экрана).
    var dashboardNode = root.querySelector("[data-admin-dashboard]");
    var firstPaint = !dashboardNode;
    var keepScroll = window.scrollY || 0;
    if (firstPaint) {
      root.innerHTML = '<div class="muted">Загрузка данных платформы…</div>';
    }
    var orgs = await sb.from("organizations")
      .select("id, name, created_at, inn, kpp, ogrn, tariff_plan, plan_code, " +
        "plan_expires_at, billing_period, is_unlimited_override, extra_storage_gb, " +
        "admin_tariff_note, estimates_limit_month, access_until, is_blocked, is_price_partner")
      .order("id", { ascending: true }).limit(200);
    // V192.9: profiles читаем целиком (без списка полей) — отсутствующая колонка
    // раньше роняла весь запрос, и счётчик «Люди» показывал 0.
    var profiles = await sb.from("profiles").select("*").limit(1000);
    var jobs = await sb.from("estimate_jobs").select("id, status, organization_id, created_at")
      .order("created_at", { ascending: false }).limit(200);
    var marketplaceRes = await sb.from("marketplace_posts")
      .select("id, title, post_type, city, specialization, status, created_at")
      .order("created_at", { ascending: false }).limit(100);
    var appsRes = await sb.from("partner_applications")
      .select("*").order("created_at", { ascending: false }).limit(100);
    // V193.3: анонимная статистика посещаемости (SELECT разрешён только суперадмину).
    var visitsRes = await sb.from("site_visits")
      .select("visitor_id, page_path, referrer, created_at")
      .order("created_at", { ascending: false }).limit(2000);
    // V194.6.0 (ТЗ §5.2): входящие заявки на оплату/счёт и докупки.
    var billingRes = await sb.from("billing_requests")
      .select("id, org_id, request_type, target_plan_code, billing_period, extra_gb, " +
        "amount_rub, comment, status, created_at, org_name, contact_email")
      .order("created_at", { ascending: false }).limit(100);
    // V195.0.1 (ТЗ §4): реальные счётчики ВСЕХ организаций через SECURITY DEFINER
    // RPC (обычные SELECT под RLS видят только свою организацию).
    var overviewRes = await sb.rpc("superadmin_org_overview");
    // V195.0.2 (ТЗ §4.2): ФИО пользователей платформы из profiles → employees →
    // organizations.director_name. RPC уже отдаёт COALESCE, штаб и организации
    // нужны как фолбэк, если миграция ещё не применена.
    var employeesRes = await sb.from("employees")
      .select("organization_id, full_name, email, auth_id").limit(2000);
    var usersOverviewRes = await sb.rpc("superadmin_users_overview");

    var orgList = orgs.data || [];
    var profileList = profiles.data || [];
    var jobList = jobs.data || [];
    var marketplacePosts = marketplaceRes.data || [];
    var partnerApps = appsRes.data || [];
    var visitList = visitsRes.data || [];
    var billingRequests = billingRes.data || [];
    var profilesError = profiles.error ? profiles.error.message : "";
    var overviewError = overviewRes.error ? overviewRes.error.message : "";
    var overviewList = (overviewRes.data && overviewRes.data.organizations) || [];
    var employeesList = (employeesRes && employeesRes.data) || [];
    var usersOverviewList = (usersOverviewRes && usersOverviewRes.data &&
      usersOverviewRes.data.users) || [];
    var adminUserList = usersOverviewList.length
      ? usersOverviewList
      : profileList;
    var overviewByOrg = {};
    overviewList.forEach(function (row) {
      overviewByOrg[String(row.org_id)] = row;
    });

    var peopleByOrg = {};
    profileList.forEach(function (p) {
      var key = String(p.organization_id == null ? "" : p.organization_id);
      if (!key) return;
      peopleByOrg[key] = (peopleByOrg[key] || 0) + 1;
    });

    // V195.2 (ТЗ §6.1): 4 кнопки действий живут компактной строкой ПОД
    // названием/реквизитами организации — широкая колонка «Действия» убрана,
    // названия и ИНН/КПП больше не сжимаются.
    var orgStats = orgList.map(function (org) {
      var users = peopleByOrg[String(org.id)] || 0;
      var stat = overviewByOrg[String(org.id)] || null;
      var orgJobs = jobList.filter(function (j) { return String(j.organization_id) === String(org.id); });
      return {
        org: org,
        people: users,
        estimatesMonth: stat ? num(stat.estimates_month) : 0,
        estimatesDone: stat ? num(stat.estimates_done)
          : orgJobs.filter(function (j) { return j.status === "done"; }).length,
        tomes: stat ? num(stat.tomes_total) : 0,
        contracts: stat ? num(stat.contracts_total) : 0,
        pdUsed: stat ? num(stat.pd_tomes_used) : 0,
        chatUsed: stat ? num(stat.ai_chat_used) : 0,
        storageMb: stat ? num(stat.storage_mb_used) : 0,
        // V195.4 (ТЗ §5): фактический расход ИИ в рублях (текущий месяц).
        estimateCost: stat ? num(stat.estimate_cost_rub) : 0,
        rdIndexCost: stat ? num(stat.rd_index_cost_rub) : 0,
        contractCost: stat ? num(stat.contract_cost_rub) : 0,
        pdRdCost: stat ? num(stat.pd_rd_cost_rub) : 0,
        aiPtoCost: stat ? num(stat.ai_pto_cost_rub) : 0,
        otherCost: stat ? num(stat.other_cost_rub) : 0,
        totalCost: stat ? num(stat.total_ai_cost_rub) : 0,
        totalTokens: stat ? num(stat.total_tokens) : 0,
        deepseekTokens: stat ? num(stat.deepseek_tokens) : 0,
        routeraiTokens: stat ? num(stat.routerai_tokens) : 0,
        hasStat: !!stat
      };
    });
    var dash = '<span class="muted">—</span>';
    // V195.4 (ТЗ §1.1): выпадающее меню «Управление ▾» удалено полностью —
    // действия стоят прямо в строке (в широкой полноэкранной таблице места
    // достаточно), а строки не «уезжают» под tfoot.
    function orgActionsInline(org) {
      var id = esc(org.id);
      return '<div class="admin-org-actions">' +
        '<button class="btn btn-outline btn-sm" type="button" data-org-tariff="' + id +
        '">Тариф и доступы</button>' +
        '<button class="btn btn-outline btn-sm" type="button" data-org-block="' + id +
        '">' + (org.is_blocked ? "Разблокировать" : "Блок") + "</button>" +
        '<button class="btn btn-outline btn-sm" type="button" data-org-partner="' + id +
        '">' + (org.is_price_partner ? "Снять партнёра" : "Партнёр Книги цен") + "</button>" +
        '<button class="btn btn-danger btn-sm" type="button" data-org-del="' + id +
        '">Удалить</button></div>';
    }
    // V195.4 (ТЗ §5): под количеством — фактический расход ИИ в рублях.
    function costLine(value) {
      return '<div class="small admin-cost">' + money(value) + "</div>";
    }
    var orgRows = orgStats.map(function (row) {
      var org = row.org;
      var tokensTitle = "токенов: " + Math.round(row.totalTokens).toLocaleString("ru-RU") +
        " · DeepSeek: " + Math.round(row.deepseekTokens).toLocaleString("ru-RU") +
        " · RouterAI: " + Math.round(row.routeraiTokens).toLocaleString("ru-RU");
      // V195.4 (ТЗ §1): действия — рядом с данными организации, в строке.
      return "<tr><td>" + esc(org.id) + "</td>" +
        "<td><strong>" + esc(org.name || "Организация") + "</strong>" +
        '<div class="small muted">ИНН ' + esc(org.inn || "—") + " · КПП " + esc(org.kpp || "—") +
        (org.is_price_partner ? " · " + pill("партнёр Книги цен", "ok") : "") + "</div>" +
        "</td>" +
        "<td>" + esc(tariffTitle(org.plan_code || org.tariff_plan)) + "</td>" +
        "<td>" + orgTariffBadge(org) + "</td>" +
        '<td class="num">' + row.people + "</td>" +
        '<td class="num">' + row.estimatesMonth + costLine(row.estimateCost) + "</td>" +
        '<td class="num">' + row.estimatesDone + costLine(row.estimateCost) + "</td>" +
        '<td class="num">' + (row.hasStat ? String(row.tomes) : dash) +
        costLine(row.rdIndexCost) + "</td>" +
        '<td class="num">' + (row.hasStat ? String(row.contracts) : dash) +
        costLine(row.contractCost) + "</td>" +
        '<td class="num">' + (row.hasStat ? String(row.pdUsed) : dash) +
        costLine(row.pdRdCost) + "</td>" +
        '<td class="num">' + (row.hasStat ? String(row.chatUsed) : dash) +
        costLine(row.aiPtoCost) + "</td>" +
        '<td class="num">' + (row.hasStat ? row.storageMb.toFixed(1) + " МБ" : dash) + "</td>" +
        // Итоговая колонка «Расход ИИ» по организации (все модули месяца).
        '<td class="num admin-total-cost" title="' + esc(tokensTitle) + '">' +
        "<strong>" + money(row.totalCost) + "</strong></td>" +
        "<td>" + orgStatusPill(org) + "</td>" +
        '<td class="admin-org-control">' + orgActionsInline(org) + "</td></tr>";
    }).join("");
    // §6.2: итоговая строка «Итого по всем организациям» по всем числовым столбцам.
    var totals = orgStats.reduce(function (acc, row) {
      acc.people += row.people;
      acc.estimatesMonth += row.estimatesMonth;
      acc.estimatesDone += row.estimatesDone;
      acc.tomes += row.tomes;
      acc.contracts += row.contracts;
      acc.pdUsed += row.pdUsed;
      acc.chatUsed += row.chatUsed;
      acc.storageMb += row.storageMb;
      // V195.4 (ТЗ §5): итоги расходов ИИ по всем организациям.
      acc.estimateCost += row.estimateCost;
      acc.rdIndexCost += row.rdIndexCost;
      acc.contractCost += row.contractCost;
      acc.pdRdCost += row.pdRdCost;
      acc.aiPtoCost += row.aiPtoCost;
      acc.otherCost += row.otherCost;
      acc.totalCost += row.totalCost;
      return acc;
    }, { people: 0, estimatesMonth: 0, estimatesDone: 0, tomes: 0,
         contracts: 0, pdUsed: 0, chatUsed: 0, storageMb: 0,
         estimateCost: 0, rdIndexCost: 0, contractCost: 0, pdRdCost: 0,
         aiPtoCost: 0, otherCost: 0, totalCost: 0 });
    var orgTotalsRow = orgStats.length
      ? '<tr class="admin-orgs-total"><td></td><td><strong>Итого по всем организациям</strong>' +
        '<div class="small muted">' + orgStats.length + " орг.</div></td>" +
        "<td></td><td></td>" +
        '<td class="num"><strong>' + totals.people + "</strong></td>" +
        '<td class="num"><strong>' + totals.estimatesMonth + "</strong>" +
        costLine(totals.estimateCost) + "</td>" +
        '<td class="num"><strong>' + totals.estimatesDone + "</strong>" +
        costLine(totals.estimateCost) + "</td>" +
        '<td class="num"><strong>' + totals.tomes + "</strong>" +
        costLine(totals.rdIndexCost) + "</td>" +
        '<td class="num"><strong>' + totals.contracts + "</strong>" +
        costLine(totals.contractCost) + "</td>" +
        '<td class="num"><strong>' + totals.pdUsed + "</strong>" +
        costLine(totals.pdRdCost) + "</td>" +
        '<td class="num"><strong>' + totals.chatUsed + "</strong>" +
        costLine(totals.aiPtoCost) + "</td>" +
        '<td class="num"><strong>' + totals.storageMb.toFixed(1) + " МБ</strong></td>" +
        '<td class="num admin-total-cost"><strong>' + money(totals.totalCost) +
        "</strong></td>" +
        "<td></td><td></td></tr>"
      : "";


    // V195.4 (ТЗ §1.2): таблица организаций живёт в широком полноэкранном окне,
    // а не тесной полосой внизу страницы.
    function orgTableHtml() {
      return '<div class="table-wrap admin-table-wrap"><table class="data admin-orgs"><thead><tr>' +
        '<th>ID</th><th>Организация</th><th>Тариф</th><th>Срок</th>' +
        '<th class="num">Люди</th><th class="num">Сметы (мес.)</th><th class="num">Готово</th>' +
        '<th class="num">Тома</th><th class="num">Договоры</th><th class="num">ПД/РД</th>' +
        '<th class="num">ИИ-ПТО</th><th class="num">Хранилище</th>' +
        '<th class="num">Расход ИИ</th>' +
        "<th>Статус</th><th>Управление</th>" +
        "</tr></thead><tbody>" +
        (orgRows || '<tr><td colspan="15" class="muted">Организаций пока нет.</td></tr>') +
        "</tbody>" + (orgTotalsRow ? "<tfoot>" + orgTotalsRow + "</tfoot>" : "") +
        "</table></div>";
    }

    function usersTableHtml() {
      return '<div class="table-wrap admin-table-wrap"><table class="data"><thead><tr>' +
        "<th>ФИО</th><th>E-mail</th><th>Тип аккаунта</th><th>Организация</th><th>Роль</th>" +
        "<th>Регистрация</th><th>Последний визит</th><th>Веб-сессии</th><th>Удаление</th>" +
        "</tr></thead><tbody>" + adminUsersRows(adminUserList, orgList, employeesList) +
        "</tbody></table></div>" +
        '<p class="small muted mt-8">Сброс веб-сессий завершает все браузерные входы ' +
        "пользователя (нужен повторный QR-вход).</p>";
    }

    function estimatesTableHtml() {
      var byOrg = {};
      orgList.forEach(function (org) { byOrg[String(org.id)] = org.name || ("Организация " + org.id); });
      var rows = jobList.map(function (job) {
        return "<tr><td>" + esc(job.id) + "</td>" +
          "<td>" + esc(byOrg[String(job.organization_id)] || "—") + "</td>" +
          "<td>" + pill(String(job.status || "—"), job.status === "done" ? "ok" : "info") + "</td>" +
          '<td class="small">' + esc(fmtDate(job.created_at)) + "</td></tr>";
      }).join("");
      return '<div class="table-wrap admin-table-wrap"><table class="data"><thead><tr>' +
        "<th>ID сметы</th><th>Организация</th><th>Статус</th><th>Создана</th>" +
        "</tr></thead><tbody>" +
        (rows || '<tr><td colspan="4" class="muted">Смет пока нет.</td></tr>') +
        "</tbody></table></div>" +
        '<p class="small muted mt-8">Показаны последние ' + jobList.length +
        " смет платформы.</p>";
    }

    function partnersTableHtml() {
      return '<div class="table-wrap admin-table-wrap"><table class="data"><thead><tr>' +
        "<th>Компания</th><th>Город</th><th>Контакт</th><th>Прайс</th><th>Комментарий</th>" +
        "<th>Статус</th><th>Действия</th>" +
        "</tr></thead><tbody>" + partnerApplicationsHtml(partnerApps) +
        "</tbody></table></div>";
    }

    root.innerHTML =
      '<div data-admin-dashboard="1">' +
      '<div class="flex-between"><div><h2 class="section-title" style="margin:0;">Платформа · панель владельца</h2>' +
      '<p class="section-sub" style="margin:4px 0 0;">Доступ подтверждён: is_superadmin + повторный QR-код/пароль (30 минут).</p></div>' +
      pill("Доступ подтверждён · 30 мин", "ok") + "</div>" +
      '<div class="grid grid-4 mt-16">' +
      kpi("Организаций", String(orgList.length), "все компании платформы", "orgs",
        "Открыть таблицу организаций") +
      kpi("Пользователей", String(profileList.length), profilesError ? "ОШИБКА ЧТЕНИЯ" : "profiles",
        "users", "Открыть таблицу пользователей") +
      kpi("Смет в системе", String(jobList.length), "последние 200", "estimates",
        "Открыть список смет") +
      kpi("Заявок поставщиков", String(partnerApps.filter(function (a) { return a.status === "new"; }).length),
        "новых в Книгу цен", "partners", "Открыть заявки поставщиков") +
      "</div>" +
      '<p class="small muted mt-8">Плитки активны: нажмите «Организаций» или ' +
      "«Пользователей», чтобы открыть широкую таблицу на весь экран.</p>" +
      (profilesError
        ? '<div class="warn-box mt-16">Не удалось прочитать profiles: ' + esc(profilesError) +
          ". Счётчик «Люди» и список пользователей могут быть неполными.</div>"
        : "") +
      (overviewError
        ? '<div class="warn-box mt-16">Счётчики организаций не загрузились (RPC ' +
          "superadmin_org_overview): " + esc(overviewError) +
          ". Показаны только сметы, доступные текущей сессии.</div>"
        : "") +
      '<div class="card mt-16"><div class="flex-between"><h3 style="margin:0;">Мониторинг воркеров и провайдеров</h3>' +
      '<button class="btn btn-outline btn-sm" id="admin-status-refresh" type="button">Обновить</button></div>' +
      '<div class="mt-8" id="admin-cards"><div class="muted">Проверяем сервисы…</div></div>' +
      // V195.7 (ТЗ Блок 4): маршрутизация 5 модулей ИИ без деплоя.
      '<div class="mt-16" id="admin-ai-routes"></div>' +
      '<details class="mt-8"><summary class="small muted" style="cursor:pointer;">Технические детали (JSON)</summary>' +
      '<pre class="small mono" id="admin-status" style="white-space:pre-wrap;max-height:240px;overflow:auto;' +
      'background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;padding:12px;">загрузка…</pre></details></div>' +
      '<div class="card mt-16" id="admin-visits"></div>' +
      billingRequestsCardHtml(billingRequests) +
      '<div class="card mt-16"><h3>Модерация Биржи подрядов</h3>' +
      '<p class="small muted">Владелец платформы может опубликовать, скрыть или удалить объявление.</p>' +
      '<div class="table-wrap mt-8" style="max-height:46vh;overflow:auto;"><table class="data"><thead><tr>' +
      "<th>Заголовок</th><th>Тип</th><th>Город · работы</th><th>Статус</th><th>Создано</th><th>Действия</th>" +
      "</tr></thead><tbody>" + marketplaceModerationHtml(marketplacePosts) + "</tbody></table></div></div>" +
      "</div>";
    if (!firstPaint) {
      // Тихая замена DOM: возвращаем пользователя на ту же позицию прокрутки.
      window.scrollTo(0, keepScroll);
    }


    $("#admin-status-refresh").addEventListener("click", loadAdminStatus);
    loadAdminStatus();
    // V195.7 (ТЗ Блок 4): маршруты 5 модулей сохраняются в app_settings.
    loadAiRoutes();

    // V193.3: карточка посещаемости с обновлением без полной перерисовки админки.
    function paintVisits(rows) {
      var box = $("#admin-visits");
      if (!box) return;
      box.innerHTML = visitsCardHtml(rows);
      var refreshBtn = $("#admin-visits-refresh");
      if (refreshBtn) {
        refreshBtn.addEventListener("click", async function () {
          refreshBtn.disabled = true;
          var res = await sb.from("site_visits")
            .select("visitor_id, page_path, referrer, created_at")
            .order("created_at", { ascending: false }).limit(2000);
          paintVisits(res.data || []);
        });
      }
    }
    paintVisits(visitList);

    // V195.4 (ТЗ §1): меню «Управление ▾» удалено. Все действия строки
    // привязываются одной функцией — и в панели, и в полноэкранном окне.
    function pickOrg(attr) {
      return orgList.filter(function (o) { return String(o.id) === attr; })[0] || null;
    }

    function bindAdminActions(scope) {
      if (!scope) return;
      $all("[data-org-tariff]", scope).forEach(function (btn) {
        btn.addEventListener("click", function () {
          openOrgTariffModal(pickOrg(btn.getAttribute("data-org-tariff")));
        });
      });
      $all("[data-org-block]", scope).forEach(function (btn) {
        btn.addEventListener("click", async function () {
          await toggleOrgBlock(pickOrg(btn.getAttribute("data-org-block")));
          closeModal(true);
        });
      });
      $all("[data-org-partner]", scope).forEach(function (btn) {
        btn.addEventListener("click", async function () {
          await toggleOrgPartner(pickOrg(btn.getAttribute("data-org-partner")));
          closeModal(true);
        });
      });
      $all("[data-org-del]", scope).forEach(function (btn) {
        btn.addEventListener("click", function () {
          openDeleteOrgModal(pickOrg(btn.getAttribute("data-org-del")));
        });
      });
      $all("[data-user-sessions]", scope).forEach(function (btn) {
        btn.addEventListener("click", function () {
          resetUserWebSessions(btn.getAttribute("data-user-sessions"));
        });
      });
      $all("[data-post-status]", scope).forEach(function (btn) {
        btn.addEventListener("click", function () {
          moderateMarketplacePost(btn.getAttribute("data-post-status"), btn.getAttribute("data-status"));
        });
      });
      $all("[data-post-delete]", scope).forEach(function (btn) {
        btn.addEventListener("click", function () {
          deleteMarketplacePost(btn.getAttribute("data-post-delete"));
        });
      });
      $all("[data-partner-approve]", scope).forEach(function (btn) {
        btn.addEventListener("click", async function () {
          await moderatePartnerApplication(btn.getAttribute("data-partner-approve"), "approved");
          closeModal(true);
        });
      });
      $all("[data-partner-reject]", scope).forEach(function (btn) {
        btn.addEventListener("click", async function () {
          await moderatePartnerApplication(btn.getAttribute("data-partner-reject"), "rejected");
          closeModal(true);
        });
      });
      $all("[data-billing-status]", scope).forEach(function (btn) {
        btn.addEventListener("click", function () {
          setBillingRequestStatus(btn.getAttribute("data-billing-id"),
            btn.getAttribute("data-billing-status"));
        });
      });
    }

    bindAdminActions(root);

    // V195.4 (ТЗ §1.2): широкие полноэкранные таблицы по клику на плитку.
    function openAdminTable(kind) {
      var titles = {
        orgs: "Организации платформы",
        users: "Пользователи платформы",
        estimates: "Сметы в системе",
        partners: "Заявки поставщиков в Книгу цен",
      };
      var bodies = {
        orgs: orgTableHtml,
        users: usersTableHtml,
        estimates: estimatesTableHtml,
        partners: partnersTableHtml,
      };
      var build = bodies[kind];
      if (!build) return;
      openModal(titles[kind] || "Таблица", '<div class="admin-screen">' + build() + "</div>", "full");
      bindAdminActions($("#modal-body"));
    }

    $all("[data-admin-kpi]", root).forEach(function (btn) {
      btn.addEventListener("click", function () {
        openAdminTable(btn.getAttribute("data-admin-kpi"));
      });
    });
    // Если действие сменило данные — открытая полноэкранная таблица закрывается,
    // панель перерисовывается через renderRoute() в самом обработчике.
  }


  // ═════════ V194.5.6-C (ТЗ §4): «Связаться с разработчиком» / «Партнёрам» ═════════
  var SUPPORT_EMAIL = "neyroplan@mail.ru";
  var SUPPORT_TELEGRAM = "https://t.me/neyroplan";

  /// Единый эндпоинт отправки письма (SMTP Python-воркера).
  function supportEndpoint() {
    var direct = String(CFG.supportUrl || "").trim();
    if (direct) return direct;
    var base = String(CFG.engineHealthUrl || "").replace(/\/health.*$/, "");
    return base ? base + "/api/support/contact" : "";
  }

  function copySupportEmail() {
    var text = SUPPORT_EMAIL;
    function done() { toast("Адрес " + text + " скопирован"); }
    function fallback() {
      try {
        var area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        document.body.removeChild(area);
        done();
      } catch (e) {
        toast("Скопируйте адрес вручную: " + text, 7000);
      }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(fallback);
    } else {
      fallback();
    }
  }

  /// Единая модалка: почта neyroplan@mail.ru, Telegram-канал и короткая форма.
  function openFeedbackModal(topic) {
    var isPartner = String(topic || "") === "partnership";
    var defaultTopic = isPartner ? "partnership" : "support";
    var email = String(state.userEmail || "").trim();
    var orgName = String(state.orgName || "").trim();
    openModal(isPartner ? "Партнёрам · НейроПлан" : "Связаться с разработчиком",
      '<p class="small">' + (isPartner
        ? "Партнёрство, размещение прайса в Книге цен, интеграции и совместные проекты."
        : "Вопрос по расчётам, ошибка в приложении или идея развития платформы.") +
      " Пишите напрямую разработчику — мы отвечаем с <strong>" + esc(SUPPORT_EMAIL) + "</strong> " +
      "и в Telegram-канале.</p>" +
      '<div class="card" style="padding:12px;">' +
      '<div class="flex" style="gap:6px;flex-wrap:wrap;align-items:center;">' +
      '<strong>Почта:</strong><span>' + esc(SUPPORT_EMAIL) + "</span></div>" +
      '<div class="flex mt-8" style="gap:8px;flex-wrap:wrap;">' +
      '<button class="btn btn-outline btn-sm" id="fb-copy" type="button">Скопировать</button>' +
      '<a class="btn btn-outline btn-sm" href="mailto:' + esc(SUPPORT_EMAIL) +
      '?subject=' + encodeURIComponent(isPartner ? "Партнёрство" : "Вопрос / поддержка") +
      '">Написать письмо</a>' +
      '<a class="btn btn-navy btn-sm" href="' + esc(SUPPORT_TELEGRAM) +
      '" target="_blank" rel="noopener noreferrer">Telegram-канал НейроПлан</a>' +
      "</div>" +
      '<div class="small muted mt-8">Автоматически приложим: ' +
      esc(email || "ваш e-mail укажете ниже") + " · " + esc(orgName || "организация") +
      " · версия " + esc(String(CFG.release || "")) + "</div></div>" +
      '<div class="form-row mt-16">' +
      '<label class="field"><span>Ваше имя</span>' +
      '<input type="text" id="fb-name" autocomplete="name" placeholder="Иван" /></label>' +
      '<label class="field"><span>E-mail для ответа</span>' +
      '<input type="email" id="fb-email" autocomplete="email" value="' + esc(email) + '" /></label>' +
      '<label class="field"><span>Организация</span>' +
      '<input type="text" id="fb-org" value="' + esc(orgName) + '" /></label>' +
      '<label class="field"><span>Тема</span><select id="fb-topic">' +
      '<option value="support"' + (defaultTopic === "support" ? " selected" : "") +
      ">Вопрос / поддержка</option>" +
      '<option value="partnership"' + (defaultTopic === "partnership" ? " selected" : "") +
      ">Партнёрство</option>" +
      '<option value="bug">Ошибка в приложении</option>' +
      '<option value="idea">Идея развития</option>' +
      "</select></label></div>" +
      '<label class="field mt-8"><span>Сообщение</span>' +
      '<textarea id="fb-message" rows="4" placeholder="Опишите вопрос: объект, смета, шаги до ошибки…"></textarea></label>' +
      '<div class="small" id="fb-status" style="min-height:18px;color:#B91C1C;"></div>' +
      '<div class="flex mt-8"><button class="btn btn-navy" id="fb-send" type="button">' +
      "Отправить на " + esc(SUPPORT_EMAIL) + "</button>" +
      (isPartner
        ? '<button class="btn btn-outline" id="fb-price-book" type="button">' +
          "Заявка в Книгу цен</button>"
        : "") +
      "</div>");
    var copyBtn = $("#fb-copy");
    if (copyBtn) copyBtn.addEventListener("click", copySupportEmail);
    var sendBtn = $("#fb-send");
    if (sendBtn) sendBtn.addEventListener("click", function () { sendFeedbackMessage(isPartner); });
    var priceBtn = $("#fb-price-book");
    if (priceBtn) priceBtn.addEventListener("click", openPartnerApplyModal);
  }
  /// Короткое письмо на neyroplan@mail.ru через SMTP воркера + журнал обращений.
  async function sendFeedbackMessage(isPartner) {
    var status = $("#fb-status");
    var button = $("#fb-send");
    var message = String(($("#fb-message") || {}).value || "").trim();
    var email = String(($("#fb-email") || {}).value || "").trim();
    var topic = String(($("#fb-topic") || {}).value || (isPartner ? "partnership" : "support"));
    if (status) status.textContent = "";
    if (!email || email.indexOf("@") < 0) {
      if (status) status.textContent = "Укажите корректный e-mail для ответа";
      return;
    }
    if (message.length < 5) {
      if (status) status.textContent = "Опишите вопрос — минимум 5 символов";
      return;
    }
    var endpoint = supportEndpoint();
    if (!endpoint) {
      if (status) status.textContent = "Отправка недоступна: адрес воркера не настроен";
      return;
    }
    if (button) { button.disabled = true; button.textContent = "Отправляем…"; }
    try {
      var resp = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: topic,
          name: String(($("#fb-name") || {}).value || "").trim(),
          email: email,
          org_name: String(($("#fb-org") || {}).value || "").trim(),
          message: message,
          app_version: String(CFG.release || ""),
          platform: "web",
          page_url: String(location.href || "").slice(0, 500),
          user_id: state.userId || null,
          organization_id: state.orgId || null,
        }),
      });
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !data || data.ok !== true) {
        throw new Error((data && (data.error || data.message)) || ("HTTP " + resp.status));
      }
      closeModal();
      toast(data.delivered
        ? "Письмо отправлено на " + SUPPORT_EMAIL
        : "Обращение сохранено — ответим на " + email, 7000);
    } catch (e) {
      if (status) status.textContent = "Не отправлено: " + ((e && e.message) || e);
    } finally {
      if (button) { button.disabled = false; button.textContent = "Отправить на " + SUPPORT_EMAIL; }
    }
  }



  // ═════════ V192.9: витрина «Для партнёров» и заявка поставщика ═════════
  function openPartnerApplyModal() {
    openModal("Для партнёров · Книга цен НейроПлана",
      '<p class="small">Разместите прайс производителя или базы стройматериалов в платной ' +
      "<strong>Книге цен</strong>. Ваши позиции подставляются в расчёты смет и объектов по ПД/РД " +
      "с учётом логистики: цена, город склада и прямая ссылка на товар видны инженеру до веб-поиска.</p>" +
      '<div class="grid grid-3 mt-8">' +
      '<div class="card" style="padding:10px;"><strong>Приоритет в расчётах</strong>' +
      '<div class="small muted">Партнёрская цена проверяется раньше книги цен и интернета.</div></div>' +
      '<div class="card" style="padding:10px;"><strong>Транспортное плечо</strong>' +
      '<div class="small muted">Логистика считается до города объекта по дорожной сети.</div></div>' +
      '<div class="card" style="padding:10px;"><strong>Прямая ссылка</strong>' +
      '<div class="small muted">Инженер видит карточку товара и подтверждает цену.</div></div></div>' +
      '<div class="form-row mt-16">' +
      '<label class="field"><span>Название компании</span><input type="text" id="pa-org" placeholder="ООО «Бетон-Строй»" /></label>' +
      '<label class="field"><span>ИНН</span><input type="text" id="pa-inn" placeholder="10 или 12 цифр" /></label>' +
      '<label class="field"><span>Город склада</span><input type="text" id="pa-city" placeholder="Москва" /></label>' +
      "</div>" +
      '<div class="form-row mt-8">' +
      '<label class="field"><span>Контактное лицо</span><input type="text" id="pa-name" /></label>' +
      '<label class="field"><span>Телефон</span><input type="tel" id="pa-phone" placeholder="+7 900 000-00-00" /></label>' +
      '<label class="field"><span>E-mail</span><input type="email" id="pa-email" placeholder="sales@company.ru" /></label>' +
      "</div>" +
      '<label class="field mt-8"><span>Прайс (XLSX/CSV, до 10 МБ)</span>' +
      '<input type="file" id="pa-file" accept=".xlsx,.csv" /></label>' +
      '<label class="field mt-8"><span>Комментарий</span><input type="text" id="pa-comment" placeholder="Ассортимент, условия, регионы" /></label>' +
      '<div class="small muted mt-8" id="pa-status"></div>' +
      '<div class="flex mt-16"><button class="btn btn-navy" id="pa-send" type="button">Отправить заявку</button></div>');
    $("#pa-send").addEventListener("click", submitPartnerApplication);
  }

  async function submitPartnerApplication() {
    var payload = {
      org_name: String($("#pa-org").value || "").trim(),
      inn: String($("#pa-inn").value || "").replace(/\D+/g, "") || null,
      city: String($("#pa-city").value || "").trim(),
      contact_name: String($("#pa-name").value || "").trim(),
      phone: String($("#pa-phone").value || "").trim(),
      email: String($("#pa-email").value || "").trim() || null,
      comment: String($("#pa-comment").value || "").trim() || null,
      price_file_url: null,
      status: "new",
    };
    if (!payload.org_name || !payload.city || !payload.contact_name || !payload.phone) {
      toast("Заполните компанию, город, контакт и телефон");
      return;
    }
    var statusNode = $("#pa-status");
    var btn = $("#pa-send");
    if (btn) { btn.disabled = true; btn.textContent = "Отправляем…"; }
    var fileInput = $("#pa-file");
    var file = fileInput && fileInput.files ? fileInput.files[0] : null;
    if (file) {
      if (statusNode) statusNode.textContent = "Загружаем прайс…";
      var path = "applications/" + makeSafeStorageFileName(file.name);
      var up = await sb.storage.from("partner_prices")
        .upload(path, file, { upsert: true, contentType: file.type || undefined });
      if (up.error) {
        if (statusNode) statusNode.textContent = "Прайс не загружен: " + up.error.message;
      } else {
        var pub = sb.storage.from("partner_prices").getPublicUrl(path);
        payload.price_file_url = (pub && pub.data && pub.data.publicUrl) || null;
      }
    }
    var res = await sb.from("partner_applications").insert(payload);
    if (btn) { btn.disabled = false; btn.textContent = "Отправить заявку"; }
    if (res.error) {
      if (statusNode) statusNode.textContent = "Заявка не отправлена: " + res.error.message;
      return;
    }
    closeModal();
    toast("Заявка отправлена — менеджер Книги цен свяжется с вами", 6000);
  }

  // ─────────────────── Защищённый раздел суперадмина (/admin) ───────────────────
  // V192.6: вместо TOTP-2FA — подтверждение доступа на 30 минут двумя способами:
  //   1) повторный QR-код (purpose = 'admin_verify') с телефона суперадмина;
  //   2) резервный пароль учётной записи (если телефон недоступен).
  function readAdminVerifiedUntil() {
    try {
      var raw = sessionStorage.getItem(ADMIN_VERIFY_KEY);
      var ts = raw ? parseInt(raw, 10) : 0;
      return Number.isFinite(ts) && ts > Date.now() ? ts : 0;
    } catch (e) {
      return 0;
    }
  }

  function markAdminVerified() {
    var until = Date.now() + ADMIN_VERIFY_WINDOW_MS;
    state.adminVerifiedUntil = until;
    try { sessionStorage.setItem(ADMIN_VERIFY_KEY, String(until)); } catch (e) {}
    return until;
  }

  function clearAdminVerified() {
    state.adminVerifiedUntil = 0;
    try { sessionStorage.removeItem(ADMIN_VERIFY_KEY); } catch (e) {}
  }

  function isAdminVerified() {
    return readAdminVerifiedUntil() > Date.now();
  }

  async function renderAdmin(root) {
    root.innerHTML = '<div class="muted">Проверяем права владельца платформы…</div>';
    if (!(await requireAuth(root))) return;
    if (!state.isSuper) {
      root.innerHTML = '<div class="card"><h3>Доступ закрыт</h3>' +
        '<p>Раздел доступен только владельцу платформы. Права проверяются строго на сервере: ' +
        '<span class="mono">profiles.is_superadmin = true</span>.</p>' +
        '<p class="small muted mt-8">Мобильное приложение больше не содержит экранов суперадминки — всё управление здесь, в вебе.</p></div>';
      return;
    }
    if (!isAdminVerified()) {
      root.innerHTML = '<div class="card"><h3>Доступ суперадминистра не подтверждён</h3>' +
        '<p class="small muted">Админка откроется после подтверждения по QR-коду с телефона владельца ' +
        'или по паролю учётной записи. Окно подтверждения — 30 минут.</p>' +
        '<button class="btn btn-navy mt-16" id="admin-verify-start" type="button">Подтвердить доступ</button></div>';
      var startBtn = $("#admin-verify-start");
      if (startBtn) startBtn.addEventListener("click", openAdminVerifyModal);
      openAdminVerifyModal();
      return;
    }
    await renderAdminDashboard(root);
  }

  /// V192.6: модальное окно «Подтверждение доступа суперадминистратора».
  function closeAdminVerifyTimers() {
    if (state.adminVerify.timer) {
      clearInterval(state.adminVerify.timer);
      state.adminVerify.timer = null;
    }
  }

  function openAdminVerifyModal() {
    closeAdminVerifyTimers();
    openModal("Подтверждение доступа суперадминистратора",
      '<p class="small muted">Основной способ — отсканировать QR-код камерой телефона, ' +
      "на котором выполнен вход под владельцем платформы. Резервный способ — пароль учётной записи " +
      "(если телефон недоступен). Подтверждение действует 30 минут.</p>" +
      '<div class="card mt-8"><h3>1. Повторный QR-код</h3>' +
      '<div class="mt-8"><div class="qr-canvas" id="admin-qr"></div></div>' +
      '<div class="small muted mt-8" id="admin-qr-status">Готовим одноразовый код…</div>' +
      '<button class="btn btn-outline btn-sm mt-8" id="admin-qr-refresh" type="button">Обновить QR-код</button></div>' +
      '<div class="card mt-16"><h3>2. Резервный пароль</h3>' +
      '<label class="field mt-8"><span>Пароль учётной записи ' + esc(state.userEmail || "владельца") + "</span>" +
      '<input type="password" id="admin-password" autocomplete="current-password" /></label>' +
      '<div class="flex mt-8"><button class="btn btn-navy" id="admin-password-login" type="button">Войти по паролю</button>' +
      '<span class="small muted">Вход по e-mail и паролю · neyroplan@mail.ru</span></div></div>');
    var refreshBtn = $("#admin-qr-refresh");
    if (refreshBtn) refreshBtn.addEventListener("click", startAdminQr);
    var passBtn = $("#admin-password-login");
    if (passBtn) passBtn.addEventListener("click", adminPasswordVerify);
    startAdminQr();
  }

  /// Одноразовый челлендж purpose = 'admin_verify' (2 минуты, без выдачи сессии).
  async function startAdminQr() {
    closeAdminVerifyTimers();
    var statusNode = $("#admin-qr-status");
    var qrNode = $("#admin-qr");
    if (qrNode) qrNode.innerHTML = "";
    if (statusNode) statusNode.textContent = "Создаём одноразовый код…";
    var created = await invokeQr({
      action: "create",
      purpose: "admin_verify",
      device_label: String((window.navigator && window.navigator.userAgent) || "").slice(0, 90) || "Веб-браузер",
    });
    if (!created.ok || !created.token) {
      if (statusNode) {
        statusNode.innerHTML = '<span class="pill pill-bad">' +
          esc(created.error === "not_superadmin" ? "Аккаунт не является владельцем платформы" : (created.error || "Не удалось создать код")) +
          "</span>";
      }
      return;
    }
    state.adminVerify.token = String(created.token);
    state.adminVerify.expiresAt = Date.parse(String(created.expires_at || "")) || (Date.now() + 120000);
    if (!$("#admin-qr")) return; // окно уже закрыли — опрос не нужен
    try {
      if (qrNode && window.QRCode) {
        new window.QRCode(qrNode, {
          text: String(created.deep_link || created.token),
          width: 190,
          height: 190,
          correctLevel: window.QRCode.CorrectLevel.M,
        });
      } else if (qrNode) {
        qrNode.textContent = String(created.deep_link || created.token);
      }
    } catch (e) {
      if (qrNode) qrNode.textContent = String(created.deep_link || created.token);
    }
    renderAdminQrCountdown();
    state.adminVerify.timer = setInterval(async function () {
      if (Date.now() > state.adminVerify.expiresAt) {
        closeAdminVerifyTimers();
        var expiredNode = $("#admin-qr-status");
        if (expiredNode) expiredNode.innerHTML = '<span class="pill pill-warn">Код истёк — обновите QR-код</span>';
        return;
      }
      renderAdminQrCountdown();
      var status = await invokeQr({ action: "status", token: state.adminVerify.token });
      if (status && status.ok && (status.status === "approved" || status.admin_verified)) {
        closeAdminVerifyTimers();
        await completeAdminVerify("qr");
      } else if (status && status.ok && status.status === "expired") {
        closeAdminVerifyTimers();
        var staleNode = $("#admin-qr-status");
        if (staleNode) staleNode.innerHTML = '<span class="pill pill-warn">Код истёк — обновите QR-код</span>';
      }
    }, 2000);
  }

  function renderAdminQrCountdown() {
    var node = $("#admin-qr-status");
    if (!node) return;
    var left = Math.max(0, Math.round((state.adminVerify.expiresAt - Date.now()) / 1000));
    node.innerHTML = '<span class="pill pill-info">Отсканируйте код в приложении · осталось ' + left + " с</span>";
  }

  async function adminPasswordVerify() {
    var input = $("#admin-password");
    var password = input ? String(input.value || "") : "";
    if (!password) { toast("Введите пароль учётной записи"); return; }
    var btn = $("#admin-password-login");
    if (btn) { btn.disabled = true; btn.textContent = "Проверяем…"; }
    var res = await sb.auth.signInWithPassword({ email: state.userEmail, password: password });
    if (btn) { btn.disabled = false; btn.textContent = "Войти по паролю"; }
    if (res.error) {
      toast("Пароль не принят: " + res.error.message, 6000);
      return;
    }
    await loadProfile();
    renderSessionBadge();
    if (!state.isSuper) {
      toast("У аккаунта нет прав владельца платформы", 6000);
      return;
    }
    await completeAdminVerify("password");
  }

  async function completeAdminVerify(method) {
    markAdminVerified();
    closeAdminVerifyTimers();
    closeModal();
    toast("Доступ суперадминистра подтверждён на 30 минут (" +
      (method === "qr" ? "QR-код" : "пароль") + ")", 5000);
    if (location.hash !== "#/admin") location.hash = "#/admin";
    else renderRoute();
  }

  /// V192.7: живой статус воркера и провайдеров (кнопка «Обновить статус»).





  // ═══════════════ V192.4 (Этап 3.1): «Финансы» — АРМ бухгалтера ═══════════════
  var FIN_TYPES = ["приход", "расход", "аванс", "закрытие"];

  function financeFilters() {
    // V193.10: по умолчанию фильтры открыты и привязаны к активному объекту.
    return state.finFilters || (state.finFilters = {
      projectId: num(state.activeProjectId) || 0,
      from: "", to: "", type: "", counterparty: "", status: "",
    });
  }

  async function renderFinance(root) {
    root.innerHTML = '<div class="muted">Загрузка финансов…</div>';
    if (!(await requireAuth(root))) return;
    try {
      if (!(state.projects || []).length) await loadProjectsList();
      var res = await sb.from("finance_transactions").select("*")
        .eq("organization_id", state.orgId)
        .order("date", { ascending: false }).limit(1000);
      if (res.error) {
        root.innerHTML = '<div class="warn-box">Не удалось прочитать финансы: ' +
          esc(res.error.message) + "</div>";
        return;
      }
    state.finRows = res.data || [];
    var projects = await sb.from("projects").select("id, name").order("name").limit(200);
    var projectRows = projects.data || [];
    // V193.0: роль «Прораб»/«Сотрудник» видит финансы только по своим объектам.
    if (roleIsRestricted()) {
      var assigned = await assignedProjectIds();
      if (assigned.length) {
        projectRows = projectRows.filter(function (row) {
          return assigned.indexOf(num(row.id)) >= 0;
        });
      }
    }
    state.finProjects = projectRows;
    var f = financeFilters();
    var projectOptions = '<option value="0">Все объекты</option>' +
      state.finProjects.map(function (row) {
        return '<option value="' + esc(row.id) + '"' +
          (num(row.id) === num(f.projectId) ? " selected" : "") + ">" +
          esc(row.name || ("Объект " + row.id)) + "</option>";
      }).join("");
    var typeOptions = '<option value="">Все типы</option>' + FIN_TYPES.map(function (type) {
      return '<option value="' + esc(type) + '"' +
        (f.type === type ? " selected" : "") + ">" + esc(type) + "</option>";
    }).join("");
    // V194.2 (ТЗ §3.2): материалы рабочей сметы объекта для блока «Учёт по объекту».
    var wsProjectId = num(f.projectId) || num(state.activeProjectId) || 0;
    var wsMaterialsRes = wsProjectId
      ? await sb.from("work_statement_items").select("id, name, unit")
        .eq("organization_id", state.orgId).eq("project_id", wsProjectId)
        .eq("item_type", "material").order("sort_order").limit(500)
      : { data: [] };
    var materialsOptions = ((wsMaterialsRes && wsMaterialsRes.data) || []).map(function (row) {
      return '<option value="' + esc(row.id) + '">' + esc(row.name || "") +
        " (" + esc(row.unit || "") + ")</option>";
    }).join("");
    root.innerHTML =
      '<div class="flex-between"><div><h2 class="section-title" style="margin:0;">Финансы</h2>' +
      '<p class="section-sub" style="margin:4px 0 0;">АРМ бухгалтера: операции по объектам, счета и оплаты.</p></div>' +
      '<button class="btn btn-outline" id="fin-csv" type="button">Выгрузить в Excel (CSV)</button></div>' +
      '<div id="obj-switcher-slot" class="mt-16"></div>' +
      '<div class="card mt-16"><div class="form-row">' +
      '<label class="field"><span>Объект</span><select id="fin-project">' + projectOptions + "</select></label>" +
      '<label class="field"><span>С даты</span><input type="date" id="fin-from" value="' + esc(f.from) + '" /></label>' +
      '<label class="field"><span>По дату</span><input type="date" id="fin-to" value="' + esc(f.to) + '" /></label>' +
      '<label class="field"><span>Тип операции</span><select id="fin-type">' + typeOptions + "</select></label>" +
      '<label class="field"><span>Контрагент</span><input type="text" id="fin-counterparty" value="' +
      esc(f.counterparty) + '" placeholder="ООО «Бетон»" /></label>' +
      '<label class="field"><span>Статус оплаты</span><select id="fin-status">' +
      '<option value="">Все</option>' +
      '<option value="paid"' + (f.status === "paid" ? " selected" : "") + ">Оплачено</option>" +
      '<option value="pending"' + (f.status === "pending" ? " selected" : "") + ">Не оплачено</option>" +
      "</select></label></div></div>" +
      '<div class="grid grid-4 mt-16" id="fin-kpi"></div>' +
      '<div class="card mt-16"><h3>Новая операция</h3><div class="form-row mt-8">' +
      '<label class="field"><span>Дата</span><input type="date" id="fin-new-date" /></label>' +
      '<label class="field"><span>Объект</span><select id="fin-new-project">' +
      '<option value="0">Без объекта</option>' +
      state.finProjects.map(function (row) {
        return '<option value="' + esc(row.id) + '">' + esc(row.name || row.id) + "</option>";
      }).join("") + "</select></label>" +
      '<label class="field"><span>Тип</span><select id="fin-new-type">' +
      FIN_TYPES.map(function (type) { return "<option>" + esc(type) + "</option>"; }).join("") +
      "</select></label>" +
      '<label class="field"><span>Сумма, ₽</span><input type="number" step="0.01" id="fin-new-amount" value="0" /></label>' +
      '<label class="field"><span>Контрагент</span><input type="text" id="fin-new-counterparty" /></label>' +
      '<label class="field"><span>Статус</span><select id="fin-new-status">' +
      '<option value="paid">Оплачено</option><option value="pending">Не оплачено</option></select></label>' +
      '<label class="field"><span>Счёт №</span><input type="text" id="fin-new-doc" /></label>' +
      "</div>" +
      '<label class="field"><span>Комментарий</span><input type="text" id="fin-new-comment" /></label>' +
      // V194.2 (ТЗ §3.2): «Учёт по объекту» — материал сметы или «Сверх сметы».
      '<div class="grid grid-3 mt-8">' +
      '<label class="field"><span>Материал из рабочей сметы</span><select id="fin-new-work-item">' +
      '<option value="">Без привязки</option>' + materialsOptions + "</select></label>" +
      '<label class="field"><span>Количество материала</span>' +
      '<input type="number" step="0.001" id="fin-new-material-qty" /></label>' +
      '<label class="field"><span>Сверх сметы</span><select id="fin-new-off-budget">' +
      '<option value="">—</option><option value="consumables">Расходники / Малоценка</option>' +
      '<option value="extra_works">Допработы</option></select></label>' +
      "</div>" +
      '<button class="btn btn-navy" id="fin-add" type="button">Провести операцию</button></div>' +
      '<div class="card mt-16"><h3>Операции</h3><div id="fin-table" class="mt-8"></div></div>';

    mountObjectSwitcher();
    ["fin-project", "fin-from", "fin-to", "fin-type", "fin-status"].forEach(function (id) {
      var node = $("#" + id);
      if (!node) return;
      node.addEventListener("change", function () {
        var f2 = financeFilters();
        f2.projectId = num($("#fin-project").value);
        f2.from = $("#fin-from").value;
        f2.to = $("#fin-to").value;
        f2.type = $("#fin-type").value;
        f2.status = $("#fin-status").value;
        renderFinanceTable();
      });
    });
    $("#fin-counterparty").addEventListener("input", function () {
      financeFilters().counterparty = $("#fin-counterparty").value.trim().toLowerCase();
      renderFinanceTable();
    });
    $("#fin-add").addEventListener("click", addFinanceOperation);
    $("#fin-csv").addEventListener("click", function () { exportFinanceCsv(); });
    renderFinanceTable();
    } catch (err) {
      // V194.5.5-web (ТЗ §3): вместо вечного спиннера — понятная причина.
      var reason = err && err.message ? err.message : String(err);
      root.innerHTML = '<div class="card"><h3>Финансы не загрузились</h3>' +
        '<div class="warn-box mt-8">' + esc(reason) + "</div>" +
        '<p class="small muted mt-8">Проверьте права на модуль «Финансы» (матрица прав ' +
        "сотрудника). Если ошибка про RLS — попросите руководителя выдать доступ " +
        "can_view_finance_all или can_view_subaccount.</p>" +
        '<div class="flex mt-16"><a class="btn btn-outline" href="#/cabinet">← В Кабинет</a>' +
        '<button class="btn btn-navy" id="fin-retry" type="button">Повторить</button></div></div>';
      var retry = $("#fin-retry");
      if (retry) retry.addEventListener("click", function () { renderFinance(root); });
    } finally {
      // Индикатор загрузки снимается в любом случае (ТЗ §3).
      root.classList.remove("is-loading");
    }
  }

  function filteredFinanceRows() {
    var f = financeFilters();
    return (state.finRows || []).filter(function (row) {
      if (num(f.projectId) && num(row.project_id) !== num(f.projectId)) return false;
      var date = String(row.date || "");
      if (f.from && date < f.from) return false;
      if (f.to && date > f.to) return false;
      if (f.type && String(row.type || "") !== f.type) return false;
      if (f.status && String(row.payment_status || "paid") !== f.status) return false;
      if (f.counterparty) {
        var haystack = (String(row.counterparty || "") + " " +
          String(row.target_user_name || "") + " " + String(row.comment || "")).toLowerCase();
        if (haystack.indexOf(f.counterparty) < 0) return false;
      }
      return true;
    });
  }

  function renderFinanceTable() {
    var rows = filteredFinanceRows();
    var income = 0, expense = 0, pending = 0;
    rows.forEach(function (row) {
      var amount = num(row.amount);
      var type = String(row.type || "");
      if (type === "приход" || type === "аванс") income += amount; else expense += amount;
      if (String(row.payment_status || "paid") !== "paid") pending += amount;
    });
    var kpiBox = $("#fin-kpi");
    if (kpiBox) {
      kpiBox.innerHTML =
        kpi("Приход", money(income), "поступления и авансы") +
        kpi("Расход", money(expense), "оплаты и закрытия") +
        kpi("Остаток", money(income - expense), "сальдо по фильтру") +
        kpi("Неоплаченные счета", money(pending), "ожидают оплаты");
    }
    var box = $("#fin-table");
    if (!box) return;
    if (!rows.length) {
      box.innerHTML = '<div class="empty-state"><p class="small muted">' +
        "Операций по фильтру нет. Добавьте первую операцию — она сразу попадёт в свод.</p>" +
        '<button class="btn btn-navy btn-sm mt-8" id="fin-empty-add" type="button">' +
        "+ Добавить операцию</button></div>";
      var emptyAdd = $("#fin-empty-add");
      if (emptyAdd) emptyAdd.addEventListener("click", function () {
        var form = $("#fin-new-amount");
        if (form && form.scrollIntoView) form.scrollIntoView({ behavior: "smooth", block: "center" });
        if (form) form.focus();
      });
      return;
    }
    box.innerHTML = '<div class="table-wrap" style="max-height:52vh;overflow:auto;">' +
      '<table class="data"><thead><tr><th>Дата</th><th>Тип</th><th>Объект</th>' +
      '<th>Контрагент</th><th class="num">Сумма, ₽</th><th>Статус</th><th>Документ</th>' +
      "<th>Комментарий</th></tr></thead><tbody>" + rows.map(function (row) {
        var status = String(row.payment_status || "paid");
        var projectName = (state.finProjects || []).filter(function (p) {
          return num(p.id) === num(row.project_id);
        }).map(function (p) { return p.name; })[0] || row.object_name || "—";
        return "<tr><td>" + esc(row.date || "") + "</td><td>" + esc(row.type || "") + "</td>" +
          "<td>" + esc(projectName) + "</td>" +
          "<td>" + esc(row.counterparty || row.target_user_name || "") + "</td>" +
          '<td class="num">' + money(row.amount) + "</td><td>" +
          (status === "paid" ? pill("Оплачено", "ok") : pill("Ожидает", "warn")) + "</td>" +
          "<td>" + esc(row.document_no || "") + "</td>" +
          "<td>" + esc(row.comment || "") + "</td></tr>";
      }).join("") + "</tbody></table></div>";
  }

  async function addFinanceOperation() {
    var amount = num($("#fin-new-amount").value);
    if (amount <= 0) { toast("Укажите сумму операции"); return; }
    var workItemId = String($("#fin-new-work-item").value || "").trim();
    var offBudget = String($("#fin-new-off-budget").value || "").trim();
    var materialQty = num($("#fin-new-material-qty").value);
    var res = await sb.from("finance_transactions").insert({
      organization_id: state.orgId,
      project_id: num($("#fin-new-project").value) || null,
      date: $("#fin-new-date").value || new Date().toISOString().slice(0, 10),
      amount: amount,
      type: $("#fin-new-type").value,
      counterparty: $("#fin-new-counterparty").value.trim(),
      payment_status: $("#fin-new-status").value,
      document_no: $("#fin-new-doc").value.trim(),
      comment: $("#fin-new-comment").value.trim(),
      // V194.2 (ТЗ §3.2): привязка к смете / «Сверх сметы».
      work_item_id: workItemId || null,
      material_qty: workItemId && materialQty > 0 ? materialQty : null,
      off_budget_type: offBudget || null,
    });
    if (res.error) { toast("Операция не проведена: " + res.error.message, 6000); return; }
    toast("Операция проведена");
    renderRoute();
  }

  function exportFinanceCsv() {
    var rows = filteredFinanceRows();
    if (!rows.length) { toast("Нет операций для выгрузки"); return; }
    var head = ["Дата", "Тип", "Объект", "Контрагент", "Сумма", "Статус", "Документ", "Комментарий"];
    var lines = [head.join(";")];
    rows.forEach(function (row) {
      var cells = [
        String(row.date || ""), String(row.type || ""), String(row.object_name || ""),
        String(row.counterparty || row.target_user_name || ""),
        String(round2(num(row.amount))).replace(".", ","),
        String(row.payment_status || "paid") === "paid" ? "Оплачено" : "Ожидает",
        String(row.document_no || ""), String(row.comment || ""),
      ].map(function (cell) { return '"' + String(cell).split('"').join('""') + '"'; });
      lines.push(cells.join(";"));
    });
    // BOM + «;» — корректно открывается в русском Excel на Windows.
    var blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    var link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "neuroplan_finance_" + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(link.href);
    toast("CSV выгружен: " + rows.length + " операций");
  }

  // ═════════════════════ V192.4 (Этап 3.2): «Команда» ═════════════════════
  // V193.2: инвайт всегда создаёт «Гостя»; роль директор выдаёт вручную.
  var TEAM_ROLES = [
    { code: "GUEST", title: "Гость" },
    { code: "FOREMAN", title: "Сотрудник / Прораб" },
    { code: "ESTIMATOR", title: "Сметчик" },
    { code: "SUPPLY", title: "Снабженец" },
    { code: "ACCOUNTANT", title: "Бухгалтер" },
    { code: "BRIGADIER", title: "Бригадир" },
  ];

async function renderTeam(root) {
    root.innerHTML = '<div class="muted">Загрузка команды…</div>';
    if (!(await requireAuth(root))) return;
    // V192.9: строгая изоляция — только сотрудники СВОЕЙ организации.
    if (!state.orgId) {
      // V194.5.5-C2 (ТЗ §3): исключённый сотрудник не падает, а видит Демо-режим.
      if (orgMissing()) {
        renderNoOrgMode(root, { title: "Команда доступна только организации" });
      } else {
        root.innerHTML = '<div class="warn-box">Организация не определена: войдите в аккаунт компании.</div>';
      }
      return;
    }
    var res = await sb.from("project_users")
      .select("*")
      .eq("organization_id", state.orgId)
      .order("name", { ascending: true }).limit(500);
    var users = res.data || [];
    var accessRes = await sb.from("profiles")
      // V194.5.5-B2: в profiles есть last_seen_at (last_login_at — нет колонки).
      .select("id, full_name, email, role, account_type, last_seen_at, is_superadmin")
      .eq("organization_id", state.orgId)
      .limit(500);
    var access = accessRes.data || [];
    var orgInvRes = await sb.from("org_invites")
      .select("id, code, role, expires_at, used_by, used_at, is_reusable, created_at")
      .eq("org_id", state.orgId)
      .order("created_at", { ascending: false }).limit(50);
    var orgInvites = orgInvRes.data || [];
    // V194.5.6-C (ТЗ §3): самовосстановление строки руководителя в employees —
    // организация, созданная до релиза, получает директора без перерегистрации.
    await ensureTeamRecord();
    var empRes = await sb.from("employees")
      .select("id, auth_id, full_name, position, email, phone, role, status, " +
        "access_enabled, created_at, updated_at")
      .eq("organization_id", state.orgId)
      .limit(500);
    var employees = empRes.error ? [] : (empRes.data || []);
    // V194.6.5: ФИО руководителя организации — подставляется владельцу, если в
    // employees/profiles записан префикс e-mail (rom61rus вместо фамилии).
    var orgDirRes = await sb.from("organizations")
      .select("director_name").eq("id", state.orgId).maybeSingle();
    var orgDirector = String((orgDirRes.data && orgDirRes.data.director_name) || "").trim();
    // V193.10: одноразовые использованные коды «сгорают» и в активных не показываются.
    var activeInvites = orgInvites.filter(function (row) {
      return !row.used_by || row.is_reusable === true;
    });
    var usedInvites = orgInvites.filter(function (row) {
      return row.used_by && row.is_reusable !== true;
    });
    var ownerEmail = String(state.userEmail || "").toLowerCase();
    var ownerUserId = String(state.userId || "");
    // V194.5.6-C (ТЗ §3): единый список людей = матрица прав (project_users)
    // + реестр сотрудников (employees) + аккаунты (profiles). Директор новой
    // организации учитывается в верхних карточках минимум как 1 / 1.
    var members = mergeTeamMembers(users, employees, access, ownerUserId, ownerEmail, orgDirector);
    var active = members.filter(function (m) { return m.access === true; }).length;

    root.innerHTML =
      '<div class="flex-between"><div><h2 class="section-title" style="margin:0;">Команда</h2>' +
      '<p class="section-sub" style="margin:4px 0 0;">Сотрудники организации «' + esc(state.orgName || "—") +
      "»: роль, должность, матрица прав и коды приглашений.</p></div>" +
      '<div class="flex">' + (state.isSuper ? pill("Владелец платформы", "ok") : "") + "</div></div>" +
      '<div class="grid grid-4 mt-16">' +
      kpi("Сотрудников", String(members.length), "в организации") +
      kpi("Активный доступ", String(active), "могут входить") +
      kpi("Аккаунтов", String(access.length), "profiles с доступом") +
      kpi("Активных кодов", String(activeInvites.length), "приглашения") +
      "</div>" +
      '<div class="card mt-16"><h3>Пригласить сотрудника в организацию</h3>' +
      '<p class="small muted">Сотрудник при регистрации выбирает «Сотрудник компании» и вводит код — ' +
      "организация и роль подставляются автоматически, ИНН не нужен.</p>" +
      '<div class="form-row mt-8">' +
      '<label class="field"><span>Стартовая роль</span>' +
      '<input type="text" value="Гость — права выдаёт руководитель" disabled /></label>' +
      '<label class="field"><span>Действует до</span>' +
      '<input type="date" id="org-invite-expires" /></label>' +
      '<label class="field" style="max-width:220px;"><span>Многоразовый код</span>' +
      '<input type="checkbox" id="org-invite-reusable" style="width:20px;height:20px;" /></label></div>' +
      '<div class="flex mt-8"><button class="btn btn-navy" id="org-invite-create" type="button">' +
      'Сгенерировать код</button><span class="small" id="org-invite-result"></span></div>' +
      '<div class="table-wrap mt-8" style="max-height:28vh;overflow:auto;"><table class="data">' +
      "<thead><tr><th>Код</th><th>Тип</th><th>Действует до</th><th>Статус</th><th></th></tr></thead><tbody>" +
      (activeInvites.length ? activeInvites.map(function (row) {
        return "<tr><td><strong>" + esc(row.code) + "</strong></td>" +
          "<td>" + (row.is_reusable ? pill("Многоразовый", "info") : pill("Одноразовый", "warn")) + "</td>" +
          '<td class="small">' + esc(fmtDate(row.expires_at)) + "</td>" +
          "<td>" + pill("Активен", "ok") + "</td>" +
          '<td><button class="btn btn-outline btn-sm" data-org-invite-copy="' + esc(row.code) +
          '" type="button">Скопировать ссылку</button></td></tr>';
      }).join("") : '<tr><td colspan="5" class="muted">Активных кодов нет.</td></tr>') +
      "</tbody></table></div>" +
      (usedInvites.length
        ? '<details class="mt-8"><summary class="small muted">Использованные коды (' +
          usedInvites.length + ")</summary>" +
          '<div class="table-wrap mt-8" style="max-height:22vh;overflow:auto;"><table class="data"><tbody>' +
          usedInvites.map(function (row) {
            return "<tr><td>" + esc(row.code) + '</td><td class="small muted">' +
              esc(fmtDate(row.used_at)) + "</td></tr>";
          }).join("") + "</tbody></table></div></details>"
        : "") +
      "</div>";


    root.innerHTML +=
      '<div class="card mt-16"><h3>Сотрудники: должности и права</h3>' +
      '<p class="small muted">Матрица прав едина для сайта и приложения: выключенный модуль ' +
      "скрывается и в меню, и на телефоне.</p>" +
      '<div class="table-wrap mt-8" style="max-height:56vh;overflow:auto;"><table class="data"><thead><tr>' +
      "<th>Сотрудник</th><th>Контакты</th><th>Должность</th><th>Компания</th>" +
      "<th>Вход и активность</th><th>Действия</th>" +
      "</tr></thead><tbody>" +
      (members.length ? members.map(teamMemberRowHtml).join("")
        : '<tr><td colspan="6" class="muted">Сотрудников пока нет.</td></tr>') +
      "</tbody></table></div></div>";

    var orgInviteBtn = $("#org-invite-create");
    if (orgInviteBtn) orgInviteBtn.addEventListener("click", createOrgInvite);
    $all("[data-org-invite-copy]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        copyOrgInvite(btn.getAttribute("data-org-invite-copy"));
      });
    });
    $all("[data-team-role]").forEach(function (select) {
      if (select.getAttribute("data-owner") === "1") { select.disabled = true; return; }
      select.addEventListener("change", function () {
        saveTeamRole(select.getAttribute("data-team-role"), select.value);
      });
    });
    $all("[data-team-title]").forEach(function (input) {
      // V194.5.6-E (ТЗ §5): поле «Должность» сохраняется кнопкой «Сохранить»,
      // по Enter и по blur — в оба реестра (custom_title + employees.position).
      var save = function () {
        saveTeamTitle(
          input.getAttribute("data-team-title") || "",
          input.value,
          input.getAttribute("data-team-employee") || "",
          input.getAttribute("data-team-auth") || "",
        );
      };
      input.addEventListener("change", save);
      input.addEventListener("keydown", function (event) {
        if (event.key === "Enter") {
          event.preventDefault();
          save();
          input.blur();
        }
      });
    });
    // V194.5.6-E (ТЗ §5): явная кнопка «Сохранить» рядом с должностью.
    $all("[data-team-save]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var wrapper = btn.parentElement;
        var input = wrapper ? wrapper.querySelector("[data-team-title]") : null;
        saveTeamTitle(
          btn.getAttribute("data-team-save") || "",
          input ? input.value : "",
          btn.getAttribute("data-team-save-employee") || "",
          btn.getAttribute("data-team-save-auth") || "",
        );
      });
    });
    $all("[data-team-perms]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        openMemberRights(btn.getAttribute("data-team-perms"));
      });
    });
    // V194.5.5-C2 (ТЗ §3): исключение сотрудника — только владелец/директор.
    $all("[data-team-remove]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        openRemoveMemberModal({
          rowId: btn.getAttribute("data-team-remove"),
          authId: btn.getAttribute("data-team-remove-auth") || "",
          name: btn.getAttribute("data-team-remove-name") || "Сотрудник",
        });
      });
    });
  }

  /// Модалка подтверждения исключения сотрудника из организации.
  function openRemoveMemberModal(member) {
    if (!canManageOrg()) {
      toast("Исключить сотрудника может только владелец или директор организации");
      return;
    }
    if (member.authId && String(member.authId) === String(state.userId)) {
      toast("Нельзя исключить собственную учётную запись");
      return;
    }
    openModal("Исключение из организации",
      '<p class="small">Сотрудник «' + esc(member.name || "Сотрудник") + '» потеряет доступ к объектам, ' +
      "сметам, финансам и чатам организации. Аккаунт сохранится и перейдёт в Демо-режим " +
      "«Без организации» — вернуться можно только по новому коду приглашения.</p>" +
      '<div class="small" id="rm-member-error" style="color:#B91C1C;min-height:18px;"></div>' +
      '<div class="mt-16 flex"><button class="btn btn-danger" id="rm-member-submit" type="button">' +
      "Исключить из организации</button>" +
      '<button class="btn btn-outline" id="rm-member-cancel" type="button">Отмена</button></div>');
    var cancel = $("#rm-member-cancel");
    if (cancel) cancel.addEventListener("click", closeModal);
    var submit = $("#rm-member-submit");
    if (submit) submit.addEventListener("click", function () { removeOrganizationMember(member); });
  }

  /// RPC remove_organization_member: профиль → organization_id NULL, role GUEST.
  async function removeOrganizationMember(member) {
    var btn = $("#rm-member-submit");
    var errorNode = $("#rm-member-error");
    if (btn) { btn.disabled = true; btn.textContent = "Исключаем…"; }
    if (errorNode) errorNode.textContent = "";
    try {
      if (member.authId) {
        var res = await sb.rpc("remove_organization_member", { target_user_id: member.authId });
        if (res.error) throw res.error;
        var payload = res.data || {};
        if (payload && payload.success === false) {
          throw new Error(payload.message || "RPC отклонил операцию");
        }
      } else {
        // Приглашённый без входа: удаляем только строку команды организации.
        var del = await sb.from("project_users").delete()
          .eq("id", num(member.rowId))
          .eq("organization_id", state.orgId);
        if (del.error) throw del.error;
      }
      closeModal();
      toast("Сотрудник исключён из организации");
      renderRoute();
    } catch (e) {
      var text = String((e && e.message) || e);
      var hint = text;
      if (text.indexOf("Недостаточно прав") >= 0) hint = text;
      else if ((e && e.code === "42501") || text.indexOf("permission") >= 0 ||
        text.indexOf("row-level security") >= 0) {
        hint = "недостаточно прав: исключает владелец или директор организации";
      } else if ((e && e.code === "PGRST202") || text.indexOf("Could not find the function") >= 0) {
        hint = "на сервере не применена миграция V194.5.5-C2 (RPC remove_organization_member)";
      }
      var message = "Сотрудник не исключён: " + hint;
      if (errorNode) errorNode.textContent = message;
      else toast(message, 8000);
      if (btn) { btn.disabled = false; btn.textContent = "Исключить из организации"; }
    }
  }




  /// V194.5.6-C (ТЗ §3): самовосстановление строки руководителя в employees.
  /// Один вызов на организацию за сессию: экран «Команда» не показывает 0 / 0
  /// у компании, созданной до релиза V194.5.6-C.
  async function ensureTeamRecord() {
    if (!state.orgId || !state.userId) return false;
    // V194.7.1: во время сохранения регистрации организация ещё пишется
    // (complete_registration) — параллельный ремонт «Команды» создал бы людей
    // в пустой организации-черновике. Ждём завершения регистрации.
    if (registrationInFlight) return false;
    var meta = state.userMeta || {};
    if (meta.pending_registration === true && meta.registration_completed !== true) {
      return false;
    }
    var flag = "np_team_ensured_" + state.orgId;
    try {
      if (sessionStorage.getItem(flag) === "1") return false;
      sessionStorage.setItem(flag, "1");
    } catch (e) { /* приватный режим браузера — просто пробуем */ }
    try {
      var session = (await sb.auth.getSession()).data.session;
      if (!session) return false;
      var base = String(CFG.supabaseUrl || "").replace(/\/$/, "");
      var slug = String(CFG.registrationFunction || "registration-gateway");
      if (!base) return false;
      var resp = await fetch(base + "/functions/v1/" + slug, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: CFG.supabaseAnonKey,
          Authorization: "Bearer " + session.access_token,
        },
        body: JSON.stringify({ action: "ensure_my_employee" }),
      });
      return resp.ok;
    } catch (e) {
      return false;
    }
  }

  /// V194.5.6-C: ФИО-фолбэк — профиль → часть e-mail до @ → «Руководитель».
  function teamDisplayName(name, email, fallback) {
    var text = String(name || "").trim();
    if (text) return text;
    var mail = String(email || "").trim();
    if (mail) {
      var local = mail.indexOf("@") >= 0 ? mail.split("@")[0] : mail;
      if (local) return local;
    }
    return fallback || "Руководитель";
  }
  /// V194.6.5: префикс e-mail до «@» — технический логин, а не ФИО.
  function emailLocalPart(email) {
    var mail = String(email || "").trim().toLowerCase();
    if (!mail) return "";
    return (mail.indexOf("@") >= 0 ? mail.split("@")[0] : mail).trim();
  }
  /// V194.6.5: имя в реестре совпадает с логином (rom61rus) — нужен фолбэк на ФИО.
  function isEmailPrefixName(name, email) {
    var text = String(name || "").trim().toLowerCase();
    var local = emailLocalPart(email);
    return !!text && !!local && text === local;
  }
  /// V194.6.5: не затираем реальное ФИО логином из e-mail при слиянии источников.
  function mergeDisplayName(current, next, email) {
    var nextText = String(next || "").trim();
    var currentText = String(current || "").trim();
    if (!nextText) return currentText;
    if (isEmailPrefixName(nextText, email) && currentText &&
        !isEmailPrefixName(currentText, email)) {
      return currentText;
    }
    return nextText;
  }
  /// V194.5.6-C: слияние project_users + employees + profiles по auth_id/e-mail.
  /// Один человек = одна строка таблицы; доступ и должность берутся из
  /// приоритетного источника (матрица прав → реестр сотрудников → профиль).
  function mergeTeamMembers(users, employees, access, ownerUserId, ownerEmail, orgDirector) {
    var list = [];
    var index = {};
    function keyFor(authId, email) {
      var auth = String(authId || "").trim().toLowerCase();
      if (auth) return "id:" + auth;
      var mail = String(email || "").trim().toLowerCase();
      return mail ? "mail:" + mail : "";
    }
    function ensure(row, source) {
      var key = keyFor(row.auth_id, row.email);
      if (!key) key = source + ":" + (row.id || list.length + 1);
      var member = index[key];
      if (!member) {
        member = {
          key: key, authId: String(row.auth_id || ""), projectUserId: null,
          employeeId: null, profileId: null, name: "", email: "", phone: "",
          roleCode: "", position: "", access: false, lastSeen: "",
          isSuper: false, source: source,
        };
        index[key] = member;
        list.push(member);
      }
      return member;
    }
    (users || []).forEach(function (row) {
      var member = ensure(row, "matrix");
      member.projectUserId = row.id;
      member.name = mergeDisplayName(member.name, row.name || row.full_name,
        row.email || member.email);
      member.email = String(row.email || member.email || "");
      member.phone = String(row.phone || member.phone || "");
      member.roleCode = normalizeRoleCode(row.role) || member.roleCode;
      member.position = String(row.custom_title || row.title || member.position || "");
      var status = String(row.status || "").toLowerCase();
      member.access = member.access || status.indexOf("актив") >= 0 ||
        (!status && !!row.auth_id);
      member.lastSeen = row.last_seen_at || member.lastSeen;
    });
    (employees || []).forEach(function (row) {
      var member = ensure(row, "employee");
      member.employeeId = row.id;
      member.name = mergeDisplayName(member.name, row.full_name, row.email || member.email);
      member.email = String(row.email || member.email || "");
      member.phone = String(row.phone || member.phone || "");
      member.roleCode = normalizeRoleCode(row.role) || member.roleCode;
      // V194.5.6-E (ТЗ §5): своя должность из матрицы прав (custom_title)
      // ПРИОРИТЕТНЕЕ реестра сотрудников — значение не откатывается после F5.
      member.position = String(member.position || row.position || "");
      var active = row.access_enabled !== false &&
        String(row.status || "active").toLowerCase().indexOf("block") < 0;
      member.access = member.access || active;
      member.lastSeen = row.updated_at || row.created_at || member.lastSeen;
    });
    (access || []).forEach(function (row) {
      var profileRow = Object.assign({}, row, { auth_id: row.id });
      var member = ensure(profileRow, "profile");
      member.profileId = row.id;
      member.name = mergeDisplayName(member.name, row.full_name, row.email || member.email);
      member.email = String(row.email || member.email || "");
      member.roleCode = normalizeRoleCode(row.role) || member.roleCode;
      member.access = true;
      member.lastSeen = row.last_seen_at || member.lastSeen;
      member.isSuper = row.is_superadmin === true;
    });
    list.forEach(function (member) {
      member.name = teamDisplayName(member.name, member.email, "Руководитель");
      member.isOwner = (ownerUserId && member.authId === ownerUserId) ||
        (ownerEmail && String(member.email).toLowerCase() === ownerEmail) ||
        member.isSuper === true;
      // V194.6.5: владельцу вместо логина из e-mail — ФИО руководителя
      // организации (как в шапке), оно приоритетнее префикса почты.
      var directorName = String(orgDirector || "").trim();
      if (member.isOwner && directorName && isEmailPrefixName(member.name, member.email)) {
        member.name = directorName;
      }
      if (!member.roleCode) member.roleCode = member.isOwner ? "DIRECTOR" : "GUEST";
      if (!member.position) {
        member.position = member.isOwner ? "Директор" : roleTitle(member.roleCode);
      }
    });
    list.sort(function (a, b) {
      if (a.isOwner !== b.isOwner) return a.isOwner ? -1 : 1;
      return String(a.name).localeCompare(String(b.name), "ru");
    });
    return list;
  }

  /// V194.5.6-C: строка «Сотрудники: должности и права» — ровно 6 ячеек под
  /// 6 заголовков (Сотрудник · Контакты · Должность · Компания · Вход и
  /// активность · Действия).
  function teamMemberRowHtml(memberRow) {
    var member = memberRow || {};
    var isOwner = member.isOwner === true;
    var canRemove = canManageOrg() && !isOwner &&
      String(member.authId || "") !== String(state.userId || "");
    var removeBtn = (canRemove && member.projectUserId)
      ? '<button class="btn btn-danger btn-sm" data-team-remove="' + esc(member.projectUserId) +
        '" data-team-remove-auth="' + esc(member.authId || "") +
        '" data-team-remove-name="' + esc(member.name) +
        '" type="button">Исключить из организации</button>'
      : "";
    var permsBtn = member.projectUserId
      ? '<button class="btn btn-outline btn-sm" data-team-perms="' + esc(member.projectUserId) +
        '" type="button">Права</button>'
      : '<span class="small muted">без матрицы прав</span>';
    var isSelf = String(member.authId || "") === String(state.userId || "");
    // V194.5.6-D (ТЗ §5): должность редактируется всегда — и у владельца/директора.
    var canEditPosition = canManageOrg() || isSelf;
    var positionCell = canEditPosition
      ? '<div class="flex" style="gap:6px;align-items:center;">' +
        '<input type="text" data-team-title="' + esc(member.projectUserId || "") + '"' +
        ' data-team-employee="' + esc(member.employeeId || "") + '"' +
        ' data-team-auth="' + esc(member.authId || "") + '"' +
        ' data-owner="' + (isOwner ? 1 : 0) + '" value="' + esc(member.position) +
        '" placeholder="Должность (своя)" style="min-width:150px;" />' +
        // V194.5.6-E (ТЗ §5): явная кнопка сохранения должности (+ Enter).
        '<button class="btn btn-outline btn-sm" type="button"' +
        ' data-team-save="' + esc(member.projectUserId || "") + '"' +
        ' data-team-save-employee="' + esc(member.employeeId || "") + '"' +
        ' data-team-save-auth="' + esc(member.authId || "") + '">Сохранить</button></div>'
      : esc(member.position || "—");
    var accessPill = member.access
      ? pill("Вход разрешён", "ok") : pill("Без входа", "warn");
    return "<tr><td><strong>" + esc(member.name) + "</strong>" +
      (isOwner ? " " + pill("Владелец", "ok") : "") + "</td>" +
      "<td>" + esc(member.email || "—") +
      (member.phone ? " · " + esc(member.phone) : "") + "</td>" +
      "<td>" + positionCell + "</td>" +
      '<td class="small">' + esc(state.orgName || "—") + "</td>" +
      "<td>" + accessPill + '<div class="small muted">' +
      esc(member.lastSeen ? fmtDate(member.lastSeen) : "активность не зафиксирована") +
      "</div></td>" +
      '<td><div class="flex" style="gap:6px;flex-wrap:wrap;">' +
      permsBtn + removeBtn + "</div></td></tr>";
  }



  /// V194.5.6-D (ТЗ §5): сохранение должности в оба реестра.
  ///
  /// `project_users.custom_title` (матрица прав) и `employees.position` (реестр
  /// команды) — экран «Команда» и мобильное приложение читают один источник.
  /// Для владельца/директора без строки `project_users` обновляется employees.
  async function saveTeamTitle(userId, title, employeeId, authId) {
    var value = String(title || "").trim().slice(0, 80);
    var patched = 0;
    if (num(userId)) {
      var res = await sb.from("project_users")
        .update({ custom_title: value })
        .eq("id", num(userId))
        .eq("organization_id", state.orgId);
      if (res.error) { toast("Должность не сохранена: " + res.error.message, 6000); return; }
      patched++;
    }
    // V194.5.6-E (ТЗ §5): реестр сотрудников обновляется ВСЕГДА (а не только когда
    // строки матрицы прав нет) — иначе после F5 employees.position откатывал
    // сохранённое значение («Директор» → «Прораб»).
    var filters = [];
    if (num(employeeId)) filters.push({ column: "id", value: num(employeeId) });
    if (authId) filters.push({ column: "auth_id", value: String(authId) });
    for (var i = 0; i < filters.length; i++) {
      var empRes = await sb.from("employees")
        .update({ position: value })
        .eq(filters[i].column, filters[i].value)
        .eq("organization_id", state.orgId);
      if (empRes.error) {
        toast("Должность не сохранена: " + empRes.error.message, 6000);
        return;
      }
      patched++;
    }
    if (!patched) { toast("Должность не сохранена: нет строки сотрудника", 6000); return; }
    toast("Должность сохранена: " + (value || "—"));
  }

  /// Модалка матрицы прав: тумблеры по всем модулям (единые для Web и Flutter).
  function openMemberRights(userId) {
    sb.from("project_users").select("*").eq("id", num(userId)).maybeSingle().then(function (res) {
      var row = res.data;
      if (!row) { toast("Сотрудник не найден"); return; }
      // V194.5.6-D (ТЗ §5): защита от снятия прав с самого себя — сотрудник
      // не может лишить себя доступа к «Команде и правам» и выпасть из системы.
      var isSelf = String(row.auth_id || "") === String(state.userId || "");
      var toggles = TEAM_PERMISSIONS.map(function (item) {
        var disabled = isSelf && item[0] === "can_manage_users";
        return '<label class="rights-row"><span>' + esc(item[1]) + "</span>" +
          '<input type="checkbox" data-perm="' + item[0] + '"' +
          (permFromDb(row[item[0]]) || disabled ? " checked" : "") +
          (disabled ? " disabled" : "") + " /></label>";
      }).join("");
      openModal("Права: " + (row.name || row.email || "сотрудник"),
        (isSelf
          ? '<p class="small" style="color:#B45309;">Это ваша учётная запись: ' +
            "право «Команда и права» снять нельзя — иначе вы потеряете доступ " +
            "к управлению организацией.</p>"
          : "") +
        '<p class="small muted">Если модуль выключен — он скрывается в меню сайта и в приложении.</p>' +
        '<div class="rights-grid mt-8">' + toggles + "</div>" +
        '<div class="mt-16 flex"><button class="btn btn-navy" id="perms-save" type="button">' +
        "Сохранить права</button>" +
        '<span class="small muted">Изменения применяются сразу</span></div>');
      $("#perms-save").addEventListener("click", async function () {
        var patch = {};
        $all("[data-perm]").forEach(function (input) {
          var column = input.getAttribute("data-perm");
          // V194.5.2: значения строго по типу колонки (integer 0/1 | boolean).
          patch[column] = permToDb(column, input.checked);
        });
        // V194.5.6-D: нельзя снять с себя управление командой.
        if (isSelf) patch.can_manage_users = permToDb("can_manage_users", true);
        patch.permissions_updated_at = new Date().toISOString();
        var upd = await sb.from("project_users").update(patch).eq("id", num(userId));
        if (upd.error) { toast("Права не сохранены: " + upd.error.message, 7000); return; }
        closeModal();
        toast(isSelf
          ? "Матрица прав обновлена (права на команду сохранены за вами)"
          : "Матрица прав обновлена");
        await loadMyPermissions();
        applyNavPermissions();
      });
    });
  }

  async function saveTeamRole(userId, role) {
    var code = normalizeRoleCode(role);
    var res = await sb.from("project_users").update({ role: code }).eq("id", num(userId));
    if (res.error) { toast("Роль не сохранена: " + res.error.message, 6000); return; }
    toast("Роль обновлена: " + roleTitle(code));
  }



  // ═════════ V194.8.3 (ТЗ §3.3): статусы объекта — один код для Web и Flutter ═════════
  var PROJECT_STATUSES = [
    { code: "active", title: "Активный" },
    { code: "paused", title: "Приостановлен" },
    { code: "completed", title: "Завершён" },
    { code: "archived", title: "Архив" },
  ];

  /// Код статуса из любого исторического значения (русский текст, код, пусто).
  function projectStatusCode(raw) {
    var text = String(raw == null ? "" : raw).trim().toLowerCase();
    if (!text) return "active";
    if (text === "active" || text.indexOf("активн") >= 0 || text.indexOf("в работе") >= 0) {
      return "active";
    }
    if (text === "paused" || text.indexOf("приостанов") >= 0 || text === "пауза") {
      return "paused";
    }
    if (text === "completed" || text.indexOf("заверш") >= 0 ||
        text === "сдан" || text === "сдача") {
      return "completed";
    }
    if (text === "archived" || text.indexOf("архив") >= 0) return "archived";
    return "active";
  }

  /// Русская подпись статуса для карточек, паспорта и списков.
  function projectStatusTitle(raw) {
    var code = projectStatusCode(raw);
    for (var i = 0; i < PROJECT_STATUSES.length; i++) {
      if (PROJECT_STATUSES[i].code === code) return PROJECT_STATUSES[i].title;
    }
    return "Активный";
  }

  /// V194.8.3 (ТЗ §3.1): паспорт объекта и обложку меняют директор, админ,
  /// суперадмин и сотрудники с выданным правом управления объектом.
  function canEditObjectPassport() {
    if (state.isSuper) return true;
    if (!state.userId) return false;
    var rawRole = String((state.profile && state.profile.role) || "").trim().toLowerCase();
    if (rawRole.indexOf("admin") >= 0 || rawRole.indexOf("админ") >= 0) return true;
    var code = normalizeRoleCode(state.profile && state.profile.role);
    if (code === "DIRECTOR" || code === "SUPERADMIN") return true;
    return can("can_manage_users") || can("can_edit_gpr") || can("can_manage_aosr");
  }

  // ═══════════ V193.10: единая матрица прав (Web ↔ Flutter) ═══════════
  var TEAM_PERMISSIONS = [
    ["can_view_drawings", "Чертежи: просмотр"],
    ["can_edit_drawings", "Чертежи: правка"],
    ["can_delete_drawings", "Чертежи: удаление"],
    ["can_view_reports", "Фотоотчёты: просмотр"],
    ["can_submit_reports", "Фотоотчёты: загрузка"],
    ["can_delete_reports", "Фотоотчёты: удаление"],
    ["can_view_cameras", "LIVE-камеры: просмотр"],
    ["can_manage_cameras", "LIVE-камеры: настройка"],
    ["can_view_estimates", "Сметы и база расценок"],
    ["can_view_finance_all", "Финансы: все операции"],
    ["can_view_subaccount", "Финансы: субсчёт"],
    ["can_edit_gpr", "ГПР / КС-6а"],
    ["can_manage_aosr", "АОСР: ведение"],
    ["can_sign_aosr", "АОСР: подпись"],
    ["can_manage_users", "Команда и права"],
    ["can_view_project_calc", "Расчёт по ПД/РД"],
    ["can_view_work_statement", "Рабочая смета"],
    ["can_view_marketplace", "Биржа подрядов"],
  ];
  // ═══════════ V194.5.2: типы матрицы прав строго по схеме БД ═══════════
  // `project_users.can_*` (15 флагов модулей) — INTEGER (0/1),
  // `can_delete_photos` и `is_superadmin` — BOOLEAN.
  // Отправка `true` в integer-колонку давала PostgREST 22P02
  // «invalid input syntax for type integer: "true"».
  var PERM_BOOLEAN_COLUMNS = { can_delete_photos: true, is_superadmin: true };

  function permToDb(column, checked) {
    return PERM_BOOLEAN_COLUMNS[column] ? !!checked : (checked ? 1 : 0);
  }

  function permFromDb(value) {
    if (value === true || value === 1) return true;
    if (value === false || value === 0 || value === null || value === undefined) return false;
    var text = String(value).trim().toLowerCase();
    return text === "1" || text === "true" || text === "t" || text === "yes" || text === "on";
  }

  /// Объединение прав сотрудника по всем объектам организации.
  async function loadMyPermissions() {
    state.permissions = {};
    state.canManageTeam = false;
    if (!state.orgId || !state.userId) {
      if (state.isSuper) {
        state.canManageTeam = true;
        TEAM_PERMISSIONS.forEach(function (item) { state.permissions[item[0]] = true; });
      }
      return state.permissions;
    }
    var email = String(state.userEmail || "").toLowerCase();
    var query = sb.from("project_users").select("*").eq("organization_id", state.orgId).limit(200);
    var res = await query;
    var rows = ((res && res.data) || []).filter(function (row) {
      var auth = String(row.auth_id || "");
      var mail = String(row.email || "").toLowerCase();
      return (state.userId && auth === String(state.userId)) || (email && mail === email);
    });
    if (!rows.length && String(roleTitleJs()).indexOf("Руководитель") >= 0) {
      rows = [{ role: "DIRECTOR" }];
    }
    var permissions = {};
    rows.forEach(function (row) {
      TEAM_PERMISSIONS.forEach(function (item) {
        if (permFromDb(row[item[0]])) permissions[item[0]] = true;
      });
      var code = normalizeRoleCode(row.role);
      if (code === "DIRECTOR" || permFromDb(row.is_superadmin)) {
        TEAM_PERMISSIONS.forEach(function (item) { permissions[item[0]] = true; });
      }
    });
    state.permissions = permissions;
    state.canManageTeam = state.isSuper || permissions.can_manage_users === true;
    return permissions;
  }

  function can(flag) {
    if (state.isSuper) return true;
    return !!(state.permissions && state.permissions[flag]);
  }

  /// Скрывает пункты меню, на которые у сотрудника нет прав.
  function applyNavPermissions() {
    // V194.5.5-web: в шапке только сквозные разделы — модули живут в Кабинете.
    var map = {
      "nav-cabinet": true,
      "nav-chat": true,
      "nav-org": true,
      "nav-marketplace": can("can_view_marketplace") || state.isSuper,
      "nav-admin": state.isSuper,
    };
    Object.keys(map).forEach(function (id) {
      var node = document.getElementById(id);
      if (node) node.style.display = map[id] ? "" : "none";
    });
  }

  async function renderPhotoReports(root) {
    root.innerHTML = '<div class="muted">Загрузка фотоотчётов…</div>';
    if (!(await requireAuth(root))) return;
    var res = await sb.from("project_media").select("*")
      .order("capture_date", { ascending: false }).limit(400);
    if (res.error) {
      root.innerHTML = '<div class="warn-box">Не удалось прочитать фотоотчёты: ' +
        esc(res.error.message) + "</div>";
      return;
    }
    state.mediaRows = res.data || [];
    var projectsRes = await sb.from("projects").select("id, name").order("name").limit(200);
    state.mediaProjects = projectsRes.data || [];
    var f = state.mediaFilters || (state.mediaFilters = { projectId: 0, stage: "", date: "" });
    var stages = {};
    state.mediaRows.forEach(function (row) {
      var stage = String(row.stage_name || "").trim();
      if (stage) stages[stage] = true;
    });
    var projectOptions = '<option value="0">Все объекты</option>' +
      state.mediaProjects.map(function (row) {
        return '<option value="' + esc(row.id) + '"' +
          (num(row.id) === num(f.projectId) ? " selected" : "") + ">" +
          esc(row.name || row.id) + "</option>";
      }).join("");
    var stageOptions = '<option value="">Все виды работ</option>' +
      Object.keys(stages).map(function (stage) {
        return '<option value="' + esc(stage) + '"' + (f.stage === stage ? " selected" : "") +
          ">" + esc(stage) + "</option>";
      }).join("");

    root.innerHTML =
      '<div class="flex-between"><div><h2 class="section-title" style="margin:0;">Фотоотчёты</h2>' +
      '<p class="section-sub" style="margin:4px 0 0;">Фотофиксация стройплощадки: объект, вид работ, дата.</p></div>' +
      '<label class="btn btn-navy" for="media-file" style="cursor:pointer;">Загрузить фото</label>' +
      '<input id="media-file" type="file" accept="image/*" multiple class="hidden" /></div>' +
      '<div class="card mt-16"><div class="form-row">' +
      '<label class="field"><span>Объект</span><select id="media-project">' + projectOptions + "</select></label>" +
      '<label class="field"><span>Вид работ</span><select id="media-stage">' + stageOptions + "</select></label>" +
      '<label class="field"><span>Дата</span><input type="date" id="media-date" value="' + esc(f.date) + '" /></label>' +
      "</div></div>" +
      '<div id="media-grid" class="mt-16"></div>';

    ["media-project", "media-stage", "media-date"].forEach(function (id) {
      $("#" + id).addEventListener("change", function () {
        f.projectId = num($("#media-project").value);
        f.stage = $("#media-stage").value;
        f.date = $("#media-date").value;
        renderMediaGrid();
      });
    });
    $("#media-file").addEventListener("change", uploadMediaFiles);
    renderMediaGrid();
  }

  function filteredMediaRows() {
    var f = state.mediaFilters || {};
    return (state.mediaRows || []).filter(function (row) {
      if (num(f.projectId) && num(row.project_id) !== num(f.projectId)) return false;
      if (f.stage && String(row.stage_name || "") !== f.stage) return false;
      if (f.date && !String(row.capture_date || "").startsWith(f.date)) return false;
      return true;
    });
  }

  function renderMediaGrid() {
    var box = $("#media-grid");
    if (!box) return;
    var rows = filteredMediaRows();
    if (!rows.length) {
      box.innerHTML = '<p class="small muted">Фотографий по фильтру нет.</p>';
      return;
    }
    box.innerHTML = '<div class="grid grid-3">' + rows.map(function (row) {
      var src = String(row.remote_url || "").trim();
      var projectName = (state.mediaProjects || []).filter(function (p) {
        return num(p.id) === num(row.project_id);
      }).map(function (p) { return p.name; })[0] || "Объект";
      return '<div class="card" style="padding:10px;">' +
        '<div data-media-open="' + esc(row.id) + '" style="cursor:zoom-in;">' +
        (src ? '<img src="' + esc(src) + '" alt="" style="width:100%;height:150px;object-fit:cover;border-radius:10px;" />' :
          '<div class="warn-box">Файл не загружен в облако</div>') + "</div>" +
        '<div class="small mt-8"><strong>' + esc(projectName) + "</strong> · " +
        esc(row.stage_name || "без этапа") + "</div>" +
        '<div class="small muted">' + esc(String(row.capture_date || "").slice(0, 16).replace("T", " ")) +
        (row.author_name ? " · " + esc(row.author_name) : "") + "</div>" +
        (row.comment ? '<div class="small mt-8">' + esc(row.comment) + "</div>" : "") +
        "</div>";
    }).join("") + "</div>";

    $all("[data-media-open]", box).forEach(function (el) {
      el.addEventListener("click", function () {
        var row = rows.find(function (item) {
          return String(item.id) === el.getAttribute("data-media-open");
        });
        if (row) openMediaLightbox(row);
      });
    });
  }

  function openMediaLightbox(row) {
    var src = String(row.remote_url || "").trim();
    openModal(row.stage_name || "Фотоотчёт",
      (src ? '<img src="' + esc(src) + '" alt="" style="width:100%;border-radius:12px;" />' : "") +
      '<div class="mt-16 small">' + esc(String(row.capture_date || "").replace("T", " ")) +
      (row.author_name ? " · " + esc(row.author_name) : "") + "</div>" +
      (row.comment ? '<div class="mt-8">' + esc(row.comment) + "</div>" : ""));
  }

  async function uploadMediaFiles(event) {
    var files = event.target.files;
    if (!files || !files.length) return;
    if (!state.orgId) { toast("Организация не определена — перезайдите в аккаунт"); return; }
    var projectId = num(state.mediaFilters && state.mediaFilters.projectId) || 0;
    var stage = ($("#media-stage") && $("#media-stage").value) || "Ход строительства";
    var uploaded = 0;
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      var path = state.orgId + "/" + (i + 1) + "_" + makeSafeStorageFileName(file.name);
      var up = await sb.storage.from("project_media")
        .upload(path, file, { upsert: true, contentType: file.type || undefined });
      if (up.error) { toast("Фото не загружено: " + up.error.message, 6000); continue; }
      var signed = await sb.storage.from("project_media")
        .createSignedUrl(path, 60 * 60 * 24 * 365);
      var ins = await sb.from("project_media").insert({
        project_id: projectId || null,
        organization_id: state.orgId,
        file_path: path,
        remote_url: signed.error ? "" : signed.data.signedUrl,
        media_type: "photo",
        stage_name: stage,
        capture_date: new Date().toISOString(),
        comment: "",
        author_name: (state.profile && (state.profile.full_name || state.profile.role)) || "Портал",
        author_id: state.userId,
      });
      if (ins.error) { toast("Запись не создана: " + ins.error.message, 6000); continue; }
      uploaded += 1;
    }
    event.target.value = "";
    if (uploaded) toast("Загружено фото: " + uploaded);
    renderRoute();
  }

  // ═══════════════ V192.4 (Этап 3.4): «Штаб стройки» — чат объектов ═══════════════
  function siteChannel(projectId) {
    return "project:" + projectId;
  }

  /// Активный канал «Штаба стройки» (тред из настроек или канал объекта).
  function activeChatChannel() {
    return String(state.chatChannelName || "").trim() || siteChannel(state.chatProjectId);
  }

  /// Все чаты организации: настройки (chat_threads) + каналы из истории сообщений.
  async function loadChatChannels() {
    var threads = [];
    try {
      var res = await sb.from("chat_threads").select("*")
        .eq("org_id", state.orgId).order("title", { ascending: true }).limit(100);
      threads = res.data || [];
    } catch (e) { threads = []; }
    var channels = {};
    try {
      var msgs = await sb.from("chat_messages").select("channel")
        .eq("organization_id", state.orgId).limit(2000);
      (msgs.data || []).forEach(function (row) {
        var name = String(row.channel || "").trim();
        if (name && name.indexOf("project:") !== 0) channels[name] = true;
      });
    } catch (e) { /* история может быть пуста */ }
    return { threads: threads, channels: Object.keys(channels).sort() };
  }

  async function renderSiteChat(root) {
    root.innerHTML = '<div class="muted">Загрузка штаба стройки…</div>';
    if (!(await requireAuth(root))) return;
    markChatRead();
    if (!(state.projects || []).length) await loadProjectsList();
    var projects = state.projects || [];
    if (!projects.length) {
      root.innerHTML = '<div class="warn-box">В организации ещё нет объектов. ' +
        'Создайте объект — появится канал «Штаба стройки».</div>';
      return;
    }
    state.chatProjects = projects;
    state.chatProjectId = num(state.chatProjectId) || num(projects[0].id);
    var chatData = await loadChatChannels();
    state.chatThreads = chatData.threads;
    state.chatChannels = chatData.channels;

    root.innerHTML =
      '<div class="flex-between"><div><h2 class="section-title" style="margin:0;">Штаб стройки</h2>' +
      '<p class="section-sub" style="margin:4px 0 0;">Все чаты организации (те же таблицы, что в приложении) ' +
      "и каналы объектов.</p></div>" +
      '<button class="btn btn-outline btn-sm" id="chat-new" type="button">+ Новый чат</button></div>' +
      '<div id="obj-switcher-slot" class="mt-16"></div>' +
      '<div class="grid mt-16" style="grid-template-columns:minmax(230px,300px) 1fr;">' +
      '<div class="card" id="chat-projects" style="padding:10px;"></div>' +
      '<div class="card" style="padding:12px;display:flex;flex-direction:column;min-height:60vh;">' +
      '<div class="flex-between"><strong class="small" id="chat-current"></strong>' +
      '<div class="flex">' +
      ((can("can_manage_users") || state.isSuper)
        ? '<button class="btn btn-danger btn-sm" id="chat-delete" type="button">Удалить чат</button>'
        : "") +
      '<button class="btn btn-outline btn-sm" id="chat-settings" type="button">Настройки</button>' +
      "</div></div>" +
      '<div id="chat-feed" style="flex:1;overflow:auto;max-height:52vh;" class="mt-8"></div>' +
      '<div class="flex mt-8">' +
      '<input type="text" id="chat-text" placeholder="Сообщение в чат…" style="flex:1;" />' +
      '<label class="btn btn-outline" for="chat-file" style="cursor:pointer;">Файл</label>' +
      '<input id="chat-file" type="file" class="hidden" />' +
      '<button class="btn btn-navy" id="chat-send" type="button">Отправить</button>' +
      "</div></div></div>";

    renderChatSidebar(projects);
    mountObjectSwitcher();
    $("#chat-new").addEventListener("click", function () { openChatSettings(null); });
    $("#chat-settings").addEventListener("click", function () { openChatSettings(activeChatThread()); });
    var chatDeleteBtn = $("#chat-delete");
    if (chatDeleteBtn) chatDeleteBtn.addEventListener("click", deleteChatThread);
    $("#chat-send").addEventListener("click", sendChatMessage);
    $("#chat-file").addEventListener("change", sendChatFile);
    $("#chat-text").addEventListener("keydown", function (event) {
      if (event.key === "Enter") { event.preventDefault(); sendChatMessage(); }
    });
    await loadChatMessages();
    subscribeProjectChat();
  }

  function activeChatThread() {
    var name = String(state.chatChannelName || "").trim();
    return (state.chatThreads || []).filter(function (row) {
      return String(row.title) === name;
    })[0] || null;
  }

  function renderChatSidebar(projects) {
    var box = $("#chat-projects");
    if (!box) return;
    var current = activeChatChannel();
    var threads = state.chatThreads || [];
    var channels = state.chatChannels || [];
    var html = '<div class="small muted" style="padding:4px 8px;">Чаты организации</div>';
    html += threads.map(function (thread) {
      var members = Array.isArray(thread.members) ? thread.members.length : 0;
      return '<div data-chat-channel="' + esc(thread.title) + '" style="cursor:pointer;padding:8px;border-radius:9px;' +
        (current === String(thread.title) ? "background:#DCE6F1;font-weight:800;" : "") + '">' +
        esc(thread.title) + '<div class="small muted">' + members + " участн.</div></div>";
    }).join("");
    html += channels.map(function (name) {
      return '<div data-chat-channel="' + esc(name) + '" style="cursor:pointer;padding:8px;border-radius:9px;' +
        (current === name ? "background:#DCE6F1;font-weight:800;" : "") + '">' + esc(name) + "</div>";
    }).join("");
    html += '<div class="small muted" style="padding:10px 8px 4px;">Объекты</div>';
    html += projects.map(function (row) {
      var channel = siteChannel(row.id);
      var active = current === channel;
      return '<div data-chat-channel="' + esc(channel) + '" data-chat-project="' + esc(row.id) +
        '" style="cursor:pointer;padding:8px;border-radius:9px;' +
        (active ? "background:#DCE6F1;font-weight:800;" : "") + '">' +
        esc(row.name || ("Объект " + row.id)) + "</div>";
    }).join("");
    box.innerHTML = html;
    var currentLabel = $("#chat-current");
    if (currentLabel) {
      currentLabel.textContent = current.indexOf("project:") === 0 ? "Канал объекта" : current;
    }
    $all("[data-chat-channel]", box).forEach(function (node) {
      node.addEventListener("click", function () {
        state.chatChannelName = node.getAttribute("data-chat-channel");
        if (node.getAttribute("data-chat-project")) {
          state.chatProjectId = num(node.getAttribute("data-chat-project"));
        }
        renderSiteChat($("#app"));
      });
    });
  }

  /// Настройки чата: создание, переименование, участники из команды.
  async function openChatSettings(thread) {
    var isEdit = !!thread;
    var members = isEdit && Array.isArray(thread.members) ? thread.members.slice() : [];
    var usersRes = await sb.from("project_users").select("id, name, email")
      .eq("organization_id", state.orgId).limit(300);
    var users = usersRes.data || [];
    var rows = users.map(function (user) {
      var label = user.name || user.email || ("Сотрудник " + user.id);
      return '<label class="rights-row"><span>' + esc(label) + "</span>" +
        '<input type="checkbox" data-member="' + esc(label) + '"' +
        (members.indexOf(label) >= 0 ? " checked" : "") + " /></label>";
    }).join("");
    openModal(isEdit ? "Настройки чата" : "Новый чат",
      '<label class="field"><span>Название чата</span>' +
      '<input type="text" id="chat-title" value="' + esc(isEdit ? thread.title : "") +
      '" placeholder="Штаб объекта · неделя 12" /></label>' +
      '<div class="small muted mt-8">Участники из команды:</div>' +
      '<div class="rights-grid mt-8">' +
      (rows || '<span class="small muted">В команде пока нет сотрудников</span>') + "</div>" +
      '<div class="mt-16 flex"><button class="btn btn-navy" id="chat-save" type="button">' +
      (isEdit ? "Сохранить" : "Создать чат") + "</button>" +
      (isEdit ? '<button class="btn btn-outline" id="chat-del" type="button">Удалить чат</button>' : "") +
      "</div>");
    $("#chat-save").addEventListener("click", async function () {
      var title = String($("#chat-title").value || "").trim();
      if (!title) { toast("Укажите название чата"); return; }
      var list = [];
      $all("[data-member]").forEach(function (input) {
        if (input.checked) list.push(input.getAttribute("data-member"));
      });
      var payload = {
        org_id: state.orgId, title: title, members: list, created_by: state.userId || null,
      };
      var res = isEdit
        ? await sb.from("chat_threads").update({ title: title, members: list }).eq("id", thread.id)
        : await sb.from("chat_threads").insert(payload);
      if (res.error) { toast("Чат не сохранён: " + res.error.message, 7000); return; }
      state.chatChannelName = title;
      closeModal();
      toast(isEdit ? "Чат обновлён" : "Чат создан: " + title);
      renderSiteChat($("#app"));
    });
    var del = $("#chat-del");
    if (del) {
      del.addEventListener("click", async function () {
        if (!window.confirm("Удалить чат «" + thread.title + "»? Сообщения останутся в архиве.")) return;
        var res = await sb.from("chat_threads").delete().eq("id", thread.id);
        if (res.error) { toast("Чат не удалён: " + res.error.message, 7000); return; }
        state.chatChannelName = "";
        closeModal();
        toast("Чат удалён");
        renderSiteChat($("#app"));
      });
    }
  }

  async function loadChatMessages() {
    var feed = $("#chat-feed");
    if (!feed) return;
    var channel = activeChatChannel();
    var res = await sb.from("chat_messages").select("*")
      .eq("organization_id", state.orgId)
      .eq("channel", channel).order("created_at", { ascending: true }).limit(200);
    if (res.error) {
      feed.innerHTML = '<div class="warn-box">Не удалось прочитать ленту: ' +
        esc(res.error.message) + "</div>";
      return;
    }
    state.chatRows = res.data || [];
    renderChatFeed();
  }

  function renderChatFeed() {
    var feed = $("#chat-feed");
    if (!feed) return;
    var rows = state.chatRows || [];
    if (!rows.length) {
      feed.innerHTML = '<p class="small muted">Сообщений пока нет — начните обсуждение объекта.</p>';
      return;
    }
    var canManage = can("can_manage_users") || state.isSuper;
    feed.innerHTML = rows.map(function (row) {
      var isMine = String(row.sender_id || "") === String(state.userId) ||
        (row.sender_id == null &&
          String(row.sender_name || "").toLowerCase() ===
            String(((state.profile && state.profile.full_name) || "")).toLowerCase());
      var attachment = String(row.photo_path || "").trim();
      var imageHtml = attachment && chatFileIsImage(attachment)
        ? '<div class="mt-8 chat-image" data-chat-image="' + esc(attachment) + '"></div>'
        : "";
      var fileHtml = attachment
        ? '<div class="mt-8"><button class="btn btn-outline btn-sm" data-chat-file-open="' +
          esc(attachment) + '">' + (chatFileIsImage(attachment) ? "Открыть фото" : "Открыть файл") +
          "</button></div>"
        : "";
      return '<div class="chat-msg' + (isMine ? " is-mine" : "") + '">' +
        '<div class="flex-between"><div class="small"><strong>' +
        esc(row.sender_name || "Сотрудник") + "</strong>" +
        ' <span class="muted">' +
        esc(String(row.timestamp || row.created_at || "").slice(0, 16).replace("T", " ")) +
        "</span></div>" +
        ((isMine || canManage)
          ? '<button class="chat-del" data-chat-del="' + esc(row.id) +
            '" type="button" title="Удалить сообщение">✕</button>'
          : "") +
        "</div>" +
        (row.message ? '<div class="mt-8">' + esc(row.message) + "</div>" : "") +
        imageHtml + fileHtml +
        "</div>";
    }).join("");
    feed.scrollTop = feed.scrollHeight;
    $all("[data-chat-file-open]", feed).forEach(function (btn) {
      btn.addEventListener("click", function () {
        openChatAttachment(btn.getAttribute("data-chat-file-open"));
      });
    });
    // Превью картинок любого формата (.jfif/.webp/.jpg/.jpeg/.png/.gif).
    $all("[data-chat-image]", feed).forEach(function (node) {
      var path = node.getAttribute("data-chat-image");
      sb.storage.from("chat_files").createSignedUrl(path, 3600).then(function (signed) {
        if (!node.isConnected) return;
        if (signed.error || !signed.data) {
          node.innerHTML = '<span class="small muted">Вложение недоступно</span>';
          return;
        }
        var img = document.createElement("img");
        img.src = signed.data.signedUrl;
        img.alt = "Вложение";
        img.className = "chat-thumb";
        img.addEventListener("click", function () { openChatAttachment(path); });
        node.innerHTML = "";
        node.appendChild(img);
      }).catch(function () {
        node.innerHTML = '<span class="small muted">Вложение недоступно</span>';
      });
    });
    $all("[data-chat-del]", feed).forEach(function (btn) {
      btn.addEventListener("click", function () {
        var id = btn.getAttribute("data-chat-del");
        var row = (state.chatRows || []).filter(function (item) {
          return String(item.id) === String(id);
        })[0];
        if (row) deleteChatMessage(row);
      });
    });
  }

  /// Realtime строго по конкретному объекту: фильтр channel=eq.project:<id>.
  function subscribeProjectChat() {
    if (state.chatChannel) {
      try { state.chatChannel.unsubscribe(); } catch (e) {}
      state.chatChannel = null;
    }
    var channel = activeChatChannel();
    try {
      state.chatChannel = sb.channel("site-chat-" + sanitizeStorageKey(channel))
        .on("postgres_changes", {
          event: "INSERT", schema: "public", table: "chat_messages",
          filter: "channel=eq." + channel,
        }, function (payload) {
          if (!payload || !payload.new) return;
          state.chatRows = (state.chatRows || []).concat([payload.new]);
          renderChatFeed();
        })
        .subscribe();
    } catch (e) { /* без Realtime лента обновится при следующем входе */ }
  }

  async function sendChatMessage() {
    var input = $("#chat-text");
    if (!input) return;
    var text = input.value.trim();
    if (!text) { toast("Введите текст сообщения"); return; }
    input.value = "";
    var res = await sb.from("chat_messages").insert({
      organization_id: state.orgId,
      channel: activeChatChannel(),
      sender_id: state.userId,
      sender_name: (state.profile && (state.profile.full_name || state.profile.role)) || "Портал",
      sender_role: (state.profile && state.profile.role) || "Сотрудник",
      message: text,
      timestamp: new Date().toISOString(),
    });
    if (res.error) { toast("Сообщение не отправлено: " + res.error.message, 6000); return; }
  }

  async function sendChatFile(event) {
    var file = event.target.files && event.target.files[0];
    if (!file) return;
    var path = state.orgId + "/" + makeSafeStorageFileName(file.name);
    var up = await sb.storage.from("chat_files")
      .upload(path, file, { upsert: true, contentType: file.type || undefined });
    if (up.error) { toast("Файл не загружен: " + up.error.message, 6000); return; }
    var res = await sb.from("chat_messages").insert({
      organization_id: state.orgId,
      channel: activeChatChannel(),
      sender_id: state.userId,
      sender_name: (state.profile && (state.profile.full_name || state.profile.role)) || "Портал",
      sender_role: (state.profile && state.profile.role) || "Сотрудник",
      message: "Файл: " + file.name,
      photo_path: path,
      timestamp: new Date().toISOString(),
    });
    event.target.value = "";
    if (res.error) { toast("Файл загружен, но сообщение не создано: " + res.error.message, 6000); }
  }

  // ═════════ V194.5.5-B (ТЗ §2–§3): переписка по Бирже и удаление в чате ═════════

  function updateMarketBadge(count) {
    state.marketUnread = Math.max(0, num(count));
    var node = $("#nav-mp-count");
    if (node) {
      if (state.marketUnread > 0) {
        node.textContent = state.marketUnread > 99 ? "99+" : String(state.marketUnread);
        node.classList.remove("hidden");
      } else {
        node.textContent = "0";
        node.classList.add("hidden");
      }
    }
    // V195.2 (ТЗ §5.1): вкладка «Сообщения» на самой Бирже показывает тот же счётчик.
    var tab = $("#mp-messages-count");
    if (tab) {
      tab.textContent = state.marketUnread > 99 ? "99+" : String(state.marketUnread);
      if (state.marketUnread > 0) tab.classList.remove("hidden");
      else tab.classList.add("hidden");
    }
  }

  /// Счётчик непрочитанных откликов по объявлениям Биржи (не чаще 15 секунд).
  async function refreshMarketplaceUnread(forceRead) {
    if (!state.userId) { updateMarketBadge(0); return 0; }
    if (!forceRead && Date.now() - num(state.marketUnreadAt) < 15000) return state.marketUnread;
    state.marketUnreadAt = Date.now();
    try {
      var res = await sb.from("marketplace_messages")
        .select("id", { count: "exact", head: true })
        .eq("recipient_id", state.userId)
        .eq("is_read", false);
      if (res && !res.error) updateMarketBadge(num(res.count));
    } catch (e) { /* счётчик не должен ломать портал */ }
    return state.marketUnread;
  }

  function marketMessageRowHtml(row) {
    var mine = String(row.sender_id) === String(state.userId);
    return '<div class="mp-msg' + (mine ? " is-mine" : "") + '">' +
      '<div class="small muted">' + esc(fmtDate(row.created_at)) +
      (mine ? " · вы" : "") + "</div>" +
      '<div class="mt-8">' + esc(row.body || "") + "</div></div>";
  }

  /// Отметить входящие отклики по объявлению прочитанными.
  async function markMarketplaceThreadRead(post) {
    if (!post || !state.userId) return;
    try {
      await sb.from("marketplace_messages")
        .update({ is_read: true })
        .eq("listing_id", post.id)
        .eq("recipient_id", state.userId)
        .eq("is_read", false);
      // ТЗ §5.2: бейдж меню «Биржа» обновляется СРАЗУ, без 15-секундной паузы.
      refreshMarketplaceUnread(true);
      if (state.marketplaceThreads) state.marketplaceThreads = null;
    } catch (e) { /* отметка прочтения не критична */ }
  }

  /// V195.2 (ТЗ §5.1): все диалоги пользователя по объявлениям Биржи.
  /// Учитываются обе роли — автор объявления (входящие отклики) и откликнувшийся.
  async function loadMarketplaceThreads() {
    var threads = { list: [], unreadByListing: {}, byListing: {} };
    if (!state.userId) return threads;
    var rows = [];
    try {
      var outgoing = await sb.from("marketplace_messages").select("*")
        .eq("sender_id", state.userId).order("created_at", { ascending: false }).limit(400);
      if (!outgoing.error) rows = rows.concat(outgoing.data || []);
      var incoming = await sb.from("marketplace_messages").select("*")
        .eq("recipient_id", state.userId).order("created_at", { ascending: false }).limit(400);
      if (!incoming.error) rows = rows.concat(incoming.data || []);
    } catch (e) { rows = []; }
    var seen = {};
    rows.forEach(function (row) {
      var key = String(row.listing_id || "");
      if (!key || seen[String(row.id)]) return;
      seen[String(row.id)] = true;
      var thread = threads.byListing[key];
      if (!thread) {
        thread = threads.byListing[key] = {
          listingId: key, post: null, unread: 0, lastAt: row.created_at || "",
          messageCount: 0, peerId: "", lastBody: "",
        };
        threads.list.push(thread);
      }
      thread.messageCount += 1;
      if (String(row.created_at || "") > String(thread.lastAt || "")) {
        thread.lastAt = row.created_at || thread.lastAt;
        thread.lastBody = String(row.body || "");
      }
      if (String(row.recipient_id) === String(state.userId) && row.is_read === false) {
        thread.unread += 1;
        threads.unreadByListing[key] = (threads.unreadByListing[key] || 0) + 1;
      }
      var peer = String(row.sender_id) === String(state.userId)
        ? String(row.recipient_id || "") : String(row.sender_id || "");
      if (peer && !thread.peerId) thread.peerId = peer;
    });
    var ids = threads.list.map(function (thread) { return thread.listingId; });
    if (ids.length) {
      try {
        var posts = await sb.from("marketplace_posts").select("*").in("id", ids);
        if (!posts.error) {
          (posts.data || []).forEach(function (post) {
            var thread = threads.byListing[String(post.id)];
            if (thread) thread.post = post;
          });
        }
      } catch (e) { /* объявление могло быть удалено — диалог всё равно показываем */ }
    }
    threads.list.sort(function (left, right) {
      return String(right.lastAt || "").localeCompare(String(left.lastAt || ""));
    });
    state.marketplaceThreads = threads;
    return threads;
  }

  function marketplaceThreadsHtml(threads) {
    var list = (threads && threads.list) || [];
    if (!list.length) {
      return '<div class="warn-box">Диалогов пока нет. Откликнитесь на объявление или ответьте ' +
        "на входящий отклик — переписка появится здесь.</div>";
    }
    return '<div class="grid" style="grid-template-columns:1fr;gap:10px;">' + list.map(function (thread) {
      var post = thread.post || {};
      var unread = num(thread.unread);
      return '<div class="card" style="padding:12px 14px;' +
        (unread > 0 ? "border-left:4px solid #DC2626;" : "") + '">' +
        '<div class="flex-between" style="align-items:flex-start;">' +
        '<div style="min-width:0;"><div style="font-weight:800;font-size:15px;color:#0F172A;">' +
        esc(post.title || "Объявление удалено") + "</div>" +
        '<div class="small muted mt-8">' + esc(String(thread.lastBody || "").slice(0, 120)) + "</div>" +
        '<div class="small muted mt-8">' + esc(fmtDate(thread.lastAt).slice(0, 16).replace("T", " ")) +
        " · сообщений: " + num(thread.messageCount) + "</div></div>" +
        (unread > 0 ? '<span class="pill pill-danger">' + (unread > 99 ? "99+" : unread) + "</span>" : "") +
        "</div>" +
        '<div class="flex mt-8"><button class="btn btn-navy btn-sm" data-thread-open="' +
        esc(thread.listingId) + '" type="button">Открыть переписку</button></div></div>';
    }).join("") + "</div>";
  }

  /// Модальное окно «Сообщения»: список всех диалогов по объявлениям.
  async function openMarketplaceMessages() {
    if (!state.userId) { toast("Войдите, чтобы видеть переписку"); return; }
    openModal("Сообщения Биржи",
      '<div id="mp-threads"><div class="muted">Загрузка диалогов…</div></div>');
    var threads = await loadMarketplaceThreads();
    var holder = document.getElementById("mp-threads");
    if (holder) holder.innerHTML = marketplaceThreadsHtml(threads);
    $all("[data-thread-open]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var thread = (state.marketplaceThreads.byListing || {})[btn.getAttribute("data-thread-open")];
        if (thread && thread.post) openMarketplaceChat(thread.post);
        else toast("Объявление удалено — переписка недоступна", 6000);
      });
    });
  }

  /// Переписка по объявлению: автор отвечает откликнувшимся, остальные — автору.
  async function openMarketplaceChat(post) {
    if (!post) return;
    if (!state.userId) { toast("Войдите, чтобы написать по объявлению"); return; }
    var mine = String(post.author_user_id) === String(state.userId);
    var rows = [];
    try {
      var res = await sb.from("marketplace_messages").select("*")
        .eq("listing_id", post.id)
        .order("created_at", { ascending: true })
        .limit(300);
      if (!res.error) rows = res.data || [];
    } catch (e) { rows = []; }
    var visible = rows.filter(function (row) {
      return mine
        || String(row.sender_id) === String(state.userId)
        || String(row.recipient_id) === String(state.userId);
    });
    var peerId = mine
      ? (visible.length ? String(visible[visible.length - 1].sender_id) : "")
      : String(post.author_user_id);
    var feed = visible.length
      ? visible.map(marketMessageRowHtml).join("")
      : '<p class="small muted">Сообщений пока нет. Переписка видна только участникам.</p>';
    openModal("Переписка по объявлению",
      '<div class="small muted">' + esc(post.title || "Объявление") + "</div>" +
      (mine
        ? '<div class="small muted mt-8">Вы автор: отвечаете откликнувшимся. ' +
          "Сообщений в переписке: " + visible.length + "</div>"
        : "") +
      '<div class="mp-thread mt-16" id="mp-thread">' + feed + "</div>" +
      '<label class="field mt-16"><span>Сообщение</span>' +
      '<textarea id="mp-msg-text" rows="2" placeholder="Здравствуйте! Интересует объём работ…"></textarea>' +
      "</label>" +
      '<div class="flex mt-8"><button class="btn btn-navy" id="mp-msg-send" type="button">Отправить</button>' +
      // V194.5.6-D (ТЗ §5): удаление переписки доступно обеим сторонам диалога.
      '<button class="btn btn-outline btn-sm" id="mp-thread-delete" type="button">' +
      "Удалить чат</button>" +
      '<span class="small muted" id="mp-msg-status"></span></div>');
    await markMarketplaceThreadRead(post);
    var sendBtn = $("#mp-msg-send");
    if (sendBtn) {
      sendBtn.addEventListener("click", function () { sendMarketplaceMessage(post, peerId); });
    }
    var deleteBtn = $("#mp-thread-delete");
    if (deleteBtn) {
      deleteBtn.addEventListener("click", function () {
        deleteMarketplaceThread(post);
      });
    }
    var feedNode = $("#mp-thread");
    if (feedNode) feedNode.scrollTop = feedNode.scrollHeight;
  }

  /// V194.5.6-D (ТЗ §5): удаление переписки по объявлению (с подтверждением).
  async function deleteMarketplaceThread(post) {
    if (!post || !state.userId) return;
    if (!window.confirm("Удалить чат по объявлению «" +
        String(post.title || "") + "» со всеми сообщениями? Действие необратимо.")) return;
    try {
      var res = await sb.from("marketplace_messages").delete()
        .eq("listing_id", post.id);
      if (res.error) throw res.error;
      toast("Чат удалён");
      closeModal();
      refreshMarketplaceUnread();
      if (typeof renderRoute === "function") renderRoute();
    } catch (e) {
      toast("Чат не удалён: " + ((e && e.message) || e), 8000);
    }
  }


  async function sendMarketplaceMessage(post, recipientId) {
    if (!post) return;
    var input = $("#mp-msg-text");
    var status = $("#mp-msg-status");
    var body = input ? String(input.value || "").trim() : "";
    if (!body) { toast("Введите текст сообщения"); return; }
    var mine = String(post.author_user_id) === String(state.userId);
    var target = String(recipientId || (mine ? "" : post.author_user_id) || "");
    if (!target) { toast("Пока нет откликов — отвечать некому"); return; }
    var button = $("#mp-msg-send");
    if (button) { button.disabled = true; button.textContent = "Отправляем…"; }
    try {
      var res = await sb.from("marketplace_messages").insert({
        listing_id: post.id,
        sender_id: state.userId,
        sender_org_id: state.orgId || null,
        recipient_id: target,
        body: body,
        is_read: false,
      });
      if (res.error) throw res.error;
      if (status) status.textContent = "";
      state.marketplaceThreads = null;
      await openMarketplaceChat(post);
      refreshMarketplaceUnread(true);
    } catch (err) {
      var message = err && err.message ? err.message : String(err);
      toast("Сообщение не отправлено: " + message, 8000);
    } finally {
      if (button) { button.disabled = false; button.textContent = "Отправить"; }
    }
  }

  /// Картинка ли это (расширение регистронезависимо: .jfif/.webp/.jpg/.jpeg/.png/.gif).
  function chatFileIsImage(path) {
    var clean = String(path || "").split("?")[0].toLowerCase();
    return /\.(jpe?g|jfif|png|gif|webp|bmp|heic|heif)$/.test(clean);
  }

  async function openChatAttachment(path) {
    if (!path) return;
    var signed = await sb.storage.from("chat_files").createSignedUrl(path, 3600);
    if (signed.error) { toast("Файл недоступен: " + signed.error.message); return; }
    var url = signed.data.signedUrl;
    if (chatFileIsImage(path)) {
      openModal("Вложение",
        '<img src="' + esc(url) + '" alt="Вложение" style="width:100%;border-radius:12px;" />' +
        '<div class="mt-8"><a class="btn btn-outline btn-sm" href="' + esc(url) +
        '" target="_blank" rel="noopener">Открыть оригинал</a></div>');
    } else {
      window.open(url, "_blank", "noopener");
    }
  }

  /// Удаление сообщения: автор — своё, руководитель/суперадмин — любое.
  async function deleteChatMessage(row) {
    if (!row || row.id == null) return;
    if (!window.confirm("Удалить сообщение из чата?")) return;
    var res = await sb.from("chat_messages").delete().eq("id", row.id);
    if (res.error) { toast("Не удалено: " + res.error.message, 8000); return; }
    state.chatRows = (state.chatRows || []).filter(function (item) {
      return String(item.id) !== String(row.id);
    });
    renderChatFeed();
    toast("Сообщение удалено");
  }

  /// Удаление чата целиком (руководитель организации / суперадмин).
  async function deleteChatThread() {
    var channel = activeChatChannel();
    var thread = activeChatThread();
    if (!channel && !thread) { toast("Чат не выбран"); return; }
    if (!window.confirm("Удалить чат «" + (channel || thread.title) + "» со всеми сообщениями?")) return;
    try {
      if (thread && thread.id) {
        var delThread = await sb.from("chat_threads").delete().eq("id", thread.id);
        if (delThread.error) throw delThread.error;
      }
      if (channel && channel.indexOf("project:") !== 0) {
        await sb.from("chat_channels").delete()
          .eq("organization_id", state.orgId).eq("name", channel);
        var delMsgs = await sb.from("chat_messages").delete()
          .eq("organization_id", state.orgId).eq("channel", channel);
        if (delMsgs.error) throw delMsgs.error;
      }
      state.chatChannelName = "";
      state.chatRows = [];
      toast("Чат удалён");
      renderRoute();
    } catch (err) {
      var message = err && err.message ? err.message : String(err);
      toast("Чат не удалён: " + message, 8000);
    }
  }

  // ─────────────────────────────── Роутер ───────────────────────────────
  // ═══════════ V192.7 (Спринт 2): управление организациями ═══════════
  // V194.6.0 (ТЗ §1): единая матрица тарифов портала. Цифры совпадают с
  // public.tariff_plans (миграция 20261144) — источник истины в БД.
  var TARIFF_MATRIX = [
    { code: "trial", title: "Триал", audience: "Знакомство с платформой на реальном объекте",
      price: 0, yearlyMonthly: 0, yearlyTotal: 0, trialDays: 10,
      objects: 1, employees: 2, priceBook: 10, estimates: 2, pd: 1, chat: 15,
      ocr: 5, legal: 3, marketplace: 0, cameras: 0, storageGb: 0.2,
      aiReset: 0, extraGbPrice: 0, customDev: false, chatUnlimited: false },
    { code: "start", title: "Старт", audience: "Частные мастера и небольшие бригады",
      price: 2490, yearlyMonthly: 1992, yearlyTotal: 23904, trialDays: 0,
      objects: 2, employees: 3, priceBook: 30, estimates: 5, pd: 3, chat: 30,
      ocr: 20, legal: 10, marketplace: 1, cameras: 1, storageGb: 1,
      aiReset: 500, extraGbPrice: 50, customDev: false, chatUnlimited: false },
    { code: "small_business", title: "Малый бизнес", audience: "Подрядные организации с несколькими объектами",
      price: 4490, yearlyMonthly: 3592, yearlyTotal: 43104, trialDays: 0,
      objects: 5, employees: 15, priceBook: 200, estimates: 20, pd: 10, chat: 150,
      ocr: 100, legal: 40, marketplace: 3, cameras: 2, storageGb: 5,
      aiReset: 1500, extraGbPrice: 50, customDev: false, chatUnlimited: false },
    { code: "general_contractor", title: "Генподрядчик", audience: "Генподряд и техзаказчик на крупных стройках",
      price: 8990, yearlyMonthly: 7192, yearlyTotal: 86304, trialDays: 0,
      objects: 15, employees: 50, priceBook: -1, estimates: 60, pd: 30, chat: 500,
      ocr: 300, legal: 120, marketplace: 15, cameras: 4, storageGb: 20,
      aiReset: 3500, extraGbPrice: 50, customDev: true, chatUnlimited: false },
    { code: "developer", title: "Застройщик", audience: "Застройщики и девелоперы с портфелем объектов",
      price: 17990, yearlyMonthly: 14392, yearlyTotal: 172704, trialDays: 0,
      objects: -1, employees: -1, priceBook: -1, estimates: 150, pd: 75, chat: 1500,
      ocr: 1000, legal: 300, marketplace: -1, cameras: 8, storageGb: 100,
      aiReset: 8500, extraGbPrice: 50, customDev: true, chatUnlimited: true },
  ];

  var TARIFF_PLANS = TARIFF_MATRIX.map(function (plan) {
    return { code: plan.code, title: plan.title };
  });

  function tariffPlan(code) {
    var wanted = String(code || "").trim();
    return TARIFF_MATRIX.filter(function (plan) {
      return plan.code === wanted;
    })[0] || TARIFF_MATRIX[0];
  }

  function tariffTitle(code) {
    var found = TARIFF_PLANS.filter(function (plan) { return plan.code === code; })[0];
    return found ? found.title : (code || "Не задан");
  }

  function orgStatusPill(org) {
    if (org && org.is_blocked) return pill("Заблокирована", "bad");
    var until = Date.parse(String((org && org.access_until) || ""));
    if (Number.isFinite(until) && until < Date.now()) return pill("Доступ истёк", "warn");
    return pill("Активна", "ok");
  }

  function fmtDate(value) {
    var text = String(value || "");
    if (!text) return "—";
    return text.slice(0, 16).replace("T", " ");
  }

  function daysLeftFrom(value) {
    var ts = Date.parse(String(value || ""));
    if (!Number.isFinite(ts)) return 0;
    var diff = ts - Date.now();
    return diff <= 0 ? 0 : Math.floor(diff / 86400000);
  }

  function orgTariffBadge(org) {
    if (org && org.is_unlimited_override) return pill("Безлимит", "info");
    var days = daysLeftFrom(org && (org.plan_expires_at || org.access_until));
    if (!days) return pill("Только чтение", "bad");
    return pill("Осталось " + days + " дн.", days <= 3 ? "warn" : "ok");
  }

  /// V194.6.0 (ТЗ §5.2): панель ручного управления тарифом организации.
  function openOrgTariffModal(org) {
    if (!org) return;
    var planOptions = TARIFF_MATRIX.map(function (plan) {
      return '<option value="' + esc(plan.code) + '"' +
        ((org.plan_code || "trial") === plan.code ? " selected" : "") + ">" +
        esc(plan.title) + "</option>";
    }).join("");
    var until = String(org.plan_expires_at || org.access_until || "").slice(0, 10);
    var unlimited = !!org.is_unlimited_override;
    var extraGb = Math.max(0, Math.round(num(org.extra_storage_gb)));
    openModal("Тариф и доступы · " + (org.name || ("Организация " + org.id)),
      '<div class="form-row">' +
      '<label class="field"><span>Тариф</span><select id="ot-plan">' + planOptions + "</select></label>" +
      '<label class="field"><span>Период оплаты</span><select id="ot-period">' +
      '<option value="monthly"' + ((org.billing_period || "monthly") === "monthly" ? " selected" : "") + ">Помесячно</option>" +
      '<option value="yearly"' + (org.billing_period === "yearly" ? " selected" : "") + ">За год (−20 %)</option>" +
      "</select></label>" +
      '<label class="field"><span>Оплачено до</span>' +
      '<input type="date" id="ot-until" value="' + esc(until) + '" /></label>' +
      "</div>" +
      '<label class="flex mt-8" style="align-items:center;gap:8px;">' +
      '<input type="checkbox" id="ot-unlimited"' + (unlimited ? " checked" : "") + " />" +
      "<span><strong>Безлимит (для друзей / партнёров)</strong>" +
      '<div class="small muted">Снимает все ограничения лимитов и срока — можно включить даже на триале.</div></span></label>' +
      '<div class="form-row mt-8">' +
      '<label class="field"><span>+ ГБ хранилища сверх тарифа</span>' +
      '<input type="number" min="0" step="1" id="ot-gb" value="' + extraGb + '" /></label>' +
      '<label class="field"><span>Заметка суперадмина (видит только владелец)</span>' +
      '<input type="text" id="ot-note" value="' + esc(org.admin_tariff_note || "") + '" /></label>' +
      "</div>" +
      '<div class="flex mt-8" style="flex-wrap:wrap;gap:6px;">' +
      '<button class="btn btn-outline btn-sm" data-ot-extend="10" type="button">+10 дн.</button>' +
      '<button class="btn btn-outline btn-sm" data-ot-extend="30" type="button">+30 дн.</button>' +
      '<button class="btn btn-outline btn-sm" data-ot-extend="365" type="button">+365 дн.</button>' +
      '<button class="btn btn-outline btn-sm" id="ot-reset" type="button">Обнулить ИИ за месяц</button>' +
      "</div>" +
      '<div class="warn-box mt-16">ИНН: ' + esc(org.inn || "—") + " · КПП: " + esc(org.kpp || "—") +
      " · ОГРН: " + esc(org.ogrn || "—") + " · Сейчас: " + esc(tariffTitle(org.plan_code)) +
      " · " + (unlimited ? "безлимит" : "осталось " + daysLeftFrom(org.plan_expires_at) + " дн.") + "</div>" +
      '<div class="flex mt-16"><button class="btn btn-navy" id="ot-save" type="button">Сохранить</button></div>');

    async function apply(patch, successText) {
      var body = Object.assign({ p_org_id: num(org.id) }, patch);
      var res = await sb.rpc("superadmin_update_org_tariff", body);
      if (res.error) { toast("Не сохранено: " + res.error.message, 7000); return; }
      closeModal();
      toast(successText || "Тариф и доступы обновлены");
      renderRoute();
    }

    $all("[data-ot-extend]", $("#modal-body")).forEach(function (btn) {
      btn.addEventListener("click", function () {
        apply({ p_extend_days: Math.round(num(btn.getAttribute("data-ot-extend"))) },
          "Срок продлён на " + btn.textContent.trim());
      });
    });
    var resetBtn = $("#ot-reset");
    if (resetBtn) resetBtn.addEventListener("click", function () {
      // V195.2 (ТЗ §6.2): сброс НЕ стирает фактический расход — фиксируется
      // смещение (reset_offset_*) и запись в журнале org_usage_resets.
      var note = String(window.prompt(
        "Причина сброса лимитов ИИ (увидит владелец платформы):", "клиентский запрос") || "").trim();
      applyReset(note);
    });

    async function applyReset(note) {
      var res = await sb.rpc("superadmin_reset_org_usage",
        { p_org_id: num(org.id), p_note: note || null });
      if (res.error) { toast("Сброс не выполнен: " + res.error.message, 7000); return; }
      closeModal();
      toast("Лимиты ИИ сброшены: фактический расход сохранён, добавлено смещение сброса");
      renderRoute();
    }
    $("#ot-save").addEventListener("click", function () {
      var dateText = String($("#ot-until").value || "").trim();
      apply({
        p_plan_code: $("#ot-plan").value,
        p_billing_period: $("#ot-period").value,
        p_is_unlimited_override: !!$("#ot-unlimited").checked,
        p_plan_expires_at: dateText ? new Date(dateText + "T23:59:59Z").toISOString() : null,
        p_extra_storage_gb: Math.max(0, Math.round(num($("#ot-gb").value))),
        p_admin_note: String($("#ot-note").value || "").trim() || null,
      }, "Тариф обновлён: " + tariffTitle($("#ot-plan").value));
    });
  }

  async function toggleOrgBlock(org) {
    if (!org) return;
    var next = !org.is_blocked;
    var res = await sb.from("organizations").update({ is_blocked: next }).eq("id", org.id);
    if (res.error) { toast("Статус не изменён: " + res.error.message, 6000); return; }
    toast(next ? "Организация заблокирована" : "Организация разблокирована");
    renderRoute();
  }

  function openDeleteOrgModal(org) {
    if (!org) return;
    if (num(org.id) === num(state.orgId)) {
      toast("Свою организацию удалить нельзя", 6000);
      return;
    }
    openModal("Удалить организацию?",
      '<div class="warn-box">«' + esc(org.name || ("Организация " + org.id)) + "» (ИНН " +
      esc(org.inn || "—") + ") будет удалена вместе с проектами, сметами, чертежами и " +
      "приглашениями. Профили сотрудников останутся, но потеряют привязку к компании.</div>" +
      '<label class="field mt-16"><span>Введите название организации для подтверждения</span>' +
      '<input type="text" id="del-org-name" placeholder="' + esc(org.name || "") + '" /></label>' +
      '<div class="flex mt-16"><button class="btn btn-danger" id="del-org-confirm" type="button">Удалить организацию</button></div>');
    $("#del-org-confirm").addEventListener("click", async function () {
      var typed = String($("#del-org-name").value || "").trim();
      if (typed !== String(org.name || "").trim()) {
        toast("Название не совпадает — удаление отменено", 6000);
        return;
      }
      // Каскадная отвязка профилей выполняется в БД (ON DELETE SET NULL),
      // здесь дополнительно чистим приглашения по коду.
      try { await sb.from("org_invites").delete().eq("org_id", org.id); } catch (e) {}
      var res = await sb.from("organizations").delete().eq("id", org.id);
      if (res.error) { toast("Не удалось удалить: " + res.error.message, 7000); return; }
      closeModal();
      toast("Организация удалена");
      renderRoute();
    });
  }

  async function resetUserWebSessions(profileId) {
    if (!profileId) return;
    var res = await sb.from("web_qr_sessions")
      .update({ status: "revoked", access_token: null, refresh_token: null })
      .eq("user_id", profileId)
      .in("status", ["pending", "confirmed"]);
    if (res.error) { toast("Сессии не сброшены: " + res.error.message, 6000); return; }
    toast("Веб-сессии пользователя завершены");
  }

  function accountTypeTitle(type) {
    switch (String(type || "")) {
      case "employee": return "Сотрудник";
      case "brigadier": return "Бригадир / мастер";
      case "company_owner": return "Компания";
      default: return type || "—";
    }
  }

  /// V195.0.2 (ТЗ §4.2): надёжное ФИО пользователя платформы.
  /// Приоритет: profiles.full_name → employees.full_name → organizations.director_name.
  function adminResolvedName(profile, employees, orgsById) {
    var own = String((profile && profile.full_name) || "").trim();
    if (own) return own;
    var email = String((profile && profile.email) || "").trim().toLowerCase();
    var orgId = profile && profile.organization_id != null
      ? String(profile.organization_id) : "";
    var list = employees || [];
    for (var i = 0; i < list.length; i++) {
      var emp = list[i];
      if (!emp) continue;
      if (orgId && String(emp.organization_id == null ? "" : emp.organization_id) !== orgId) {
        continue;
      }
      var empEmail = String(emp.email || "").trim().toLowerCase();
      var empAuth = String(emp.auth_id || "").trim();
      var authMatches = empAuth && profile && String(profile.id || "") === empAuth;
      if ((email && empEmail === email) || authMatches) {
        var empName = String(emp.full_name || "").trim();
        if (empName) return empName;
      }
    }
    var org = orgId ? (orgsById || {})[orgId] : null;
    var director = String((org && org.director_name) || "").trim();
    if (director) return director;
    return "Без ФИО";
  }

  function adminUsersRows(profiles, orgs, employees) {
    var byId = {};
    (orgs || []).forEach(function (org) { byId[String(org.id)] = org; });
    if (!profiles.length) {
      return '<tr><td colspan="9" class="muted">Пользователей пока нет.</td></tr>';
    }
    return profiles.map(function (p) {
      var org = byId[String(p.organization_id)] || null;
      var orgName = (org && org.name) ||
        (p.organization_id ? "Организация " + p.organization_id : "—");
      var email = String(p.email || "");
      var fullName = String(p.full_name || "").trim() ||
        adminResolvedName(p, employees, byId);
      var isOwner = email.toLowerCase() === "rom61rus@yandex.ru";
      var isSelf = String(p.id) === String(state.userId);
      // V194.5 (ТЗ §5.2): «Регистрация» — дата создания аккаунта,
      // «Последний визит» — реальная активность (last_seen_at → last_login_at).
      var registered = fmtDate(p.created_at);
      var lastVisit = fmtDate(p.last_seen_at || p.created_at || "");
      var deleteBtn = (isOwner || isSelf)
        ? '<span class="small muted">' + (isOwner ? "владелец" : "вы") + "</span>"
        : '<button class="btn btn-danger btn-sm" data-user-del="' + esc(p.id) +
          '" data-user-email="' + esc(email) + '" data-user-name="' +
          esc(fullName) + '" type="button">Удалить</button>';
      return "<tr><td><strong>" + esc(fullName) + "</strong></td>" +
        "<td>" + esc(email) + "</td>" +
        "<td>" + esc(accountTypeTitle(p.account_type)) + "</td>" +
        "<td>" + esc(orgName) + "</td>" +
        "<td>" + esc(roleTitle(p.role)) + "</td>" +
        '<td class="small">' + esc(registered) + "</td>" +
        '<td class="small">' + esc(lastVisit) + "</td>" +
        '<td><button class="btn btn-outline btn-sm" data-user-sessions="' + esc(p.id) +
        '" type="button">Сбросить веб-сессии</button></td>' +
        "<td>" + deleteBtn + "</td></tr>";
    }).join("");
  }

  function adminUsersRowsLegacy(profiles, orgs) {
    var byId = {};
    (orgs || []).forEach(function (org) { byId[String(org.id)] = org.name || ""; });
    if (!profiles.length) {
      return '<tr><td colspan="7" class="muted">Пользователей пока нет.</td></tr>';
    }
    return profiles.map(function (p) {
      var orgName = byId[String(p.organization_id)] ||
        (p.organization_id ? "Организация " + p.organization_id : "—");
      return "<tr><td><strong>" + esc(p.full_name || "Без ФИО") + "</strong></td>" +
        "<td>" + esc(p.email || "") + "</td>" +
        "<td>" + esc(accountTypeTitle(p.account_type)) + "</td>" +
        "<td>" + esc(orgName) + "</td>" +
        "<td>" + esc(roleTitle(p.role)) + "</td>" +
        '<td class="small">' + esc(fmtDate(p.last_seen_at || p.created_at)) + "</td>" +
        '<td><button class="btn btn-outline btn-sm" data-user-sessions="' + esc(p.id) +
        '" type="button">Сбросить веб-сессии</button></td></tr>';
    }).join("");
  }


  // ═══════════ V192.7: «Профиль организации / Реквизиты» и брендинг ═══════════
  async function signedBrandingUrl(path) {
    if (!path) return "";
    if (/^https?:/i.test(path)) return path;
    try {
      var res = await sb.storage.from("org_branding").createSignedUrl(path, 3600);
      return res.error ? "" : ((res.data && res.data.signedUrl) || "");
    } catch (e) {
      return "";
    }
  }

  function orgField(id, label, value, placeholder) {
    return '<label class="field"><span>' + esc(label) + "</span>" +
      '<input type="text" id="' + id + '" value="' + esc(value || "") + '" placeholder="' +
      esc(placeholder || "") + '" /></label>';
  }

  async function renderOrgProfile(root) {
    root.innerHTML = '<div class="muted">Загрузка реквизитов организации…</div>';
    if (!(await requireAuth(root))) return;
    if (!state.orgId) {
      // V194.5.5-C2 (ТЗ §3): Демо-режим вместо тупика «Организация не привязана».
      if (orgMissing()) {
        renderNoOrgMode(root, {
          title: "Реквизиты доступны только организации",
          text: "Аккаунт работает без организации: реквизиты, фирменный бланк и тариф доступны " +
            "компаниям. Введите код приглашения или создайте свою организацию.",
        });
      } else {
        root.innerHTML = '<div class="card"><h3>Организация не привязана</h3>' +
          '<p class="small muted">Аккаунт частного мастера/бригадира работает без организации — ' +
          "реквизиты и фирменный бланк доступны компаниям.</p></div>";
      }
      return;
    }
    var res = await sb.from("organizations").select("*").eq("id", state.orgId).maybeSingle();
    if (res.error || !res.data) {
      root.innerHTML = '<div class="warn-box">Не удалось прочитать организацию: ' +
        esc(res.error ? res.error.message : "нет данных") + "</div>";
      return;
    }
    var org = res.data;
    state.orgRow = org;
    var bank = org.bank_details || {};
    var logoUrl = await signedBrandingUrl(org.logo_url);
    var letterheadUrl = await signedBrandingUrl(org.letterhead_url);

    root.innerHTML =
      '<div class="flex-between"><div><h2 class="section-title" style="margin:0;">Профиль организации</h2>' +
      '<p class="section-sub" style="margin:4px 0 0;">Реквизиты, подписант и фирменный бланк для КП и отчётов.</p></div>' +
      orgStatusPill(org) + "</div>" +
      '<div class="card mt-16"><h3>Реквизиты</h3><div class="form-row mt-8">' +
      orgField("org-name", "Название", org.name, "ООО «СтройИнвест»") +
      orgField("org-inn", "ИНН", org.inn, "10 или 12 цифр") +
      orgField("org-kpp", "КПП", org.kpp, "9 цифр") +
      orgField("org-ogrn", "ОГРН", org.ogrn, "13 или 15 цифр") +
      orgField("org-address", "Юридический адрес", org.legal_address, "город, улица, дом") +
      orgField("org-director", "ФИО подписанта", org.director_name, "Иванов Иван Иванович") +
      "</div>" +
      '<h3 class="mt-16">Банковские реквизиты</h3><div class="form-row mt-8">' +
      orgField("org-bank-name", "Банк", bank.bank_name, "ПАО Сбербанк") +
      orgField("org-bank-account", "Расчётный счёт", bank.account, "20 цифр") +
      orgField("org-bank-bik", "БИК", bank.bik, "9 цифр") +
      orgField("org-bank-corr", "Корр. счёт", bank.corr_account, "20 цифр") +
      "</div>" +
      '<div class="flex mt-16"><button class="btn btn-navy" id="org-save" type="button">Сохранить реквизиты</button>' +
      '<span class="small muted">Тариф: ' + esc(tariffTitle(org.tariff_plan)) + " · доступ до " +
      esc(fmtDate(org.access_until)) + "</span></div></div>" +
      '<div class="card mt-16"><h3>Логотип и фирменный бланк</h3>' +
      '<p class="small muted">PNG/JPG для логотипа, PDF/DOCX для бланка (до 5 МБ). ' +
      "Подставляются в шапку КП и сводных отчётов.</p>" +
      '<div class="grid grid-2 mt-8"><div>' +
      '<div class="small muted">Логотип</div>' +
      (logoUrl ? '<div class="mt-8"><img src="' + esc(logoUrl) + '" alt="Логотип" style="max-height:72px;border-radius:8px;" /></div>'
        : '<div class="small muted mt-8">не загружен</div>') +
      '<label class="field mt-8"><span>Загрузить логотип</span><input type="file" id="org-logo-file" accept="image/png,image/jpeg" /></label>' +
      "</div><div>" +
      '<div class="small muted">Фирменный бланк</div>' +
      (letterheadUrl ? '<div class="mt-8"><a href="' + esc(letterheadUrl) + '" target="_blank" rel="noopener">Открыть бланк</a></div>'
        : '<div class="small muted mt-8">не загружен</div>') +
      '<label class="field mt-8"><span>Загрузить бланк</span><input type="file" id="org-letterhead-file" accept=".pdf,.docx,application/pdf" /></label>' +
      "</div></div></div>";

    $("#org-save").addEventListener("click", saveOrgRequisites);
    var logoInput = $("#org-logo-file");
    if (logoInput) logoInput.addEventListener("change", function () {
      uploadOrgBranding("logo", logoInput.files && logoInput.files[0]);
    });
    var letterInput = $("#org-letterhead-file");
    if (letterInput) letterInput.addEventListener("change", function () {
      uploadOrgBranding("letterhead", letterInput.files && letterInput.files[0]);
    });
  }


  async function saveOrgRequisites() {
    var patch = {
      name: String($("#org-name").value || "").trim() || state.orgName,
      inn: String($("#org-inn").value || "").replace(/\D+/g, "") || null,
      kpp: String($("#org-kpp").value || "").replace(/\D+/g, "") || null,
      ogrn: String($("#org-ogrn").value || "").replace(/\D+/g, "") || null,
      legal_address: String($("#org-address").value || "").trim() || null,
      director_name: String($("#org-director").value || "").trim() || null,
      bank_details: {
        bank_name: String($("#org-bank-name").value || "").trim(),
        account: String($("#org-bank-account").value || "").replace(/\D+/g, ""),
        bik: String($("#org-bank-bik").value || "").replace(/\D+/g, ""),
        corr_account: String($("#org-bank-corr").value || "").replace(/\D+/g, ""),
      },
    };
    var res = await sb.from("organizations").update(patch).eq("id", state.orgId);
    if (res.error) { toast("Реквизиты не сохранены: " + res.error.message, 7000); return; }
    state.orgName = patch.name;
    renderSessionBadge();
    toast("Реквизиты организации сохранены");
    renderRoute();
  }

  async function uploadOrgBranding(kind, file) {
    if (!file) return;
    if (!state.orgId) { toast("Брендинг доступен только организации"); return; }
    var path = state.orgId + "/" + kind + "_" + makeSafeStorageFileName(file.name);
    var up = await sb.storage.from("org_branding")
      .upload(path, file, { upsert: true, contentType: file.type || undefined });
    if (up.error) { toast("Файл не загружен: " + up.error.message, 7000); return; }
    var patch = {};
    patch[kind === "logo" ? "logo_url" : "letterhead_url"] = path;
    var upd = await sb.from("organizations").update(patch).eq("id", state.orgId);
    if (upd.error) { toast("Файл загружен, но профиль не обновлён: " + upd.error.message, 7000); return; }
    toast(kind === "logo" ? "Логотип обновлён" : "Фирменный бланк обновлён");
    renderRoute();
  }

  // ═════════════ V192.7: приглашения сотрудников по коду (без ИНН) ═════════════
  function orgInviteCodeJs() {
    var alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    var code = "";
    for (var i = 0; i < 8; i++) {
      code += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
    }
    return code;
  }

  async function createOrgInvite() {
    if (!state.orgId) { toast("Приглашения доступны только организации"); return; }
    var expiresInput = $("#org-invite-expires");
    // V193.2: код всегда создаётся со стартовой ролью «Гость» (GUEST).
    var role = "GUEST";
    var code = orgInviteCodeJs();
    var dateText = expiresInput ? String(expiresInput.value || "").trim() : "";
    var expiresAt = dateText
      ? new Date(dateText + "T23:59:59Z").toISOString()
      : new Date(Date.now() + 14 * 86400 * 1000).toISOString();
    var res = await sb.from("org_invites").insert({
      org_id: state.orgId,
      code: code,
      role: role,
      created_by: state.userId,
      expires_at: expiresAt,
      // V193.10: по умолчанию код одноразовый и «сгорает» при активации.
      is_reusable: !!(document.getElementById("org-invite-reusable") || {}).checked,
    });
    if (res.error) { toast("Код не создан: " + res.error.message, 7000); return; }
    var link = "https://neyroplan.ru/#/join?code=" + code;
    var box = $("#org-invite-result");
    if (box) {
      box.innerHTML = '<strong>' + esc(code) + "</strong> · " + esc(roleTitle(role)) +
        ' · <a href="' + esc(link) + '" target="_blank" rel="noopener">ссылка для сотрудника</a>';
    }
    toast("Код приглашения создан: " + code, 6000);
  }

  async function copyOrgInvite(code) {
    try {
      await navigator.clipboard.writeText("https://neyroplan.ru/#/join?code=" + code);
      toast("Ссылка скопирована");
    } catch (e) {
      toast("Код: " + code, 6000);
    }
  }



  // ═════════ V192.7: трёхветочная регистрация с E-mail OTP и согласиями ═════════
  var REG_BRANCHES = [
    { code: "company_owner", title: "Компания (ООО / ИП)" },
    { code: "employee", title: "Сотрудник компании" },
    { code: "brigadier", title: "Частный мастер / Бригадир" },
  ];

  var SPECIALIZATIONS = [
    "Монолит и ж/б работы",
    "Кровля и фасады",
    "Отделка помещений",
    "Электрика и слаботочные сети",
    "Сантехника и отопление",
    "Вентиляция и кондиционирование",
    "Благоустройство и дороги",
    "Демонтаж и подготовка",
  ];

  function regState() {
    if (!state.reg) {
      state.reg = {
        account_type: "company_owner",
        email: "",
        invite_code: "",
        plan_code: "",
        otpSent: false,
        lookup: null,
        // V194.6.3: явный шаг окна регистрации «form» → «otp» → «password».
        // Раньше после verifyOtp ошибка «Задайте пароль…» уходила только в тост,
        // и пользователь оставался на экране без полей ввода пароля.
        step: "form",
        form: null,
        pending: null,
        otpVerified: false,
        otpTimer: null,
        otpLeft: 0,
        completed: false,
        // V194.6.3 (доп.): окно нельзя закрыть, пока не задан пароль.
        locked: false,
        // V194.6.3b: защита от двойной отправки кода (скрытый 429).
        sending: false,
        // V194.6.5: занятый ИНН — блокируем переход к Шагу 3.
        innTaken: "",
      };
    }
    return state.reg;
  }

  // ── V194.6.3: уведомления, «занятые» кнопки и таймер повторной отправки ──
  var REG_OTP_COOLDOWN = 60;
  var REG_PASSWORD_MIN = 6;
  // V194.6.3 (доп.): черновик регистрации живёт под ключом np_pending_reg.
  var REG_PENDING_KEY = "np_pending_reg";
  var REG_PENDING_LEGACY_KEY = "neuroplan.reg.pending";
  // V194.6.4: резервный канал, если шлюз ещё не знает send_otp или нет ключа Resend.
  var SEND_OTP_FALLBACK = ["unknown_action", "resend_not_configured",
    "edge_unavailable", "edge_not_configured", "empty_response",
    "resend_failed", "otp_generate_failed", "prepare_user_failed",
    "generate_link_unreachable", "resend_unreachable"];
  var REG_PENDING_TTL_MS = 12 * 3600 * 1000;
  // V194.6.5: занятый ИНН — текст совпадает со шлюзом registration-gateway.
  var REG_INN_TAKEN_TEXT = "Организация с таким ИНН уже зарегистрирована. Попросите " +
    "руководителя добавить вас в разделе „Организация“ или укажите другой ИНН.";
  // V194.7.1: идёт запись регистрации (complete_registration) — параллельный
  // ремонт «Команды» (ensure_my_employee) в этот момент запрещён, иначе люди
  // попадают в пустую организацию-черновик.
  var registrationInFlight = false;

  /// Блок уведомлений прямо в окне регистрации: error / info / ok.
  function regNotice(kind, text) {
    var node = $("#reg-notice");
    if (!node) return;
    if (!text) {
      node.className = "reg-notice hidden";
      node.innerHTML = "";
      return;
    }
    node.className = "reg-notice reg-notice--" + (kind || "info");
    node.innerHTML = esc(text);
  }

  function regStopOtpTimer() {
    var reg = regState();
    if (reg.otpTimer) {
      clearInterval(reg.otpTimer);
      reg.otpTimer = null;
    }
  }

  /// Обратный отсчёт повторной отправки кода: «Запросить новый код через N сек».
  function regStartOtpTimer(seconds) {
    var reg = regState();
    regStopOtpTimer();
    reg.otpLeft = Math.max(0, Math.round(num(seconds) || REG_OTP_COOLDOWN));
    regPaintResend();
    reg.otpTimer = setInterval(function () {
      var current = regState();
      current.otpLeft = Math.max(0, num(current.otpLeft) - 1);
      regPaintResend();
      if (current.otpLeft <= 0) regStopOtpTimer();
    }, 1000);
  }

  function regPaintResend() {
    var reg = regState();
    var btn = $("#reg-resend");
    if (!btn) return;
    var left = num(reg.otpLeft);
    if (left > 0) {
      btn.disabled = true;
      btn.textContent = "Запросить новый код через " + Math.ceil(left) + " сек";
    } else {
      btn.disabled = false;
      btn.textContent = "Запросить новый код";
    }
  }

  /// Подсветка кнопки «Запросить новый код», когда код истёк или не принят.
  function regHighlightResend() {
    var btn = $("#reg-resend");
    if (!btn) return;
    btn.classList.add("is-attention");
    try { btn.scrollIntoView({ block: "nearest" }); } catch (e) {}
  }

  function regIsRateLimited(error) {
    var status = num(error && (error.status || error.statusCode));
    var text = String((error && (error.code || "")) || "") + " " +
      String((error && error.message) || "");
    return status === 429 || /rate limit|too many|429/i.test(text);
  }

  function regSendOtpErrorText(error) {
    if (regIsRateLimited(error)) {
      return "Слишком частые запросы. Подождите 60 секунд и запросите код снова.";
    }
    var message = String((error && error.message) || error || "").trim();
    if (/invalid.*email|unable to validate email|email address .* invalid/i.test(message)) {
      return "Проверьте e-mail: сервер не принял адрес.";
    }
    if (/fetch|network|load failed|timeout/i.test(message)) {
      return "Нет связи с сервером. Проверьте интернет и повторите — данные формы сохранены.";
    }
    return message || "Код не отправлен. Попробуйте ещё раз через минуту.";
  }

  function regVerifyErrorText(error) {
    var message = String((error && error.message) || error || "").trim();
    var code = String((error && error.code) || "") + " " + message;
    if (/otp_expired|expired|invalid|has expired|недействит/i.test(code)) {
      return "Код истёк или уже использован. Запросите новый код.";
    }
    if (regIsRateLimited(error)) {
      return "Слишком частые запросы. Подождите 60 секунд и запросите код снова.";
    }
    if (/fetch|network|load failed|timeout/i.test(message)) {
      return "Нет связи с сервером. Проверьте интернет и повторите.";
    }
    return message || "Код не принят. Проверьте цифры из письма.";
  }

  /// Черновик регистрации: позволяет вернуться к шагу пароля после перезагрузки.
  /// V194.6.3 (доп.): ключ np_pending_reg, старый ключ читается для миграции.
  function regSavePending(form) {
    try {
      window.localStorage.setItem(REG_PENDING_KEY, JSON.stringify({
        form: form || {},
        email: String((form && form.email) || ""),
        saved_at: Date.now(),
      }));
    } catch (e) { /* приватный режим — продолжаем без восстановления */ }
  }

  function regReadPending() {
    var parsed = null;
    var usedLegacy = false;
    try {
      var raw = window.localStorage.getItem(REG_PENDING_KEY);
      if (!raw) {
        raw = window.localStorage.getItem(REG_PENDING_LEGACY_KEY);
        usedLegacy = !!raw;
      }
      if (!raw) return null;
      parsed = JSON.parse(raw);
    } catch (e) {
      return null;
    }
    if (!parsed || !parsed.form || !parsed.form.email) return null;
    if (Date.now() - num(parsed.saved_at) > REG_PENDING_TTL_MS) {
      regClearPending();
      return null;
    }
    if (usedLegacy) regSavePending(parsed.form);
    return parsed.form;
  }

  function regClearPending() {
    try { window.localStorage.removeItem(REG_PENDING_KEY); } catch (e) {}
    try { window.localStorage.removeItem(REG_PENDING_LEGACY_KEY); } catch (e) {}
  }

  /// V194.6.3 (доп.): незавершённая регистрация по флагам user_metadata.
  /// Существующие пользователи (флагов нет) не затрагиваются.
  function isPendingRegistrationMeta(meta) {
    if (!meta || typeof meta !== "object") return false;
    return meta.pending_registration === true || meta.password_set === false;
  }

  /// Город без служебных префиксов («г. Москва» → «Москва»), с ручной правкой.
  function regCityClean(raw) {
    return String(raw == null ? "" : raw).trim()
      .replace(/^(?:г(?:ород)?\.?\s+)/i, "")
      .replace(/^(?:г\.\s*)/i, "")
      .trim();
  }

  async function invokeRegistration(body) {
    try {
      var res = await sb.functions.invoke(CFG.registrationFunction || "registration-gateway", { body: body });
      if (res.error) {
        var ctx = res.error.context;
        if (ctx && typeof ctx.json === "function") {
          try { return await ctx.json(); } catch (e) {}
        }
        return { ok: false, error: res.error.message || "edge_unavailable" };
      }
      return res.data || { ok: false, error: "empty_response" };
    } catch (e) {
      var errCtx = e && e.context;
      if (errCtx && typeof errCtx.json === "function") {
        try { return await errCtx.json(); } catch (e2) {}
      }
      return { ok: false, error: (e && e.message) || "edge_unavailable" };
    }
  }

  function openRegistration(branch, inviteCode, planCode) {
    var reg = regState();
    reg.account_type = branch || "company_owner";
    reg.invite_code = String(inviteCode || reg.invite_code || "");
    reg.plan_code = String(planCode || reg.plan_code || "");
    reg.otpSent = false;
    openModal("Регистрация в НейроПлане", '<div id="reg-body"></div>', "reg");
    // V194.6.3 (доп.): незавершённая регистрация по user_metadata — сразу пароль.
    if (state.userId && state.pendingReg) {
      enforceRegistrationPasswordStep();
      return;
    }
    // V194.6.3: если OTP уже подтверждён, а пароль ещё не задан — сразу шаг пароля.
    var pending = regReadPending();
    if (state.userId && pending &&
        String(pending.email || "").trim().toLowerCase() ===
        String(state.userEmail || "").trim().toLowerCase()) {
      reg.form = pending;
      reg.pending = pending;
      reg.email = String(pending.email || state.userEmail || "");
      reg.account_type = pending.account_type || reg.account_type;
      reg.otpVerified = true;
      renderPasswordStep(reg.email);
      return;
    }
    renderRegistrationForm();
  }

  function regField(id, label, type, value, placeholder) {
    return '<label class="field"><span>' + esc(label) + "</span>" +
      '<input type="' + (type || "text") + '" id="' + id + '" value="' + esc(value || "") +
      '" placeholder="' + esc(placeholder || "") + '" /></label>';
  }

  function regConsentRow(id, text, checked) {
    return '<label class="consent-row">' +
      '<input type="checkbox" id="' + id + '"' + (checked ? " checked" : "") + " />" +
      '<span class="small">' + text + "</span></label>";
  }

  function regFormValue(key, fallback) {
    var cached = (regState().form || {})[key];
    if (cached != null && String(cached) !== "") return String(cached);
    return fallback == null ? "" : String(fallback);
  }

  function renderRegistrationForm() {
    var reg = regState();
    var box = $("#reg-body");
    if (!box) return;
    var tabs = REG_BRANCHES.map(function (branch) {
      var active = branch.code === reg.account_type;
      return '<button class="btn ' + (active ? "btn-navy" : "btn-outline") + ' btn-sm" data-reg-branch="' +
        branch.code + '" type="button">' + esc(branch.title) + "</button>";
    }).join(" ");
    // V194.6.3: перед перерисовкой запоминаем введённое, чтобы смена ветки
    // аккаунта не стирала данные пользователя.
    if ($("#reg-email") || $("#reg-inn")) {
      reg.form = Object.assign({}, reg.form || {}, regReadForm());
    }
    reg.step = "form";
    var cached = reg.form || {};
    var cachedConsents = (cached && cached.consents) || {};
    var fields = "";
    if (reg.account_type === "company_owner") {
      fields =
        '<div class="reg-inn-row mt-8">' +
        regField("reg-inn", "ИНН организации", "text",
          regFormValue("inn", reg.lookup ? reg.lookup.inn : ""), "10 или 12 цифр") +
        '<button class="btn btn-outline reg-inn-check" id="reg-inn-check" type="button">Проверить ИНН</button>' +
        "</div>" +
        '<div class="small mt-8" id="reg-inn-status"></div>' +
        '<div class="reg-grid reg-grid--2 mt-8">' +
        regField("reg-org-name", "Название организации", "text",
          regFormValue("org_name", reg.lookup ? reg.lookup.name : ""), "ООО «СтройИнвест»") +
        regField("reg-director", "ФИО руководителя", "text",
          regFormValue("director_name", reg.lookup ? reg.lookup.director_name : ""), "Иванов Иван Иванович") +
        "</div>";
    } else if (reg.account_type === "employee") {
      fields =
        '<div class="reg-grid reg-grid--2 mt-8">' +
        regField("reg-invite", "Код приглашения от руководителя", "text",
          regFormValue("invite_code", reg.invite_code), "6–12 символов") +
        regField("reg-fullname", "ФИО", "text", regFormValue("full_name", ""), "Петров Пётр Петрович") +
        "</div>" +
        '<p class="small muted mt-8">Код выдаёт руководитель в разделе «Команда». ИНН не нужен.</p>';
    } else {
      var specOptions = SPECIALIZATIONS.map(function (item) {
        return "<option>" + esc(item) + "</option>";
      }).join("");
      fields =
        '<div class="reg-grid reg-grid--2 mt-8">' +
        regField("reg-fullname", "ФИО", "text", regFormValue("full_name", ""), "Сидоров Иван Петрович") +
        "<label class=\"field\"><span>Специализация</span><select id=\"reg-spec\">" +
        specOptions + "</select></label>" +
        "</div>" +
        '<div class="reg-grid reg-grid--2 mt-8">' +
        regField("reg-brigade", "Размер бригады", "number", regFormValue("brigade_size", "1"), "1") +
        "</div>";
    }
    var common =
      '<div class="reg-grid reg-grid--3 mt-8">' +
      regField("reg-email", "E-mail", "email", regFormValue("email", reg.email), "master@company.ru") +
      regField("reg-phone", "Телефон", "tel", regFormValue("phone", ""), "+7 900 000-00-00") +
      regField("reg-city", "Город", "text", regFormValue("city", ""), "Москва") +
      "</div>";
    var catalogConsent = reg.account_type === "brigadier"
      ? regConsentRow("reg-consent-catalog",
        "Даю согласие на публикацию моих контактов и специализации в каталоге подрядчиков " +
        "для заказчиков платформы (ст. 10.1 152-ФЗ).", cachedConsents.public_catalog_10_1)
      : "";
    var hasSession = reg.otpVerified === true && !!state.userId;
    box.innerHTML =
      (reg.plan_code
        ? '<div class="pricing-selected">Выбран тариф: <strong>' +
          esc(tariffTitle(reg.plan_code)) + "</strong> — платформа работает в режиме открытого " +
          "тестирования: регистрация бесплатная, онлайн-оплата будет подключена позднее.</div>"
        : "") +
      '<p class="small muted">Выберите тип аккаунта — от него зависит набор данных и демо-доступ.</p>' +
      '<div class="flex mt-8">' + tabs + "</div>" +
      fields + common +
      '<div class="mt-16 reg-consents">' +
      regConsentRow("reg-consent-terms",
        "Принимаю Условия использования и Политику конфиденциальности (обязательно).",
        cachedConsents.terms_privacy) +
      regConsentRow("reg-consent-pdn",
        "Даю согласие на обработку моих персональных данных (ФИО, телефон, e-mail) " +
        "в соответствии с 152-ФЗ (обязательно).", cachedConsents.pdn_processing) +
      catalogConsent +
      "</div>" +
      '<div id="reg-notice" class="reg-notice hidden" role="alert"></div>' +
      '<div class="reg-actions">' +
      '<button class="btn btn-navy reg-action" id="reg-send-otp" type="button">' +
      (hasSession ? "Далее: задать пароль" : "Получить код на e-mail") + "</button>" +
      "</div>" +
      '<p class="small muted mt-8 reg-sender-note">Код подтверждения приходит письмом с адреса ' +
      "<strong>noreply@neyroplan.ru</strong>.</p>";

    $all("[data-reg-branch]", box).forEach(function (btn) {
      btn.addEventListener("click", function () {
        var reg2 = regState();
        reg2.form = Object.assign({}, reg2.form || {}, regReadForm());
        reg2.account_type = btn.getAttribute("data-reg-branch");
        renderRegistrationForm();
      });
    });
    var checkBtn = $("#reg-inn-check");
    if (checkBtn) checkBtn.addEventListener("click", regLookupInn);
    var sendBtn = $("#reg-send-otp");
    if (sendBtn) sendBtn.addEventListener("click", regSendOtp);
    // V194.6.5: занятый ИНН остаётся подсвеченным после перерисовки формы.
    if (reg.account_type === "company_owner" && reg.lookup &&
        reg.lookup.already_registered === true &&
        String(regFormValue("inn", "")).replace(/\D+/g, "") ===
          String(reg.lookup.inn || "")) {
      regShowInnTaken(false);
    }
  }


  function regReadForm() {
    var reg = regState();
    var cache = reg.form || {};
    var cachedConsents = cache.consents || {};
    function val(id, key) {
      var node = $("#" + id);
      if (node) return String(node.value || "").trim();
      return String(cache[key] == null ? "" : cache[key]).trim();
    }
    function checked(id, key) {
      var node = $("#" + id);
      if (node) return !!node.checked;
      return !!cachedConsents[key];
    }
    return {
      account_type: reg.account_type,
      full_name: val("reg-fullname", "full_name"),
      email: val("reg-email", "email"),
      phone: val("reg-phone", "phone"),
      city: val("reg-city", "city"),
      inn: val("reg-inn", "inn").replace(/\D+/g, ""),
      org_name: val("reg-org-name", "org_name"),
      director_name: val("reg-director", "director_name"),
      invite_code: (val("reg-invite", "invite_code")).toUpperCase(),
      plan_code: reg.plan_code || "",
      specialization: val("reg-spec", "specialization"),
      brigade_size: Math.max(1, Math.round(num(val("reg-brigade", "brigade_size") || "1"))),
      consents: {
        terms_privacy: checked("reg-consent-terms", "terms_privacy"),
        pdn_processing: checked("reg-consent-pdn", "pdn_processing"),
        public_catalog_10_1: checked("reg-consent-catalog", "public_catalog_10_1"),
      },
      user_agent: String((window.navigator && window.navigator.userAgent) || "").slice(0, 300),
    };
  }

  async function regLookupInn() {
    var inn = String(($("#reg-inn") && $("#reg-inn").value) || "").replace(/\D+/g, "");
    var statusNode = $("#reg-inn-status");
    if (!inn) {
      regNotice("error", "Введите ИНН организации — 10 цифр (ЮЛ) или 12 цифр (ИП).");
      return;
    }
    if (statusNode) statusNode.innerHTML = '<span class="pill pill-info">Проверяем ИНН…</span>';
    var data = await invokeRegistration({ action: "lookup_inn", inn: inn });
    if (!data || data.ok !== true) {
      if (statusNode) {
        statusNode.innerHTML = '<span class="pill pill-bad">' +
          esc((data && (data.message || data.error)) || "ИНН не проверен") + "</span>";
      }
      return;
    }
    var reg = regState();
    reg.lookup = data;
    reg.innTaken = data.already_registered ? String(data.inn || inn) : "";
    var innNode = $("#reg-inn");
    if (innNode) innNode.classList.toggle("reg-input-warn", data.already_registered === true);
    // V194.5.5-C2.1: автозаполнение названия и ФИО руководителя по DaData.
    // Ручной ввод не затирается: поле перезаписывается, только если оно пустое
    // или содержит прошлое автозначение.
    var auto = reg.innAuto || (reg.innAuto = { name: "", director: "", city: "" });
    if (!auto.city) auto.city = "";
    var details = [];
    if (data.name) details.push(data.name);
    if (data.kpp) details.push("КПП " + data.kpp);
    if (data.ogrn) details.push("ОГРН " + data.ogrn);
    if (data.status) details.push(String(data.status));
    if (data.already_registered) {
      reg.innTaken = String(data.inn || inn);
      if (statusNode) {
        statusNode.innerHTML = '<div class="reg-inn-warning">' +
          esc(REG_INN_TAKEN_TEXT) + "</div>";
      }
    } else if (data.manual_fill) {
      if (statusNode) {
        statusNode.innerHTML = '<span class="pill pill-info">Контрольная сумма верна. ' +
          "DaData недоступна — заполните название и руководителя вручную</span>";
      }
    } else {
      if (statusNode) {
        statusNode.innerHTML = '<span class="pill pill-ok">' +
          esc(details.join(" · ") || "Организация найдена") + "</span>";
      }
    }
    applyAutoField($("#reg-org-name"), data.name, auto.name);
    if (data.name) auto.name = String(data.name);
    applyAutoField($("#reg-director"), data.director_name, auto.director);
    if (data.director_name) auto.director = String(data.director_name);
    // V194.6.3: город из DaData подставляется в поле «Город» с ручной правкой.
    var cityFromInn = regCityClean(data.city);
    if (cityFromInn) {
      applyAutoField($("#reg-city"), cityFromInn, auto.city);
      auto.city = cityFromInn;
      if (details.indexOf(cityFromInn) < 0) details.push(cityFromInn);
      if (statusNode && !data.already_registered && !data.manual_fill) {
        statusNode.innerHTML = '<span class="pill pill-ok">' +
          esc(details.filter(Boolean).join(" · ") || "Организация найдена") + "</span>";
      }
    }
  }

  /// V194.6.5: проверка занятости ИНН до отправки кода — на Шаг 3 с занятым
  /// ИНН пользователь не попадает.
  async function regInnAlreadyRegistered(inn) {
    var reg = regState();
    var value = String(inn || "").replace(/\D+/g, "");
    if (!value) return false;
    if (reg.lookup && String(reg.lookup.inn || "") === value) {
      return reg.lookup.already_registered === true;
    }
    var data = await invokeRegistration({ action: "lookup_inn", inn: value });
    if (data && data.ok === true) {
      reg.lookup = data;
      reg.innTaken = data.already_registered ? value : "";
      return data.already_registered === true;
    }
    return false;
  }

  /// V194.6.5: понятное предупреждение рядом с полем ИНН (не тост).
  function regShowInnTaken(focus) {
    var statusNode = $("#reg-inn-status");
    if (statusNode) {
      statusNode.innerHTML = '<div class="reg-inn-warning">' +
        esc(REG_INN_TAKEN_TEXT) + "</div>";
    }
    var innNode = $("#reg-inn");
    if (innNode) {
      innNode.classList.add("reg-input-warn");
      if (focus) innNode.focus();
    }
  }

  /// Заполняет поле, если оно пустое или содержит прошлое автозначение.
  function applyAutoField(node, next, previous) {
    if (!node || !next) return;
    var current = String(node.value || "").trim();
    if (current && current !== String(previous || "")) return;
    node.value = String(next);
  }

  async function regSendOtp() {
    var reg = regState();
    // V194.6.3b: защита от двойного клика/Enter — иначе скрытый 429 rate limit.
    if (reg.sending === true) return;
    // V194.6.3: сессия уже есть (OTP подтверждён) — сразу к шагу пароля.
    if (reg.otpVerified === true) {
      var cachedForm = regReadForm();
      reg.form = cachedForm;
      reg.pending = cachedForm;
      renderPasswordStep(reg.email || cachedForm.email);
      return;
    }
    var form = regReadForm();
    reg.form = form;
    if (!form.consents.terms_privacy || !form.consents.pdn_processing) {
      regNotice("error",
        "Отметьте оба обязательных согласия: Условия/Политика и обработка персональных данных (152-ФЗ).");
      return;
    }
    if (!form.email || form.email.indexOf("@") < 0) {
      regNotice("error", "Укажите корректный e-mail — на него придёт код подтверждения.");
      return;
    }
    if (form.account_type === "company_owner" && form.inn.length !== 10 && form.inn.length !== 12) {
      regNotice("error", "ИНН организации — 10 цифр (ЮЛ) или 12 цифр (ИП).");
      return;
    }
    // V194.6.5: занятый ИНН отсекается на Шаге 1 — код не отправляется.
    if (form.account_type === "company_owner") {
      var innBusy = await regInnAlreadyRegistered(form.inn);
      if (innBusy) {
        regShowInnTaken(true);
        regNotice("error", REG_INN_TAKEN_TEXT);
        return;
      }
    }
    if (form.account_type === "employee" && form.invite_code.length < 6) {
      regNotice("error", "Код приглашения — не короче 6 символов.");
      return;
    }
    var btn = $("#reg-send-otp");
    if (btn) { btn.disabled = true; btn.textContent = "Отправляем код..."; }
    regNotice("info", "Отправляем код подтверждения на " + form.email + "…");
    // V194.6.3 (доп.): реквизиты регистрации сохраняем ДО сетевого вызова —
    // в user_metadata (чтобы триггер не создал заглушку «Компания …») и в
    // localStorage np_pending_reg (на случай перезагрузки страницы).
    var pendingForm = {
      account_type: form.account_type,
      email: String(form.email).trim(),
      full_name: form.full_name,
      phone: form.phone,
      city: form.city,
      inn: form.inn,
      org_name: form.org_name,
      company_name: form.org_name,
      director_name: form.director_name,
      invite_code: form.invite_code,
      specialization: form.specialization,
      brigade_size: form.brigade_size,
      plan_code: form.plan_code,
      consents: form.consents,
      user_agent: form.user_agent,
    };
    regSavePending(pendingForm);
    var otpData = {
      pending_registration: true,
      password_set: false,
      company_name: pendingForm.company_name || "",
      inn: pendingForm.inn || "",
      director_name: pendingForm.director_name || "",
      full_name: pendingForm.full_name || pendingForm.director_name || "",
      phone: pendingForm.phone || "",
      city: pendingForm.city || "",
      account_type: pendingForm.account_type || "company_owner",
    };
    reg.sending = true;
    if (btn) btn.disabled = true;
    // V194.6.4: ОДИН запрос к шлюзу — он сам генерирует 6-значный код
    // (admin generate_link, type=magiclink) и отправляет письмо напрямую
    // через Resend. Лимит писем Supabase Auth (60 секунд) не участвует.
    var failure = "";
    var viaFallback = false;
    try {
      var sent = await invokeRegistration({
        action: "send_otp",
        email: pendingForm.email,
        full_name: otpData.full_name,
        data: otpData,
      });
      if (!(sent && sent.ok === true && sent.sent === true)) {
        var sentCode = String((sent && sent.error) || "");
        if (SEND_OTP_FALLBACK.indexOf(sentCode) >= 0) {
          // Резервный канал (шлюз ещё не задеплоен или нет ключа Resend):
          // прежняя схема prepare_email + signInWithOtp.
          viaFallback = true;
          var prepared = await invokeRegistration({
            action: "prepare_email",
            email: pendingForm.email,
            data: otpData,
          });
          var res = await sb.auth.signInWithOtp({
            email: pendingForm.email,
            options: {
              shouldCreateUser: !(prepared && prepared.ok === true),
              data: otpData,
            },
          });
          if (res.error) failure = regSendOtpErrorText(res.error);
        } else if (sentCode === "invalid_email") {
          failure = "Укажите корректный e-mail — на него придёт код подтверждения.";
        } else {
          failure = String((sent && (sent.message || sent.error)) ||
            "Код не отправлен. Повторите через минуту.");
        }
      }
    } catch (e) {
      failure = "Нет связи с сервером. Проверьте интернет и повторите — данные формы сохранены.";
    } finally {
      reg.sending = false;
      if (btn) btn.disabled = false;
    }
    if (failure) {
      if (btn) btn.textContent = "Получить код на e-mail";
      regNotice("error", failure);
      return;
    }
    reg.email = pendingForm.email;
    reg.pending = pendingForm;
    reg.otpSent = true;
    regSavePending(pendingForm);
    renderOtpStep(reg.email);
    regStartOtpTimer(REG_OTP_COOLDOWN);
    regNotice("ok", "Код отправлен на " + reg.email +
      (viaFallback ? " (резервный канал). " : ". ") +
      "Письмо приходит с адреса noreply@neyroplan.ru — проверьте папку «Спам», если его не видно.");
  }

  function renderOtpStep(email) {
    var box = $("#reg-body");
    if (!box) return;
    var reg = regState();
    reg.step = "otp";
    box.innerHTML =
      '<div class="reg-step-head"><span class="reg-step-badge">Шаг 2 из 3</span>' +
      "<h4>Подтвердите e-mail</h4>" +
      '<p class="small muted">Код отправлен на <strong>' + esc(email) + "</strong>. " +
      "Введите 6 цифр из письма — письмо приходит с адреса " +
      "<strong>noreply@neyroplan.ru</strong>.</p></div>" +
      '<div id="reg-notice" class="reg-notice hidden" role="alert"></div>' +
      '<label class="field mt-8"><span>Код из письма</span>' +
      '<input type="text" id="reg-otp" inputmode="numeric" maxlength="6" placeholder="000000" ' +
      'autocomplete="one-time-code" /></label>' +
      '<div class="reg-actions">' +
      '<button class="btn btn-navy reg-action" id="reg-verify" type="button">Подтвердить код</button>' +
      '<button class="btn btn-outline reg-action-secondary" id="reg-resend" type="button">' +
      "Запросить новый код</button>" +
      '<button class="btn btn-outline reg-action-secondary" id="reg-back" type="button">' +
      "Изменить данные</button>" +
      "</div>";
    $("#reg-verify").addEventListener("click", regVerifyOtp);
    $("#reg-resend").addEventListener("click", function () {
      regNotice("info", "Запрашиваем новый код…");
      regSendOtp();
    });
    $("#reg-back").addEventListener("click", renderRegistrationForm);
    var otpInput = $("#reg-otp");
    if (otpInput) {
      otpInput.addEventListener("keydown", function (event) {
        if (event && event.key === "Enter") regVerifyOtp();
      });
    }
    regPaintResend();
  }

  async function regVerifyOtp() {
    var reg = regState();
    var code = String(($("#reg-otp") && $("#reg-otp").value) || "").trim();
    var email = String(reg.email || "").trim();
    if (!email) {
      regNotice("error", "Не найден e-mail регистрации — начните оформление заново.");
      return;
    }
    if (!/^[0-9]{6}$/.test(code)) {
      regNotice("error", "Код — ровно 6 цифр из письма.");
      return;
    }
    var btn = $("#reg-verify");
    if (btn) { btn.disabled = true; btn.textContent = "Проверяем..."; }
    regNotice("info", "Проверяем код…");
    var verify = await sb.auth.verifyOtp({ email: email, token: code, type: "magiclink" });
    if (verify.error) {
      // Фоллбэк: токен из admin generate_link принимается и типом «email»
      // (в части версий GoTrue magiclink/email — синонимы).
      var fallback = await sb.auth.verifyOtp({ email: email, token: code, type: "email" });
      if (!fallback.error) verify = fallback;
      else verify = { error: verify.error };
    }
    if (verify.error) {
      if (btn) { btn.disabled = false; btn.textContent = "Подтвердить код"; }
      regNotice("error", regVerifyErrorText(verify.error));
      regHighlightResend();
      return;
    }
    if (btn) { btn.disabled = false; btn.textContent = "Подтвердить код"; }
    regStopOtpTimer();
    reg.otpVerified = true;
    reg.email = email;
    var form = reg.pending || regReadForm();
    form.email = email;
    reg.form = form;
    reg.pending = form;
    regSavePending(form);
    // V194.6.3 (критический фикс): после успешного verifyOtp всегда открывается
    // шаг «Задайте пароль для аккаунта» — без него регистрация не завершается.
    renderPasswordStep(email);
    regNotice("ok", "Почта подтверждена. Остался последний шаг — придумайте пароль.");
  }

  // ── V194.6.3: явный шаг «Задайте пароль для аккаунта» ──
  function renderPasswordStep(email) {
    var box = $("#reg-body");
    if (!box) return;
    var reg = regState();
    reg.step = "password";
    var mail = String(email || reg.email || state.userEmail || "").trim();
    if (mail) reg.email = mail;
    box.innerHTML =
      '<div class="reg-step-head"><span class="reg-step-badge">Шаг 3 из 3</span>' +
      "<h4>Задайте пароль для аккаунта</h4>" +
      '<p class="small muted">Почта <strong>' + esc(mail) + "</strong> подтверждена. " +
      "Пароль нужен для входа с компьютера и со смартфона — запишите его.</p></div>" +
      '<div id="reg-notice" class="reg-notice hidden" role="alert"></div>' +
      '<label class="field"><span>Придумайте пароль</span>' +
      '<div class="reg-pwd-row">' +
      '<input type="password" id="reg-password" autocomplete="new-password" ' +
      'placeholder="Минимум 6 символов" />' +
      '<button class="btn btn-outline btn-sm reg-pwd-toggle" id="reg-password-eye" ' +
      'type="button">Показать</button></div></label>' +
      '<label class="field"><span>Повторите пароль</span>' +
      '<div class="reg-pwd-row">' +
      '<input type="password" id="reg-password2" autocomplete="new-password" ' +
      'placeholder="Повторите пароль" />' +
      '<button class="btn btn-outline btn-sm reg-pwd-toggle" id="reg-password2-eye" ' +
      'type="button">Показать</button></div></label>' +
      '<p class="small muted" id="reg-password-hint">Проверка перед сохранением: ' +
      "не короче 6 символов и оба поля совпадают.</p>" +
      '<div class="reg-actions">' +
      '<button class="btn btn-navy reg-action" id="reg-save-password" type="button">' +
      "Сохранить пароль и завершить регистрацию</button>" +
      (reg.locked
        ? '<button class="btn btn-outline reg-action-secondary" id="reg-logout" type="button">' +
          "Выйти</button>"
        : '<button class="btn btn-outline reg-action-secondary" id="reg-edit-form" type="button">' +
          "Изменить данные</button>") +
      "</div>";
    regBindPasswordEye("reg-password-eye", "reg-password");
    regBindPasswordEye("reg-password2-eye", "reg-password2");
    var saveBtn = $("#reg-save-password");
    if (saveBtn) saveBtn.addEventListener("click", regSavePassword);
    var logoutBtn = $("#reg-logout");
    if (logoutBtn) logoutBtn.addEventListener("click", regLogoutLocked);
    var editBtn = $("#reg-edit-form");
    if (editBtn) editBtn.addEventListener("click", function () {
      reg.form = Object.assign({}, reg.form || {}, regReadForm());
      renderRegistrationForm();
    });
    var second = $("#reg-password2");
    if (second) {
      second.addEventListener("keydown", function (event) {
        if (event && event.key === "Enter") regSavePassword();
      });
    }
  }

  function regBindPasswordEye(btnId, inputId) {
    var btn = $("#" + btnId);
    var input = $("#" + inputId);
    if (!btn || !input) return;
    btn.addEventListener("click", function () {
      var show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.textContent = show ? "Скрыть" : "Показать";
    });
  }

  /// Дозапись ФИО/телефона/города в профиль, если значения ещё не сохранены.
  async function regPatchProfile(form) {
    if (!state.userId) return false;
    var patch = {};
    var fullName = String((form && form.full_name) || "").trim();
    var phone = String((form && form.phone) || "").trim();
    var city = String((form && form.city) || "").trim();
    if (fullName) patch.full_name = fullName;
    if (phone) patch.phone = phone;
    if (city) patch.city = city;
    if (!Object.keys(patch).length) return true;
    try {
      var res = await sb.from("profiles").update(patch).eq("id", state.userId);
      if (res.error) {
        console.warn("[reg] профиль не обновлён:", res.error.message);
        return false;
      }
      // V194.6.3b: ФИО/телефон/город сразу попадают в шапку без перезагрузки.
      if (Object.keys(patch).length) {
        state.profile = Object.assign({}, state.profile || {}, patch);
        renderSessionBadge();
      }
      return true;
    } catch (e) {
      console.warn("[reg] профиль не обновлён:", e);
      return false;
    }
  }

  // ── V194.6.3: сохранение пароля и завершение регистрации ──
  async function regSavePassword() {
    var reg = regState();
    var pwdNode = $("#reg-password");
    var pwd2Node = $("#reg-password2");
    var pwd = String((pwdNode && pwdNode.value) || "");
    var pwd2 = String((pwd2Node && pwd2Node.value) || "");
    if (pwd.length < REG_PASSWORD_MIN) {
      regNotice("error", "Пароль должен быть не короче " + REG_PASSWORD_MIN + " символов.");
      if (pwdNode) pwdNode.focus();
      return;
    }
    if (pwd !== pwd2) {
      regNotice("error", "Пароли не совпадают — проверьте оба поля.");
      if (pwd2Node) pwd2Node.focus();
      return;
    }
    var btn = $("#reg-save-password");
    var idleLabel = "Сохранить пароль и завершить регистрацию";
    if (btn) { btn.disabled = true; btn.textContent = "Сохраняем..."; }
    regNotice("info", "Сохраняем пароль и записываем данные организации…");

    var form = Object.assign({}, reg.pending || reg.form || {}, regReadForm());
    form.email = String(form.email || reg.email || "").trim();
    form.password = pwd;
    // Реквизиты из проверки ИНН нужны для перезаписи организации.
    if (reg.lookup) {
      if (!form.inn && reg.lookup.inn) form.inn = String(reg.lookup.inn);
      if (!form.org_name && reg.lookup.name) form.org_name = String(reg.lookup.name);
      if (!form.director_name && reg.lookup.director_name) {
        form.director_name = String(reg.lookup.director_name);
      }
      if (reg.lookup.kpp) form.kpp = String(reg.lookup.kpp);
      if (reg.lookup.ogrn) form.ogrn = String(reg.lookup.ogrn);
      if (reg.lookup.address) form.legal_address = String(reg.lookup.address);
    }

    // 1) Пароль + снятие флага «регистрация не завершена» в user_metadata.
    var saved = await sb.auth.updateUser({
      password: pwd,
      data: {
        pending_registration: false,
        password_set: true,
        registration_completed: true,
        registration_completed_at: new Date().toISOString(),
        account_type: form.account_type || reg.account_type || "company_owner",
        company_name: form.org_name || form.company_name || "",
        inn: form.inn || "",
        director_name: form.director_name || "",
        full_name: form.full_name || form.director_name || "",
        phone: form.phone || "",
        city: form.city || "",
      },
    });
    if (saved.error) {
      if (btn) { btn.disabled = false; btn.textContent = idleLabel; }
      regNotice("error", "Пароль не сохранён: " +
        String(saved.error.message || "ошибка Supabase") + ". Поля не очищены — повторите попытку.");
      return;
    }
    reg.locked = false;
    state.pendingReg = false;

    // 2) Организация/профиль/согласия — идемпотентно, если ещё не записаны.
    // V194.7.1: пока идёт запись, ensure_my_employee («Команда») не запускается —
    // гонка двух запросов создавала людей в пустой организации-черновике.
    registrationInFlight = true;
    var dbNote = "";
    if (reg.completed !== true) {
      var data = await invokeRegistration(Object.assign({ action: "complete_registration" }, form));
      if (data && data.ok === true) {
        reg.completed = true;
      } else {
        var errCode = String((data && data.error) || "");
        // V194.6.5: занятый ИНН больше не «проглатывается» — если организация
        // этому аккаунту не принадлежит, показываем понятную причину.
        if (errCode === "inn_already_registered") {
          if (num(state.orgId)) {
            reg.completed = true;
          } else {
            dbNote = String((data && data.message) || REG_INN_TAKEN_TEXT);
          }
        } else if (errCode === "invite_used" || errCode === "invite_expired") {
          // Инвайт уже учтён — данные в БД есть, регистрация не ломается.
          reg.completed = true;
        } else {
          dbNote = String((data && (data.message || data.error)) ||
            "данные организации не записаны");
        }
      }
    }
    // 3) UPDATE (а не только INSERT): перезаписываем автосозданную заглушку
    // «Компания …» реальным названием, ИНН, руководителем, телефоном, городом.
    var updateNote = await regApplyRegistrationData(form);
    // V194.7.1: организация и профиль записаны — ремонт «Команды» снова разрешён.
    registrationInFlight = false;
    if (updateNote && !dbNote) dbNote = updateNote;
    // V194.6.3b: ФИО в шапке обновляем сразу после записи профиля.
    var headerName = String(form.full_name || form.director_name || "").trim();
    if (headerName) {
      state.profile = Object.assign({}, state.profile || {}, { full_name: headerName });
      renderSessionBadge();
    }

    if (dbNote) {
      if (btn) { btn.disabled = false; btn.textContent = idleLabel; }
      // Черновик остаётся: после перезагрузки шаг пароля снова откроется.
      regSavePending(form);
      regNotice("error", "Пароль сохранён, но данные не записаны: " + dbNote +
        ". Проверьте поля (кнопка «Изменить данные») и нажмите кнопку ещё раз.");
      return;
    }

    regClearPending();
    regStopOtpTimer();
    reg.completed = false;
    reg.otpVerified = false;
    reg.pending = null;
    await loadProfile();
    renderSessionBadge();
    closeModal(true);
    toast("Пароль сохранён — регистрация завершена. Добро пожаловать в кабинет!", 7000);
    location.hash = "#/cabinet";
    renderRoute();
  }

  /// V194.6.3 (доп.): перезапись реквизитов в уже созданных строках БД.
  /// Возвращает текст ошибки или пустую строку.
  async function regApplyRegistrationData(form) {
    var note = "";
    await regPatchProfile(form);
    // V194.6.3b: ФИО из формы сразу становится именем в шапке.
    var displayName = String((form && (form.full_name || form.director_name)) || "").trim();
    if (displayName) {
      state.profile = Object.assign({}, state.profile || {}, { full_name: displayName });
      renderSessionBadge();
    }
    // Организация могла появиться только что — перечитываем профиль.
    try { await loadProfile(); } catch (e) { /* не блокирует сохранение */ }
    var orgId = num(state.orgId);
    if (!orgId) return note;
    var name = String((form && (form.org_name || form.company_name)) || "").trim();
    var inn = String((form && form.inn) || "").replace(/\D+/g, "");
    var kpp = String((form && form.kpp) || "").replace(/\D+/g, "");
    var ogrn = String((form && form.ogrn) || "").replace(/\D+/g, "");
    var director = String((form && (form.director_name || form.full_name)) || "").trim();
    var address = String((form && form.legal_address) || "").trim();
    // Если название не заполнено, но ИНН известен — берём реквизиты из DaData,
    // чтобы вместо заглушки «Компания …» в БД оказалось реальное имя.
    if ((!name || !director) && inn) {
      var lookup = await invokeRegistration({ action: "lookup_inn", inn: inn });
      if (lookup && lookup.ok === true) {
        if (!name && lookup.name) name = String(lookup.name).trim();
        if (!director && lookup.director_name) {
          director = String(lookup.director_name).trim();
        }
        if (!kpp && lookup.kpp) kpp = String(lookup.kpp).replace(/\D+/g, "");
        if (!ogrn && lookup.ogrn) ogrn = String(lookup.ogrn).replace(/\D+/g, "");
        if (!address && lookup.address) address = String(lookup.address).trim();
      }
    }
    var patch = {};
    if (name) patch.name = name;
    if (inn) patch.inn = inn;
    if (kpp) patch.kpp = kpp;
    if (ogrn) patch.ogrn = ogrn;
    if (director) patch.director_name = director;
    if (address) patch.legal_address = address;
    if (!Object.keys(patch).length) return note;
    try {
      var res = await sb.from("organizations").update(patch).eq("id", orgId);
      if (res.error) {
        console.warn("[reg] организация не обновлена:", res.error.message);
        note = "реквизиты организации не перезаписаны: " + res.error.message;
      } else if (patch.name) {
        state.orgName = patch.name;
      }
    } catch (e) {
      console.warn("[reg] организация не обновлена:", e);
      note = "реквизиты организации не перезаписаны";
    }
    return note;
  }

  /// V194.6.3 (доп.): выход из аккаунта при незавершённой регистрации.
  async function regLogoutLocked() {
    var reg = regState();
    reg.locked = false;
    await dropGhostSession("Вы вышли из аккаунта. Данные черновика удалены — зарегистрируйтесь заново.", true);
  }

  /// V194.6.3 (доп.): живой пользователь на сервере — защита от «призрачной» сессии.
  async function verifyLiveSession() {
    var session = null;
    try {
      session = (await sb.auth.getSession()).data.session;
    } catch (e) {
      session = null;
    }
    if (!session) return null;
    var result = null;
    try {
      result = await sb.auth.getUser();
    } catch (e) {
      result = { error: e };
    }
    var user = result && result.data ? result.data.user : null;
    var error = result && result.error;
    if (!error && user) {
      // V194.6.3b: ФИО из user_metadata доступно шапке сразу после входа.
      state.userMeta = user.user_metadata || {};
      return user;
    }
    var status = num(error && (error.status || error.statusCode));
    var text = (String((error && error.code) || "") + " " +
      String((error && error.message) || "")).toLowerCase();
    var dead = !user || status === 401 || status === 403 ||
      /user_not_found|session_not_found|invalid|expired|jwt|not found|не найден/.test(text);
    if (dead) {
      await dropGhostSession("Сессия завершена — войдите заново", true);
    }
    return null;
  }

  /// Полная очистка локального следа пользователя и гостевая шапка.
  async function dropGhostSession(message, removeDraft) {
    try { await sb.auth.signOut({ scope: "local" }); } catch (e) { /* токена могло не быть */ }
    stopSessionWatch();
    clearWebSession();
    clearAdminVerified();
    closeAdminVerifyTimers();
    state.profile = null;
    state.userId = null;
    state.userEmail = "";
    state.orgId = 0;
    state.orgName = "";
    state.isSuper = false;
    state.pendingReg = false;
    state.userMeta = {};
    state.legalV2 = null;
    state.projects = [];
    state.projectsError = "";
    state.activeProjectId = 0;
    try { localStorage.removeItem("np_active_project"); } catch (e) {}
    if (removeDraft !== false) regClearPending();
    if (state.reg) {
      regStopOtpTimer();
      state.reg.locked = false;
    }
    state.reg = null;
    closeModal(true);
    renderSessionBadge();
    var hash = String(location.hash || "");
    if (hash.indexOf("#/cabinet") === 0 || hash.indexOf("#/admin") === 0) {
      location.hash = "#/";
    } else {
      renderRoute();
    }
    if (message) toast(message, 7000);
  }

  /// V194.6.3 (доп.): пока пароль не задан, в кабинет не пускаем.
  async function enforceRegistrationPasswordStep(userArg) {
    if (!state.userId) return false;
    var user = userArg || null;
    if (!user || !user.user_metadata) {
      try { user = (await sb.auth.getUser()).data.user; } catch (e) { user = null; }
    }
    if (!user) return false;
    var meta = user.user_metadata || {};
    if (!isPendingRegistrationMeta(meta)) {
      state.pendingReg = false;
      return false;
    }
    state.pendingReg = true;
    if ($("#reg-password")) {
      regState().locked = true;
      return true;
    }
    var local = regReadPending() || {};
    var reg = regState();
    reg.account_type = local.account_type || meta.account_type || "company_owner";
    reg.email = String(user.email || local.email || state.userEmail || "").trim();
    reg.form = {
      account_type: reg.account_type,
      email: reg.email,
      full_name: local.full_name || meta.full_name || "",
      phone: local.phone || meta.phone || "",
      city: local.city || meta.city || "",
      inn: local.inn || meta.inn || "",
      org_name: local.org_name || local.company_name || meta.company_name || "",
      director_name: local.director_name || meta.director_name || "",
      invite_code: local.invite_code || meta.invite_code || "",
      specialization: local.specialization || meta.specialization || "",
      brigade_size: local.brigade_size || 1,
      plan_code: local.plan_code || "",
      consents: local.consents ||
        { terms_privacy: true, pdn_processing: true, public_catalog_10_1: false },
      user_agent: String((window.navigator && window.navigator.userAgent) || "").slice(0, 300),
    };
    reg.pending = reg.form;
    reg.otpVerified = true;
    reg.locked = true;
    openModal("Регистрация в НейроПлане", '<div id="reg-body"></div>', "reg");
    renderPasswordStep(reg.email);
    regNotice("error",
      "Регистрация не завершена: придумайте пароль — кабинет откроется сразу после сохранения.");
    return true;
  }

  /// V194.6.3: возврат к шагу пароля после перезагрузки страницы.
  async function maybeResumeRegistration(userArg) {
    if (!state.userId) return false;
    if ($("#reg-password")) return true;
    var gated = await enforceRegistrationPasswordStep(userArg);
    if (gated) return true;
    var pending = regReadPending();
    if (!pending) return false;
    var email = String(pending.email || "").trim().toLowerCase();
    if (!email || email !== String(state.userEmail || "").trim().toLowerCase()) return false;
    var user = userArg || null;
    if (!user || !user.user_metadata) {
      try {
        user = (await sb.auth.getUser()).data.user;
      } catch (e) {
        user = null;
      }
    }
    var meta = (user && user.user_metadata) || {};
    if (meta.password_set === true || meta.registration_completed === true) {
      regClearPending();
      return false;
    }
    var reg = regState();
    reg.account_type = pending.account_type || reg.account_type;
    reg.email = String(pending.email || state.userEmail || "");
    reg.form = pending;
    reg.pending = pending;
    reg.otpVerified = true;
    openModal("Регистрация в НейроПлане", '<div id="reg-body"></div>', "reg");
    renderPasswordStep(reg.email);
    regNotice("info", "Регистрация не завершена — задайте пароль для аккаунта.");
    return true;
  }

  // V192.9: каналы связи — Звонок, WhatsApp, Telegram, MAX (копирование номера).
  function phoneDigits(phone) {
    return String(phone || "").replace(/\D+/g, "");
  }

  function whatsappUrl(phone) {
    var digits = phoneDigits(phone);
    if (!digits) return "";
    if (digits.charAt(0) === "8") digits = "7" + digits.slice(1);
    return "https://wa.me/" + digits;
  }

  function telegramUrl(phone) {
    var digits = phoneDigits(phone);
    if (!digits) return "";
    if (digits.charAt(0) === "8") digits = "7" + digits.slice(1);
    return "https://t.me/+" + digits;
  }

  async function openMaxMessenger(phone) {
    var digits = phoneDigits(phone);
    if (!digits) { toast("Телефон не указан"); return; }
    if (digits.charAt(0) === "8") digits = "7" + digits.slice(1);
    try {
      await navigator.clipboard.writeText("+" + digits);
      toast("Номер +" + digits + " скопирован — вставьте его в MAX", 6000);
    } catch (e) {
      toast("MAX: номер +" + digits, 6000);
    }
    window.open("https://max.ru/", "_blank");
  }

  function contactButtonsHtml(phone) {
    var digits = String(phone || "").trim();
    if (!digits) return "";
    var wa = whatsappUrl(digits);
    var tg = telegramUrl(digits);
    var html = '<a class="btn btn-outline btn-sm" href="tel:' + esc(digits) + '">Позвонить</a>';
    if (wa) html += '<a class="btn btn-outline btn-sm" href="' + esc(wa) + '" target="_blank" rel="noopener">WhatsApp</a>';
    if (tg) html += '<a class="btn btn-outline btn-sm" href="' + esc(tg) + '" target="_blank" rel="noopener">Telegram</a>';
    html += '<button class="btn btn-outline btn-sm" data-max-phone="' + esc(digits) + '" type="button">MAX</button>';
    return html;
  }

  function bindMaxButtons(root) {
    $all("[data-max-phone]", root).forEach(function (btn) {
      btn.addEventListener("click", function () {
        openMaxMessenger(btn.getAttribute("data-max-phone"));
      });
    });
  }

  // ═════════════ V195.6 (ТЗ §3): «Контрагенты и Биржа» ═════════════
  var CONTRACTOR_SPECIALIZATIONS = [
    "Монолит и ж/б работы", "Кровля и фасады", "Отделка помещений",
    "Электрика и слаботочные сети", "Сантехника и отопление",
    "Вентиляция и кондиционирование", "Благоустройство и дороги",
    "Демонтаж и подготовка",
  ];

  // V194.5.5-B: Биржа — отдельный раздел шапки, табы «Моя база / Биржа» удалены.

  function starsText(rating) {
    // V195.6.2 (ТЗ §3): дефолтная оценка — 0 («Без оценки»), а не 5 звёзд авансом.
    var raw = num(rating);
    if (!raw || raw <= 0) return '<span class="muted">Без оценки</span>';
    var value = Math.max(1, Math.min(5, Math.round(raw)));
    var filled = "";
    var empty = "";
    for (var i = 0; i < value; i++) filled += "★";
    for (var j = value; j < 5; j++) empty += "☆";
    return '<span style="color:#F59E0B;">' + filled + '</span><span class="muted">' + empty + "</span>";
  }

  /// V195.6.2 (ТЗ §3): 5 кликабельных звёзд + сброс «Без оценки».
  /// `value` — текущая оценка; `attr` — имя data-атрибута (id контрагента).
  function contractorStarsHtml(rating, options) {
    var opts = options || {};
    var value = Math.max(0, Math.min(5, Math.round(num(rating))));
    var buttons = "";
    for (var i = 1; i <= 5; i++) {
      buttons += '<button class="contractor-star' + (i <= value ? " is-on" : "") +
        '" type="button" data-contractor-rating="' + i + '"' +
        (opts.id ? ' data-contractor-id="' + esc(opts.id) + '"' : "") +
        (opts.picker ? ' data-rating-picker="1"' : "") +
        ' title="' + i + ' из 5">' + (i <= value ? "★" : "☆") + "</button>";
    }
    return '<div class="contractor-stars" data-rating-current="' + value + '">' +
      buttons +
      '<button class="contractor-star-reset" type="button" data-contractor-rating="0"' +
      (opts.id ? ' data-contractor-id="' + esc(opts.id) + '"' : "") +
      (opts.picker ? ' data-rating-picker="1"' : "") +
      ' title="Сбросить оценку">Без оценки</button></div>';
  }

  function setContractorStarsValue(container, rating) {
    if (!container) return;
    var value = Math.max(0, Math.min(5, Math.round(num(rating))));
    container.setAttribute("data-rating-current", String(value));
    $all("[data-contractor-rating]", container).forEach(function (btn) {
      var star = num(btn.getAttribute("data-contractor-rating"));
      if (star <= 0) return;
      btn.classList.toggle("is-on", star <= value);
      btn.textContent = star <= value ? "★" : "☆";
    });
    var hidden = document.getElementById("c-rating");
    if (hidden) hidden.value = String(value);
  }

  /// Клик по звезде в карточке просмотра: рейтинг сразу сохраняется в БД.
  async function saveContractorRating(row, rating) {
    if (!row || !row.id) return;
    var value = Math.max(0, Math.min(5, Math.round(num(rating))));
    var upd = await sb.from("org_contractors").update({ rating: value })
      .eq("id", row.id);
    if (upd.error) {
      toast("Оценка не сохранена: " + upd.error.message, 8000);
      return;
    }
    row.rating = value;
    state.orgContractors = (state.orgContractors || []).map(function (item) {
      return String(item.id) === String(row.id)
        ? Object.assign({}, item, { rating: value }) : item;
    });
    var starsNode = document.getElementById("cd-stars");
    if (starsNode) setContractorStarsValue(starsNode, value);
    // Таблица обновляется без перезагрузки страницы.
    var tr = document.querySelector('tr[data-contractor-open="' + String(row.id) + '"]');
    if (tr && tr.children && tr.children[4]) {
      tr.children[4].innerHTML = starsText(value);
    }
    toast(value > 0 ? "Оценка сохранена: " + value + " из 5" : "Оценка сброшена");
  }


  /// Биржевые кнопки «Позвонить / WhatsApp / Telegram / MAX» живут в Бирже
  /// (`contactButtonsHtml`) и в этой таблице не рендерятся.
  function contractorContactsHtml(row) {
    var data = row || {};
    var phone = String(data.phone || "").trim();
    var email = String(data.email || data.contact_email || "").trim();
    var person = String(data.contact_name || data.director_name || "").trim();
    var lines = [];
    if (phone) {
      lines.push('<a class="contractor-contact" href="tel:' +
        esc(phone.replace(/[^\d+]/g, "")) + '">' + esc(phone) + "</a>");
    }
    if (email) {
      lines.push('<a class="contractor-contact" href="mailto:' + esc(email) + '">' +
        esc(email) + "</a>");
    }
    if (person) {
      lines.push('<span class="contractor-contact">' + esc(person) + "</span>");
    }
    if (!lines.length) return '<span class="muted">—</span>';
    return '<div class="contractor-contacts">' + lines.join("") + "</div>";
  }



  function bindContractorRows(root) {
    function pick(attr) {
      return (state.orgContractors || []).filter(function (row) {
        return String(row.id) === attr;
      })[0];
    }
    $all("[data-contractor-open]", root).forEach(function (node) {
      node.addEventListener("click", function (event) {
        if (event.target && event.target.closest &&
            event.target.closest("button, a")) return;
        var row = pick(node.getAttribute("data-contractor-open"));
        if (row) openContractorDetail(row);
      });
    });
    $all("[data-contractor-edit]", root).forEach(function (btn) {
      btn.addEventListener("click", function (event) {
        event.stopPropagation();
        openContractorModal(pick(btn.getAttribute("data-contractor-edit")));
      });
    });
    $all("[data-contractor-del]", root).forEach(function (btn) {
      btn.addEventListener("click", async function (event) {
        event.stopPropagation();
        var row = pick(btn.getAttribute("data-contractor-del"));
        if (!row) return;
        var del = await sb.from("org_contractors").delete().eq("id", row.id);
        if (del.error) { toast("Не удалось удалить: " + del.error.message, 6000); return; }
        toast("Контрагент удалён");
        renderRoute();
      });
    });
  }

  // ═════════ V195.6 (ТЗ §2.1): «Договоры и Контрагенты» — стеклянный переключатель ═════════
  function contractsTabsHtml(active) {
    var isContracts = active === "contracts";
    return '<div class="contracts-switch" role="tablist" aria-label="Договоры и контрагенты">' +
      '<button class="contracts-switch-btn' + (isContracts ? "" : " is-active") +
      '" id="ct-tab-contractors" role="tab" type="button">Контрагенты</button>' +
      '<button class="contracts-switch-btn' + (isContracts ? " is-active" : "") +
      '" id="ct-tab-contracts" role="tab" type="button">Договоры</button></div>';
  }

  function bindContractsTabs() {
    var contractors = $("#ct-tab-contractors");
    if (contractors) {
      contractors.addEventListener("click", function () {
        state.contractsTab = "contractors";
        renderRoute();
      });
    }
    var contracts = $("#ct-tab-contracts");
    if (contracts) {
      contracts.addEventListener("click", function () {
        state.contractsTab = "contracts";
        renderRoute();
      });
    }
  }

  /// V195.6 (ТЗ §2): «Договоры и Контрагенты» — премиальный 3-колоночный экран.
  /// Слева реестр и загрузка, в центре чистый просмотр документа (без чатов
  /// поверх текста), справа ИИ-юрист и версии. Данные — тот же `org_contracts`.
  async function renderContracts(root) {
    root.innerHTML = '<div class="muted">Загрузка договоров…</div>';
    if (!(await requireAuth(root))) return;
    var res = await sb.from("org_contracts").select("*")
      .eq("organization_id", state.orgId)
      .order("created_at", { ascending: false }).limit(500);
    if (res.error) {
      renderFailure(root, "Реестр договоров не загрузился", res.error.message,
        function () { renderContracts(root); });
      return;
    }
    var rows = res.data || [];
    state.contractRows = rows;
    if (state.selectedContractId && !rows.some(function (row) {
      return num(row.id) === num(state.selectedContractId);
    })) {
      state.selectedContractId = 0;
    }
    if (!state.selectedContractId && rows.length) {
      state.selectedContractId = num(rows[0].id);
    }
    if (!state.orgContractors || !state.orgContractors.length) {
      try {
        var ctRes = await sb.from("org_contractors").select("*")
          .eq("org_id", state.orgId).order("full_name").limit(500);
        state.orgContractors = (ctRes && ctRes.data) || [];
      } catch (e) { /* ручной ввод остаётся доступен */ }
    }
    root.innerHTML = contractShellHtml(rows);
    bindContractWorkspace(rows);
    if (state.selectedContractId) {
      await openContractPanel(state.selectedContractId, state.contractVersion, rows);
    }
  }

  function contractCounterparty(row) {
    var role = String((row && row.role) || "customer");
    return role === "customer"
      ? (row.contractor_name || row.customer_name || "")
      : (row.customer_name || row.contractor_name || "");
  }

  function contractStatusMeta(row) {
    var raw = String((row && row.status) || "").trim();
    if (/^Проверен ИИ \(Правка v\d+\)$/.test(raw)) return { label: raw, kind: "ok" };
    if (raw === "ai_fixed" || raw === "Исправлен") {
      return { label: "Исправлен ИИ", kind: "ok" };
    }
    if (raw === "reviewed" || raw === "Проверен") return { label: "Проверен", kind: "info" };
    if (raw === "draft" || raw === "Черновик") return { label: "Черновик", kind: "navy" };
    if (raw === "on_approval" || raw === "На согласовании") {
      return { label: "На согласовании", kind: "warn" };
    }
    return { label: raw || "Загружен", kind: "navy" };
  }

  /// V195.6.1 (ТЗ §2.1): путь к ИСХОДНИКУ договора (v1).
  /// У старых договоров `versions[0].storage_path` пуст, а сам исходник лежит
  /// в `storage_path` строки (пока не создана v2), `original_file_path` или
  /// `file_path`. Если `storage_path` уже указывает на правку v2+, исходником
  /// он НЕ считается — иначе кнопка «Скачать v1» отдавала бы файл v2.
  function contractSourcePath(row) {
    if (!row) return "";
    var keys = ["original_file_path", "file_path", "source_path"];
    for (var i = 0; i < keys.length; i++) {
      var direct = String(row[keys[i]] || "").trim();
      if (direct) return direct;
    }
    var storage = String(row.storage_path || "").trim();
    if (!storage) return "";
    var list = Array.isArray(row.versions) ? row.versions : [];
    for (var j = 0; j < list.length; j++) {
      var item = list[j] || {};
      if (num(item.version) > 1 && String(item.storage_path || "").trim() === storage) {
        return "";
      }
    }
    return storage;
  }

  /// V195.6.1 (ТЗ §3.4): сумма договора выводится только если она реально есть.
  function contractAmountText(row) {
    var value = num((row || {}).amount);
    return value > 0 ? money(value) : "";
  }

  /// «15.03.2026» → «2026-03-15»: в `org_contracts.contract_date` тип `date`.
  function contractIsoDate(raw) {
    var value = String(raw || "").trim();
    var match = value.match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})$/);
    if (!match) return value;
    return match[3] + "-" + ("0" + match[2]).slice(-2) + "-" + ("0" + match[1]).slice(-2);
  }

  /// История версий: v1 «Исходник», дальше правки ИИ-юриста (JSONB versions).
  function contractVersions(row) {
    var list = [];
    if (row && Array.isArray(row.versions)) {
      row.versions.forEach(function (item) {
        if (!item || typeof item !== "object") return;
        var number = num(item.version);
        if (number < 1) return;
        list.push({
          version: number,
          label: String(item.label || (number === 1 ? "Исходник" : "Правка v" + number)),
          storage_path: String(item.storage_path || ""),
          created_at: String(item.created_at || ""),
          status: String(item.status || ""),
          note: String(item.note || ""),
          file_name: String(item.file_name || ""),
          preview_text: String(item.preview_text || ""),
        });
      });
    }
    var source = contractSourcePath(row);
    var sourceName = String((row && row.source_name) || "");
    var hasV1 = list.some(function (item) { return item.version === 1; });
    if (!hasV1) {
      list.push({
        version: 1,
        label: "Исходник",
        storage_path: source,
        created_at: String((row && row.created_at) || ""),
        status: String((row && row.status) || "Загружен"),
        note: "исходный файл договора",
        file_name: sourceName,
        preview_text: "",
      });
    }
    // v1 всегда остаётся живым исходником: путь, имя файла и текст исходника.
    list.forEach(function (item) {
      if (item.version !== 1) return;
      if (!item.storage_path && source) item.storage_path = source;
      if (!item.file_name && sourceName) item.file_name = sourceName;
      if (!item.note) item.note = "исходный файл договора";
    });
    list.sort(function (a, b) { return a.version - b.version; });
    return list;
  }

  function contractVersionEntry(row, number) {
    var list = contractVersions(row);
    var wanted = num(number);
    for (var i = 0; i < list.length; i++) {
      if (list[i].version === wanted) return list[i];
    }
    return list[list.length - 1];
  }

  function contractShellHtml(rows) {
    return '<div class="contracts-head">' +
      '<div class="contracts-head-title">' +
      '<h2 class="section-title" style="margin:0;">Договоры и Контрагенты</h2>' +
      '<p class="section-sub" style="margin:4px 0 0;">Реестр договоров, контрастный лист ' +
      "А4, ИИ-юрист 2.0 и история версий — в одном экране.</p></div>" +
      contractsTabsHtml("contracts") +
      '<button class="btn btn-glass contracts-head-add" id="contract-add" type="button">' +
      "+ Создать договор</button></div>" +
      '<div class="contracts-3col mt-16">' +
      contractRegistryColumnHtml(rows) +
      contractViewColumnHtml() +
      contractAiColumnHtml() +
      "</div>";
  }

  function contractRegistryColumnHtml(rows) {
    var activeId = num(state.selectedContractId);
    var list = contractFilterRows(rows, state.contractSearch);
    var listHtml = list.length
      ? list.map(function (row) { return contractRegistryItemHtml(row, activeId); }).join("")
      : '<div class="small muted contract-empty">' +
        (rows.length ? "Ничего не найдено — измените запрос." :
          "Договоров пока нет — загрузите файл выше.") + "</div>";
    return '<div class="card contracts-col contracts-col--registry">' +
      '<div class="flex-between contract-registry-head"><strong>Реестр договоров</strong>' +
      '<span class="small muted">' + rows.length + " шт.</span></div>" +
      '<input type="search" class="contract-search" id="contract-search" ' +
      'placeholder="Поиск по контрагенту, предмету, ИНН" value="' +
      esc(state.contractSearch || "") + '" />' +
      '<div class="legal-drop contract-upload" id="legal-drop" role="button" tabindex="0" ' +
      'aria-label="Загрузить договор">' +
      '<input type="file" id="legal-file" class="hidden" accept=".docx,.pdf,.jpg,.jpeg,.png" />' +
      '<span class="contract-upload-title">Загрузить договор (.docx, .pdf)</span>' +
      '<span class="small muted">перетащите файл · до 25 МБ</span>' +
      '<span class="small legal-file-note" id="legal-file-name"></span></div>' +
      '<div class="contract-list" id="contract-registry">' + listHtml + "</div>" +
      '<div class="small muted contract-quota" id="legal-quota">Проверяем лимит…</div></div>';
  }

  function contractViewColumnHtml() {
    return '<div class="card contracts-col contracts-col--view">' +
      '<div class="contract-toolbar"><div class="contract-toolbar-main">' +
      '<strong id="contract-view-title">Договор не выбран</strong>' +
      '<div class="small muted" id="contract-view-meta">Выберите договор в реестре</div>' +
      '<div class="contract-tags" id="contract-tags"></div></div>' +
      '<div class="flex contract-toolbar-actions">' +
      '<button class="btn btn-glass btn-sm" id="contract-download-original" type="button" disabled>' +
      "Скачать v1 (.docx)</button>" +
      '<button class="btn btn-glass btn-sm" id="contract-print" type="button" disabled>' +
      "Распечатать</button>" +
      '<button class="btn btn-danger btn-sm" id="contract-delete" type="button" disabled>' +
      "Удалить</button></div></div>" +
      '<div class="contract-viewer" id="contract-view">' +
      '<div class="muted">Выберите договор в левой колонке.</div></div></div>';
  }

  function contractAiColumnHtml() {
    return '<div class="card contracts-col contracts-col--ai contract-ai-col">' +
      '<div class="contract-ai-head"><strong>ИИ-юрист 2.0</strong>' +
      '<span class="small muted" id="contract-ai-questions">' +
      "Вопросы ИИ (ПТО и Юрист): —</span></div>" +
      '<div class="contract-ai-tabs" role="tablist">' +
      '<button class="btn btn-sm is-active" data-contract-ai-tab="risks" type="button">' +
      "Анализ рисков</button>" +
      '<button class="btn btn-sm" data-contract-ai-tab="chat" type="button">Чат правок</button></div>' +
      '<div class="contract-ai-panel" id="contract-ai-risks">' +
      '<button class="btn btn-navy btn-sm contract-risk-run" id="contract-risk-run" type="button" disabled>' +
      "Проверить риски</button>" +
      '<div id="contract-risk-list" class="contract-risk-scroll"><div class="small muted">' +
      "Откройте договор и запустите проверку — все замечания появятся здесь " +
      "отдельными карточками с рекомендациями.</div></div>" +
      '<div class="contract-risk-footer hidden" id="contract-risk-footer"><button class="btn btn-navy btn-sm" ' +
      'id="contract-risk-apply" type="button" disabled>Применить выбранные (0)</button></div></div>' +
      '<div class="contract-ai-panel hidden" id="contract-ai-chat">' +
      '<div class="contract-chat-log" id="cc-chat-log">' +
      '<div class="contract-chat-msg contract-chat-msg--ai contract-chat-placeholder">Опишите обычным текстом, что изменить: ' +
      "«Замени подрядчика на ООО …, ИНН …, сумму 620 000 ₽».</div></div>" +
      '<div class="contract-chat-row"><textarea id="cc-chat-input" rows="2" ' +
      'placeholder="Что изменить в договоре?"></textarea>' +
      '<button class="btn btn-navy btn-sm" id="cc-chat-send" type="button" disabled>' +
      "Внести правки</button></div></div></div>";
  }

  /// V195.6 (ТЗ §2.2): стеклянная плашка договора — контрагент, предмет,
  /// № · дата · сумма и кликабельные бейджи версий прямо в плашке.
  function contractRegistryItemHtml(row, activeId) {
    var versions = contractVersions(row);
    var current = num(row.current_version) || versions[versions.length - 1].version;
    var date = String(row.contract_date || "").slice(0, 10);
    var dateText = date ? fmtDate(date) : "";
    var counterparty = contractCounterparty(row) || "Контрагент не указан";
    var subject = String(row.subject || "").trim() || "Предмет не указан";
    var amountText = contractAmountText(row);
    var badges = versions.map(function (item) {
      var isAi = item.version > 1;
      return '<button class="contract-version-badge' +
        (isAi ? " is-ai" : "") +
        (item.version === current ? " is-current" : "") +
        '" data-contract-badge="' + item.version + '" data-contract-badge-row="' +
        esc(row.id) + '" type="button">v' + item.version +
        (isAi ? " Правка ИИ" : "") + "</button>";
    }).join("");
    return '<div class="contract-card' + (num(row.id) === num(activeId) ? " is-active" : "") +
      '" data-contract-row="' + esc(row.id) + '" role="button" tabindex="0">' +
      '<div class="contract-card-line1">' + esc(counterparty) + "</div>" +
      '<div class="contract-card-line2" title="' + esc(subject) + '">' + esc(subject) + "</div>" +
      '<div class="contract-card-line3">№ ' + esc(row.number || "б/н") +
      (dateText ? " · " + esc(dateText) : "") +
      (amountText ? ' · <span class="contract-card-sum">' + esc(amountText) + "</span>" : "") +
      "</div>" +
      '<div class="contract-card-badges">' + badges + "</div></div>";
  }

  function contractRegistryHtml(rows) {
    var activeId = num(state.selectedContractId);
    if (!rows || !rows.length) {
      return '<div class="small muted">Договоров пока нет — загрузите файл выше.</div>';
    }
    return rows.map(function (row) {
      return contractRegistryItemHtml(row, activeId);
    }).join("");
  }

  function contractFilterRows(rows, query) {
    var needle = String(query || "").trim().toLowerCase();
    var list = rows || [];
    if (!needle) return list;
    return list.filter(function (row) {
      var haystack = [
        contractCounterparty(row), row.subject, row.number,
        row.counterparty_inn, row.contractor_inn, row.customer_inn,
        row.customer_name, row.contractor_name,
      ].join(" ").toLowerCase();
      return haystack.indexOf(needle) >= 0;
    });
  }

  function bindContractWorkspace(rows) {
    bindContractsTabs();
    var addBtn = $("#contract-add");
    if (addBtn) addBtn.addEventListener("click", openContractModal);
    bindLegalV2();
    loadLegalQuotaLabel();
    loadAiQuestionsLabel();
    bindContractAiTabs();
    bindContractCenterActions();
    var search = $("#contract-search");
    if (search) {
      search.addEventListener("input", function () {
        state.contractSearch = search.value;
        var registry = $("#contract-registry");
        if (!registry) return;
        var filtered = contractFilterRows(state.contractRows || rows || [],
          state.contractSearch);
        registry.innerHTML = filtered.length
          ? filtered.map(function (row) {
              return contractRegistryItemHtml(row, state.selectedContractId);
            }).join("")
          : '<div class="small muted contract-empty">Ничего не найдено — измените запрос.</div>';
        bindContractRegistryRows();
      });
    }
    bindContractRegistryRows();
    void rows;
  }

  /// Клики по плашке договора и по бейджам версий внутри неё.
  function bindContractRegistryRows() {
    $all("[data-contract-row]").forEach(function (node) {
      node.addEventListener("click", function () {
        openContractPanel(node.getAttribute("data-contract-row"));
      });
      node.addEventListener("keydown", function (event) {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openContractPanel(node.getAttribute("data-contract-row"));
        }
      });
    });
    $all("[data-contract-badge]").forEach(function (badge) {
      badge.addEventListener("click", function (event) {
        event.stopPropagation();
        var rowId = badge.getAttribute("data-contract-badge-row");
        var number = num(badge.getAttribute("data-contract-badge"));
        openContractPanel(rowId, number);
      });
    });
  }

  function bindContractAiTabs() {
    $all("[data-contract-ai-tab]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var tab = btn.getAttribute("data-contract-ai-tab");
        $all("[data-contract-ai-tab]").forEach(function (node) {
          node.classList.toggle("is-active", node === btn);
        });
        var risks = $("#contract-ai-risks");
        var chat = $("#contract-ai-chat");
        if (risks) risks.classList.toggle("hidden", tab !== "risks");
        if (chat) chat.classList.toggle("hidden", tab !== "chat");
      });
    });
  }

  function bindContractCenterActions() {
    var download = $("#contract-download-original");
    if (download) download.addEventListener("click", function () {
      var row = state.contractCard;
      if (!row) return;
      downloadContractVersion(row, contractVersionEntry(row, state.contractVersion));
    });
    var print = $("#contract-print");
    if (print) print.addEventListener("click", function () {
      var row = state.contractCard;
      if (!row) return;
      var text = String(row.document_text || "").trim();
      if (!text) { toast("Текст договора ещё не загружен", 6000); return; }
      printContractText("Договор № " + String(row.number || "б/н"), text);
    });
    var del = $("#contract-delete");
    if (del) del.addEventListener("click", function () {
      var row = state.contractCard;
      if (!row) return;
      deleteContract(row.id);
    });
    var send = $("#cc-chat-send");
    if (send) send.addEventListener("click", function () {
      if (state.contractCard) contractChatSend(state.contractCard);
    });
    // V195.6.2 (ТЗ §2.3): авторост 3–7 строк и отправка по Ctrl+Enter.
    var chatInput = $("#cc-chat-input");
    if (chatInput) {
      var resizeChatInput = function () {
        chatInput.style.height = "auto";
        var next = Math.max(66, Math.min(chatInput.scrollHeight, 168));
        chatInput.style.height = next + "px";
      };
      chatInput.addEventListener("input", resizeChatInput);
      resizeChatInput();
      chatInput.addEventListener("keydown", function (event) {
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          if (state.contractCard) contractChatSend(state.contractCard);
        }
      });
    }
    var riskRun = $("#contract-risk-run");
    if (riskRun) riskRun.addEventListener("click", function () {
      if (state.contractCard) runContractRiskCheck(state.contractCard);
    });
    // Кнопка «Применить выбранные (N)» закреплена внизу панели рисков и
    // существует всегда — обработчик навешивается один раз.
    var riskApply = $("#contract-risk-apply");
    if (riskApply) riskApply.addEventListener("click", function () {
      if (state.contractCard) applyContractRiskFixes(state.contractCard);
    });
    var riskList = $("#contract-risk-list");
    if (riskList) riskList.addEventListener("change", function (event) {
      if (event.target && event.target.matches("[data-risk-index]")) {
        updateContractRiskApply(contractSelectedRiskIndexes().length);
      }
    });
  }

  /// Открыть договор в центральной колонке и синхронизировать правую панель.
  async function openContractPanel(contractId, versionNumber, knownRows) {
    var id = num(contractId);
    if (!id) return;
    var row = null;
    try {
      var res = await sb.from("org_contracts").select("*").eq("id", id)
        .eq("organization_id", state.orgId).maybeSingle();
      row = res && res.data && !res.error ? res.data : null;
    } catch (e) {
      console.warn("[contracts] panel:", (e && e.message) || e);
    }
    if (!row && knownRows) {
      row = knownRows.filter(function (item) {
        return num(item.id) === id;
      })[0] || null;
    }
    if (!row) { toast("Договор не найден", 6000); return; }
    state.contractCard = row;
    state.selectedContractId = id;
    var versions = contractVersions(row);
    var wanted = num(versionNumber) || num(row.current_version) ||
      versions[versions.length - 1].version;
    state.contractVersion = wanted;
    state.contractRiskIssues = [];
    // Активная плашка — без перерисовки всего списка.
    $all("[data-contract-row]").forEach(function (node) {
      node.classList.toggle("is-active",
        num(node.getAttribute("data-contract-row")) === id);
    });
    $all("[data-contract-badge]").forEach(function (node) {
      node.classList.toggle("is-current",
        num(node.getAttribute("data-contract-badge-row")) === id &&
        num(node.getAttribute("data-contract-badge")) === wanted);
    });
    var meta = contractStatusMeta(row);
    var title = document.getElementById("contract-view-title");
    if (title) title.textContent = "Договор № " + String(row.number || "б/н");
    var metaNode = document.getElementById("contract-view-meta");
    if (metaNode) {
      metaNode.textContent = [
        String(row.contract_date || "").slice(0, 10),
        contractCounterparty(row) || "контрагент не указан",
        contractAmountText(row),
        contractStatusMeta(row).label,
      ].filter(Boolean).join(" · ");
    }
    renderContractTags(row);
    ["contract-download-original", "contract-print", "contract-delete",
      "contract-risk-run", "cc-chat-send"].forEach(function (elementId) {
      var node = document.getElementById(elementId);
      if (node) node.disabled = false;
    });
    var download = document.getElementById("contract-download-original");
    if (download) {
      var entry = contractVersionEntry(row, wanted);
      download.textContent = "Скачать v" + entry.version + " (.docx)";
    }
    var riskList = document.getElementById("contract-risk-list");
    if (riskList) {
      riskList.innerHTML = '<div class="small muted">Запустите проверку — ИИ-юрист ' +
        "покажет все риски по срокам, штрафам, оплате и реквизитам.</div>";
    }
    updateContractRiskApply(0);
    renderContractChat(row);
    loadAiQuestionsLabel();
    await contractCardPreview(row, { target: "#contract-view",
      version: contractVersionEntry(row, wanted) });
  }

  /// V195.6 (ТЗ §2.3): редактируемый тег «Контрагент:» / «Предмет:» / «ИНН:».
  function contractTagsHtml(row) {
    var role = String((row && row.role) || "customer");
    var counterparty = contractCounterparty(row);
    var inn = String((row && row.counterparty_inn) ||
      (role === "customer" ? (row || {}).contractor_inn : (row || {}).customer_inn) || "");
    var tags = [
      { field: "counterparty", label: "Контрагент", value: counterparty },
      { field: "subject", label: "Предмет", value: String((row || {}).subject || "") },
      { field: "counterparty_inn", label: "ИНН", value: inn },
    ];
    return tags.map(function (tag) {
      return '<button class="contract-tag" data-contract-tag="' + tag.field +
        '" type="button" title="Нажмите, чтобы отредактировать">' +
        '<span class="contract-tag-label">' + tag.label + ':</span> ' +
        '<span class="contract-tag-value">' + esc(tag.value || "не указан") +
        "</span></button>";
    }).join("");
  }

  function renderContractTags(row) {
    var node = document.getElementById("contract-tags");
    if (!node) return;
    node.innerHTML = contractTagsHtml(row || {});
    $all("[data-contract-tag]", node).forEach(function (tag) {
      tag.addEventListener("click", function () { startContractTagEdit(tag); });
    });
  }

  function startContractTagEdit(tag) {
    var field = tag.getAttribute("data-contract-tag");
    var row = state.contractCard;
    if (!row || !field) return;
    var current = field === "counterparty" ? contractCounterparty(row)
      : (field === "subject" ? String(row.subject || "")
        : String(row.counterparty_inn || ""));
    var input = document.createElement("input");
    input.type = "text";
    input.className = "contract-tag-input";
    input.value = current;
    input.maxLength = field === "subject" ? 80 : 200;
    tag.replaceWith(input);
    input.focus();
    input.select();
    var finished = false;
    var finish = function (commit) {
      if (finished) return;
      finished = true;
      var value = String(input.value || "").trim();
      input.remove();
      if (commit && value !== current) contractSaveTag(row, field, value);
      else renderContractTags(row);
    };
    input.addEventListener("blur", function () { finish(true); });
    input.addEventListener("keydown", function (event) {
      if (event.key === "Enter") { event.preventDefault(); finish(true); }
      if (event.key === "Escape") { event.preventDefault(); finish(false); }
    });
  }

  /// Мгновенное сохранение тега: БД + плашка в реестре + шапка карточки.
  async function contractSaveTag(row, field, value) {
    if (!row || !row.id) return;
    var role = String(row.role || "customer");
    var patch = {};
    if (field === "subject") {
      patch.subject = value.slice(0, 80);
    } else if (field === "counterparty") {
      if (role === "customer") patch.contractor_name = value;
      else patch.customer_name = value;
    } else if (field === "counterparty_inn") {
      patch.counterparty_inn = value.replace(/\D+/g, "");
      if (role === "customer") patch.contractor_inn = patch.counterparty_inn;
      else patch.customer_inn = patch.counterparty_inn;
    }
    var res = await sb.from("org_contracts").update(patch)
      .eq("id", row.id).eq("organization_id", state.orgId);
    if (res.error) { toast("Не сохранено: " + res.error.message, 8000); return; }
    Object.assign(row, patch);
    state.contractRows = (state.contractRows || []).map(function (item) {
      return num(item.id) === num(row.id) ? Object.assign({}, item, patch) : item;
    });
    refreshContractRegistry(state.contractRows);
    renderContractTags(row);
    var metaNode = document.getElementById("contract-view-meta");
    if (metaNode) {
      metaNode.textContent = [
        String(row.contract_date || "").slice(0, 10),
        contractCounterparty(row) || "контрагент не указан",
        contractAmountText(row),
        contractStatusMeta(row).label,
      ].filter(Boolean).join(" · ");
    }
    toast("Сохранено");
  }

  /// Перерисовать плашки реестра с сохранением фильтра поиска.
  function refreshContractRegistry(rows) {
    var registry = document.getElementById("contract-registry");
    if (!registry) return;
    var filtered = contractFilterRows(rows || [], state.contractSearch);
    registry.innerHTML = filtered.length
      ? filtered.map(function (row) {
          return contractRegistryItemHtml(row, state.selectedContractId);
        }).join("")
      : '<div class="small muted contract-empty">Ничего не найдено — измените запрос.</div>';
    bindContractRegistryRows();
  }

  /// Универсальная плашка версий: v1 (серая) и v2+ (зелёная «Правка ИИ»).
  function contractVersionBadgesHtml(row, activeVersion) {
    var active = num(activeVersion) || num(row.current_version) || 1;
    return contractVersions(row).map(function (item) {
      var isAi = item.version > 1;
      return '<button class="contract-version-badge' + (isAi ? " is-ai" : "") +
        (item.version === active ? " is-current" : "") + '" data-contract-badge="' +
        item.version + '" data-contract-badge-row="' + esc(row.id) + '" type="button">v' +
        item.version + (isAi ? " Правка ИИ" : "") + "</button>";
    }).join("");
  }

  /// V195.6 (ТЗ §2.4): история чата правок из `org_contracts.chat_history`.
  function contractChatHistory(row) {
    var raw = row && row.chat_history;
    var out = [];
    if (Array.isArray(raw)) {
      raw.forEach(function (item) {
        if (!item || typeof item !== "object") return;
        var text = String(item.text || "").trim();
        if (!text) return;
        out.push({
          role: String(item.role || "user") === "assistant" ? "ai" : "user",
          text: text,
          version: num(item.version),
          changes: Array.isArray(item.changes) ? item.changes : [],
        });
      });
    }
    return out.slice(-200);
  }

  function contractChatMsgHtml(message) {
    var role = message.role === "user" ? "user" : (message.role === "err" ? "err" : "ai");
    var list = Array.isArray(message.changes) && message.changes.length
      ? '<ul class="small contract-chat-changes">' + message.changes.slice(0, 8).map(function (item) {
          return "<li>" + esc(item.find || "") + " → <strong>" + esc(item.replace || "") +
            "</strong></li>";
        }).join("") + "</ul>"
      : "";
    return '<div class="contract-chat-msg contract-chat-msg--' + role + '">' +
      esc(message.text) + list + "</div>";
  }

  /// Переписка сохраняется между перезагрузками и на других устройствах.
  function renderContractChat(row) {
    var log = document.getElementById("cc-chat-log");
    if (!log) return;
    var history = contractChatHistory(row);
    log.innerHTML = history.length
      ? history.map(contractChatMsgHtml).join("")
      : '<div class="contract-chat-msg contract-chat-msg--ai contract-chat-placeholder">' +
        "Переписки пока нет. Опишите обычным текстом, что изменить: «Замени подрядчика " +
        "на ООО …, ИНН …, сумму 620 000 ₽».</div>";
    log.scrollTop = log.scrollHeight;
  }

  /// «Вопросы ИИ (ПТО и Юрист): осталось X из Y» — строго в штуках.
  async function loadAiQuestionsLabel() {
    var node = document.getElementById("contract-ai-questions");
    if (!node || !num(state.orgId)) return;
    var res = await sb.rpc("get_org_subscription_summary",
      { p_org_id: num(state.orgId) });
    if (res.error || !res.data) {
      node.textContent = "Вопросы ИИ (ПТО и Юрист): лимит недоступен";
      return;
    }
    var limit = num((res.data.limits || {}).ai_chat_limit);
    var used = num((res.data.usage || {}).ai_chat_used);
    node.textContent = limit < 0
      ? "Вопросы ИИ (ПТО и Юрист): без ограничений"
      : "Вопросы ИИ (ПТО и Юрист): осталось " + Math.max(0, limit - used) +
        " из " + limit;
  }

  /// Обновить подпись общего счётчика из ответа воркера (после правки ИИ).
  function applyAiQuestions(data) {
    var node = document.getElementById("contract-ai-questions");
    var quota = data && data.ai_questions;
    if (!node || !quota || typeof quota !== "object") return;
    var limit = num(quota.limit);
    var used = num(quota.used);
    node.textContent = quota.unlimited || limit < 0
      ? "Вопросы ИИ (ПТО и Юрист): без ограничений"
      : "Вопросы ИИ (ПТО и Юрист): осталось " + Math.max(0, limit - used) +
        " из " + limit;
  }

  /// Скачать конкретную версию (ASCII-ключ Storage; иначе — сборка по шаблону).
  async function downloadContractVersion(row, entry) {
    if (!row || !row.id) return;
    var path = String((entry && entry.storage_path) || "").trim();
    // V195.6.1 (ТЗ §2.2): «Скачать v1» отдаёт именно исходник, а не правку ИИ.
    if (!path && (!entry || num(entry.version) === 1)) path = contractSourcePath(row);
    if (!path) path = String(row.storage_path || "").trim();
    if (!path) { await downloadContract(row.id); return; }
    var signed = await sb.storage.from("contract_documents").createSignedUrl(path, 3600);
    if (signed.error) {
      toast("Файл версии недоступен: " + signed.error.message, 8000);
      return;
    }
    try {
      var resp = await fetch(String((signed.data || {}).signedUrl || ""));
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      var blob = await resp.blob();
      var link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = "Договор_№" + String(row.number || "б-н")
        .replace(/[\\/:*?"<>|]+/g, " ") + "_v" + ((entry && entry.version) || 1) + ".docx";
      document.body.appendChild(link);
      link.click();
      setTimeout(function () { URL.revokeObjectURL(link.href); link.remove(); }, 1000);
      toast("Версия v" + ((entry && entry.version) || 1) + " скачана");
    } catch (e) {
      toast("Не скачано: " + ((e && e.message) || e), 8000);
    }
  }

  /// Печать чистого текста договора в отдельном окне (без оверлеев).
  function printContractText(title, text) {
    var win = window.open("", "_blank");
    if (!win) { toast("Разрешите всплывающие окна для печати", 6000); return; }
    var body = '<!doctype html><html lang="ru"><head><meta charset="utf-8" />' +
      "<title>" + esc(title) + "</title><style>" +
      "body{font:14px/1.6 'Times New Roman',serif;color:#0f172a;margin:28px;}" +
      "h1{font-size:18px;text-align:center;margin:0 0 18px;}" +
      "pre{white-space:pre-wrap;word-break:break-word;font:inherit;margin:0;}</style></head>" +
      "<body><h1>" + esc(title) + "</h1><pre>" + esc(text) + "</pre></body></html>";
    win.document.open();
    win.document.write(body);
    win.document.close();
    win.focus();
    setTimeout(function () { try { win.print(); } catch (e) { /* закрыто */ } }, 250);
  }

  /// Применить замены к тексту (для локального превью без повторного разбора).
  function contractApplyReplacements(text, pairs) {
    var result = String(text || "");
    (pairs || []).forEach(function (pair) {
      if (!pair || !pair.find) return;
      result = result.split(String(pair.find)).join(String(pair.replace || ""));
    });
    return result;
  }

  /// Анализ рисков в правой колонке (без модалок поверх документа).
  async function runContractRiskCheck(row) {
    if (!row || !row.id) return;
    var button = document.getElementById("contract-risk-run");
    var list = document.getElementById("contract-risk-list");
    var base = legalEngineBase();
    if (!base) { toast("Воркер не настроен", 7000); return; }
    if (button) { button.disabled = true; button.textContent = "Проверяем…"; }
    if (list) list.innerHTML = '<div class="small muted">ИИ-юрист читает договор…</div>';
    try {
      var session = (await sb.auth.getSession()).data.session;
      if (!session) throw new Error("Сессия истекла — войдите заново");
      if (!state.orgRow) {
        var orgRes = await sb.from("organizations").select("*")
          .eq("id", state.orgId).maybeSingle();
        state.orgRow = orgRes.data || null;
      }
      var payload = {
        contract: {
          number: row.number, date: row.contract_date, subject: row.subject,
          amount: row.amount, vat_rate: row.vat_rate, role: row.role,
          items: row.items || [], customer_name: row.customer_name,
          customer_inn: row.customer_inn, contractor_name: row.contractor_name,
          contractor_inn: row.contractor_inn, object_name: row.object_name,
          object_address: row.object_address,
        },
        organization: state.orgRow || {},
        text: String(row.document_text || ""),
      };
      if (row.storage_path) {
        payload.document = {
          name: row.file_name || row.subject || "contract.docx",
          bucket: "contract_documents",
          path: row.storage_path,
        };
      }
      // V195.6.2 (ТЗ §2.1): расширение определяется по цепочке путей —
      // storage_path → original_file_path → file_name (в т.ч. для версии v2).
      payload.file_name = row.file_name || row.subject || "contract.docx";
      payload.original_file_path = row.original_file_path || row.file_path || "";
      payload.mime = row.mime_type || row.mime || "";
      var resp = await fetch(base + "/api/contracts/ai-review", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer " + (session.access_token || ""),
        },
        body: JSON.stringify(payload),
      });
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !data || data.ok !== true) {
        var reason = (data && data.details && data.details.reason) || "";
        var message = (data && (data.error || data.detail)) || ("HTTP " + resp.status);
        if (reason === "expired" || reason === "limit_reached") openQuotaModal(message, reason);
        throw new Error(message);
      }
      state.contractRiskIssues = Array.isArray(data.issues) ? data.issues : [];
      renderContractRiskList(state.contractRiskIssues);
      if (data.summary && list) {
        list.insertAdjacentHTML("afterbegin",
          '<div class="small muted mb-8">' + esc(data.summary) + "</div>");
      }
      loadLegalQuotaLabel();
      if (data.ai_available === false) {
        toast("ИИ-модель недоступна — показаны локальные проверки", 8000);
      }
    } catch (e) {
      if (list) {
        list.innerHTML = '<div class="warn-box">Проверка не выполнена: ' +
          esc((e && e.message) || e) + "</div>";
      }
      toast("Проверка не выполнена: " + ((e && e.message) || e), 9000);
    } finally {
      if (button) { button.disabled = false; button.textContent = "Проверить риски"; }
    }
  }

  /// V195.6 (ТЗ §2.4): ВСЕ замечания отдельными карточками, ничего не режется.
  function renderContractRiskList(issues) {
    var list = document.getElementById("contract-risk-list");
    if (!list) return;
    var labels = {
      typos: "Опечатки", dates: "Даты", punctuation: "Запятые и пробелы",
      cases: "Падежи", roles: "Роли сторон", requisites: "Реквизиты",
      amounts: "Суммы", legal: "Юридические риски",
    };
    var items = issues || [];
    if (!items.length) {
      list.innerHTML = '<div class="small muted">Замечаний не найдено — договор ' +
        "прошёл проверку без правок.</div>";
      updateContractRiskApply(0);
      return;
    }
    list.innerHTML = '<div class="small muted contract-risk-hint">Отметьте замечания ' +
      "галочками и нажмите «Применить выбранные».</div>" +
      items.map(function (issue, index) {
        var severity = String(issue.severity || "medium");
        var badge = severity === "high" ? "Высокий риск"
          : (severity === "medium" ? "Средний риск" : "Оформление");
        return '<label class="contract-risk-card contract-risk-card--' + severity + '">' +
          '<input type="checkbox" data-risk-index="' + index + '" checked />' +
          '<span class="contract-risk-body">' +
          '<span class="contract-risk-badge">' + esc(badge) + "</span>" +
          '<span class="contract-risk-title">' +
          esc(labels[issue.category] || issue.category || "Замечание") +
          (issue.clause ? " · п. " + esc(issue.clause) : "") + "</span>" +
          (issue.found ? '<span class="contract-risk-found">' + esc(issue.found) + "</span>" : "") +
          (issue.fix ? '<span class="contract-risk-fix">Рекомендация: ' + esc(issue.fix) + "</span>" : "") +
          "</span></label>";
      }).join("");
    updateContractRiskApply(items.length);
  }

  /// Отмеченные индексы замечаний (кнопка внизу считает их количество).
  function contractSelectedRiskIndexes() {
    var out = [];
    $all("[data-risk-index]").forEach(function (box) {
      if (box.checked) out.push(num(box.getAttribute("data-risk-index")));
    });
    return out;
  }

  function updateContractRiskApply() {
    var button = document.getElementById("contract-risk-apply");
    var footer = document.getElementById("contract-risk-footer");
    var risks = Array.isArray(state.contractRiskIssues) ? state.contractRiskIssues : [];
    // V195.6.2 (ТЗ §2.2): пока рисков нет, кнопка «Применить выбранные» скрыта.
    if (footer) footer.classList.toggle("hidden", risks.length === 0);
    if (!button) return;
    var count = contractSelectedRiskIndexes().length;
    button.textContent = "Применить выбранные (" + count + ")";
    button.disabled = count <= 0;
  }

  /// Применить отмеченные замечания → новая версия .docx в облаке.
  async function applyContractRiskFixes(row) {
    if (!row || !row.id) return;
    var issues = state.contractRiskIssues || [];
    var selected = [];
    $all("[data-risk-index]").forEach(function (box) {
      if (!box.checked) return;
      var index = num(box.getAttribute("data-risk-index"));
      if (issues[index]) selected.push(issues[index]);
    });
    if (!selected.length) { toast("Отметьте хотя бы одно замечание"); return; }
    var base = legalEngineBase();
    if (!base) { toast("Воркер не настроен", 7000); return; }
    var applyBtn = document.getElementById("contract-risk-apply");
    if (applyBtn) { applyBtn.disabled = true; applyBtn.textContent = "Вносим правки…"; }
    try {
      var session = (await sb.auth.getSession()).data.session;
      if (!session) throw new Error("Сессия истекла — войдите заново");
      var payload = {
        text: String(row.document_text || ""),
        original_fields: {
          number: row.number, customer_name: row.customer_name,
          customer_inn: row.customer_inn, contractor_name: row.contractor_name,
          contractor_inn: row.contractor_inn, amount: row.amount,
          contract_date: row.contract_date, object_name: row.object_name,
        },
        fields: {
          number: row.number, customer_name: row.customer_name,
          customer_inn: row.customer_inn, contractor_name: row.contractor_name,
          contractor_inn: row.contractor_inn, amount: row.amount,
          contract_date: row.contract_date, object_name: row.object_name,
        },
        selected_issues: selected,
        file_name: row.subject || "contract.docx",
      };
      if (row.storage_path) {
        payload.document = {
          name: row.subject || "contract.docx",
          bucket: "contract_documents",
          path: row.storage_path,
        };
      }
      var resp = await fetch(base + "/api/contracts/apply-edits", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + (session.access_token || ""),
          apikey: CFG.supabaseAnonKey,
        },
        body: JSON.stringify(payload),
      });
      var result = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !result || result.ok !== true || !result.docx_base64) {
        throw new Error((result && (result.error || result.detail || result.message)) ||
          ("HTTP " + resp.status));
      }
      var text = contractApplyReplacements(row.document_text, result.applied_replacements);
      await saveAiContractVersion(row, result, {
        note: "Правки ИИ-юриста: " + String(result.applied_selected || selected.length),
        text: text,
      });
    } catch (e) {
      toast("Правки не внесены: " + ((e && e.message) || e), 9000);
    } finally {
      if (applyBtn) { applyBtn.disabled = true; }
      updateContractRiskApply();
    }
  }

  /// Записать новую версию договора: Storage (ASCII-ключ) + versions/current_version.
  async function saveAiContractVersion(row, result, options) {
    var opts = options || {};
    var versions = contractVersions(row);
    var next = Math.max.apply(null, versions.map(function (item) {
      return item.version;
    }).concat([num(row.current_version) || 1])) + 1;
    var path = String((result && result.storage_path) || "").trim();
    var base64 = String((result && result.docx_base64) || "");
    if (base64 && LEGAL_V2_BUCKET) {
      try {
        var key = "contracts/" + num(state.orgId) + "/" + num(row.id) +
          "/v" + next + "_" + Date.now() + ".docx";
        var up = await sb.storage.from(LEGAL_V2_BUCKET)
          .upload(key, legalDocxBlob({ docx_base64: base64 }), {
            upsert: true,
            contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          });
        if (!up.error) path = key;
      } catch (e) {
        console.warn("[contracts] version upload:", (e && e.message) || e);
      }
    }
    if (!path) { toast("Файл версии не сохранён в облако", 8000); return; }
    var statusLabel = "Проверен ИИ (Правка v" + next + ")";
    var entry = {
      version: next,
      label: "Правка v" + next,
      storage_path: path,
      created_at: new Date().toISOString(),
      status: statusLabel,
      note: String(opts.note || "правка ИИ-юриста"),
      file_name: String((result && result.file_name) || ""),
    };
    versions.push(entry);
    var text = String(opts.text || (result && (result.document_text || result.text)) || "");
    var patch = {
      versions: versions,
      current_version: next,
      storage_path: path,
      status: statusLabel,
      ai_fixed_at: new Date().toISOString(),
    };
    if (text) patch.document_text = text.slice(0, 200000);
    var upd = await sb.from("org_contracts").update(patch)
      .eq("id", row.id).eq("organization_id", state.orgId);
    if (upd.error) { toast("Версия не записана в реестр: " + upd.error.message, 9000); return; }
    row.versions = versions;
    row.current_version = next;
    row.storage_path = path;
    row.status = statusLabel;
    if (text) row.document_text = patch.document_text;
    state.contractRows = (state.contractRows || []).map(function (item) {
      return num(item.id) === num(row.id) ? Object.assign({}, item, row) : item;
    });
    refreshContractRegistry(state.contractRows);
    state.contractVersion = next;
    await openContractPanel(row.id, next);
    toast("Сохранена версия v" + next + " — её видят сайт и телефон");
  }

  /// V195.6: legacy-карточка открывается как правая панель (без модалки).
  async function openContractViewer(contractId) {
    var id = num(contractId);
    if (!id) return;
    state.selectedContractId = id;
    if (state.contractsTab !== "contracts") {
      state.contractsTab = "contracts";
      renderRoute();
      return;
    }
    if (!$("#contract-view")) { renderRoute(); return; }
    await openContractPanel(id);
  }










  function contractStatusLabel(row) {
    var raw = String(row.status || "").trim();
    if (/^Проверен ИИ \(Правка v\d+\)$/.test(raw)) return raw;
    var map = {
      uploaded: "Загружен", "Загружен": "Загружен",
      reviewed: "Проверен", "Проверен": "Проверен",
      ai_fixed: "Исправлен ИИ", "Исправлен": "Исправлен ИИ",
      draft: "Черновик", "Черновик": "Черновик",
      on_approval: "На согласовании", "На согласовании": "На согласовании",
    };
    return map[raw] || (raw ? raw : "Загружен");
  }

  function contractRowHtml(row) {
    // V195.5 (ТЗ §2.2): аккуратный реестр — Номер · Дата · Контрагент · Предмет ·
    // Сумма · Статус. «Шаблон» из списка убран, статус загруженного файла виден.
    var role = String(row.role || "customer");
    var counterparty = role === "customer"
      ? (row.contractor_name || row.customer_name || "—")
      : (row.customer_name || row.contractor_name || "—");
    var status = contractStatusLabel(row);
    var statusKind = status === "Исправлен" ? "ok"
      : (status === "Проверен" ? "info" : "navy");
    return '<tr data-contract-row="' + esc(row.id) + '"><td><strong>' +
      esc(row.number || "б/н") + "</strong></td>" +
      '<td class="small">' + esc(String(row.contract_date || "").slice(0, 10)) + "</td>" +
      "<td>" + esc(counterparty) + "</td>" +
      '<td class="small">' + esc(row.subject || "—") + "</td>" +
      '<td class="num">' + money(row.amount) + "</td>" +
      "<td>" + pill(status, statusKind) + "</td>" +
      '<td><div class="flex" style="gap:6px;flex-wrap:wrap;">' +
      '<button class="btn btn-navy btn-sm" data-contract-open="' + esc(row.id) +
      '" type="button">Открыть</button>' +
      '<button class="btn btn-outline btn-sm" data-contract-del="' + esc(row.id) +
      '" type="button">Удалить</button></div></td></tr>';
  }


  /// V194.5.6-D (ТЗ §3): предпросмотр договора в стиле документа.

  /// V194.6.0 (ТЗ §3): остаток проверок договоров в текущем месяце.
  async function loadLegalQuotaLabel() {
    var node = $("#legal-quota");
    if (!node || !num(state.orgId)) return;
    var res = await sb.rpc("get_org_subscription_summary",
      { p_org_id: num(state.orgId) });
    if (res.error || !res.data) { node.textContent = "лимит недоступен"; return; }
    var limit = num((res.data.limits || {}).legal_checks_limit);
    var used = num((res.data.usage || {}).legal_checks_used);
    node.textContent = limit < 0
      ? "проверки договоров без ограничений"
      : "осталось " + Math.max(0, limit - used) + " из " + limit +
        " договоров (лимит в штуках)";
  }

  function openLegalReviewModal(rows, preselectId) {
    var list = rows || [];
    // V194.8.4 (ТЗ §5.2): запоминаем исходный договор — исправленная версия
    // сохраняется в реестр с привязкой к нему.
    legalV2State().sourceContractId = preselectId ? num(preselectId) : 0;
    var options = list.map(function (row) {
      return '<option value="' + esc(row.id) + '">№ ' + esc(row.number || "б/н") +
        " · " + esc(row.customer_name || row.contractor_name || "контрагент не указан") +
        "</option>";
    }).join("");
    openModal("Проверить договор (ИИ-юрист)",
      (list.length
        ? '<label class="field"><span>Договор из реестра</span>' +
          '<select id="lr-contract">' + options + "</select></label>"
        : '<p class="small muted">Договоров в реестре нет — вставьте текст договора.</p>') +
      '<label class="field mt-8"><span>Текст договора (необязательно)</span>' +
      '<textarea id="lr-text" rows="5" placeholder="Вставьте текст договора — проверим именно его"></textarea></label>' +
      '<p class="small muted mt-8">Проверяем: опечатки и даты, роли сторон и реквизиты, ' +
      "суммы прописью и цифрами, юридические риски (неустойки, сроки оплаты, приёмка, " +
      "гарантия) с готовыми формулировками исправлений.</p>" +
      '<div class="small" id="lr-status" style="min-height:18px;color:#B91C1C;"></div>' +
      '<div class="flex mt-8"><button class="btn btn-navy" id="lr-run" type="button">' +
      "Проверить договор (ИИ-юрист)</button></div>");
    if (preselectId) {
      var sel = $("#lr-contract");
      if (sel) sel.value = String(preselectId);
    }
    $("#lr-run").addEventListener("click", function () { runLegalReview(list); });
  }

  ///
  /// Показывает все реквизиты, которые попадут в `.docx` (стороны, предмет,
  /// объект, сумма, НДС, шаблон) — до скачивания видно, что подставится.
  async function previewContract(contractId) {
    return openContractViewer(contractId);
  }

  /// V195.5 (ТЗ §2.3): просторная КАРТОЧКА договора с реальным просмотром и
  /// встроенным чатом правок ИИ-юриста (по аналогии с чатом ИИ-ПТО).
  async function openContractViewer(contractId) {
    var id = num(contractId);
    if (!id) return;
    var res = await sb.from("org_contracts").select("*").eq("id", id)
      .eq("organization_id", state.orgId).maybeSingle();
    var data = res && res.data && !res.error ? res.data : null;
    if (!data) { toast("Договор не найден", 6000); return; }
    state.contractCard = data;
    var role = String(data.role || "customer");
    var counterparty = role === "customer"
      ? (data.contractor_name || data.customer_name || "—")
      : (data.customer_name || data.contractor_name || "—");
    openModal("Карточка договора",
      '<div class="contract-card">' +
      '<div class="contract-card-head">' +
      '<div><strong>Договор № ' + esc(data.number || "б/н") + "</strong>" +
      '<div class="small muted">' + esc(String(data.contract_date || "").slice(0, 10)) +
      " · " + esc(counterparty) + " · " + money(data.amount) + " · " +
      esc(contractStatusLabel(data)) + "</div></div>" +
      '<div class="flex" style="gap:6px;flex-wrap:wrap;">' +
      '<button class="btn btn-navy btn-sm" id="cc-view" type="button">Просмотр</button>' +
      '<button class="btn btn-outline btn-sm" id="cc-ai" type="button">Проверить ИИ-юристом</button>' +
      '<button class="btn btn-outline btn-sm" id="cc-download" type="button">Скачать .docx</button>' +
      '<button class="btn btn-outline btn-sm" id="cc-print" type="button">Распечатать</button>' +
      '<button class="btn btn-danger btn-sm" id="cc-delete" type="button">Удалить</button>' +
      "</div></div>" +
      '<div class="contract-card-body" id="cc-body">' +
      '<div class="muted">Готовим просмотр файла…</div></div>' +
      '<div class="contract-chat">' +
      '<div class="contract-chat-title">Чат правок договора (ИИ-юрист)</div>' +
      '<div class="contract-chat-log" id="cc-chat-log">' +
      '<div class="contract-chat-msg contract-chat-msg--ai contract-chat-placeholder">Опишите обычным текстом, что ' +
      "изменить: например «Замени подрядчика на ООО … ИНН …, сумму поставь 620 000 ₽, " +
      "аванс 200 000 ₽, срок окончания 15.11.2026, убери наличные и сделай безнал». " +
      "Правки вносятся прямо в .docx, реестр и файл в облаке обновляются.</div></div>" +
      '<div class="contract-chat-row">' +
      '<textarea id="cc-chat-input" rows="2" placeholder="Что изменить в договоре?"></textarea>' +
      '<button class="btn btn-navy btn-sm" id="cc-chat-send" type="button">Внести правки</button>' +
      "</div></div></div>", "doc");
    var view = $("#cc-view");
    if (view) view.addEventListener("click", function () { contractCardPreview(data); });
    var ai = $("#cc-ai");
    if (ai) ai.addEventListener("click", function () { contractCardReview(data); });
    var download = $("#cc-download");
    if (download) download.addEventListener("click", function () { downloadContract(id); });
    var print = $("#cc-print");
    if (print) print.addEventListener("click", printContractSheet);
    var del = $("#cc-delete");
    if (del) del.addEventListener("click", function () { deleteContract(id); });
    var send = $("#cc-chat-send");
    if (send) send.addEventListener("click", function () { contractChatSend(data); });
    contractCardPreview(data);
  }

  /// «Проверить ИИ-юристом» из карточки — существующий аудит с галочками правок.
  function contractCardReview(row) {
    var rows = state.contractRows || [];
    if (!rows.length && row) rows = [row];
    closeModal(true);
    openLegalReviewModal(rows, row && row.id);
  }

  function contractPreviewRevoke() {
    if (state.contractPreviewBlob) {
      try { URL.revokeObjectURL(state.contractPreviewBlob); } catch (e) { /* уже */ }
      state.contractPreviewBlob = "";
    }
  }


  /// Приводит URL к blob с правильным MIME (та же логика, что у чертежей).
  async function contractPreviewBlob(url, kindHint) {
    var resp = await fetch(url, { credentials: "omit", cache: "no-store" });
    if (!resp.ok) throw new Error("HTTP " + resp.status);
    var buffer = await resp.arrayBuffer();
    var head = new Uint8Array(buffer.slice(0, 5));
    var isPdf = head.length >= 4 && head[0] === 0x25 && head[1] === 0x50 &&
      head[2] === 0x44 && head[3] === 0x46;
    var isPng = head.length >= 2 && head[0] === 0x89 && head[1] === 0x50;
    var isJpg = head.length >= 3 && head[0] === 0xFF && head[1] === 0xD8 &&
      head[2] === 0xFF;
    var headerType = String(resp.headers.get("content-type") || "");
    var mime = isPdf ? "application/pdf"
      : (isPng ? "image/png" : (isJpg ? "image/jpeg"
        : (kindHint === "pdf" ? "application/pdf" : headerType)));
    contractPreviewRevoke();
    state.contractPreviewBlob = URL.createObjectURL(new Blob([buffer], { type: mime }));
    return { mime: mime, url: state.contractPreviewBlob };
  }

  function contractTextHtml(text) {
    var paragraphs = String(text || "").replace(/\r\n/g, "\n")
      .split(/\n{2,}/).map(function (block) {
        return '<p class="contract-text">' + esc(block).replace(/\n/g, "<br />") + "</p>";
      }).join("");
    return '<div class="contract-sheet"><div class="contract-doc contract-doc--text">' +
      paragraphs + "</div></div>";
  }

  /// «Просмотр»: реальный текст/содержимое выбранной версии (.docx/.pdf/скан).
  async function contractCardPreview(row, options) {
    var opts = options || {};
    var body = $(opts.target || "#cc-body");
    if (!body) return;
    body.innerHTML = '<div class="muted">Читаем документ…</div>';
    var entry = opts.version || null;
    var versionNumber = entry ? num(entry.version) : (num(row.current_version) || 1);
    var isCurrent = !entry || versionNumber === (num(row.current_version) || 1);
    var storagePath = String((entry && entry.storage_path) || "").trim();
    // V195.6.1 (ТЗ §2.1): при просмотре v1 без пути — фолбэк на исходник строки.
    if (!storagePath && versionNumber === 1) storagePath = contractSourcePath(row);
    if (!storagePath) storagePath = String(row.storage_path || "").trim();
    var text = isCurrent ? String(row.document_text || "").trim()
      : String((entry && entry.preview_text) || "").trim();
    if (!text && versionNumber === 1 && !storagePath) {
      text = String(row.document_text || "").trim();
    }
    var base = legalEngineBase();
    var payload = {
      file_name: row.subject || "contract.docx",
      bucket: "contract_documents",
      storage_path: storagePath,
      text: text,
    };
    var result = null;
    if (base && payload.storage_path) {
      try {
        var session = (await sb.auth.getSession()).data.session;
        var resp = await fetch(base + "/api/contracts/preview", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + ((session && session.access_token) || ""),
          },
          body: JSON.stringify(payload),
        });
        if (resp.ok) result = await resp.json();
      } catch (e) {
        console.warn("[contracts] preview:", (e && e.message) || e);
      }
    }
    if (!result) result = { text: text, kind: "", url: "" };
    var kind = String(result.kind || "");
    var tag = '<div class="contract-version-tag">Версия v' + versionNumber +
      (entry && entry.label ? " · " + esc(entry.label) : "") +
      (isCurrent ? " · основная" : " · архив") + "</div>";
    body.innerHTML = tag + '<div id="cc-preview-slot">' +
      (result.text ? contractTextHtml(result.text)
        : '<div class="warn-box">В выбранной версии нет текста и файла. Загрузите .docx/.pdf ' +
          "в реестр — просмотр покажет реальное содержимое.</div>") +
      "</div>";
    if (result.url && (kind === "pdf" || kind === "image")) {
      var slot = $("#cc-preview-slot", body);
      if (!slot) return;
      slot.innerHTML = kind === "pdf"
        ? '<iframe id="cc-preview-frame" title="Просмотр договора" ' +
          'style="width:100%;height:60vh;border:0;background:#fff;"></iframe>'
        : '<img id="cc-preview-img" alt="Договор" style="max-width:100%;" />';
      try {
        var typed = await contractPreviewBlob(result.url, kind);
        var frame = $("#cc-preview-frame", body);
        var image = $("#cc-preview-img", body);
        if (frame && typed.mime.indexOf("pdf") >= 0) frame.src = typed.url;
        else if (image) image.src = typed.url;
        else if (frame) frame.src = typed.url;
      } catch (e) {
        // Файл недоступен — остаётся честный текст, уже показанный выше.
        console.warn("[contracts] blob:", (e && e.message) || e);
      }
    }
  }

  /// Чат правок: инструкция → /api/contracts/ai-edit-chat → новая версия .docx.
  /// Правки применяются к выбранной версии; «внесены» пишем только если файл изменился.
  async function contractChatSend(row) {
    var input = $("#cc-chat-input");
    var log = $("#cc-chat-log");
    var button = $("#cc-chat-send");
    var text = String((input && input.value) || "").trim();
    if (!text) { toast("Опишите, что изменить в договоре"); return; }
    if (!row || !row.id) { toast("Выберите договор в реестре"); return; }
    var base = legalEngineBase();
    if (!base) { toast("Воркер не настроен — правки недоступны", 7000); return; }
    // V195.6.2 (ТЗ §2.3): textarea очищается МГНОВЕННО при отправке, а не после
    // ответа сервера — отправленный текст не висит в поле ввода.
    if (input) { input.value = ""; input.style.height = ""; }
    if (button) { button.disabled = true; button.textContent = "Вносим правки…"; }
    if (log) {
      var placeholder = log.querySelector(".contract-chat-placeholder");
      if (placeholder) placeholder.remove();
      log.insertAdjacentHTML("beforeend",
        '<div class="contract-chat-msg contract-chat-msg--user">' + esc(text) + "</div>");
      log.scrollTop = log.scrollHeight;
    }
    try {
      var session = (await sb.auth.getSession()).data.session;
      if (!session) throw new Error("Сессия истекла — войдите заново");
      var entry = contractVersionEntry(row, state.contractVersion);
      var resp = await fetch(base + "/api/contracts/ai-edit-chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer " + (session.access_token || ""),
        },
        body: JSON.stringify({
          contract_id: row.id,
          instruction: text,
          file_name: row.subject || "contract.docx",
          bucket: "contract_documents",
          storage_path: String((entry && entry.storage_path) || row.storage_path || ""),
          text: String(row.document_text || ""),
          fields: {
            number: row.number || "",
            contract_date: row.contract_date || "",
            amount: row.amount || 0,
            contractor_name: row.contractor_name || "",
            customer_name: row.customer_name || "",
            subject: row.subject || "",
            counterparty_inn: row.counterparty_inn || "",
          },
        }),
      });
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !data || data.ok !== true) {
        throw new Error((data && (data.message || data.error || data.detail)) ||
          ("HTTP " + resp.status));
      }
      var changes = Array.isArray(data.changes) ? data.changes : [];
      var changed = data.changed !== false && changes.length > 0;
      var reply = String(data.assistant_reply || data.reply || "").trim();
      // V195.6 (ТЗ §1.3): история чата приходит с сервера и сохраняется в БД.
      applyAiQuestions(data);
      if (Array.isArray(data.chat_history)) {
        row.chat_history = data.chat_history;
        state.contractRows = (state.contractRows || []).map(function (item) {
          return num(item.id) === num(row.id)
            ? Object.assign({}, item, { chat_history: data.chat_history }) : item;
        });
        renderContractChat(row);
      } else if (log) {
        log.insertAdjacentHTML("beforeend", contractChatMsgHtml(
          { role: changed ? "ai" : "err", text: reply || "Документ не изменён.",
            changes: changes }));
        log.scrollTop = log.scrollHeight;
      }
      if (input) input.value = "";
      if (!changed) {
        toast("Правки не внесены — файл не изменён. Уточните формулировку.", 9000);
        return;
      }
      var fields = data.fields || {};
      var updated = Object.assign({}, row, {
        number: fields.number || fields.contract_number || row.number,
        contract_date: fields.contract_date || row.contract_date,
        amount: num(fields.amount || fields.total_amount) || row.amount,
        contractor_name: fields.contractor_name || fields.counterparty ||
          row.contractor_name,
        customer_name: fields.customer_name || row.customer_name,
        subject: fields.subject || row.subject,
        document_text: data.document_text || data.text || row.document_text,
        storage_path: data.storage_path || row.storage_path,
        versions: Array.isArray(data.versions) ? data.versions : row.versions,
        current_version: num(data.current_version) || row.current_version,
        status: data.status || row.status,
        chat_history: Array.isArray(data.chat_history)
          ? data.chat_history : row.chat_history,
      });
      state.contractCard = updated;
      state.contractRows = (state.contractRows || []).map(function (item) {
        return num(item.id) === num(updated.id) ? Object.assign({}, item, updated) : item;
      });
      refreshContractRegistry(state.contractRows);
      state.contractVersion = num(data.current_version) || updated.current_version;
      await openContractPanel(updated.id, state.contractVersion);
      toast("Правки внесены — сохранена версия v" + state.contractVersion, 6000);
    } catch (e) {
      var message = String((e && e.message) || e);
      if (log) {
        log.insertAdjacentHTML("beforeend", contractChatMsgHtml(
          { role: "err", text: "Не удалось внести правки: " + message }));
        log.scrollTop = log.scrollHeight;
      }
      if (/вопросов ИИ/i.test(message)) openQuotaModal(message, "limit_reached");
      toast("Правки не внесены: " + message, 9000);
    } finally {
      if (button) { button.disabled = false; button.textContent = "Внести правки"; }
    }
  }


  function contractAiBlockHtml(row) {
    var review = row && row.ai_review;
    if (!review || typeof review !== "object") return "";
    var issues = Array.isArray(review.issues) ? review.issues : [];
    if (!issues.length && !review.summary) return "";
    var labels = {
      typos: "Опечатки", dates: "Даты", punctuation: "Запятые и пробелы",
      cases: "Падежи", roles: "Роли сторон", requisites: "Реквизиты",
      amounts: "Суммы", legal: "Юридические риски",
    };
    var list = issues.slice(0, 20).map(function (issue) {
      return '<li><strong>' + esc(labels[issue.category] || issue.category || "Замечание") +
        "</strong>: " + esc(issue.found || "") +
        (issue.fix ? ' <span class="audit-risk-fix">→ ' + esc(issue.fix) + "</span>" : "") +
        "</li>";
    }).join("");
    return '<div class="contract-ai-block">' +
      '<div class="contract-ai-title">Что исправлено ИИ</div>' +
      (review.summary ? '<p class="small">' + esc(review.summary) + "</p>" : "") +
      (list ? '<ul class="small">' + list + "</ul>" : "") +
      (review.risk_level ? '<p class="small muted">Уровень риска: ' +
        esc(review.risk_level) + "</p>" : "") + "</div>";
  }

  /// Чтение ранее сохранённого исправленного договора (документ А4).
  function renderSavedContract(row, contractId) {
    var text = String(row.document_text || "").replace(/\r\n/g, "\n");
    var paragraphs = text.split(/\n{2,}/).map(function (block) {
      return '<p class="contract-text">' + esc(block).replace(/\n/g, "<br />") + "</p>";
    }).join("");
    openModal("Договор № " + String(row.number || "б/н"),
      '<div class="contract-sheet"><div class="contract-doc contract-doc--text">' +
      '<div class="contract-title">' + esc(row.subject || "ДОГОВОР ПОДРЯДА") + "</div>" +
      '<div class="contract-meta">' + esc(String(row.contract_date || "").slice(0, 10)) +
      (row.object_name ? " · " + esc(row.object_name) : "") + "</div>" +
      paragraphs + "</div></div>" +
      contractAiBlockHtml(row) +
      '<div class="flex mt-16 contract-actions" style="gap:8px;flex-wrap:wrap;">' +
      '<button class="btn btn-navy" id="contract-saved-download" type="button">' +
      "Скачать DOCX</button>" +
      '<button class="btn btn-outline" id="contract-saved-print" type="button">Печать</button>' +
      '<button class="btn btn-ghost" id="contract-saved-close" type="button">Закрыть</button>' +
      "</div>", "doc");
    var download = $("#contract-saved-download");
    if (download) download.addEventListener("click", function () {
      downloadContract(contractId);
    });
    var print = $("#contract-saved-print");
    if (print) print.addEventListener("click", printContractSheet);
    var close = $("#contract-saved-close");
    if (close) close.addEventListener("click", closeModal);
  }


  async function runLegalReview(rows) {
    var status = $("#lr-status");
    var button = $("#lr-run");
    var sel = $("#lr-contract");
    var id = sel ? sel.value : "";
    var text = String(($("#lr-text") || {}).value || "").trim();
    var row = (rows || []).filter(function (item) {
      return String(item.id) === String(id);
    })[0] || null;
    if (!row && !text) {
      if (status) status.textContent = "Выберите договор или вставьте текст";
      return;
    }
    var base = String(CFG.engineHealthUrl || "").replace(/\/health.*$/, "");
    if (!base) { if (status) status.textContent = "Воркер не настроен"; return; }
    if (button) { button.disabled = true; button.textContent = "Проверяем…"; }
    if (status) status.textContent = "";
    try {
      var session = (await sb.auth.getSession()).data.session;
      if (!session) throw new Error("Сессия истекла — войдите заново");
      if (!state.orgRow) {
        var orgRes = await sb.from("organizations").select("*")
          .eq("id", state.orgId).maybeSingle();
        state.orgRow = orgRes.data || null;
      }
      var payload = {
        contract: row ? {
          number: row.number, date: row.contract_date, subject: row.subject,
          amount: row.amount, vat_rate: row.vat_rate, role: row.role,
          items: row.items || [], customer_name: row.customer_name,
          customer_inn: row.customer_inn, contractor_name: row.contractor_name,
          contractor_inn: row.contractor_inn, object_name: row.object_name,
          object_address: row.object_address,
        } : {},
        organization: state.orgRow || {},
        text: text,
      };
      var resp = await fetch(base + "/api/contracts/ai-review", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer " + session.accessToken,
        },
        body: JSON.stringify(payload),
      });
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !data || data.ok !== true) {
        var reason = (data && data.details && data.details.reason) || "";
        var message = (data && (data.error || data.detail)) || ("HTTP " + resp.status);
        if (reason === "expired" || reason === "limit_reached") {
          closeModal();
          openQuotaModal(message, reason);
        } else if (status) {
          status.textContent = message;
        }
        return;
      }
      closeModal();
      showLegalReport(data);
      loadLegalQuotaLabel();
    } catch (e) {
      if (status) status.textContent = "Не проверено: " + ((e && e.message) || e);
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = "Проверить договор (ИИ-юрист)";
      }
    }
  }

  function notifyLegalQuota(message, reason) {
    openModal(reason === "expired" ? "Подписка истекла" : "Лимит ИИ-юриста",
      '<div class="warn-box">' + esc(message) + "</div>" +
      '<p class="small muted mt-8">Тариф можно продлить или сменить в Профиле → ' +
      "«Мой тариф и лимиты».</p>" +
      '<div class="flex mt-16"><button class="btn btn-navy" id="lq-close" type="button">' +
      "Понятно</button></div>");
    var btn = $("#lq-close");
    if (btn) btn.addEventListener("click", closeModal);
  }

  function openQuotaModal(message, reason) {
    notifyLegalQuota(message, reason);
  }

  function showLegalReport(data) {
    var issues = Array.isArray(data.issues) ? data.issues : [];
    var tone = data.risk_level === "high" ? "#DC2626"
      : (data.risk_level === "medium" ? "#B45309" : "#047857");
    var labels = {
      typos: "Опечатки", dates: "Даты", punctuation: "Запятые и пробелы",
      cases: "Падежи", roles: "Роли сторон", requisites: "Реквизиты",
      amounts: "Суммы", legal: "Юридические риски"
    };
    var body = issues.length
      ? issues.map(function (issue) {
        var color = issue.severity === "high" ? "#DC2626"
          : (issue.severity === "medium" ? "#B45309" : "#475569");
        return '<div class="card" style="padding:10px;margin-bottom:6px;border-color:#E2E8F0;">' +
          '<div class="small" style="color:' + color + ';font-weight:800;">' +
          esc(labels[issue.category] || issue.category || "Замечание") +
          (issue.clause ? " · п. " + esc(issue.clause) : "") + "</div>" +
          '<div class="small mt-8">' + esc(issue.found || "") + "</div>" +
          (issue.fix ? '<div class="small mt-8" style="color:#0F766E;">Как исправить: ' +
            esc(issue.fix) + "</div>" : "") + "</div>";
      }).join("")
      : '<p class="small muted">Замечаний не найдено.</p>';
    var quota = data.quota || {};
    openModal("Отчёт ИИ-юриста",
      '<div class="flex-between"><strong>Риск: ' + esc(data.risk_level || "—") +
      "</strong>" + pill("замечаний: " + issues.length + " · критичных: " +
        num((data.counts || {}).high), "warn") + "</div>" +
      (data.summary ? '<p class="small mt-8">' + esc(data.summary) + "</p>" : "") +
      (data.ai_available === false
        ? '<div class="warn-box mt-8">ИИ-модель недоступна (' + esc(data.ai_error || "") +
          ") — показаны локальные проверки дат, запятых, реквизитов и сумм.</div>"
        : "") +
      '<div class="mt-8" style="max-height:46vh;overflow:auto;">' + body + "</div>" +
      '<div class="small muted mt-8">Остаток проверок договоров: ' +
      (num(quota.limit) < 0 ? "без ограничений"
        : num(quota.remaining) + " из " + num(quota.limit) + " шт.") + "</div>" +
      '<div class="flex mt-16"><button class="btn btn-outline" id="lr-close" type="button">' +
      "Закрыть</button></div>");
    var closeBtn = $("#lr-close");
    if (closeBtn) closeBtn.addEventListener("click", closeModal);
  }


  // ═════════════ V194.7.0 (ТЗ §2): ИИ-юрист 2.0 на веб-портале ═════════════
  // Файл (.docx/.pdf/скан) → Supabase Storage `contract_documents` → анализ
  // DeepSeek → галочки правок → подтверждение реквизитов → готовый .docx.
  var LEGAL_V2_MAX_MB = 25;
  var LEGAL_V2_BUCKET = "contract_documents";
  var LEGAL_V2_MIME = {
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    pdf: "application/pdf",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
  };

  function legalV2State() {
    if (!state.legalV2) {
      state.legalV2 = { file: null, document: null, data: null, selected: [], busy: false };
    }
    return state.legalV2;
  }

  function legalEngineBase() {
    return String(CFG.engineHealthUrl || "").replace(/\/health.*$/, "");
  }

  function legalFileExt(name) {
    return String(name || "").split(".").pop().toLowerCase();
  }

  function legalFileBase64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var raw = String(reader.result || "");
        resolve(raw.indexOf(",") >= 0 ? raw.split(",")[1] : raw);
      };
      reader.onerror = function () { reject(new Error("файл не прочитан")); };
      reader.readAsDataURL(file);
    });
  }

  /// V195.3 (ТЗ §4.1): загрузка договора НЕ запускает ИИ-проверку и не теряется.
  ///
  /// Файл уходит в приватный бакет и появляется в реестре `org_contracts`
  /// со статусом «Загружен»; ИИ-юрист запускается отдельной кнопкой строки
  /// («ИИ-юрист») или кнопкой «Проверить договор» в карточке модуля.
  async function registerContractUpload(file) {
    if (!file) return;
    var orgId = num(state.orgId);
    var note = $("#legal-file-name");
    var name = String(file.name || "договор");
    if (!orgId) {
      if (note) note.textContent = "Сначала выберите организацию — файл не сохранён";
      toast("Не определена организация: договор не сохранён", 6000);
      return;
    }
    if (note) note.textContent = "Загружаем «" + name + "» в реестр…";
    var source = await uploadContractSource(file);
    var uploadStamp = new Date().toISOString();
    var sourcePath = source ? source.path : "";
    var payload = {
      organization_id: orgId,
      number: "",
      contract_date: new Date().toISOString().slice(0, 10),
      subject: name,
      amount: 0,
      template: "uploaded",
      status: "Загружен",
      storage_path: sourcePath,
      // V195.6 (ТЗ §1.3): исходник сразу становится версией v1 «Исходник».
      versions: [{
        version: 1,
        label: "Исходник",
        storage_path: sourcePath,
        created_at: uploadStamp,
        status: "Загружен",
        note: "исходный файл договора",
        file_name: name,
      }],
      current_version: 1,
      source_kind: legalFileExt(name) || "uploaded",
      source_name: name,
      created_by: state.userId || null,
    };
    var ins = await sb.from("org_contracts").insert(payload).select("id").maybeSingle();
    if (ins.error) {
      // Старая БД без новых колонок: сохраняем карточку в базовом виде.
      var fallback = Object.assign({}, payload);
      delete fallback.status;
      delete fallback.versions;
      delete fallback.current_version;
      delete fallback.source_kind;
      delete fallback.source_name;
      ins = await sb.from("org_contracts").insert(fallback).select("id").maybeSingle();
    }
    if (ins.error) {
      if (note) note.textContent = "Не сохранено в реестр: " + ins.error.message;
      toast("Договор не добавлен в реестр: " + ins.error.message, 8000);
      return;
    }
    // V195.6 (ТЗ §1.2): сразу разбираем договор — контрагент, предмет, ИНН,
    // номер, дата и сумма подставляются в реестр вместо имени файла.
    var contractId = ins.data && ins.data.id ? num(ins.data.id) : 0;
    if (contractId && sourcePath) {
      if (note) note.textContent = "«" + name + "» загружен — разбираем реквизиты…";
      await autoFillContractFields(contractId, sourcePath, name);
    }
    if (note) note.textContent = "«" + name + "» в реестре со статусом «Загружен»";
    toast("Договор добавлен в реестр. Проверку ИИ-юристом можно запустить из правой колонки.", 7000);
    // V195.6 (ТЗ §2.2): сразу выбираем загруженный договор и открываем его в центре.
    if (contractId) {
      state.selectedContractId = contractId;
      state.contractVersion = 1;
    }
    if (String(location.hash || "").indexOf("/cabinet/contractors") === 0) {
      try { renderRoute(); } catch (e) { console.warn("[contracts] refresh:", e); }
    }

  }

  /// V195.6 (ТЗ §1.2): автоизвлечение «Контрагент» + «Предмет» + ИНН.
  ///
  /// Файл уже в Storage — воркер читает его и возвращает реквизиты из самого
  /// договора (не из адреса и не из имени файла). Значения пишутся в реестр,
  /// поэтому плашка показывает компанию и краткий предмет.
  async function autoFillContractFields(contractId, storagePath, fileName) {
    var base = legalEngineBase();
    if (!base || !contractId || !storagePath) return;
    try {
      var session = (await sb.auth.getSession()).data.session;
      if (!session) return;
      var resp = await fetch(base + "/api/contracts/preview", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer " + (session.access_token || ""),
        },
        body: JSON.stringify({
          file_name: fileName || "contract.docx",
          bucket: LEGAL_V2_BUCKET,
          storage_path: storagePath,
        }),
      });
      if (!resp.ok) return;
      var data = await resp.json().catch(function () { return {}; });
      var fields = (data && data.fields) || {};
      var patch = {};
      if (fields.number || fields.contract_number) {
        patch.number = String(fields.number || fields.contract_number);
      }
      if (fields.contract_date) patch.contract_date = contractIsoDate(fields.contract_date);
      if (num(fields.amount) > 0) patch.amount = num(fields.amount);
      if (fields.subject) patch.subject = String(fields.subject).slice(0, 80);
      if (fields.customer_name) patch.customer_name = String(fields.customer_name);
      if (fields.customer_inn) patch.customer_inn = String(fields.customer_inn);
      if (fields.contractor_name) patch.contractor_name = String(fields.contractor_name);
      if (fields.contractor_inn) patch.contractor_inn = String(fields.contractor_inn);
      var inn = fields.counterparty_inn || fields.contractor_inn || fields.customer_inn;
      if (inn) patch.counterparty_inn = String(inn);
      if (String(data.text || "").trim()) {
        patch.document_text = String(data.text).slice(0, 200000);
      }
      if (!Object.keys(patch).length) return;
      var upd = await sb.from("org_contracts").update(patch)
        .eq("id", contractId).eq("organization_id", state.orgId);
      if (upd.error) {
        console.warn("[contracts] автоизвлечение:", upd.error.message);
      }
    } catch (e) {
      console.warn("[contracts] автоизвлечение:", (e && e.message) || e);
    }
  }

  function bindLegalV2() {
    var drop = $("#legal-drop");
    var input = $("#legal-file");
    if (!drop || !input) return;
    drop.addEventListener("click", function (event) {
      if (event.target === input) return;
      input.click();
    });
    drop.addEventListener("keydown", function (event) {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        input.click();
      }
    });
    ["dragenter", "dragover"].forEach(function (name) {
      drop.addEventListener(name, function (event) {
        event.preventDefault();
        drop.classList.add("is-over");
      });
    });
    ["dragleave", "drop"].forEach(function (name) {
      drop.addEventListener(name, function (event) {
        event.preventDefault();
        drop.classList.remove("is-over");
      });
    });
    drop.addEventListener("drop", function (event) {
      var files = event.dataTransfer && event.dataTransfer.files;
      if (files && files.length) registerContractUpload(files[0]);
    });
    input.addEventListener("change", function () {
      var file = input.files && input.files[0];
      if (file) registerContractUpload(file);
      input.value = "";
    });
  }

  /// Исходник договора — в приватный бакет организации (папка = org id).
  async function uploadContractSource(file) {
    try {
      var ext = legalFileExt(file.name);
      var orgId = num(state.orgId);
      // V194.8.2 (ТЗ §1): ASCII-ключ и для договора; оригинал имени — в name.
      var key = (orgId ? String(orgId) : "shared") + "/contracts/sources/" +
        "contract_" + makeSafeStorageFileName(file.name || ("contract." + ext));
      var up = await sb.storage.from(LEGAL_V2_BUCKET).upload(key, file, {
        contentType: LEGAL_V2_MIME[ext] || file.type || "application/octet-stream",
        upsert: false,
      });
      if (up.error) {
        console.warn("[legal] источник не загружен в Storage:", up.error.message);
        return null;
      }
      return { bucket: LEGAL_V2_BUCKET, path: key,
        name: String(file.name || "contract." + ext), mime: LEGAL_V2_MIME[ext] || "" };
    } catch (e) {
      console.warn("[legal] Storage недоступен:", (e && e.message) || e);
      return null;
    }
  }

  /// Анализ загруженного файла: Storage (или base64-фолбэк) → /api/contracts/ai-review.
  async function runLegalV2Review(file) {
    var st = legalV2State();
    if (st.busy) return;
    var name = String(file.name || "");
    var ext = legalFileExt(name);
    if (!LEGAL_V2_MIME[ext]) {
      toast("Поддерживаются .docx, .pdf и сканы .jpg/.png", 7000);
      return;
    }
    if (file.size > LEGAL_V2_MAX_MB * 1024 * 1024) {
      toast("Файл больше " + LEGAL_V2_MAX_MB + " МБ — уменьшите документ", 7000);
      return;
    }
    var base = legalEngineBase();
    if (!base) { toast("Воркер проверки договоров не настроен", 7000); return; }
    var note = $("#legal-file-name");
    st.file = file;
    st.busy = true;
    if (note) note.textContent = "Проверяем «" + name + "»…";
    try {
      var session = (await sb.auth.getSession()).data.session;
      if (!session) throw new Error("Сессия истекла — войдите заново");
      var payload = { file_name: name, mime: LEGAL_V2_MIME[ext] };
      var uploaded = await uploadContractSource(file);
      st.document = uploaded || null;
      if (uploaded) payload.document = uploaded;
      else payload.file_base64 = await legalFileBase64(file);
      var resp = await fetch(base + "/api/contracts/ai-review", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + session.access_token,
          apikey: CFG.supabaseAnonKey,
        },
        body: JSON.stringify(payload),
      });
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !data || data.ok !== true) {
        var reason = (data && data.details && data.details.reason) || "";
        var message = (data && (data.error || data.detail || data.message)) || ("HTTP " + resp.status);
        if (reason === "expired" || reason === "limit_reached") {
          openQuotaModal(message, reason);
        } else {
          toast("Проверка не выполнена: " + message, 9000);
        }
        return;
      }
      st.data = data;
      st.selected = [];
      st.document = data.document || uploaded || null;
      if (note) note.textContent = "Файл проверен: «" + name + "»";
      loadLegalQuotaLabel();
      openLegalStepA(data);
    } catch (e) {
      toast("Проверка не выполнена: " + ((e && e.message) || e), 9000);
      if (note) note.textContent = "";
    } finally {
      st.busy = false;
    }
  }

  var LEGAL_ISSUE_LABELS = {
    typos: "Опечатки", dates: "Даты", punctuation: "Запятые и пробелы",
    cases: "Падежи", roles: "Роли сторон", requisites: "Реквизиты",
    amounts: "Суммы", legal: "Юридические риски",
  };

  function legalWarningsText(warnings) {
    var map = {
      pdf_without_text_layer: "PDF без текстового слоя — текст распознан локальным OCR, проверьте точность.",
      scan_not_recognized: "Скан не распознан: загрузите более чёткое фото или текстовый PDF/DOCX.",
      empty_text: "В документе не найден текст — проверьте файл.",
      text_required: "Текст не извлечён — загрузите другой файл.",
      storage_upload_failed: "Не удалось сохранить файл в облако — используется резервная передача.",
    };
    return (warnings || []).map(function (item) { return map[item] || item; }).join(" ");
  }

  /// Карточка замечания с галочкой «Внести исправление?».
  function legalIssueCardHtml(issue, index) {
    var auto = issue && issue.auto_apply === true;
    var severity = String((issue && issue.severity) || "low");
    var color = severity === "high" ? "#DC2626" : (severity === "medium" ? "#B45309" : "#475569");
    var label = LEGAL_ISSUE_LABELS[issue && issue.category] || (issue && issue.category) || "Замечание";
    return '<label class="legal-issue' + (auto ? " is-auto" : "") + '">' +
      '<input type="checkbox" data-legal-issue="' + index + '"' +
      (auto ? " checked" : "") + " />" +
      '<span class="legal-issue-body">' +
      '<span class="legal-issue-head" style="color:' + color + ';">' +
      esc(label) + (issue && issue.clause ? " · п. " + esc(issue.clause) : "") +
      (auto ? ' <span class="legal-auto-pill">внесём автоматически</span>'
        : ' <span class="legal-manual-pill">вручную</span>') + "</span>" +
      '<span class="small">' + esc((issue && issue.found) || "") + "</span>" +
      (issue && issue.fix ? '<span class="small legal-issue-fix">Как исправить: ' +
        esc(issue.fix) + "</span>" : "") +
      "</span></label>";
  }

  /// Шаг А: список найденных проблем/рисков с галочками «Внести исправления?».
  function openLegalStepA(data) {
    var issues = Array.isArray(data.issues) ? data.issues : [];
    var counts = data.counts || {};
    var st = legalV2State();
    var docName = (data.document && data.document.name) ||
      (st.file && st.file.name) || "договор";
    var warnings = legalWarningsText(data.warnings);
    var cards = issues.length
      ? issues.map(legalIssueCardHtml).join("")
      : '<p class="small muted">Замечаний не найдено — переходите к подтверждению реквизитов.</p>';
    openModal("ИИ-юрист 2.0 · шаг 1 из 2",
      '<div class="legal-doc-line">Документ: <strong>' + esc(docName) + "</strong>" +
      (data.ocr_used ? ' <span class="pill pill-warn">скан распознан</span>' : "") +
      (data.document && data.document.kind ? ' <span class="pill pill-info">' +
        esc(String(data.document.kind).toUpperCase()) + "</span>" : "") + "</div>" +
      '<div class="flex-between mt-8" style="gap:8px;flex-wrap:wrap;">' +
      "<strong>Риск: " + esc(data.risk_level || "—") + "</strong>" +
      '<span class="small muted">Замечаний: ' + issues.length +
      " · критичных: " + num(counts.high) + "</span></div>" +
      (data.summary ? '<p class="small mt-8">' + esc(data.summary) + "</p>" : "") +
      (warnings ? '<div class="warn-box mt-8 small">' + esc(warnings) + "</div>" : "") +
      '<div class="legal-issues-label mt-8">Внести исправления?</div>' +
      '<div class="legal-issues">' + cards + "</div>" +
      '<div class="flex mt-8" style="gap:8px;flex-wrap:wrap;">' +
      '<button class="btn btn-outline btn-sm" id="legal-check-all" type="button">' +
      "Выбрать все авто-правки</button>" +
      '<button class="btn btn-outline btn-sm" id="legal-uncheck-all" type="button">Снять все</button></div>' +
      '<p class="small muted mt-8">Галочка = исправление попадёт в документ. Замечания с ' +
      "пометкой «вручную» попадут в лист «Замечания ИИ-юриста» для ручной правки.</p>" +
      '<div class="flex mt-16" style="gap:8px;flex-wrap:wrap;">' +
      '<button class="btn btn-navy" id="legal-step-a-next" type="button">Далее: реквизиты →</button>' +
      '<button class="btn btn-outline" id="legal-step-a-close" type="button">Закрыть</button></div>');
    $all("[data-legal-issue]").forEach(function (node) {
      if (node.disabled) return;
      var card = node.closest(".legal-issue");
      if (card) card.classList.toggle("is-checked", node.checked);
      node.addEventListener("change", function () {
        if (card) card.classList.toggle("is-checked", node.checked);
      });
    });
    var checkAll = $("#legal-check-all");
    if (checkAll) checkAll.addEventListener("click", function () { legalToggleAll(true); });
    var uncheckAll = $("#legal-uncheck-all");
    if (uncheckAll) uncheckAll.addEventListener("click", function () { legalToggleAll(false); });
    var next = $("#legal-step-a-next");
    if (next) next.addEventListener("click", function () {
      openLegalStepB(legalSelectedIssues());
    });
    var close = $("#legal-step-a-close");
    if (close) close.addEventListener("click", closeModal);
  }

  function legalToggleAll(checked) {
    $all("[data-legal-issue]").forEach(function (node) {
      if (node.disabled) return;
      node.checked = checked;
      var card = node.closest(".legal-issue");
      if (card) card.classList.toggle("is-checked", checked);
    });
  }

  function legalSelectedIssues() {
    var st = legalV2State();
    var issues = (st.data && st.data.issues) || [];
    var selected = [];
    $all("[data-legal-issue]").forEach(function (node) {
      if (node.disabled || !node.checked) return;
      var index = Number(node.getAttribute("data-legal-issue"));
      var issue = issues[index];
      if (issue) selected.push(issue);
    });
    return selected;
  }


  function legalFieldHtml(id, label, value, placeholder) {
    return '<label class="field"><span>' + esc(label) + "</span>" +
      '<input type="text" id="' + id + '" value="' + esc(value || "") +
      '" placeholder="' + esc(placeholder || "") + '" /></label>';
  }

  /// Подсказка с официальными реквизитами из DaData (если ключ настроен).
  function legalDadataHint(data) {
    var info = (data && data.dadata) || {};
    var parts = [];
    ["customer", "contractor"].forEach(function (side) {
      var item = info[side] || {};
      if (!item.name) return;
      parts.push((side === "customer" ? "Заказчик" : "Подрядчик") + ": " +
        item.name + (item.inn ? " (ИНН " + item.inn + ")" : ""));
    });
    return parts.join(" · ");
  }

  /// Шаг Б: подтверждение/корректировка реквизитов, сумм и сроков.
  function openLegalStepB(selected) {
    var st = legalV2State();
    st.selected = selected || [];
    var f = (st.data && st.data.fields) || {};
    var autoCount = 0;
    var manualCount = 0;
    st.selected.forEach(function (item) {
      if (item && item.auto_apply === true) autoCount += 1;
      else manualCount += 1;
    });
    openModal("ИИ-юрист 2.0 · шаг 2 из 2",
      '<p class="small muted">Подтвердите или поправьте реквизиты сторон, сумму и сроки — ' +
      "они попадут в исправленный договор. Авто-правок: <strong>" + autoCount +
      "</strong> · замечаний в лист ручной правки: <strong>" + manualCount + "</strong>.</p>" +
      '<div class="legal-fields mt-8">' +
      // V195.4 (ТЗ §2.2): номер договора подтверждается вместе с реквизитами,
      // иначе карточка сохранялась как «№ б/н» даже при найденном «04/2026».
      legalFieldHtml("legal-f-number", "Номер договора", f.number, "04/2026") +
      legalFieldHtml("legal-f-customer", "Заказчик", f.customer_name, "ООО «Ромашка»") +
      legalFieldHtml("legal-f-customer-inn", "ИНН заказчика", f.customer_inn, "10 или 12 цифр") +
      legalFieldHtml("legal-f-contractor", "Подрядчик", f.contractor_name, "ООО «Строй»") +
      legalFieldHtml("legal-f-contractor-inn", "ИНН подрядчика", f.contractor_inn, "10 или 12 цифр") +
      legalFieldHtml("legal-f-amount", "Цена договора, ₽", f.amount, "1 250 000,00") +
      legalFieldHtml("legal-f-date", "Дата договора", f.contract_date, "15.03.2026") +
      legalFieldHtml("legal-f-start", "Начало работ", f.start_date, "01.04.2026") +
      legalFieldHtml("legal-f-end", "Окончание работ", f.end_date, "31.12.2026") +
      legalFieldHtml("legal-f-days", "Срок оплаты, дней", f.payment_days, "30") +
      legalFieldHtml("legal-f-object", "Объект", f.object_name, "название или адрес объекта") +
      "</div>" +
      (legalDadataHint(st.data)
        ? '<div class="small muted mt-8">По ИНН из DaData: ' +
          esc(legalDadataHint(st.data)) + "</div>"
        : "") +
      '<p class="small muted mt-8">Если реквизита нет в тексте договора, он будет добавлен ' +
      "отдельным приложением «Реквизиты и условия сторон».</p>" +
      '<div class="small" id="legal-apply-status" style="min-height:18px;color:#B91C1C;"></div>' +
      '<div class="flex mt-16" style="gap:8px;flex-wrap:wrap;">' +
      '<button class="btn btn-navy" id="legal-apply" type="button">' +
      "Сформировать исправленный договор</button>" +
      '<button class="btn btn-outline" id="legal-back-a" type="button">← Назад к замечаниям</button>' +
      '<button class="btn btn-outline" id="legal-step-b-close" type="button">Закрыть</button></div>');
    var applyBtn = $("#legal-apply");
    if (applyBtn) applyBtn.addEventListener("click", applyLegalV2);
    var back = $("#legal-back-a");
    if (back) back.addEventListener("click", function () { openLegalStepA(st.data || {}); });
    var close = $("#legal-step-b-close");
    if (close) close.addEventListener("click", closeModal);
  }

  function readLegalFields() {
    var mapping = [
      ["number", "legal-f-number"],
      ["customer_name", "legal-f-customer"],
      ["customer_inn", "legal-f-customer-inn"],
      ["contractor_name", "legal-f-contractor"],
      ["contractor_inn", "legal-f-contractor-inn"],
      ["amount", "legal-f-amount"],
      ["contract_date", "legal-f-date"],
      ["start_date", "legal-f-start"],
      ["end_date", "legal-f-end"],
      ["payment_days", "legal-f-days"],
      ["object_name", "legal-f-object"],
    ];
    var fields = {};
    mapping.forEach(function (pair) {
      var node = $("#" + pair[1]);
      var value = node ? String(node.value || "").trim() : "";
      if (value) fields[pair[0]] = value;
    });
    return fields;
  }

  /// Отправка выбранных правок и реквизитов → готовый .docx.
  async function applyLegalV2() {
    var st = legalV2State();
    var data = st.data || {};
    var base = legalEngineBase();
    var button = $("#legal-apply");
    var status = $("#legal-apply-status");
    if (!base) { if (status) status.textContent = "Воркер не настроен"; return; }
    if (button) { button.disabled = true; button.textContent = "Формируем .docx…"; }
    if (status) status.textContent = "";
    try {
      var session = (await sb.auth.getSession()).data.session;
      if (!session) throw new Error("Сессия истекла — войдите заново");
      var payload = {
        text: String(data.text || ""),
        original_fields: data.fields || {},
        fields: readLegalFields(),
        selected_issues: st.selected || [],
        file_name: (data.document && data.document.name) ||
          (st.file && st.file.name) || "contract.docx",
      };
      if (data.document && data.document.path) payload.document = data.document;
      else if (st.file) payload.file_base64 = await legalFileBase64(st.file);
      var resp = await fetch(base + "/api/contracts/apply-edits", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + session.access_token,
          apikey: CFG.supabaseAnonKey,
        },
        body: JSON.stringify(payload),
      });
      var result = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !result || result.ok !== true || !result.docx_base64) {
        throw new Error((result && (result.error || result.detail || result.message)) ||
          ("HTTP " + resp.status));
      }
      // V194.8.4 (ТЗ §5.2): исправленный договор сохраняется в реестр навсегда
      // (Storage + public.org_contracts), а не только скачивается один раз.
      var saved = await saveAiContract(result);
      closeModal();
      showLegalResult(result, saved);
    } catch (e) {
      var message = "Договор не сформирован: " + ((e && e.message) || e);
      if (status) status.textContent = message;
      else toast(message, 9000);
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = "Сформировать исправленный договор";
      }
    }
  }

  function legalDownloadDocx(result) {
    var binary = atob(result.docx_base64);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    var blob = new Blob([bytes], {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    var link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = result.file_name || "dogovor_ispravlennyy.docx";
    document.body.appendChild(link);
    link.click();
    setTimeout(function () { URL.revokeObjectURL(link.href); link.remove(); }, 1000);
  }

  /// Байты .docx из base64 для загрузки в Storage.
  function legalDocxBlob(result) {
    var binary = atob(result.docx_base64 || "");
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
  }

  /// Текст исправленного договора: исходный текст + выбранные замены ИИ.
  function legalFixedText(result) {
    var st = legalV2State();
    var text = String((st.data && st.data.text) || "");
    var pairs = Array.isArray(result.applied_replacements)
      ? result.applied_replacements : [];
    pairs.forEach(function (pair) {
      if (!pair || !pair.find) return;
      text = text.split(String(pair.find)).join(String(pair.replace || ""));
    });
    return text.trim();
  }

  function legalIsoDate(value) {
    var text = String(value || "").trim();
    var match = text.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    if (match) return match[3] + "-" + match[2] + "-" + match[1];
    var iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return iso ? iso[1] + "-" + iso[2] + "-" + iso[3] : null;
  }

  /// Сохранение исправленного договора: Storage (ASCII-ключ) + реестр org_contracts.
  async function saveAiContract(result) {
    var st = legalV2State();
    var data = st.data || {};
    var fields = readLegalFields();
    var review = {
      risk_level: data.risk_level || "",
      summary: data.summary || "",
      issues: Array.isArray(data.issues) ? data.issues : [],
      applied_replacements: Array.isArray(result.applied_replacements)
        ? result.applied_replacements : [],
      manual_notes: Array.isArray(result.manual_notes) ? result.manual_notes : [],
      file_name: result.file_name || "",
      source_name: (data.document && data.document.name) ||
        (st.file && st.file.name) || "",
      saved_at: new Date().toISOString(),
    };
    var docText = legalFixedText(result);
    var contractId = st.sourceContractId ? num(st.sourceContractId) : 0;
    var sourceRow = null;
    if (contractId) {
      sourceRow = (state.contractRows || []).filter(function (row) {
        return num(row.id) === contractId;
      })[0] || null;
    }
    // V195.4 (ТЗ §2.2): номер берётся из подтверждённых реквизитов документа,
    // затем из строки реестра; «б/н» — только если номера действительно нет.
    var number = String(fields.number || (sourceRow && sourceRow.number) || "").trim() || "б/н";
    var subject = String((sourceRow && sourceRow.subject) || fields.object_name || "Договор подряда");
    if (subject.indexOf("(исправлен ИИ)") < 0) subject += " (исправлен ИИ)";
    var storagePath = "";
    if (state.orgId && result.docx_base64) {
      // ТЗ §5.2: ключ строго ASCII {org_id}/{contract_id}-{timestamp}.docx.
      var key = state.orgId + "/" + (contractId || "new") + "-" + Date.now() + ".docx";
      try {
        var up = await sb.storage.from("contract_documents")
          .upload(key, legalDocxBlob(result), {
            contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            upsert: false,
          });
        if (!up.error) storagePath = key;
        else console.warn("[legal] docx не загружен:", up.error.message);
      } catch (e) {
        console.warn("[legal] Storage:", (e && e.message) || e);
      }
    }
    if (!storagePath && result.storage_path) storagePath = String(result.storage_path);
    var payload = {
      organization_id: state.orgId,
      number: number,
      contract_date: legalIsoDate(fields.contract_date) ||
        (sourceRow ? sourceRow.contract_date || null : null),
      role: (sourceRow && sourceRow.role) || "customer",
      items: (sourceRow && Array.isArray(sourceRow.items)) ? sourceRow.items : [],
      customer_name: fields.customer_name || (sourceRow && sourceRow.customer_name) || "",
      customer_inn: fields.customer_inn || (sourceRow && sourceRow.customer_inn) || "",
      contractor_name: fields.contractor_name || (sourceRow && sourceRow.contractor_name) || "",
      contractor_inn: fields.contractor_inn || (sourceRow && sourceRow.contractor_inn) || "",
      subject: subject,
      object_name: fields.object_name || (sourceRow && sourceRow.object_name) || "",
      object_address: (sourceRow && sourceRow.object_address) || "",
      amount: num(fields.amount) || num(sourceRow && sourceRow.amount),
      vat_rate: (sourceRow && sourceRow.vat_rate != null) ? sourceRow.vat_rate : null,
      template: (sourceRow && sourceRow.template) || "full",
      status: "ai_fixed",
      storage_path: storagePath || null,
      created_by: state.userId || null,
      document_text: docText,
      ai_review: review,
    };
    try {
      var ins = await sb.from("org_contracts").insert(payload).select("id").maybeSingle();
      if (ins.error) {
        // Старая БД без колонок ИИ-аудита: сохраняем хотя бы карточку.
        var fallback = Object.assign({}, payload);
        delete fallback.document_text;
        delete fallback.ai_review;
        ins = await sb.from("org_contracts").insert(fallback).select("id").maybeSingle();
      }
      if (ins.error) throw ins.error;
      toast("Исправленный договор сохранён в реестр");
      if (String(location.hash || "").indexOf("/cabinet/contractors") === 0) renderRoute();
      return { id: ins.data && ins.data.id, storage_path: storagePath, number: number };
    } catch (e) {
      toast("Договор сформирован, но в реестр не сохранён: " +
        ((e && e.message) || e), 9000);
      return { id: 0, storage_path: storagePath, number: number };
    }
  }


  function showLegalResult(result, saved) {
    var applied = Array.isArray(result.applied_replacements) ? result.applied_replacements : [];
    var appendix = Array.isArray(result.appendix) ? result.appendix : [];
    var notes = Array.isArray(result.manual_notes) ? result.manual_notes : [];
    state.lastLegalResult = result;
    var savedNote = saved && saved.id
      ? '<div class="small mt-8" style="color:#0F766E;font-weight:700;">Сохранено в реестр ' +
        "договоров: № " + esc(saved.number || "б/н") +
        (saved.id ? " (id " + esc(saved.id) + ")" : "") + "</div>"
      : '<div class="warn-box mt-8 small">В реестр не сохранено — используйте кнопку ' +
        "«Скачать DOCX» и повторите позже.</div>";
    openModal("Исправленный договор готов",
      '<div class="card" style="padding:12px;">' +
      "<div><strong>" + esc(result.file_name || "договор.docx") + "</strong></div>" +
      '<div class="small muted mt-8">Замен в тексте: ' + applied.length +
      " · изменённых абзацев: " + num(result.changed_paragraphs) + "</div>" +
      savedNote + "</div>" +
      (notes.length
        ? '<div class="small muted mt-8">В лист «Замечания ИИ-юриста» добавлено: ' +
          notes.length + "</div>"
        : "") +
      (appendix.length
        ? '<div class="small muted mt-8">Добавлено приложением: ' +
          esc(appendix.map(function (row) { return row.label + " — " + row.value; }).join("; ")) +
          "</div>"
        : "") +
      (saved && saved.storage_path
        ? '<div class="small muted mt-8">Файл в облаке: ' +
          esc(saved.storage_path) + "</div>"
        : "") +
      '<div class="flex mt-16" style="gap:8px;flex-wrap:wrap;">' +
      '<button class="btn btn-navy" id="legal-result-download" type="button">' +
      "Скачать DOCX</button>" +
      (saved && saved.id
        ? '<button class="btn btn-outline" id="legal-result-open" type="button">' +
          "Открыть в реестре</button>" : "") +
      '<button class="btn btn-ghost" id="legal-result-ok" type="button">Закрыть</button></div>');
    var download = $("#legal-result-download");
    if (download) download.addEventListener("click", function () {
      if (state.lastLegalResult) legalDownloadDocx(state.lastLegalResult);
    });
    var open = $("#legal-result-open");
    if (open) open.addEventListener("click", function () {
      closeModal();
      state.contractsTab = "contracts";
      location.hash = "#/cabinet/contractors";
      window.setTimeout(function () {
        if (saved && saved.id) openContractViewer(saved.id);
      }, 350);
    });
    var ok = $("#legal-result-ok");
    if (ok) ok.addEventListener("click", closeModal);
  }



  /// V194.6.2 (ТЗ §1): реальный предпросмотр договора — лист А4 с реквизитами,
  /// разделами и Приложением № 1. Никаких технических имён шаблонов и «₽ ₽».
  function contractTemplateTitle(template) {
    return String(template || "simple") === "full"
      ? "Полный договор строительного подряда"
      : "Упрощённый договор подряда";
  }

  var RU_CONTRACT_MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня",
    "июля", "августа", "сентября", "октября", "ноября", "декабря"];

  /// Дата договора в русском формате: «24» ноября 2026 г.
  function ruContractDate(value) {
    var parsed = String(value || "").slice(0, 10);
    var match = parsed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return "";
    var month = RU_CONTRACT_MONTHS[Number(match[2]) - 1] || "";
    return "«" + String(Number(match[3])) + "» " + month + " " + match[1] + " г.";
  }

  function contractSubjectPhrase(subject) {
    var text = String(subject || "строительно-монтажных работ").trim();
    if (!text) text = "строительно-монтажных работ";
    return /^выполнени/i.test(text) ? text : "Выполнение " + text;
  }

  function contractPartyTitle(role) {
    return String(role || "customer") === "contractor"
      ? "Мы — Подрядчик (контрагент — Заказчик)"
      : "Мы — Заказчик (контрагент — Подрядчик)";
  }

  /// Реквизиты стороны: организация/ИП, руководитель, должность, ИНН.
  function contractPartyHtml(title, party, isOurOrg) {
    var name = String((party && party.name) || "").trim() || "Контрагент не указан";
    var inn = String((party && party.inn) || "").replace(/\D+/g, "");
    var director = String((party && party.director) || "").trim();
    var position = String((party && party.position) || "").trim();
    return '<div class="contract-party">' +
      '<div class="contract-party-title">' + esc(title) +
      (isOurOrg ? " (наша организация)" : "") + "</div>" +
      '<div class="contract-party-name">' + esc(name) + "</div>" +
      (director ? '<div class="contract-party-line">' + esc(position || "Руководитель") +
        ": " + esc(director) + "</div>" : "") +
      (inn ? '<div class="contract-party-line">ИНН ' + esc(inn) + "</div>" : "") +
      '<div class="contract-party-sign">Подпись ________________ / ______________ /</div>' +
      "</div>";
  }

  function contractItemsTableHtml(row, amount) {
    var items = Array.isArray(row.items) ? row.items.filter(function (item) {
      return item && String(item.name || "").trim();
    }) : [];
    if (!items.length) {
      return '<table class="contract-table"><tbody>' +
        '<tr><td>1</td><td>' + esc(contractSubjectPhrase(row.subject)) +
        "</td><td>компл.</td><td>1</td><td class=\"num\">" + money(amount) +
        '</td><td class="num">' + money(amount) + "</td></tr>" +
        '<tr class="contract-total"><td colspan="5">Итого по Приложению № 1</td>' +
        '<td class="num">' + money(amount) + "</td></tr></tbody></table>";
    }
    var rows = items.map(function (item, index) {
      var qty = num(item.qty);
      var price = num(item.price);
      return "<tr><td>" + (index + 1) + "</td><td>" + esc(item.name) + "</td><td>" +
        esc(item.unit || "—") + '</td><td class="num">' + qty + '</td>' +
        '<td class="num">' + money(price) + '</td><td class="num">' +
        money(round2(qty * price)) + "</td></tr>";
    }).join("");
    return '<table class="contract-table"><thead><tr><th>№</th>' +
      '<th>Наименование работ / этап</th><th>Ед.</th><th class="num">Кол-во</th>' +
      '<th class="num">Цена</th><th class="num">Сумма</th></tr></thead><tbody>' + rows +
      '<tr class="contract-total"><td colspan="5">Итого по Приложению № 1</td>' +
      '<td class="num">' + money(amount) + "</td></tr></tbody></table>";
  }


  async function renderContractDocument(row, contractId) {
    var orgRow = state.orgRow || null;
    if (!orgRow && state.orgId) {
      var orgRes = await sb.from("organizations").select("*")
        .eq("id", state.orgId).maybeSingle();
      state.orgRow = orgRes.data || null;
      orgRow = state.orgRow;
    }
    var org = orgRow || {};
    var role = String(row.role || "customer") === "contractor" ? "contractor" : "customer";
    var ourName = String(org.name || state.orgName || "").trim();
    var ourInn = String(org.inn || "").replace(/\D+/g, "");
    var ourDirector = String(org.director_name || org.head_name || "").trim();
    var ourPosition = String(org.director_position || org.head_position || "").trim();
    // Ролевая модель: «мы» — всегда наша организация, контрагент — вторая сторона.
    var us = {
      name: role === "customer" ? (row.customer_name || ourName) : (row.contractor_name || ourName),
      inn: role === "customer" ? (row.customer_inn || ourInn) : (row.contractor_inn || ourInn),
      director: ourDirector, position: ourPosition,
    };
    if (!us.name) us.name = ourName;
    if (!us.inn) us.inn = ourInn;
    var other = {
      name: role === "customer" ? (row.contractor_name || "") : (row.customer_name || ""),
      inn: role === "customer" ? (row.contractor_inn || "") : (row.customer_inn || ""),
    };
    // Запрет подстановки нашей организации в обе стороны (старые записи).
    if (ourName && String(other.name).trim().toLowerCase() === ourName.toLowerCase()) {
      other.name = "";
    }
    var customer = role === "customer" ? us : other;
    var contractor = role === "contractor" ? us : other;
    var amount = num(row.amount);
    var vat = num(row.vat_rate);
    var vatSum = vat > 0 ? round2(amount * vat / 100) : 0;
    var dateText = ruContractDate(row.contract_date);
    var city = String(org.city || "").trim();
    var objectLine = String(row.object_name || "").trim();
    var address = String(row.object_address || "").trim();
    var templateTitle = contractTemplateTitle(row.template);
    var headerMeta = [];
    if (city) headerMeta.push("г. " + city);
    if (dateText) headerMeta.push(dateText);

    openModal("Предпросмотр договора",
      '<div class="contract-sheet" id="contract-sheet">' +
      '<div class="contract-doc">' +
      '<div class="contract-title">ДОГОВОР ПОДРЯДА № ' + esc(row.number || "б/н") + "</div>" +
      (headerMeta.length
        ? '<div class="contract-meta">' + esc(headerMeta.join(" · ")) + "</div>" : "") +
      '<p class="contract-text">' + esc(us.name || "Подрядчик") +
      ", именуемое в дальнейшем «" + (role === "customer" ? "Заказчик" : "Подрядчик") +
      "», с одной стороны, и " + esc(other.name || "контрагент") +
      ", именуемое в дальнейшем «" + (role === "customer" ? "Подрядчик" : "Заказчик") +
      "», с другой стороны, заключили настоящий договор о нижеследующем.</p>" +
      '<h4 class="contract-h">1. Предмет договора</h4>' +
      '<p class="contract-text">1.1. ' + (role === "customer" ? "Подрядчик" : "Заказчик") +
      " обязуется выполнить: " + esc(contractSubjectPhrase(row.subject)) +
      (objectLine ? ", на объекте «" + esc(objectLine) + "»" : "") +
      (address ? ", по адресу: " + esc(address) : "") + ".</p>" +
      '<p class="contract-text">1.2. Объём работ и договорные расценки определены ' +
      "Приложением № 1 к настоящему договору.</p>" +
      '<h4 class="contract-h">2. Цена договора и порядок расчётов</h4>' +
      '<p class="contract-text">2.1. Цена договора составляет <strong>' + money(amount) +
      "</strong>" + (vat > 0
        ? ", в том числе НДС " + vat + " % — " + money(vatSum) + "."
        : ", НДС не облагается.") + "</p>" +
      '<p class="contract-text">2.2. Расчёты производятся по актам КС-2 и справке КС-3, ' +
      "безналичным перечислением.</p>" +
      '<h4 class="contract-h">3. Сроки и гарантия</h4>' +
      '<p class="contract-text">3.1. Сроки выполнения работ определяются графиком ' +
      "производства работ (ГПР).</p>" +
      '<p class="contract-text">3.2. Гарантия на результат работ — 24 месяца с даты ' +
      "подписания акта КС-2.</p>" +
      '<h4 class="contract-h">4. Реквизиты и подписи сторон</h4>' +
      '<div class="contract-parties">' +
      contractPartyHtml("Заказчик", customer, role === "customer") +
      contractPartyHtml("Подрядчик", contractor, role === "contractor") +
      "</div>" +
      '<h4 class="contract-h">Приложение № 1. Ведомость объёмов и договорных расценок</h4>' +
      contractItemsTableHtml(row, amount) +
      "</div></div>" +
      '<div class="contract-note">' + esc(templateTitle) +
      ". Проверьте реквизиты, суммы и условия перед подписанием документа.</div>" +
      '<div class="flex mt-16 contract-actions" style="gap:8px;flex-wrap:wrap;">' +
      '<button class="btn btn-navy" id="contract-preview-download" type="button">Скачать .docx</button>' +
      '<button class="btn btn-outline" id="contract-preview-ai" type="button">Проверить ИИ-юристом</button>' +
      '<button class="btn btn-outline" id="contract-preview-print" type="button">Печать</button>' +
      '<button class="btn btn-ghost" id="contract-preview-close" type="button">Закрыть</button></div>',
      "doc");

    var download = $("#contract-preview-download");
    if (download) download.addEventListener("click", function () {
      closeModal();
      downloadContract(contractId);
    });
    var ai = $("#contract-preview-ai");
    if (ai) ai.addEventListener("click", function () {
      openLegalReviewModal([row], contractId);
    });
    var print = $("#contract-preview-print");
    if (print) print.addEventListener("click", printContractSheet);
    var close = $("#contract-preview-close");
    if (close) close.addEventListener("click", closeModal);
  }

  /// Печать только листа договора (без интерфейса портала).
  function printContractSheet() {
    document.body.classList.add("printing-contract");
    window.print();
    window.setTimeout(function () {
      document.body.classList.remove("printing-contract");
    }, 600);
  }


  /// V194.5.6-E (ТЗ §4): роли сторон + ведомость объёмов и расценок в договоре.
  /// `role = customer` — мы Заказчик (контрагент из «Подрядчиков» становится
  /// Подрядчиком); `role = contractor` — мы Подрядчик.
  function contractRoleTitle(role) {
    return role === "contractor" ? "Мы — Подрядчик (договор с заказчиком)"
      : "Мы — Заказчик (договор с подрядчиком)";
  }

  function contractItemsSum() {
    var total = 0;
    $all("[data-ct-item-row]").forEach(function (row) {
      var qty = num((row.querySelector("[data-ct-qty]") || {}).value);
      var price = num((row.querySelector("[data-ct-price]") || {}).value);
      total += Math.round(qty * price * 100) / 100;
    });
    return Math.round(total * 100) / 100;
  }

  function contractItemsPayload() {
    var items = [];
    $all("[data-ct-item-row]").forEach(function (row) {
      var name = String((row.querySelector("[data-ct-name]") || {}).value || "").trim();
      if (!name) return;
      var qty = num((row.querySelector("[data-ct-qty]") || {}).value);
      var price = num((row.querySelector("[data-ct-price]") || {}).value);
      items.push({
        name: name,
        unit: String((row.querySelector("[data-ct-unit]") || {}).value || "").trim(),
        qty: qty, price: price, total: Math.round(qty * price * 100) / 100,
      });
    });
    return items;
  }

  function contractItemRowHtml() {
    return '<tr data-ct-item-row>' +
      '<td><input type="text" data-ct-name placeholder="Этап / вид работ" /></td>' +
      '<td><input type="text" data-ct-unit placeholder="ед." style="max-width:70px;" /></td>' +
      '<td><input type="number" step="0.0001" data-ct-qty value="1" style="max-width:90px;" /></td>' +
      '<td><input type="number" step="0.01" data-ct-price value="0" style="max-width:120px;" /></td>' +
      '<td><button class="btn btn-ghost btn-sm" data-ct-remove type="button">✕</button></td></tr>';
  }

  function contractItemsRecalc() {
    var total = contractItemsSum();
    var amount = $("#ct-amount");
    if (amount) amount.value = total ? total.toFixed(2) : "0";
    var label = $("#ct-items-total");
    if (label) label.textContent = money(total) + " ₽";
  }

  function wireContractItemInputs() {
    $all("#ct-items-body input").forEach(function (input) {
      input.oninput = contractItemsRecalc;
    });
    $all("[data-ct-remove]").forEach(function (btn) {
      btn.onclick = function () {
        var row = btn.closest("[data-ct-item-row]");
        if (row) row.remove();
        contractItemsRecalc();
      };
    });
  }

  function wireContractItems() {
    var add = $("#ct-item-add");
    if (add) {
      add.addEventListener("click", function () {
        var body = $("#ct-items-body");
        if (!body) return;
        body.insertAdjacentHTML("beforeend", contractItemRowHtml());
        wireContractItemInputs();
      });
    }
    wireContractItemInputs();
  }

  function openContractModal() {
    var project = activeProject();
    // V194.5.6-D (ТЗ §3): контрагент выбирается из уже добавленных подрядчиков
    // (с автоподстановкой реквизитов) либо вводится вручную.
    var list = state.orgContractors || [];
    var pickOptions = '<option value="">— выбрать из контрагентов —</option>' +
      list.map(function (row, index) {
        return '<option value="' + index + '">' + esc(row.full_name || "Подрядчик") +
          (row.city ? " · " + esc(row.city) : "") + "</option>";
      }).join("");
    openModal("Новый договор",
      // V194.5.6-E (ТЗ §4): роль сторон — переключатель в начале формы.
      '<label class="field"><span>Роль сторон</span><select id="ct-role">' +
      '<option value="customer" selected>' + contractRoleTitle("customer") + '</option>' +
      '<option value="contractor">' + contractRoleTitle("contractor") + '</option>' +
      "</select></label>" +
      '<div class="form-row">' +
      '<label class="field"><span>Номер договора</span>' +
      '<input type="text" id="ct-number" placeholder="14/2026" /></label>' +
      '<label class="field"><span>Дата</span>' +
      '<input type="date" id="ct-date" value="' + new Date().toISOString().slice(0, 10) + '" /></label>' +
      '<label class="field"><span>Контрагент из базы контрагентов</span>' +
      '<select id="ct-customer-pick">' + pickOptions + "</select></label>" +
      '<label class="field"><span id="ct-party-label">Контрагент (Подрядчик)</span>' +
      '<input type="text" id="ct-customer" placeholder="ООО «Контрагент»" /></label>' +
      '<label class="field"><span>ИНН контрагента</span>' +
      '<input type="text" id="ct-customer-inn" placeholder="10 или 12 цифр" /></label>' +
      "</div>" +
      '<label class="field mt-8"><span>Предмет договора</span>' +
      '<input type="text" id="ct-subject" value="строительно-монтажных работ" /></label>' +
      '<div class="form-row mt-8">' +
      '<label class="field"><span>Объект</span>' +
      '<input type="text" id="ct-object" value="' + esc((project && project.name) || "") + '" /></label>' +
      '<label class="field"><span>Адрес объекта</span>' +
      '<input type="text" id="ct-address" value="' +
      esc([project && project.city, project && project.address].filter(Boolean).join(", ")) +
      '" /></label>' +
      '<label class="field"><span>Сумма договора, ₽ (из ведомости)</span>' +
      '<input type="number" step="0.01" id="ct-amount" value="0" /></label>' +
      '<label class="field"><span>НДС, %</span><select id="ct-vat">' +
      [0, 5, 7, 10, 22].map(function (rate) {
        return '<option value="' + rate + '"' + (rate === 22 ? " selected" : "") + ">" +
          rate + "%</option>";
      }).join("") + "</select></label>" +
      '<label class="field"><span>Шаблон</span><select id="ct-template">' +
      '<option value="simple">Упрощённый договор подряда</option>' +
      '<option value="full">Полный договор строительного подряда</option></select></label>' +
      "</div>" +
      '<div class="small" id="ct-error" style="color:#B91C1C;min-height:18px;"></div>' +
      '<h4 class="mt-16" style="margin-bottom:6px;">Ведомость объёмов и расценок ' +
      "(Приложение № 1)</h4>" +
      '<div class="table-wrap" style="max-height:34vh;overflow:auto;">' +
      '<table class="data"><thead><tr><th>Наименование этапа / работ</th><th>Ед.</th>' +
      '<th>Кол-во</th><th>Цена, ₽</th><th></th></tr></thead><tbody id="ct-items-body">' +
      contractItemRowHtml() + "</tbody></table></div>" +
      '<div class="flex-between mt-8"><button class="btn btn-outline btn-sm" ' +
      'id="ct-item-add" type="button">+ Добавить строку</button>' +
      '<span class="small">Итого по ведомости: <strong id="ct-items-total">0 ₽</strong></span></div>' +
      '<div class="mt-16 flex"><button class="btn btn-navy" id="ct-save" type="button">' +
      "Сохранить договор</button></div>");
    wireContractItems();
    var roleSelect = $("#ct-role");
    var partyLabel = $("#ct-party-label");
    if (roleSelect) {
      roleSelect.addEventListener("change", function () {
        if (partyLabel) {
          partyLabel.textContent = roleSelect.value === "contractor"
            ? "Контрагент (Заказчик)" : "Контрагент (Подрядчик)";
        }
      });
    }
    var pick = $("#ct-customer-pick");
    if (pick) {
      pick.addEventListener("change", function () {
        var index = num(pick.value);
        var picked = pick.value === "" ? null : list[index];
        if (!picked) return;
        // V194.5.6-E (ТЗ §4): выбрали подрядчика → мы автоматически Заказчик,
        // а выбранный человек становится Подрядчиком (раньше было наоборот).
        if (roleSelect) {
          roleSelect.value = "customer";
          if (partyLabel) partyLabel.textContent = "Контрагент (Подрядчик)";
        }
        var nameField = $("#ct-customer");
        if (nameField) nameField.value = picked.full_name || "";
        var innField = $("#ct-customer-inn");
        if (innField && picked.inn) innField.value = String(picked.inn).replace(/\D+/g, "");
        var objectField = $("#ct-object");
        if (objectField && !objectField.value && picked.city) {
          objectField.value = picked.city;
        }
      });
    }
    var addBtn = $("#ct-save");
    if (!addBtn) return;
    addBtn.addEventListener("click", async function () {
      var number = String($("#ct-number").value || "").trim();
      var customer = String($("#ct-customer").value || "").trim();
      var errorNode = $("#ct-error");
      if (!customer) {
        if (errorNode) errorNode.textContent = "Укажите контрагента";
        return;
      }
      // V194.5.6-E (ТЗ §4): роль и ведомость сохраняются вместе с договором,
      // чтобы .docx собирался с правильными сторонами и Приложением № 1.
      var role = roleSelect ? roleSelect.value : "customer";
      var items = contractItemsPayload();
      var counterpartyInn = String($("#ct-customer-inn").value || "").replace(/\D+/g, "");
      var ourName = String(state.orgName || "").trim();
      var ourInn = String((state.orgRow && state.orgRow.inn) || "").replace(/\D+/g, "");
      var payload = {
        organization_id: state.orgId,
        number: number || "б/н",
        contract_date: String($("#ct-date").value || "").trim() || null,
        role: role,
        items: items,
        customer_name: role === "customer" ? (ourName || customer) : customer,
        customer_inn: role === "customer" ? ourInn : counterpartyInn,
        contractor_name: role === "customer" ? customer : ourName,
        contractor_inn: role === "customer" ? counterpartyInn : ourInn,
        subject: String($("#ct-subject").value || "").trim(),
        object_name: String($("#ct-object").value || "").trim(),
        object_address: String($("#ct-address").value || "").trim(),
        amount: num($("#ct-amount").value) || contractItemsSum(),
        vat_rate: num($("#ct-vat").value),
        template: $("#ct-template").value,
        status: "draft",
        created_by: state.userId || null,
      };
      var ins = await sb.from("org_contracts").insert(payload).select("id").maybeSingle();
      if (ins.error) {
        if (errorNode) errorNode.textContent = "Не сохранено: " + ins.error.message;
        return;
      }
      closeModal();
      toast("Договор добавлен в реестр");
      renderRoute();
    });
  }

  async function deleteContract(contractId) {
    var id = num(contractId);
    if (!id) return;
    if (!window.confirm("Удалить договор из реестра? Сгенерированный файл останется в облаке.")) return;
    var res = await sb.from("org_contracts").delete()
      .eq("id", id).eq("organization_id", state.orgId);
    if (res.error) { toast("Не удалено: " + res.error.message, 7000); return; }
    toast("Договор удалён из реестра");
    renderRoute();
  }

  /// Скачивание договора: эндпоинт воркера `/api/documents/contract` (шаблоны .docx).
  async function downloadContract(contractId) {
    var id = num(contractId);
    if (!id) return;
    var row = null;
    try {
      var res = await sb.from("org_contracts").select("*").eq("id", id)
        .eq("organization_id", state.orgId).maybeSingle();
      row = res.data || null;
    } catch (e) { /* ниже — понятная ошибка */ }
    if (!row) { toast("Договор не найден"); return; }
    // V194.8.4 (ТЗ §5.3): если файл уже сохранён в Storage — отдаём его как есть
    // (исправленная ИИ редакция не пересобирается из шаблона).
    var storedPath = String(row.storage_path || "").trim();
    if (storedPath) {
      try {
        var signedFile = await sb.storage.from("contract_documents")
          .createSignedUrl(storedPath, 3600);
        if (!signedFile.error && signedFile.data) {
          var fileUrl = String(signedFile.data.signedUrl || "");
          var fileResp = await fetch(fileUrl);
          if (fileResp.ok) {
            var fileBlob = await fileResp.blob();
            var fileLink = document.createElement("a");
            fileLink.href = URL.createObjectURL(fileBlob);
            fileLink.download = "Договор_№" + String(row.number || "б-н")
              .replace(/[\\/:*?"<>|]+/g, " ") + ".docx";
            document.body.appendChild(fileLink);
            fileLink.click();
            setTimeout(function () { URL.revokeObjectURL(fileLink.href); fileLink.remove(); }, 1000);
            toast("Договор скачан из облака");
            return;
          }
        }
      } catch (e) {
        console.warn("[contracts] сохранённый файл недоступен:", (e && e.message) || e);
      }
    }
    var orgRow = state.orgRow || null;
    if (!orgRow) {
      var orgRes = await sb.from("organizations").select("*")
        .eq("id", state.orgId).maybeSingle();
      state.orgRow = orgRes.data || null;
      orgRow = state.orgRow;
    }
    var session = (await sb.auth.getSession()).data.session;
    var base = String(CFG.engineHealthUrl || "").replace(/\/health.*$/, "");
    if (!base || !session) { toast("Воркер или сессия недоступны"); return; }
    var payload = {
      template: row.template || "simple",
      role: row.role || "customer",
      contract: {
        number: row.number, date: row.contract_date, subject: row.subject,
        amount: row.amount, vat_rate: row.vat_rate,
        role: row.role || "customer",
        items: row.items || [],
        customer_name: row.customer_name, customer_inn: row.customer_inn,
        contractor_name: row.contractor_name, contractor_inn: row.contractor_inn,
        object_name: row.object_name, object_address: row.object_address,
      },
      organization: orgRow || {},
      contractor: {
        name: row.contractor_name || "",
        full_name: row.contractor_name || "",
        inn: row.contractor_inn || "",
      },
    };
    toast("Формируем договор…");
    try {
      var resp = await fetch(base + "/api/documents/contract", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + session.access_token,
          apikey: CFG.supabaseAnonKey,
        },
        body: JSON.stringify(payload),
      });
      var data = await resp.json();
      if (!resp.ok || !data || data.ok !== true || !data.docx_base64) {
        throw new Error((data && (data.detail || data.error)) || ("HTTP " + resp.status));
      }
      var binary = atob(data.docx_base64);
      var bytes = new Uint8Array(binary.length);
      for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      var blob = new Blob([bytes], {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      });
      var link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = data.file_name || "dogovor.docx";
      document.body.appendChild(link);
      link.click();
      setTimeout(function () { URL.revokeObjectURL(link.href); link.remove(); }, 1000);
      if (data.storage_path) {
        await sb.from("org_contracts").update({ storage_path: data.storage_path })
          .eq("id", id).eq("organization_id", state.orgId);
      }
      toast("Договор скачан");
    } catch (e) {
      toast("Договор не сформирован: " + ((e && e.message) || e), 8000);
    }
  }

  async function renderContractors(root) {
    if (!(await requireAuth(root))) return;
    // V195.5 (ТЗ §2.1): раздел открывается на вкладке «Договоры» по умолчанию.
    if (state.contractsTab !== "contractors") {
      await renderContracts(root);
      return;
    }

    root.innerHTML = '<div class="muted">Загрузка контрагентов…</div>';
    // V194.5.5-B (ТЗ §2): только приватная база контрагентов своей организации.
    var res = await sb.from("org_contractors").select("*")
      .eq("org_id", state.orgId)
      .order("created_at", { ascending: false }).limit(500);
    if (res.error) {
      root.innerHTML = '<div class="warn-box">Не удалось прочитать базу контрагентов: ' +
        esc(res.error.message) + "</div>";
      return;
    }
    var rows = res.data || [];
    state.orgContractors = rows;
    var filters = state.contractorFilters ||
      (state.contractorFilters = { q: "", city: "", inn: "" });
    var cities = {};
    rows.forEach(function (row) { if (row.city) cities[row.city] = true; });
    var counts = await contractCountsByCounterparty();

    root.innerHTML =
      '<div class="contracts-head"><div class="contracts-head-title">' +
      '<h2 class="section-title" style="margin:0;">Договоры и Контрагенты</h2>' +
      '<p class="section-sub" style="margin:4px 0 0;">Контрагенты организации: ИНН, ' +
      "специализация, город, контакты, оценка и число договоров.</p></div>" +
      contractsTabsHtml("contractors") +
      '<button class="btn btn-glass contracts-head-add" id="contractor-add" type="button">' +
      "+ Добавить контрагента</button></div>" +
      '<div class="contractor-search-row mt-16">' +
      '<input type="search" id="contractor-q" class="contractor-search" value="' +
      esc(filters.q) + '" placeholder="Поиск по ИНН, названию компании, ФИО или виду работ..." />' +
      '<button class="btn btn-glass" id="contractor-inn-find" type="button">Найти по ИНН</button>' +
      "</div>" +
      '<div class="contractor-filters mt-8">' +
      '<label class="field"><span>Город</span><select id="contractor-city">' +
      '<option value="">Все города</option>' +
      Object.keys(cities).sort().map(function (city) {
        return '<option value="' + esc(city) + '"' + (filters.city === city ? " selected" : "") + ">" +
          esc(city) + "</option>";
      }).join("") + "</select></label>" +
      "</div>" +
      '<div class="card mt-16"><div class="table-wrap" style="max-height:56vh;overflow:auto;">' +
      '<table class="data"><thead><tr><th>Контрагент / ИНН</th><th>Специализация</th>' +
      '<th>Город</th><th>Контакты</th><th>Оценка</th><th class="num">Договоры</th>' +
      '<th></th></tr></thead><tbody id="contractor-rows">' +
      contractorRowsHtml(rows, filters, counts) + "</tbody></table></div></div>";

    var refreshRows = function () {
      $("#contractor-rows").innerHTML = contractorRowsHtml(
        state.orgContractors, filters, counts);
      bindContractorRows(root);
    };
    $("#contractor-add").addEventListener("click", function () { openContractorModal(null); });
    $("#contractor-q").addEventListener("input", function () {
      filters.q = $("#contractor-q").value.trim().toLowerCase();
      refreshRows();
    });
    $("#contractor-city").addEventListener("change", function () {
      filters.city = $("#contractor-city").value;
      refreshRows();
    });
    $("#contractor-inn-find").addEventListener("click", function () {
      findContractorByInn(rows, filters, refreshRows);
    });
    bindContractorRows(root);
    bindContractsTabs();
  }

  /// Счётчик договоров по каждому контрагенту (ИНН или нормализованное имя).
  async function contractCountsByCounterparty() {
    var counts = {};
    try {
      var res = await sb.from("org_contracts")
        .select("contractor_name,customer_name,contractor_inn,customer_inn,counterparty_inn")
        .eq("organization_id", state.orgId).limit(2000);
      var rows = (res && res.data) || [];
      rows.forEach(function (row) {
        [row.contractor_name, row.customer_name].forEach(function (name) {
          var key = contractorNameKey(name);
          if (key) counts[key] = (counts[key] || 0) + 1;
        });
        [row.contractor_inn, row.customer_inn, row.counterparty_inn].forEach(function (inn) {
          var clean = String(inn || "").replace(/\D+/g, "");
          if (clean) counts["inn:" + clean] = (counts["inn:" + clean] || 0) + 1;
        });
      });
    } catch (e) {
      console.warn("[contractors] counts:", (e && e.message) || e);
    }
    return counts;
  }

  function contractorNameKey(name) {
    return String(name || "").toLowerCase().replace(/[«»"']/g, "")
      .replace(/\s+/g, " ").trim();
  }

  function contractorContractsCount(row, counts) {
    var table = counts || {};
    var inn = String((row && row.inn) || "").replace(/\D+/g, "");
    if (inn && table["inn:" + inn]) return table["inn:" + inn];
    var key = contractorNameKey((row && (row.org_name || row.full_name)) || "");
    return table[key] || 0;
  }

  /// «Найти по ИНН»: единая строка поиска (ТЗ §5.2) — отдельного поля ИНН нет.
  /// Если в поиске 10/12 цифр — это ИНН; для нового ИНН предлагается добавить
  /// контрагента с автозаполнением из ЕГРЮЛ (registration-gateway · lookup_inn).
  async function findContractorByInn(rows, filters, refresh) {
    var queryField = $("#contractor-q");
    var typed = String((queryField && queryField.value) || "");
    var inn = typed.replace(/\D+/g, "");
    if (inn.length !== 10 && inn.length !== 12) {
      toast("Введите ИНН (10 цифр — ЮЛ, 12 — ИП) в строку поиска");
      return;
    }
    filters.inn = inn;
    if (queryField) queryField.value = inn;
    filters.q = "";
    var known = (rows || []).filter(function (row) {
      return String(row.inn || "").replace(/\D+/g, "") === inn;
    });
    if (known.length) {
      var queryField = $("#contractor-q");
      if (queryField) {
        queryField.value = known[0].full_name || "";
        filters.q = String(known[0].full_name || "").toLowerCase();
      }
      refresh();
      toast("Контрагент с ИНН " + inn + " уже в базе");
      return;
    }
    refresh();
    var data = await invokeRegistration({ action: "lookup_inn", inn: inn });
    if (!data || data.ok !== true) {
      toast((data && (data.message || data.error)) || "ИНН не проверен", 8000);
      openContractorModal({ inn: inn }, { lookup: data || {} });
      return;
    }
    if (data.already_registered) {
      toast("ИНН занят организацией на платформе — заполните карточку вручную", 8000);
    } else {
      toast("Контрагент с ИНН " + inn + " не найден — проверьте данные и сохраните", 7000);
    }
    openContractorModal({ inn: inn }, { lookup: data });
  }

  /// V195.6 (ТЗ §3.1): карточка контрагента с ИНН и автозаполнением из ЕГРЮЛ.
  function openContractorModal(row, options) {
    row = row || {};
    var isEdit = !!row.id;
    var lookup = (options && options.lookup) || null;
    var specs = CONTRACTOR_SPECIALIZATIONS.map(function (item) {
      return "<option" + (isEdit && row.specialization === item ? " selected" : "") + ">" +
        esc(item) + "</option>";
    }).join("");

    // V195.6.2 (ТЗ §3): оценка по умолчанию — 0 («Без оценки»), не 5 звёзд.
    var ratingValue = isEdit
      ? Math.max(0, Math.min(5, Math.round(num(row.rating))))
      : 0;
    openModal(isEdit ? "Контрагент" : "Новый контрагент",
      '<div class="contractor-form">' +
      '<label class="field cf-3"><span>Организация (ООО / ИП)</span>' +
      '<input type="text" id="c-org" value="' + esc(isEdit ? row.org_name || "" : "") +
      '" placeholder="ООО «Ромашка» или ИП Иванов И.И." /></label>' +
      '<label class="field cf-3"><span>ФИО / контактное лицо</span><input type="text" id="c-name" value="' +
      esc(isEdit ? row.full_name : "") + '" /></label>' +
      '<label class="field cf-4"><span>ИНН (автозаполнение из ЕГРЮЛ)</span>' +
      '<span class="inn-row"><input type="text" id="c-inn" inputmode="numeric" maxlength="12" value="' +
      esc(isEdit ? row.inn || "" : "") + '" placeholder="10 или 12 цифр" />' +
      '<button class="btn btn-glass btn-sm" id="c-inn-fill" type="button">Заполнить по ИНН</button>' +
      "</span></label>" +
      '<label class="field cf-1"><span>КПП</span><input type="text" id="c-kpp" inputmode="numeric" ' +
      'maxlength="9" value="' + esc(isEdit ? row.kpp || "" : "") + '" /></label>' +
      '<label class="field cf-1"><span>ОГРН</span><input type="text" id="c-ogrn" inputmode="numeric" ' +
      'maxlength="15" value="' + esc(isEdit ? row.ogrn || "" : "") + '" /></label>' +
      '<label class="field cf-all"><span>Юридический адрес</span>' +
      '<textarea id="c-address" rows="2" placeholder="Индекс, регион, город, улица, дом">' +
      esc(isEdit ? row.legal_address || "" : "") + "</textarea></label>" +
      '<label class="field cf-3"><span>Специализация</span><select id="c-spec">' + specs + "</select></label>" +
      '<label class="field cf-3"><span>Телефон</span><input type="tel" id="c-phone" value="' +
      esc(isEdit ? row.phone : "") + '" placeholder="+7 900 000-00-00" /></label>' +
      '<label class="field cf-2"><span>Город</span><input type="text" id="c-city" value="' +
      esc(isEdit ? row.city || "" : "") + '" /></label>' +
      '<label class="field cf-2"><span>Размер бригады</span><input type="number" min="1" id="c-brigade" value="' +
      (isEdit ? num(row.brigade_size) || 1 : 1) + '" /></label>' +
      '<div class="field cf-2"><span>Оценка</span><div id="c-rating-picker">' +
      contractorStarsHtml(ratingValue, { picker: true }) +
      '</div><input type="hidden" id="c-rating" value="' + ratingValue + '" /></div>' +
      '<label class="field cf-all"><span>Комментарий</span>' +
      '<textarea id="c-notes" rows="2">' + esc(isEdit ? row.notes || "" : "") + "</textarea></label>" +
      "</div>" +
      '<div class="small" id="c-inn-status" style="min-height:18px;"></div>' +
      '<div class="flex mt-16" style="gap:10px;align-items:center;flex-wrap:wrap;">' +
      '<button class="btn btn-navy" id="c-save" type="button">Сохранить</button>' +
      '<div class="contractor-save-error hidden" id="c-error" role="alert"></div></div>',
      "contractor");
    // V195.6.2 (ТЗ §3): интерактивные звёзды в форме редактирования.
    var ratingPicker = $("#c-rating-picker");
    if (ratingPicker) {
      $all("[data-contractor-rating]", ratingPicker).forEach(function (btn) {
        btn.addEventListener("click", function () {
          setContractorStarsValue(ratingPicker,
            btn.getAttribute("data-contractor-rating"));
        });
      });
    }
    if (lookup && lookup.ok === true) revealContractorInnFields(lookup);
    var showError = function (message) {
      var node = $("#c-error");
      if (!node) { toast(message, 8000); return; }
      node.textContent = message;
      node.classList.remove("hidden");
    };
    var hideError = function () {
      var node = $("#c-error");
      if (node) { node.textContent = ""; node.classList.add("hidden"); }
    };
    $("#c-inn-fill").addEventListener("click", async function () {
      var inn = String($("#c-inn").value || "").replace(/\D+/g, "");
      var statusNode = $("#c-inn-status");
      if (!inn) { toast("Введите ИНН — 10 или 12 цифр"); return; }
      if (statusNode) statusNode.innerHTML = '<span class="pill pill-info">Проверяем ИНН…</span>';
      var data = await invokeRegistration({ action: "lookup_inn", inn: inn });
      if (!data || data.ok !== true) {
        if (statusNode) {
          statusNode.innerHTML = '<span class="pill pill-bad">' +
            esc((data && (data.message || data.error)) || "ИНН не проверен") + "</span>";
        }
        return;
      }
      revealContractorInnFields(data);
      if (statusNode) {
        statusNode.innerHTML = '<span class="pill pill-ok">' +
          esc([data.name, data.kpp ? "КПП " + data.kpp : "",
            data.ogrn ? "ОГРН " + data.ogrn : ""].filter(Boolean).join(" · ") ||
            "Организация найдена") + "</span>";
      }
    });
    $("#c-save").addEventListener("click", async function () {
      hideError();
      var digits = function (selector) {
        return String($(selector).value || "").replace(/\D+/g, "");
      };
      var text = function (selector) {
        return String($(selector).value || "").trim();
      };
      // V195.6.1 (ТЗ §6.1): пустые реквизиты уходят как null (ИП без КПП),
      // а если схема БД требует NOT NULL — повтор отправки с пустой строкой.
      var payload = {
        org_id: state.orgId,
        full_name: text("#c-name"),
        phone: text("#c-phone"),
        specialization: $("#c-spec").value,
        city: text("#c-city") || null,
        brigade_size: Math.max(1, Math.round(num($("#c-brigade").value) || 1)),
        rating: Math.max(0, Math.min(5, Math.round(num($("#c-rating").value)))),
        notes: text("#c-notes") || null,
        inn: digits("#c-inn") || null,
        org_name: text("#c-org") || null,
        kpp: digits("#c-kpp") || null,
        ogrn: digits("#c-ogrn") || null,
        legal_address: text("#c-address") || null,
        created_by: state.userId || null,
      };
      if (!payload.full_name || !payload.phone) {
        showError("Укажите ФИО / контактное лицо и телефон — без них карточка не сохраняется.");
        return;
      }
      var saveButton = $("#c-save");
      if (saveButton) { saveButton.disabled = true; saveButton.textContent = "Сохраняем…"; }
      var attempt = async function (data) {
        return isEdit
          ? await sb.from("org_contractors").update(data).eq("id", row.id)
          : await sb.from("org_contractors").insert(data);
      };
      var res = await attempt(payload);
      if (res.error && /null value|not-null|not null/i.test(String(res.error.message || ""))) {
        var blank = Object.assign({}, payload);
        Object.keys(blank).forEach(function (key) {
          if (blank[key] === null) blank[key] = "";
        });
        res = await attempt(blank);
      }
      if (saveButton) { saveButton.disabled = false; saveButton.textContent = "Сохранить"; }
      if (res.error) {
        // Точный текст ошибки БД — в красной плашке рядом с кнопкой (ТЗ §6.1).
        showError("Не сохранено: " + (res.error.message || res.error));
        return;
      }
      closeModal();
      toast(isEdit ? "Контрагент обновлён" : "Контрагент добавлен");
      renderRoute();
    });
  }

  /// Подстановка реквизитов ЕГРЮЛ в поля карточки контрагента.
  function revealContractorInnFields(data) {
    if (!data || typeof data !== "object") return;
    var set = function (selector, value, overwrite) {
      var node = $(selector);
      if (!node || !value) return;
      if (!overwrite && String(node.value || "").trim()) return;
      node.value = value;
    };
    set("#c-org", String(data.name || "").trim(), true);
    set("#c-address", String(data.address || "").trim(), true);
    set("#c-kpp", String(data.kpp || "").replace(/\D+/g, ""), true);
    set("#c-ogrn", String(data.ogrn || "").replace(/\D+/g, ""), true);
    set("#c-city", String(data.city || "").trim(), false);
    var fio = String(data.director_name || "").trim();
    if (fio) set("#c-name", fio, false);
  }


  // ───────────────────────── Биржа подрядов ─────────────────────────
// ═════════ V192.9: Биржа подрядов в стиле Авито (медиа, галерея, MAX) ═════════
  function marketplaceTypeTitleShort(type) {
    return type === "brigade_available" ? "Бригада" : "Ищу подрядчика";
  }

  /// V194.5.3 (ТЗ §3.2): срок объявления — 30 дней с публикации/продления.
  function marketplaceExpiresAt(post) {
    var raw = String((post && (post.extended_until || post.expires_at)) || "").trim();
    if (raw) {
      var parsed = new Date(raw);
      if (!isNaN(parsed.getTime())) return parsed;
    }
    var created = new Date(String((post && post.created_at) || ""));
    if (isNaN(created.getTime())) return null;
    return new Date(created.getTime() + 30 * 24 * 60 * 60 * 1000);
  }

  function marketplaceIsExpired(post) {
    var until = marketplaceExpiresAt(post);
    return !!until && until.getTime() < Date.now();
  }

  async function archiveMarketplacePost(postId) {
    var upd = await sb.from("marketplace_posts").update({ status: "archived" }).eq("id", postId);
    if (upd.error) { toast("Не удалось снять с публикации: " + upd.error.message, 7000); return; }
    closeModal();
    toast("Объявление снято с публикации");
    renderRoute();
  }

  async function deleteMarketplacePost(postId) {
    var del = await sb.from("marketplace_posts").delete().eq("id", postId);
    if (del.error) { toast("Не удалось удалить: " + del.error.message, 7000); return; }
    closeModal();
    toast("Объявление удалено");
    renderRoute();
  }

  function bindPostActions(root, posts) {
    var byId = {};
    (posts || state.marketplacePosts || []).forEach(function (post) { byId[String(post.id)] = post; });
    $all("[data-post-open]", root).forEach(function (card) {
      card.addEventListener("click", function (event) {
        if (event.target && event.target.closest && event.target.closest("button, a")) return;
        openPostDetail(byId[card.getAttribute("data-post-open")]);
      });
    });
    $all("[data-post-archive]", root).forEach(function (btn) {
      btn.addEventListener("click", function (event) {
        event.stopPropagation();
        archiveMarketplacePost(btn.getAttribute("data-post-archive"));
      });
    });
    $all("[data-post-delete]", root).forEach(function (btn) {
      btn.addEventListener("click", function (event) {
        event.stopPropagation();
        deleteMarketplacePost(btn.getAttribute("data-post-delete"));
      });
    });
    bindMaxButtons(root);
  }


  /// V193.2: сжатие фото до 1600 px / JPEG 82 % перед загрузкой в Бакет.
  /// 6–8 МБ превращаются в 200–350 КБ и открываются мгновенно.
  function compressMarketplaceImage(file) {
    return new Promise(function (resolve) {
      if (!file || !/^image\//i.test(file.type || "") ||
          /gif|svg/i.test(file.type || "")) {
        resolve(file);
        return;
      }
      var objectUrl = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var maxSide = 1600;
          var width = img.naturalWidth || img.width;
          var height = img.naturalHeight || img.height;
          if (width > maxSide || height > maxSide) {
            if (width >= height) {
              height = Math.round(height * maxSide / width);
              width = maxSide;
            } else {
              width = Math.round(width * maxSide / height);
              height = maxSide;
            }
          }
          var canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          canvas.getContext("2d").drawImage(img, 0, 0, width, height);
          canvas.toBlob(function (blob) {
            URL.revokeObjectURL(objectUrl);
            if (!blob) { resolve(file); return; }
            var name = String(file.name || "photo").replace(/\.[^.]+$/, "") + ".jpg";
            resolve(new File([blob], name, { type: "image/jpeg" }));
          }, "image/jpeg", 0.82);
        } catch (e) {
          URL.revokeObjectURL(objectUrl);
          resolve(file);
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(objectUrl);
        resolve(file);
      };
      img.src = objectUrl;
    });
  }

  async function uploadMarketplaceMedia(files, counterNode) {
    var list = Array.prototype.slice.call(files || []).slice(0, 5);
    var urls = [];
    for (var i = 0; i < list.length; i++) {
      var original = list[i];
      if (counterNode) counterNode.textContent = "Загрузка " + (i + 1) + " из " + list.length + "…";
      var file = await compressMarketplaceImage(original);
      var path = (state.userId || "anon") + "/" + (i + 1) + "_" +
        makeSafeStorageFileName(file.name || ("media_" + (i + 1)));
      var up = await sb.storage.from("marketplace_media")
        .upload(path, file, { upsert: true, contentType: file.type || undefined });
      if (up.error) {
        toast("«" + (original.name || file.name) + "» не загружено: " + up.error.message, 7000);
        continue;
      }
      var pub = sb.storage.from("marketplace_media").getPublicUrl(path);
      var url = (pub && pub.data && pub.data.publicUrl) || "";
      if (url) urls.push(url);
    }
    if (counterNode) counterNode.textContent = urls.length ? "Готово: " + urls.length + " вложений" : "";
    return urls;
  }

  function openMarketplaceModal() {
    var specs = CONTRACTOR_SPECIALIZATIONS.map(function (item) {
      return "<option>" + esc(item) + "</option>";
    }).join("");
    openModal("Объявление на Бирже подрядов",
      '<div class="form-row">' +
      '<label class="field"><span>Тип</span><select id="mp-post-type">' +
      '<option value="need_contractor">Ищу подрядчика на объём</option>' +
      '<option value="brigade_available">Бригада ищет объём</option></select></label>' +
      '<label class="field"><span>Специализация</span><select id="mp-post-spec">' + specs + "</select></label>" +
      '<label class="field"><span>Город</span><input type="text" id="mp-post-city" placeholder="Москва" /></label>' +
      '<label class="field"><span>Срок публикации</span>' +
      '<input type="text" id="mp-post-expires" value="30 дней (стандарт Биржи)" disabled /></label>' +
      "</div>" +
      '<label class="field mt-8"><span>Заголовок</span><input type="text" id="mp-post-title" placeholder="Монолит 1 200 м³, ЖК «Северный»" /></label>' +
      '<label class="field mt-8"><span>Объём и условия</span><input type="text" id="mp-post-volume" placeholder="1 200 м³, сроки 2 месяца, оплата по этапам" /></label>' +
      '<div class="form-row mt-8">' +
      '<label class="field"><span>Бюджет / ставка (текстом)</span><input type="text" id="mp-post-budget" placeholder="от 4 500 ₽/м³" /></label>' +
      '<label class="field"><span>Готовность с</span><input type="date" id="mp-post-from" /></label>' +
      "</div>" +
      '<div class="form-row mt-8">' +
      '<label class="field"><span>Контактное лицо</span><input type="text" id="mp-post-name" value="' +
      esc((state.profile && state.profile.full_name) || "") + '" /></label>' +
      '<label class="field"><span>Телефон</span><input type="tel" id="mp-post-phone" placeholder="+7 900 000-00-00" /></label>' +
      "</div>" +
      '<label class="field mt-8"><span>Портфолио: до 5 фото или видео (JPG/PNG/WEBP/MP4)</span>' +
      '<input type="file" id="mp-media" multiple accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" /></label>' +
      '<div class="small muted mt-8" id="mp-media-status"></div>' +
      '<p class="small muted mt-8">Публикация — на 30 дней. Лимит активных объявлений: demo/бригадир — 1, ' +
      "Базовый — 3, Про/Безлимит — 15. Для бригадира нужно согласие 10.1 152-ФЗ.</p>" +
      '<div class="flex mt-16"><button class="btn btn-navy" id="mp-publish" type="button">Опубликовать</button></div>');
    $("#mp-publish").addEventListener("click", publishMarketplacePost);
  }

  async function publishMarketplacePost() {
    var payload = {
      author_user_id: state.userId,
      author_org_id: state.orgId || null,
      post_type: $("#mp-post-type").value,
      title: String($("#mp-post-title").value || "").trim(),
      specialization: $("#mp-post-spec").value,
      city: String($("#mp-post-city").value || "").trim(),
      volume_desc: String($("#mp-post-volume").value || "").trim() || null,
      budget_text: String($("#mp-post-budget").value || "").trim() || null,
      available_from: $("#mp-post-from").value || null,
      contact_name: String($("#mp-post-name").value || "").trim(),
      contact_phone: String($("#mp-post-phone").value || "").trim(),
      status: "active",
      // V192.9: стандартный срок Биржи — 30 дней.
      expires_at: new Date(Date.now() + 30 * 86400 * 1000).toISOString(),
      media_urls: [],
    };
    if (!payload.title || !payload.city || !payload.contact_name || !payload.contact_phone) {
      toast("Заполните заголовок, город, контакт и телефон");
      return;
    }
    var btn = $("#mp-publish");
    if (btn) { btn.disabled = true; btn.textContent = "Публикуем…"; }
    var mediaInput = $("#mp-media");
    var statusNode = $("#mp-media-status");
    if (mediaInput && mediaInput.files && mediaInput.files.length) {
      payload.media_urls = await uploadMarketplaceMedia(mediaInput.files, statusNode);
    }
    var res = await sb.from("marketplace_posts").insert(payload);
    if (btn) { btn.disabled = false; btn.textContent = "Опубликовать"; }
    if (res.error) {
      toast(String(res.error.message).indexOf("row-level security") >= 0
        ? "Публикация недоступна: исчерпан тарифный лимит активных объявлений или нет согласия 10.1 152-ФЗ"
        : "Не опубликовано: " + res.error.message, 9000);
      return;
    }
    closeModal();
    toast("Объявление опубликовано на 30 дней");
    // V194.5.5-B: Биржа — самостоятельный раздел (#/marketplace), без contractorsTab.
    if (currentPath() !== "/marketplace") location.hash = "#/marketplace";
    else renderRoute();
  }

  /// V193.1: полноценное редактирование объявления автором (портал).
  /// Форма поднимает текущие данные и media_urls, позволяет удалять вложения и
  /// дозагружать новые (суммарно до 5), сохраняя их в marketplace_posts.
  function openMarketplaceEditModal(post) {
    if (!post) return;
    var media = Array.isArray(post.media_urls) ? post.media_urls.slice(0, 5) : [];
    var specs = CONTRACTOR_SPECIALIZATIONS.map(function (item) {
      return "<option" + (item === post.specialization ? " selected" : "") + ">" +
        esc(item) + "</option>";
    }).join("");
    openModal("Редактировать объявление",
      '<div class="form-row">' +
      '<label class="field"><span>Тип</span><select id="mp-edit-type">' +
      '<option value="need_contractor"' +
      (post.post_type === "need_contractor" ? " selected" : "") +
      ">Ищу подрядчика на объём</option>" +
      '<option value="brigade_available"' +
      (post.post_type === "brigade_available" ? " selected" : "") +
      ">Бригада ищет объём</option></select></label>" +
      '<label class="field"><span>Специализация</span><select id="mp-edit-spec">' +
      specs + "</select></label>" +
      '<label class="field"><span>Город</span><input type="text" id="mp-edit-city" value="' +
      esc(post.city || "") + '" /></label></div>' +
      '<label class="field mt-8"><span>Заголовок</span><input type="text" id="mp-edit-title" value="' +
      esc(post.title || "") + '" /></label>' +
      '<label class="field mt-8"><span>Объём и условия</span><input type="text" id="mp-edit-volume" value="' +
      esc(post.volume_desc || "") + '" /></label>' +
      '<div class="form-row mt-8">' +
      '<label class="field"><span>Бюджет / ставка</span><input type="text" id="mp-edit-budget" value="' +
      esc(post.budget_text || "") + '" /></label>' +
      '<label class="field"><span>Готовность с</span><input type="date" id="mp-edit-from" value="' +
      esc(String(post.available_from || "").slice(0, 10)) + '" /></label></div>' +
      '<div class="form-row mt-8">' +
      '<label class="field"><span>Контактное лицо</span><input type="text" id="mp-edit-name" value="' +
      esc(post.contact_name || "") + '" /></label>' +
      '<label class="field"><span>Телефон</span><input type="tel" id="mp-edit-phone" value="' +
      esc(post.contact_phone || "") + '" /></label></div>' +
      '<div class="small muted mt-8">Вложения: <span id="mp-edit-count">0</span> из 5</div>' +
      '<div class="flex mt-8" id="mp-edit-media"></div>' +
      '<label class="field mt-8"><span>Добавить фото/видео (до 5 суммарно)</span>' +
      '<input type="file" id="mp-edit-files" multiple accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm" /></label>' +
      '<div class="small muted mt-8" id="mp-edit-status"></div>' +
      '<div class="flex mt-16"><button class="btn btn-navy" id="mp-edit-save" type="button">Сохранить</button></div>');

    var editorState = { urls: media, removed: [], files: [] };
    function renderChips() {
      var box = $("#mp-edit-media");
      if (!box) return;
      box.innerHTML = editorState.urls.length ? editorState.urls.map(function (url) {
        return '<span class="pill pill-info" style="display:inline-flex;gap:6px;align-items:center;">' +
          (isVideoUrl(url) ? "🎬 Видео" : "🖼 Фото") +
          '<button type="button" data-media-del="' + esc(url) + '" title="Удалить вложение" ' +
          'style="border:none;background:transparent;color:#B91C1C;cursor:pointer;font-weight:800;">×</button></span>';
      }).join("") : '<span class="small muted">Вложений нет</span>';
      var count = $("#mp-edit-count");
      if (count) count.textContent = String(editorState.urls.length + editorState.files.length);
      $all("[data-media-del]", box).forEach(function (btn) {
        btn.addEventListener("click", function () {
          var url = btn.getAttribute("data-media-del");
          editorState.removed.push(url);
          editorState.urls = editorState.urls.filter(function (item) { return item !== url; });
          renderChips();
        });
      });
    }
    renderChips();
    var filesInput = $("#mp-edit-files");
    if (filesInput) filesInput.addEventListener("change", function () {
      editorState.files = Array.prototype.slice.call(filesInput.files || []);
      renderChips();
    });
    var saveBtn = $("#mp-edit-save");
    if (saveBtn) saveBtn.addEventListener("click", function () {
      saveMarketplaceEdit(post, editorState);
    });
  }


  /// Сохранение правок объявления + догрузка новых вложений (до 5 суммарно).
  async function saveMarketplaceEdit(post, editorState) {
    var statusNode = $("#mp-edit-status");
    var room = Math.max(0, 5 - editorState.urls.length);
    var picked = (editorState.files || []).slice(0, room);
    var uploaded = picked.length
      ? await uploadMarketplaceMedia(picked, statusNode)
      : [];
    var payload = {
      post_type: $("#mp-edit-type").value,
      title: String($("#mp-edit-title").value || "").trim(),
      specialization: $("#mp-edit-spec").value,
      city: String($("#mp-edit-city").value || "").trim(),
      volume_desc: String($("#mp-edit-volume").value || "").trim() || null,
      budget_text: String($("#mp-edit-budget").value || "").trim() || null,
      available_from: $("#mp-edit-from").value || null,
      contact_name: String($("#mp-edit-name").value || "").trim(),
      contact_phone: String($("#mp-edit-phone").value || "").trim(),
      media_urls: editorState.urls.concat(uploaded).slice(0, 5),
    };
    if (!payload.title || !payload.city || !payload.contact_name || !payload.contact_phone) {
      toast("Заполните заголовок, город, контакт и телефон");
      return;
    }
    var saveBtn = $("#mp-edit-save");
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = "Сохраняем…"; }
    var res = await sb.from("marketplace_posts").update(payload).eq("id", post.id);
    if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = "Сохранить"; }
    if (res.error) {
      toast("Не сохранено: " + res.error.message, 8000);
      return;
    }
    // Удалённые автором файлы чистим в бакете (best effort).
    if (editorState.removed && editorState.removed.length) {
      var paths = editorState.removed.map(function (url) {
        var marker = "/marketplace_media/";
        var at = String(url).indexOf(marker);
        return at >= 0 ? decodeURIComponent(String(url).slice(at + marker.length)) : "";
      }).filter(function (path) { return !!path; });
      if (paths.length) {
        try { await sb.storage.from("marketplace_media").remove(paths); } catch (e) { /* best effort */ }
      }
    }
    closeModal();
    toast("Объявление обновлено");
    renderRoute();
  }

  function marketplaceTypeTitle(type) {
    return type === "brigade_available" ? "Бригада ищет объём" : "Ищу подрядчика на объём";
  }



  // ═════════ V192.8 (Спринт 3): Прайсы партнёров (Книга цен) ═════════
  function ratesTabs(active) {
    function btn(code, title) {
      return '<button class="btn ' + (active === code ? "btn-navy" : "btn-outline") +
        ' btn-sm" data-rates-tab="' + code + '" type="button">' + title + "</button>";
    }
    return '<div class="flex mt-8">' +
      btn("base", "Расценки компании") +
      // V193.10: «Прайсы партнёров» — только владелец платформы (суперадминка).
      (state.isSuper ? btn("partner", "Прайсы партнёров (Книга цен)") : "") +
      "</div>";
  }

  function bindRatesTabs(root) {
    $all("[data-rates-tab]", root).forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.ratesTab = btn.getAttribute("data-rates-tab");
        renderRoute();
      });
    });
  }

  async function renderPartnerPrices(root) {
    root.innerHTML = '<div class="muted">Загрузка Книги цен партнёров…</div>';
    if (!(await requireAuth(root))) return;
    var res = await sb.from("supplier_price_items").select("*")
      .order("updated_at", { ascending: false }).limit(500);
    var rows = res.data || [];
    var partnerOrg = false;
    if (state.orgId) {
      var orgRes = await sb.from("organizations").select("is_price_partner")
        .eq("id", state.orgId).maybeSingle();
      partnerOrg = !!(orgRes.data && orgRes.data.is_price_partner);
    }
    var canEdit = state.isSuper || partnerOrg;
    state.partnerItems = rows;

    root.innerHTML = ratesTabs("partner") +
      '<div class="flex-between mt-16"><div><h2 class="section-title" style="margin:0;">Прайсы партнёров · Книга цен</h2>' +
      '<p class="section-sub" style="margin:4px 0 0;">Цены производителей и баз стройматериалов с городом отгрузки и прямой ' +
      "ссылкой на товар. Движок цен проверяет Книгу ДО веб-поиска и учитывает транспортное плечо.</p></div>" +
      (canEdit ? '<button class="btn btn-navy" id="pp-add" type="button">Добавить позицию</button>' : "") +
      "</div>" +
      (canEdit
        ? '<div class="card mt-16"><h3>Импорт прайса</h3>' +
          '<p class="small muted">CSV/XLSX с колонками: наименование, норматив (марка/класс), единица, цена, город склада, ' +
          "URL товара, поставщик (необязательно), действует до (необязательно).</p>" +
          '<label class="field mt-8"><span>Файл прайса (.csv, .xlsx)</span>' +
          '<input type="file" id="pp-import" accept=".csv,.xlsx,text/csv" /></label>' +
          '<div class="small muted mt-8" id="pp-import-status"></div></div>'
        : '<div class="warn-box mt-16">Загрузка прайсов доступна организациям со статусом «Партнёр Книги цен» ' +
          "и владельцу платформы. Просмотр цен доступен всем.</div>") +
      '<div class="card mt-16"><div class="table-wrap" style="max-height:56vh;overflow:auto;">' +
      '<table class="data"><thead><tr><th>Материал</th><th>Ед.</th><th class="num">Цена, ₽</th>' +
      "<th>Город склада</th><th>Поставщик</th><th>Обновлено</th><th></th></tr></thead><tbody>" +
      (rows.length ? rows.map(function (row) {
        return "<tr><td><strong>" + esc(row.material_name) + '</strong><div class="small muted">' +
          esc(row.material_norm || "") + "</div></td>" +
          "<td>" + esc(row.unit) + "</td>" +
          '<td class="num">' + money(row.price) + "</td>" +
          "<td>" + esc(row.city) + "</td>" +
          "<td>" + esc(row.supplier_name) + (row.is_verified_partner ? " " + pill("партнёр", "ok") : "") + "</td>" +
          '<td class="small">' + esc(fmtDate(row.updated_at)) + "</td>" +
          "<td>" + (row.product_url
            ? '<a class="btn btn-outline btn-sm" href="' + esc(row.product_url) + '" target="_blank" rel="noopener">Товар</a> '
            : "") +
          (canEdit
            ? '<button class="btn btn-outline btn-sm" data-pp-edit="' + esc(row.id) + '" type="button">Изменить</button> ' +
              '<button class="btn btn-danger btn-sm" data-pp-del="' + esc(row.id) + '" type="button">Удалить</button>'
            : "") + "</td></tr>";
      }).join("") : '<tr><td colspan="7" class="muted">Книга пуста — партнёры ещё не загрузили прайсы.</td></tr>') +
      "</tbody></table></div></div>";

    bindRatesTabs(root);
    var addBtn = $("#pp-add");
    if (addBtn) addBtn.addEventListener("click", function () { openPartnerItemModal(null); });
    function pick(attr) {
      return (state.partnerItems || []).filter(function (row) { return String(row.id) === attr; })[0];
    }
    $all("[data-pp-edit]", root).forEach(function (btn) {
      btn.addEventListener("click", function () { openPartnerItemModal(pick(btn.getAttribute("data-pp-edit"))); });
    });
    $all("[data-pp-del]", root).forEach(function (btn) {
      btn.addEventListener("click", async function () {
        var row = pick(btn.getAttribute("data-pp-del"));
        if (!row) return;
        var del = await sb.from("supplier_price_items").delete().eq("id", row.id);
        if (del.error) { toast("Не удалено: " + del.error.message, 7000); return; }
        toast("Позиция прайса удалена");
        renderRoute();
      });
    });
    var importInput = $("#pp-import");
    if (importInput) {
      importInput.addEventListener("change", function () {
        importPartnerItems(importInput.files && importInput.files[0]);
      });
    }
  }

  function openPartnerItemModal(row) {
    var isEdit = !!row;
    openModal(isEdit ? "Позиция прайса" : "Новая позиция прайса",
      '<div class="form-row">' +
      '<label class="field"><span>Наименование материала</span><input type="text" id="pp-name" value="' +
      esc(isEdit ? row.material_name : "") + '" placeholder="Бетон товарный В25 П4" /></label>' +
      '<label class="field"><span>Марка / класс / норматив</span><input type="text" id="pp-norm" value="' +
      esc(isEdit ? row.material_norm : "") + '" placeholder="В25 W6 F150" /></label>' +
      '<label class="field"><span>Единица</span><input type="text" id="pp-unit" value="' +
      esc(isEdit ? row.unit : "") + '" placeholder="м3" /></label>' +
      '<label class="field"><span>Цена, ₽</span><input type="number" step="0.01" id="pp-price" value="' +
      (isEdit ? num(row.price) : 0) + '" /></label>' +
      "</div>" +
      '<div class="form-row mt-8">' +
      '<label class="field"><span>Город склада</span><input type="text" id="pp-city" value="' +
      esc(isEdit ? row.city : "") + '" placeholder="Москва" /></label>' +
      '<label class="field"><span>Поставщик</span><input type="text" id="pp-supplier" value="' +
      esc(isEdit ? row.supplier_name : "") + '" placeholder="ООО «Бетон-Строй»" /></label>' +
      '<label class="field"><span>Действует до</span><input type="date" id="pp-valid" value="' +
      esc(isEdit ? String(row.valid_until || "").slice(0, 10) : "") + '" /></label>' +
      "</div>" +
      '<label class="field mt-8"><span>Прямая ссылка на товар</span><input type="url" id="pp-url" value="' +
      esc(isEdit ? row.product_url : "") + '" placeholder="https://supplier.ru/product/123" /></label>' +
      '<div class="flex mt-16"><button class="btn btn-navy" id="pp-save" type="button">Сохранить</button></div>');
    $("#pp-save").addEventListener("click", async function () {
      var payload = {
        supplier_org_id: state.orgId || null,
        supplier_name: String($("#pp-supplier").value || "").trim() || (state.orgName || "Партнёр"),
        city: String($("#pp-city").value || "").trim(),
        material_name: String($("#pp-name").value || "").trim(),
        material_norm: String($("#pp-norm").value || "").trim(),
        unit: String($("#pp-unit").value || "").trim(),
        price: round2($("#pp-price").value),
        product_url: String($("#pp-url").value || "").trim(),
        is_verified_partner: true,
        valid_until: $("#pp-valid").value || null,
        updated_at: new Date().toISOString(),
      };
      if (!payload.material_name || !payload.unit || !payload.city || payload.price <= 0) {
        toast("Заполните наименование, единицу, цену и город склада");
        return;
      }
      if (!payload.product_url) { toast("Нужна прямая ссылка на товар"); return; }
      var res = isEdit
        ? await sb.from("supplier_price_items").update(payload).eq("id", row.id)
        : await sb.from("supplier_price_items").insert(payload);
      if (res.error) { toast("Не сохранено: " + res.error.message, 8000); return; }
      closeModal();
      toast(isEdit ? "Позиция обновлена" : "Позиция добавлена в Книгу цен");
      renderRoute();
    });
  }

  function splitDelimitedLine(line, separator) {
    var cells = [];
    var current = "";
    var quoted = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line.charAt(i);
      if (ch === '"') {
        if (quoted && line.charAt(i + 1) === '"') { current += '"'; i++; }
        else quoted = !quoted;
      } else if (ch === separator && !quoted) {
        cells.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  }

  function partnerRowsFromMatrix(matrix) {
    var rows = [];
    if (!matrix.length) return rows;
    var header = matrix[0].map(function (cell) { return String(cell || "").trim().toLowerCase(); });
    var hasHeader = header.some(function (cell) {
      return cell.indexOf("наимен") >= 0 || cell.indexOf("материал") >= 0 || cell === "name";
    });
    var start = hasHeader ? 1 : 0;
    for (var i = start; i < matrix.length; i++) {
      var cells = matrix[i].map(function (cell) { return String(cell == null ? "" : cell).trim(); });
      if (!cells.length || !cells[0]) continue;
      var name = cells[0];
      var norm = cells[1] || "";
      var unit = cells[2] || "";
      var price = num(cells[3]);
      var city = cells[4] || "";
      var url = cells[5] || "";
      var supplier = cells[6] || (state.orgName || "Партнёр");
      var validUntil = cells[7] || null;
      if (!name || !unit || !city || price <= 0) continue;
      rows.push({
        supplier_org_id: state.orgId || null,
        supplier_name: supplier,
        city: city,
        material_name: name,
        material_norm: norm,
        unit: unit,
        price: round2(price),
        product_url: url,
        is_verified_partner: true,
        valid_until: validUntil,
        updated_at: new Date().toISOString(),
      });
    }
    return rows;
  }


  async function unzipEntries(buffer) {
    var bytes = new Uint8Array(buffer);
    var view = new DataView(buffer);
    var eocd = -1;
    for (var i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("zip_eocd_not_found");
    var count = view.getUint16(eocd + 10, true);
    var offset = view.getUint32(eocd + 16, true);
    var entries = {};
    for (var n = 0; n < count; n++) {
      if (view.getUint32(offset, true) !== 0x02014b50) break;
      var method = view.getUint16(offset + 10, true);
      var compSize = view.getUint32(offset + 20, true);
      var nameLen = view.getUint16(offset + 28, true);
      var extraLen = view.getUint16(offset + 30, true);
      var commentLen = view.getUint16(offset + 32, true);
      var localOffset = view.getUint32(offset + 42, true);
      var name = new TextDecoder("utf-8").decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
      entries[name] = { method: method, compSize: compSize, localOffset: localOffset };
      offset += 46 + nameLen + extraLen + commentLen;
    }
    async function read(name) {
      var entry = entries[name];
      if (!entry) return null;
      var lo = entry.localOffset;
      var localNameLen = view.getUint16(lo + 26, true);
      var localExtraLen = view.getUint16(lo + 28, true);
      var start = lo + 30 + localNameLen + localExtraLen;
      var data = bytes.subarray(start, start + entry.compSize);
      if (entry.method === 0) return new TextDecoder("utf-8").decode(data);
      if (typeof DecompressionStream === "undefined") throw new Error("deflate_not_supported");
      var stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return await new Response(stream).text();
    }
    return { names: Object.keys(entries), read: read };
  }

  function decodeXmlText(value) {
    return String(value || "")
      .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'");
  }

  function columnIndex(ref) {
    var letters = String(ref || "").replace(/[^A-Z]/gi, "").toUpperCase();
    if (!letters) return -1;
    var index = 0;
    for (var i = 0; i < letters.length; i++) {
      index = index * 26 + (letters.charCodeAt(i) - 64);
    }
    return index - 1;
  }

  async function parseXlsxMatrix(buffer) {
    var zip = await unzipEntries(buffer);
    var shared = [];
    var sharedXml = await zip.read("xl/sharedStrings.xml");
    if (sharedXml) {
      shared = sharedXml.split("<si>").slice(1).map(function (chunk) {
        return chunk.split("<t").slice(1).map(function (part) {
          return decodeXmlText((part.split(">")[1] || "").split("</t")[0]);
        }).join("");
      });
    }
    var sheetName = zip.names.filter(function (name) {
      return /^xl\/worksheets\/sheet\d+\.xml$/.test(name);
    })[0];
    if (!sheetName) throw new Error("sheet_not_found");
    var sheetXml = await zip.read(sheetName);
    var matrix = [];
    sheetXml.split("<row").slice(1).forEach(function (rowChunk) {
      var cells = [];
      rowChunk.split("<c").slice(1).forEach(function (cellChunk) {
        var refMatch = /r="([A-Z]+\d+)"/.exec(cellChunk);
        var typeMatch = /t="([^"]+)"/.exec(cellChunk.split(">")[0] || "");
        var valueMatch = /<v>([\s\S]*?)<\/v>/.exec(cellChunk);
        var textMatch = /<t[^>]*>([\s\S]*?)<\/t>/.exec(cellChunk);
        var value = textMatch ? decodeXmlText(textMatch[1])
          : (valueMatch ? decodeXmlText(valueMatch[1]) : "");
        if (typeMatch && typeMatch[1] === "s" && value !== "") {
          value = shared[parseInt(value, 10)] || "";
        }
        var index = refMatch ? columnIndex(refMatch[1]) : cells.length;
        if (index < 0) index = cells.length;
        cells[index] = value;
      });
      for (var k = 0; k < cells.length; k++) if (cells[k] === undefined) cells[k] = "";
      matrix.push(cells);
    });
    return matrix;
  }


  async function importPartnerItems(file) {
    if (!file) return;
    var statusNode = $("#pp-import-status");
    if (statusNode) statusNode.textContent = "Читаем файл " + file.name + "…";
    try {
      var matrix;
      if (/\.xlsx$/i.test(file.name)) {
        matrix = await parseXlsxMatrix(await file.arrayBuffer());
      } else {
        var text = await file.text();
        var separator = text.indexOf(";") >= 0 ? ";" : ",";
        matrix = text.split(/\r?\n/)
          .filter(function (line) { return line.trim().length > 0; })
          .map(function (line) { return splitDelimitedLine(line, separator); });
      }
      var rows = partnerRowsFromMatrix(matrix);
      if (!rows.length) {
        if (statusNode) {
          statusNode.textContent = "Валидных строк нет: нужны наименование, единица, цена и город склада.";
        }
        return;
      }
      var ins = await sb.from("supplier_price_items").insert(rows);
      if (ins.error) {
        if (statusNode) statusNode.textContent = "Импорт не выполнен: " + ins.error.message;
        return;
      }
      if (statusNode) statusNode.textContent = "Импортировано позиций: " + rows.length;
      toast("Прайс загружен: " + rows.length + " позиций", 6000);
      renderRoute();
    } catch (err) {
      if (statusNode) {
        statusNode.textContent = "Ошибка импорта: " + (err && err.message ? err.message : err) +
          " · для сложных XLSX сохраните лист как CSV";
      }
    }
  }

  // ═════════ V192.8: партнёр Книги цен и модерация Биржи в админке ═════════
  async function toggleOrgPartner(org) {
    if (!org) return;
    var next = !org.is_price_partner;
    var res = await sb.from("organizations").update({ is_price_partner: next }).eq("id", org.id);
    if (res.error) { toast("Статус партнёра не изменён: " + res.error.message, 7000); return; }
    toast(next ? "Организация — партнёр Книги цен" : "Статус партнёра снят");
    renderRoute();
  }

  function marketplaceModerationHtml(posts) {
    if (!posts || !posts.length) {
      return '<tr><td colspan="6" class="muted">Объявлений пока нет.</td></tr>';
    }
    return posts.map(function (post) {
      return "<tr><td>" + esc(post.title) + "</td>" +
        "<td>" + esc(marketplaceTypeTitle(post.post_type)) + "</td>" +
        "<td>" + esc(post.city || "") + " · " + esc(post.specialization || "") + "</td>" +
        "<td>" + pill(post.status, post.status === "active" ? "ok" : "warn") + "</td>" +
        '<td class="small">' + esc(fmtDate(post.created_at)) + "</td>" +
        '<td><div class="flex">' +
        '<button class="btn btn-outline btn-sm" data-post-status="' + esc(post.id) + '" data-status="active" type="button">Опубликовать</button>' +
        '<button class="btn btn-outline btn-sm" data-post-status="' + esc(post.id) + '" data-status="hidden" type="button">Скрыть</button>' +
        '<button class="btn btn-danger btn-sm" data-post-delete="' + esc(post.id) + '" type="button">Удалить</button>' +
        "</div></td></tr>";
    }).join("");
  }

  async function moderateMarketplacePost(postId, status) {
    var upd = await sb.from("marketplace_posts").update({ status: status }).eq("id", postId);
    if (upd.error) { toast("Модерация не выполнена: " + upd.error.message, 7000); return; }
    toast("Статус объявления: " + status);
    renderRoute();
  }

  // ═════════ V193.2: полноэкранный просмотр фото Биржи (зум + свайп) ═════════
  function openMarketplaceLightbox(urls, initialIndex) {
    var photos = (urls || []).filter(function (url) {
      return url && !isVideoUrl(url);
    });
    if (!photos.length) return;
    var startUrl = (urls || [])[Math.max(0, Math.min(initialIndex || 0, (urls || []).length - 1))];
    var index = Math.max(0, photos.indexOf(startUrl));
    var scale = 1;
    var overlay = document.createElement("div");
    overlay.className = "np-lightbox";
    overlay.innerHTML =
      '<button class="np-lightbox-close" type="button" aria-label="Закрыть">×</button>' +
      '<div class="np-lightbox-stage"><img class="np-lightbox-img" alt="Фото портфолио" /></div>' +
      '<div class="np-lightbox-bar">' +
      '<button type="button" data-lb-prev aria-label="Предыдущее">‹</button>' +
      '<span class="np-lightbox-counter"></span>' +
      '<button type="button" data-lb-next aria-label="Следующее">›</button>' +
      '<button type="button" data-lb-zoom>1:1</button></div>';
    document.body.appendChild(overlay);
    document.body.classList.add("np-lightbox-open");

    var img = overlay.querySelector(".np-lightbox-img");
    var counter = overlay.querySelector(".np-lightbox-counter");

    function paint() {
      img.src = photos[index];
      img.style.transform = "scale(" + scale + ")";
      counter.textContent = (index + 1) + " / " + photos.length;
    }
    function close() {
      document.body.classList.remove("np-lightbox-open");
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      document.removeEventListener("keydown", onKey);
    }
    function onKey(event) {
      if (event.key === "Escape") close();
      if (event.key === "ArrowLeft") { index = (index - 1 + photos.length) % photos.length; scale = 1; paint(); }
      if (event.key === "ArrowRight") { index = (index + 1) % photos.length; scale = 1; paint(); }
    }
    function toggleZoom(event) {
      if (event) event.stopPropagation();
      scale = scale > 1 ? 1 : 2.2;
      paint();
    }
    overlay.addEventListener("click", function (event) {
      if (event.target === overlay || event.target.classList.contains("np-lightbox-stage")) close();
    });
    overlay.querySelector(".np-lightbox-close").addEventListener("click", close);
    overlay.querySelector("[data-lb-prev]").addEventListener("click", function (event) {
      event.stopPropagation();
      index = (index - 1 + photos.length) % photos.length;
      scale = 1;
      paint();
    });
    overlay.querySelector("[data-lb-next]").addEventListener("click", function (event) {
      event.stopPropagation();
      index = (index + 1) % photos.length;
      scale = 1;
      paint();
    });
    overlay.querySelector("[data-lb-zoom]").addEventListener("click", toggleZoom);
    img.addEventListener("click", toggleZoom);
    img.addEventListener("wheel", function (event) {
      event.preventDefault();
      scale = Math.max(1, Math.min(4, scale + (event.deltaY < 0 ? 0.25 : -0.25)));
      paint();
    }, { passive: false });
    document.addEventListener("keydown", onKey);
    paint();
  }

  // ═════════ V193.0: избранное Биржи, лёгкая лента, удаление пользователей ═════════
  async function loadMarketplaceFavorites() {
    if (!state.userId) return;
    try {
      var res = await sb.from("marketplace_favorites").select("post_id");
      state.favoritePosts = {};
      (res.data || []).forEach(function (row) {
        state.favoritePosts[String(row.post_id)] = true;
      });
    } catch (e) {
      state.favoritePosts = state.favoritePosts || {};
    }
  }

  function isFavoritePost(postId) {
    return !!(state.favoritePosts && state.favoritePosts[String(postId)]);
  }

  async function toggleFavorite(postId) {
    if (!state.userId) { toast("Войдите, чтобы сохранять избранное"); return false; }
    var key = String(postId);
    if (isFavoritePost(key)) {
      var del = await sb.from("marketplace_favorites").delete()
        .eq("post_id", key).eq("user_id", state.userId);
      if (del.error) { toast("Избранное не обновлено: " + del.error.message, 6000); return false; }
      delete state.favoritePosts[key];
      toast("Удалено из избранного");
      return false;
    }
    var ins = await sb.from("marketplace_favorites").insert({
      user_id: state.userId, post_id: key,
    });
    if (ins.error) { toast("Избранное не обновлено: " + ins.error.message, 6000); return false; }
    state.favoritePosts[key] = true;
    toast("Добавлено в избранное ♥");
    return true;
  }

  function favoriteButtonHtml(postId, extraClass) {
    var active = isFavoritePost(postId);
    return '<button class="' + (extraClass || "") + '" data-fav="' + esc(postId) + '" type="button" ' +
      'title="В избранное" style="position:absolute;right:8px;top:8px;width:34px;height:34px;' +
      'border-radius:50%;border:none;cursor:pointer;font-size:16px;' +
      'background:' + (active ? "#FEE2E2" : "rgba(255,255,255,.92)") + ";color:" +
      (active ? "#DC2626" : "#64748B") + ';">' + (active ? "♥" : "♡") + "</button>";
  }

  function postMediaPreviewUrl(post) {
    var media = Array.isArray(post.media_urls) ? post.media_urls : [];
    return media.length ? String(media[0]) : "";
  }

  function isVideoUrl(url) {
    return /\.(mp4|mov|webm|mkv)(\?|$)/i.test(String(url || ""));
  }

  /// V193.1: светлый плейсхолдер вместо чёрного квадрата при обрыве фото.
  var MEDIA_FALLBACK_IMG =
    "data:image/svg+xml;charset=utf-8," +
    encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200">' +
      '<rect width="100%" height="100%" fill="#E2E8F0"/>' +
      '<text x="50%" y="52%" font-family="Segoe UI,Arial" font-size="13" fill="#64748B" ' +
      'text-anchor="middle">фото недоступно</text></svg>');

  function marketplacePhotoHtml(url, style) {
    return '<img src="' + esc(url) + '" alt="Фото портфолио" loading="lazy" style="' + style + '" ' +
      'onerror="this.onerror=null;this.src=\'' + MEDIA_FALLBACK_IMG + '\';" />';
  }

  /// Карточка-обложка видео: градиент, ▶ Play и подпись «Видео портфолио».
  function marketplaceVideoCoverHtml(height, label) {
    return '<div data-video-cover="1" style="width:100%;height:' + height + 'px;display:grid;' +
      'place-items:center;background:linear-gradient(135deg,#1F497D,#0F172A);color:#BFD3EA;">' +
      '<div style="text-align:center;"><div style="font-size:34px;line-height:1;">▶</div>' +
      '<div style="font-size:11px;font-weight:700;margin-top:4px;">' +
      esc(label || "Видео портфолио") + "</div></div></div>";
  }

  function marketplaceChatsButtonHtml(post) {
    var threads = state.marketplaceThreads || { byListing: {} };
    var thread = (threads.byListing || {})[String(post.id)];
    if (!thread) return "";
    var unread = num(thread.unread);
    return '<button class="btn ' + (unread > 0 ? "btn-danger" : "btn-outline") + ' btn-sm" data-post-chats="' +
      esc(post.id) + '" type="button">Чаты (' + num(thread.messageCount) + ")" +
      (unread > 0 ? " · новых " + (unread > 99 ? "99+" : unread) : "") + "</button>";
  }

  function marketplaceCardsHtml(rows, filters) {
    var city = String((filters || {}).city || "").toLowerCase();
    var spec = String((filters || {}).spec || "");
    var type = String((filters || {}).type || "");
    var onlyFav = !!(filters || {}).onlyFavorites;
    var list = (rows || []).filter(function (row) {
      if (onlyFav && !isFavoritePost(row.id)) return false;
      if (city && String(row.city || "").toLowerCase().indexOf(city) < 0) return false;
      if (spec && String(row.specialization || "") !== spec) return false;
      if (type && String(row.post_type || "") !== type) return false;
      return true;
    });
    if (!list.length) {
      return '<div class="warn-box">' +
        (onlyFav ? "В избранном пока пусто — нажмите ♡ на объявлении." :
          "Объявлений по фильтру нет. Опубликуйте своё — его увидят подрядчики региона.") +
        "</div>";
    }
    return '<div class="grid" style="grid-template-columns:1fr;gap:12px;">' + list.map(function (post) {
      var media = Array.isArray(post.media_urls) ? post.media_urls : [];
      var preview = postMediaPreviewUrl(post);
      var previewHtml = preview
        ? (isVideoUrl(preview)
          ? marketplaceVideoCoverHtml(190, "Видео портфолио")
          : marketplacePhotoHtml(preview, "width:100%;height:100%;object-fit:cover;"))
        : '<div style="width:100%;height:100%;display:grid;place-items:center;background:linear-gradient(135deg,#E2E8F0,#CBD5E1);">' +
          '<span style="font-size:26px;color:#64748B;">🏗</span></div>';
      return '<div class="card" data-post-open="' + esc(post.id) + '" style="cursor:pointer;padding:0;overflow:hidden;">' +
        '<div style="position:relative;height:190px;background:#E2E8F0;">' + previewHtml +
        (media.length > 1
          ? '<span style="position:absolute;left:8px;bottom:8px;background:rgba(15,23,42,.75);color:#fff;' +
            'font-size:11px;font-weight:700;padding:2px 8px;border-radius:8px;">1/' + media.length + "</span>"
          : "") +
        favoriteButtonHtml(post.id) +
        "</div>" +
        '<div style="padding:12px 14px 14px;">' +
        '<div class="flex-between" style="align-items:flex-start;">' +
        '<div style="min-width:0;"><div style="font-weight:800;font-size:15.5px;color:#0F172A;">' +
        esc(post.title) + "</div>" +
        (String(post.budget_text || "").trim()
          ? '<div style="font-weight:800;font-size:17px;color:#1F497D;margin-top:2px;">' +
            esc(post.budget_text) + "</div>" : "") +
        "</div>" +
        pill(marketplaceTypeTitleShort(post.post_type),
          post.post_type === "brigade_available" ? "ok" : "info") + "</div>" +
        '<div class="small muted mt-8">' + esc(post.city) + " · " + esc(post.specialization) +
        " · " + esc(fmtDate(post.created_at).slice(0, 10)) + "</div>" +
        (String(post.author_user_id) === String(state.userId)
          ? '<div class="flex mt-8"><button class="btn btn-outline btn-sm" data-post-edit="' +
            esc(post.id) + '" type="button">Редактировать</button>' +
            marketplaceChatsButtonHtml(post) + "</div>"
          : '<div class="flex mt-8"><button class="btn btn-navy btn-sm" data-post-write="' +
            esc(post.id) + '" type="button">Написать по объявлению</button></div>') +
        "</div></div>";
    }).join("") + "</div>";
  }

  async function renderMarketplaceBoard(root) {
    root.innerHTML = '<div class="muted">Загрузка биржи подрядов…</div>';
    await loadMarketplaceFavorites();
    // V195.2 (ТЗ §5.1): диалоги и непрочитанные по объявлениям — до отрисовки карточек.
    await loadMarketplaceThreads();
    refreshMarketplaceUnread(true);
    var res = await sb.from("marketplace_posts")
      .select("*")
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(200);
    if (res.error) {
      root.innerHTML = '<div class="warn-box mt-16">Не удалось прочитать биржу: ' +
        esc(res.error.message) + "</div>";
      return;
    }
    var rows = res.data || [];
    state.marketplacePosts = rows;
    var filters = state.marketplaceFilters || (state.marketplaceFilters = {
      city: "", spec: "", type: "", onlyFavorites: false,
    });
    var specs = {};
    rows.forEach(function (row) { if (row.specialization) specs[row.specialization] = true; });

    root.innerHTML =
      '<div class="flex-between mt-16"><div><h2 class="section-title" style="margin:0;">Биржа подрядов</h2>' +
      '<p class="section-sub" style="margin:4px 0 0;">Лёгкая лента объявлений: фото портфолио, бюджет и контакты ' +
      "внутри карточки. Личное избранное ♥ сохраняется за вами.</p></div>" +
      '<button class="btn btn-navy" id="post-add" type="button">Опубликовать объявление</button></div>' +
      '<div class="flex mt-16">' +
      '<button class="btn ' + (filters.onlyFavorites ? "btn-outline" : "btn-navy") +
      ' btn-sm" id="mp-all" type="button">Все объявления</button>' +
      '<button class="btn ' + (filters.onlyFavorites ? "btn-navy" : "btn-outline") +
      ' btn-sm" id="mp-fav" type="button">Избранное ♥</button>' +
      // V195.2 (ТЗ §5.1): вкладка «Сообщения» со счётчиком непрочитанных.
      '<button class="btn btn-outline btn-sm" id="mp-messages" type="button">Сообщения ' +
      '<span class="pill pill-bad' + (num(state.marketUnread) > 0 ? "" : " hidden") +
      '" id="mp-messages-count">' + (num(state.marketUnread) > 99 ? "99+" : num(state.marketUnread)) +
      "</span></button></div>" +
      '<div class="form-row mt-8">' +
      '<label class="field"><span>Город</span><input type="text" id="mp-city" value="' + esc(filters.city) +
      '" placeholder="Москва" /></label>' +
      '<label class="field"><span>Специализация</span><select id="mp-spec"><option value="">Все виды работ</option>' +
      Object.keys(specs).sort().map(function (item) {
        return '<option value="' + esc(item) + '"' + (filters.spec === item ? " selected" : "") + ">" +
          esc(item) + "</option>";
      }).join("") + "</select></label>" +
      '<label class="field"><span>Тип объявления</span><select id="mp-type">' +
      '<option value="">Все типы</option>' +
      '<option value="need_contractor"' + (filters.type === "need_contractor" ? " selected" : "") +
      ">Ищу подрядчика на объём</option>" +
      '<option value="brigade_available"' + (filters.type === "brigade_available" ? " selected" : "") +
      ">Бригада ищет объём</option></select></label></div>" +
      '<div class="mt-16" id="mp-list">' + marketplaceCardsHtml(rows, filters) + "</div>";

    function refresh() {
      $("#mp-list").innerHTML = marketplaceCardsHtml(state.marketplacePosts, filters);
      bindPostActions(root, state.marketplacePosts);
    }
    $("#mp-all").addEventListener("click", function () {
      filters.onlyFavorites = false;
      renderMarketplaceBoard(root);
    });
    $("#mp-fav").addEventListener("click", function () {
      filters.onlyFavorites = true;
      renderMarketplaceBoard(root);
    });
    // V195.2 (ТЗ §5.1): «Сообщения» — список всех диалогов пользователя.
    var messagesBtn = $("#mp-messages");
    if (messagesBtn) messagesBtn.addEventListener("click", openMarketplaceMessages);
    $("#mp-city").addEventListener("input", function () { filters.city = $("#mp-city").value.trim(); refresh(); });
    $("#mp-spec").addEventListener("change", function () { filters.spec = $("#mp-spec").value; refresh(); });
    $("#mp-type").addEventListener("change", function () { filters.type = $("#mp-type").value; refresh(); });
    $("#post-add").addEventListener("click", openMarketplaceModal);
    bindPostActions(root, state.marketplacePosts);
  }

  function bindPostActions(root, posts) {
    var byId = {};
    (posts || state.marketplacePosts || []).forEach(function (post) { byId[String(post.id)] = post; });
    $all("[data-post-open]", root).forEach(function (card) {
      card.addEventListener("click", function (event) {
        if (event.target && event.target.closest && event.target.closest("button, a")) return;
        openPostDetail(byId[card.getAttribute("data-post-open")]);
      });
    });
    $all("[data-fav]", root).forEach(function (btn) {
      btn.addEventListener("click", async function (event) {
        event.stopPropagation();
        await toggleFavorite(btn.getAttribute("data-fav"));
        renderRoute();
      });
    });
    $all("[data-post-edit]", root).forEach(function (btn) {
      btn.addEventListener("click", function (event) {
        event.stopPropagation();
        openMarketplaceEditModal(byId[btn.getAttribute("data-post-edit")]);
      });
    });
    // V194.5.5-B: переписка по объявлению (marketplace_messages).
    $all("[data-post-write]", root).forEach(function (btn) {
      btn.addEventListener("click", function (event) {
        event.stopPropagation();
        openMarketplaceChat(byId[btn.getAttribute("data-post-write")]);
      });
    });
    // V195.2 (ТЗ §5.1): «Чаты (N)» на карточке СВОЕГО объявления.
    $all("[data-post-chats]", root).forEach(function (btn) {
      btn.addEventListener("click", function (event) {
        event.stopPropagation();
        openMarketplaceChat(byId[btn.getAttribute("data-post-chats")]);
      });
    });
    bindMaxButtons(root);
  }


  function openPostDetail(post) {
    if (!post) return;
    var mine = String(post.author_user_id) === String(state.userId);
    var media = Array.isArray(post.media_urls) ? post.media_urls : [];
    var slides = media.length ? media.map(function (url, index) {
      return '<div style="min-width:100%;scroll-snap-align:start;height:300px;background:#F8FAFC;' +
        'display:grid;place-items:center;">' +
        (isVideoUrl(url)
          ? '<div data-video-src="' + esc(url) + '" style="width:100%;height:300px;cursor:pointer;">' +
            marketplaceVideoCoverHtml(300, "Видео портфолио · нажмите ▶") + "</div>"
          : '<div data-lb-url="' + esc(url) + '" style="cursor:zoom-in;display:grid;place-items:center;">' +
            marketplacePhotoHtml(url, "max-width:100%;max-height:300px;object-fit:contain;") + "</div>") +
        "</div>";
    }).join("") : '<div style="min-width:100%;height:220px;display:grid;place-items:center;background:#E2E8F0;">' +
      '<span style="font-size:32px;color:#64748B;">🏗</span></div>';

    openModal(post.title || "Объявление",
      '<div style="position:relative;">' +
      '<div id="pd-gallery" style="display:flex;overflow-x:auto;scroll-snap-type:x mandatory;border-radius:14px;' +
      'background:#0F172A;">' + slides + "</div>" +
      (media.length > 1
        ? '<span style="position:absolute;left:10px;bottom:10px;background:rgba(15,23,42,.8);color:#fff;' +
          'font-size:11px;font-weight:700;padding:2px 8px;border-radius:8px;">1/' + media.length + "</span>"
        : "") +
      favoriteButtonHtml(post.id) + "</div>" +
      '<div class="flex-between mt-16" style="align-items:flex-start;">' +
      '<div><div style="font-weight:800;font-size:18px;color:#0F172A;">' + esc(post.title) + "</div>" +
      (String(post.budget_text || "").trim()
        ? '<div style="font-weight:800;font-size:20px;color:#1F497D;margin-top:2px;">' +
          esc(post.budget_text) + "</div>" : "") + "</div>" +
      pill(marketplaceTypeTitleShort(post.post_type),
        post.post_type === "brigade_available" ? "ok" : "info") + "</div>" +
      '<div class="small muted mt-8">' + esc(post.specialization) + " · " + esc(post.city) +
      (post.available_from ? " · с " + esc(String(post.available_from).slice(0, 10)) : "") +
      " · " + esc(fmtDate(post.created_at).slice(0, 10)) + "</div>" +
      (String(post.volume_desc || "").trim()
        ? '<div class="card mt-16" style="padding:12px;"><strong>Описание и объём работ</strong>' +
          '<p class="small mt-8">' + esc(post.volume_desc) + "</p></div>" : "") +
      '<div class="card mt-16" style="padding:12px;"><strong>Автор объявления</strong>' +
      '<div class="small muted mt-8">' + esc(post.contact_name) + " · " + esc(post.contact_phone) +
      "</div></div>" +
      '<div class="flex mt-16">' +
      '<button class="btn btn-outline btn-sm" id="pd-fav" type="button">' +
      (isFavoritePost(post.id) ? "♥ В избранном" : "♡ В избранное") + "</button>" +
      '<button class="btn btn-outline btn-sm" id="pd-share" type="button">Поделиться</button>' +
      (!mine ? '<button class="btn btn-navy btn-sm" id="pd-write" type="button">' +
        "Написать по объявлению</button>" : "") +
      (mine ? '<button class="btn btn-outline btn-sm" id="detail-edit" type="button">' +
        "Редактировать</button>" : "") +
      (mine ? '<button class="btn btn-outline btn-sm" id="detail-archive" type="button">' +
        "Снять с публикации</button>" : "") +
      (mine || state.isSuper ? '<button class="btn btn-danger btn-sm" id="detail-delete" type="button">' +
        (state.isSuper && !mine ? "Удалить (Админ)" : "Удалить") + "</button>" : "") +
      "</div>" +
      '<div class="card mt-16" style="padding:12px;"><strong>Связаться</strong>' +
      '<div class="flex mt-8">' + contactButtonsHtml(post.contact_phone) + "</div></div>");

    bindMaxButtons($("#modal-body"));
    var pdWrite = $("#pd-write");
    if (pdWrite) pdWrite.addEventListener("click", function () { openMarketplaceChat(post); });
    $all("[data-video-src]", $("#modal-body")).forEach(function (node) {
      node.addEventListener("click", function (event) {
        event.stopPropagation();
        var url = node.getAttribute("data-video-src");
        node.innerHTML = '<video src="' + esc(url) + '" controls autoplay playsinline ' +
          'style="width:100%;height:300px;background:#0F172A;"></video>';
      });
    });
    $all("[data-lb-url]", $("#modal-body")).forEach(function (node) {
      node.addEventListener("click", function (event) {
        event.stopPropagation();
        var url = node.getAttribute("data-lb-url");
        openMarketplaceLightbox(media, media.indexOf(url));
      });
    });
    var editBtn = $("#detail-edit");
    if (editBtn) editBtn.addEventListener("click", function () { openMarketplaceEditModal(post); });
    var favBtn = $("#pd-fav");
    if (favBtn) favBtn.addEventListener("click", async function () {
      await toggleFavorite(post.id);
      openPostDetail(post);
    });
    var shareBtn = $("#pd-share");
    if (shareBtn) shareBtn.addEventListener("click", async function () {
      var link = "https://neyroplan.ru/#/cabinet/contractors";
      try {
        if (navigator.share) {
          await navigator.share({ title: post.title, text: post.title, url: link });
        } else {
          await navigator.clipboard.writeText(post.title + " — " + link);
          toast("Ссылка скопирована");
        }
      } catch (e) { /* пользователь отменил */ }
    });
    var archiveBtn = $("#detail-archive");
    if (archiveBtn) archiveBtn.addEventListener("click", function () { archiveMarketplacePost(post.id); });
    var deleteBtn = $("#detail-delete");
    if (deleteBtn) deleteBtn.addEventListener("click", function () { deleteMarketplacePost(post.id); });
  }


  // ───────── V195.6 (ТЗ §3.1): таблица «Контрагенты» ─────────
  function contractorRowsHtml(rows, filters, counts) {
    var query = filters || {};
    var q = String(query.q || "");
    var city = String(query.city || "");
    var innFilter = String(query.inn || "").replace(/\D+/g, "");
    var list = (rows || []).filter(function (row) {
      if (city && String(row.city || "") !== city) return false;
      var inn = String(row.inn || "").replace(/\D+/g, "");
      if (innFilter && inn !== innFilter) return false;
      if (!q) return true;
      var haystack = [row.full_name, row.org_name, row.inn, row.specialization,
        row.city, row.notes, row.legal_address].join(" ").toLowerCase();
      return haystack.indexOf(q) >= 0;
    });
    if (!list.length) {
      return '<tr><td colspan="7" class="muted">Контрагентов нет — добавьте первого ' +
        "или найдите по ИНН.</td></tr>";
    }
    return list.map(function (row) {
      var title = String(row.org_name || row.full_name || "Контрагент");
      var inn = String(row.inn || "").replace(/\D+/g, "");
      var contracts = contractorContractsCount(row, counts);
      return '<tr data-contractor-open="' + esc(row.id) + '" style="cursor:pointer;">' +
        "<td><strong>" + esc(title) + "</strong>" +
        '<div class="small muted">' + (inn ? "ИНН " + esc(inn) : "ИНН не указан") +
        (row.full_name && row.org_name ? " · " + esc(row.full_name) : "") + "</div></td>" +
        "<td>" + esc(row.specialization) + "</td>" +
        "<td>" + esc(row.city || "—") + "</td>" +
        "<td>" + contractorContactsHtml(row) + "</td>" +
        "<td>" + starsText(row.rating) + "</td>" +
        '<td class="num"><strong>' + contracts + "</strong></td>" +
        '<td><div class="flex">' +
        '<button class="btn btn-outline btn-sm" data-contractor-edit="' + esc(row.id) + '" type="button">Изменить</button>' +
        '<button class="btn btn-danger btn-sm" data-contractor-del="' + esc(row.id) + '" type="button">Удалить</button>' +
        "</div></td></tr>";
    }).join("");
  }

  function openContractorDetail(row) {
    if (!row) return;
    var title = String(row.org_name || row.full_name || "Контрагент");
    var inn = String(row.inn || "").replace(/\D+/g, "");
    var blocks = [
      ["Организация", row.org_name || "—"],
      ["ФИО / контакт", row.full_name || "—"],
      ["ИНН", inn || "не указан"],
      ["КПП", row.kpp || "—"],
      ["ОГРН", row.ogrn || "—"],
      ["Специализация", row.specialization || "—"],
      ["Город", row.city || "—"],
      ["Бригада", String(num(row.brigade_size) || 1) + " чел."],
      ["Телефон", row.phone || "—"],
      ["E-mail", row.email || row.contact_email || "—"],
    ].map(function (item) {
      return '<div class="contractor-glass-block"><span class="contractor-glass-label">' +
        esc(item[0]) + '</span><span class="contractor-glass-value">' +
        esc(item[1]) + "</span></div>";
    }).join("");
    openModal(title,
      '<div class="contractor-view">' +
      '<div class="contractor-view-head"><div><div class="contractor-view-title">' +
      esc(title) + '</div><div class="small muted mt-8">' +
      esc(row.specialization || "Специализация не указана") + " · " +
      esc(row.city || "город не указан") + " · бригада " +
      (num(row.brigade_size) || 1) + "</div></div>" +
      '<div id="cd-stars">' + contractorStarsHtml(row.rating, { id: row.id }) + "</div></div>" +
      '<div class="contractor-glass-grid">' + blocks + "</div>" +
      (String(row.legal_address || "").trim()
        ? '<div class="contractor-glass-block contractor-glass-block--wide"><span class="contractor-glass-label">' +
          "Юридический адрес</span><span class=\"contractor-glass-value\">" +
          esc(row.legal_address) + "</span></div>" : "") +
      '<div class="contractor-glass-block contractor-glass-block--wide"><span class="contractor-glass-label">' +
      'Комментарий</span><span class="contractor-glass-value">' +
      esc(row.notes || "—") + "</span></div>" +
      '<div class="contractor-glass-block contractor-glass-block--wide"><span class="contractor-glass-label">' +
      'Договоры контрагента</span><div id="cd-contracts" class="small muted">Загружаем…</div></div>' +
      '<div class="flex mt-16"><button class="btn btn-outline btn-sm" id="cd-edit" type="button">Изменить</button>' +
      '<button class="btn btn-danger btn-sm" id="cd-del" type="button">Удалить</button></div></div>',
      "contractor");
    bindMaxButtons($("#modal-body"));
    var starsBox = $("#cd-stars");
    if (starsBox) {
      $all("[data-contractor-rating]", starsBox).forEach(function (btn) {
        btn.addEventListener("click", function () {
          saveContractorRating(row, btn.getAttribute("data-contractor-rating"));
        });
      });
    }
    loadContractorContracts(row);
    $("#cd-edit").addEventListener("click", function () { closeModal(); openContractorModal(row); });
    $("#cd-del").addEventListener("click", async function () {
      closeModal();
      var del = await sb.from("org_contractors").delete().eq("id", row.id);
      if (del.error) { toast("Не удалось удалить: " + del.error.message, 6000); return; }
      toast("Контрагент удалён");
      renderRoute();
    });
  }

  /// V195.6.2 (ТЗ §3): договоры контрагента в широкой карточке просмотра.
  async function loadContractorContracts(row) {
    var box = document.getElementById("cd-contracts");
    if (!box) return;
    try {
      var res = await sb.from("org_contracts")
        .select("id,number,contract_date,amount,contractor_name,customer_name,counterparty_inn")
        .eq("organization_id", state.orgId).limit(500);
      if (res.error) throw new Error(res.error.message);
      var inn = String(row.inn || "").replace(/\D+/g, "");
      var nameKey = contractorNameKey(row.org_name || row.full_name || "");
      var rows = (res.data || []).filter(function (item) {
        var itemInn = String(item.counterparty_inn || "").replace(/\D+/g, "");
        if (inn && itemInn && itemInn === inn) return true;
        return contractorNameKey(item.contractor_name || item.customer_name || "") === nameKey;
      });
      box.innerHTML = rows.length
        ? '<div class="contractor-contract-list">' + rows.map(function (item) {
            return '<div class="contractor-contract-row"><strong>№ ' +
              esc(item.number || "б/н") + "</strong><span>" +
              esc(String(item.contract_date || "").slice(0, 10) || "дата не указана") +
              "</span><span>" + esc(contractAmountText(item)) + "</span></div>";
          }).join("") + "</div>"
        : '<span class="muted">Договоров с этим контрагентом пока нет.</span>';
    } catch (e) {
      box.innerHTML = '<span class="muted">Договоры не загрузились: ' +
        esc((e && e.message) || e) + "</span>";
    }
  }


  // ───────── V193.0: роли, удаление пользователя, отмена расчёта ─────────
  function roleIsRestricted() {
    // V193.1: роли сравниваются по каноническому коду, а не по подстрокам.
    if (state.isSuper) return false;
    var accountType = String((state.profile && state.profile.account_type) || "").toLowerCase();
    if (accountType === "brigadier") return true;
    var code = normalizeRoleCode(state.profile && state.profile.role);
    return code === "FOREMAN" || code === "BRIGADIER" || code === "GUEST";
  }

  function canUseProjectCalc() {
    return state.isSuper || !roleIsRestricted();
  }

  async function assignedProjectIds() {
    if (!state.userId) return [];
    try {
      var res = await sb.from("project_users").select("project_id, auth_id, email")
        .eq("organization_id", state.orgId).limit(200);
      var rows = res.data || [];
      var ids = [];
      rows.forEach(function (row) {
        var authMatch = String(row.auth_id || "") === String(state.userId);
        var emailMatch = String(row.email || "").toLowerCase() ===
          String(state.userEmail || "").toLowerCase();
        if ((authMatch || emailMatch) && row.project_id) ids.push(num(row.project_id));
      });
      return ids;
    } catch (e) {
      return [];
    }
  }

  async function deletePlatformUser(profile) {
    if (!profile || !profile.id) return;
    var email = String(profile.email || "").toLowerCase();
    if (email === "rom61rus@yandex.ru") { toast("Аккаунт владельца удалить нельзя", 6000); return; }
    var confirmed = await new Promise(function (resolve) {
      openModal("Удалить пользователя?",
        '<div class="warn-box">«' + esc(profile.full_name || email || profile.id) +
        "» будет удалён полностью: профиль, доступ в команду, веб-сессии и аккаунт входа. " +
        "Действие необратимо.</div>" +
        '<div class="flex mt-16"><button class="btn btn-danger" id="du-yes" type="button">Удалить</button>' +
        '<button class="btn btn-outline" id="du-no" type="button">Отмена</button></div>');
      $("#du-yes").addEventListener("click", function () { closeModal(); resolve(true); });
      $("#du-no").addEventListener("click", function () { closeModal(); resolve(false); });
    });
    if (!confirmed) return;
    var fn = CFG.registrationFunction || "registration-gateway";
    var res = await sb.functions.invoke(fn, {
      body: { action: "delete_user", user_id: profile.id },
    });
    if (res.error) {
      var detail = "";
      try {
        var ctx = res.error.context;
        if (ctx && typeof ctx.json === "function") {
          var parsed = await ctx.json();
          detail = parsed.message || parsed.error || "";
        }
      } catch (e) { /* без деталей */ }
      toast("Удаление не выполнено: " + (detail || res.error.message), 8000);
      return;
    }
    toast("Пользователь удалён", 5000);
    renderRoute();
  }

  async function cancelProjectCalc(jobId) {
    if (!jobId) return;
    var upd = await sb.from("project_calc_jobs")
      .update({
        status: "cancelled",
        progress_json: { line: "расчёт отменён пользователем", done: 0, total: 0, percent: 0 },
      }).eq("id", jobId);
    if (upd.error) { toast("Не удалось отменить: " + upd.error.message, 7000); return; }
    state.calcJob = mergeCalcJob(state.calcJob, {
      status: "cancelled",
      progress_json: { line: "расчёт отменён пользователем", done: 0, total: 0, percent: 0 },
    });
    var list = Array.isArray(state.calcJobs) ? state.calcJobs : [];
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].id) === String(jobId)) {
        list[i] = mergeCalcJob(list[i], {
          status: "cancelled",
          progress_json: { line: "расчёт отменён пользователем",
            done: 0, total: 0, percent: 0 },
        });
        break;
      }
    }
    state.calcJobs = list;
    state.calcJobId = jobId;
    stopCalcPolling();
    toast("Расчёт отменён — воркер остановится на ближайшем этапе");
    renderCalcCards();
    renderProjectProgress();
    renderProjectTabs();
    // V195.6.2 (ТЗ §1.4): строка тома сразу меняет «Отменить» на «Рассчитать».
    renderCalcTomes();
  }

  // V193.0: удаление пользователя из таблицы «Пользователи платформы» (делегирование).
  document.addEventListener("click", function (event) {
    var target = event.target && event.target.closest ? event.target.closest("[data-user-del]") : null;
    if (!target) return;
    deletePlatformUser({
      id: target.getAttribute("data-user-del"),
      email: target.getAttribute("data-user-email") || "",
      full_name: target.getAttribute("data-user-name") || "",
    });
  });

  // ═════════ V193.10: ОБЪЕКТЫ (обложка в облаке, фотоотчёт, LIVE-камера) ═════════

  var OBJECT_COVER_BUCKET = "object_covers";
  // V194.6.5: обложка по умолчанию, если у объекта нет собственного фото.
  var DEFAULT_OBJECT_COVER = "./assets/default_object_cover.jpg?v=194.8.3";

  /// Список объектов организации (1-в-1 с приложением, без фантомных записей).
  /// V194.5.5-C (ТЗ §1.1): в `public.projects` НЕТ колонки `updated_at` — из
  /// `.select(...)` убраны несуществующие поля (иначе PostgREST отдавал 400 и
  /// блок объектов молча превращался в «Объектов пока нет»). Ошибка запроса
  /// теперь пишется в `console.error` и показывается в самом блоке объектов.
  async function loadProjectsList() {
    state.projects = [];
    state.projectsError = "";
    if (!state.orgId) {
      state.projectsError = "Организация не определена: в профиле не заполнено organization_id.";
      return [];
    }
    // V194.8.3 (ТЗ §3.3): паспорт читается целиком — все поля формы редактирования.
    // `cover_url` может отсутствовать до применения миграции: тогда читаем без него.
    var fieldsFull = "id, name, city, address, status, camera_stream_url, cover_path, " +
      "cover_updated_at, cover_url, budget, created_at, contract_number, contract_date, " +
      "investor_name, customer_name, customer_inn, contractor_name, contractor_inn, vat_rate, " +
      "designer, supervision, client, contractor";
    var fieldsLegacy = "id, name, city, address, status, camera_stream_url, cover_path, " +
      "cover_updated_at, budget, created_at, contract_number, contract_date, investor_name, " +
      "customer_name, customer_inn, contractor_name, contractor_inn, vat_rate, " +
      "designer, supervision, client, contractor";
    var selectProjectsRows = function (fields) {
      return sb.from("projects").select(fields)
        .eq("organization_id", state.orgId)
        .order("created_at", { ascending: false });
    };
    var res = await selectProjectsRows(fieldsFull);
    if (res.error && /cover_url/i.test(String(res.error.message || ""))) {
      console.warn("[objects] колонки cover_url нет — миграция V194.8.3 не применена");
      res = await selectProjectsRows(fieldsLegacy);
    }
    if (res.error) {
      state.projectsError = "Объекты не загрузились: " + (res.error.message || res.error);
      console.error("[objects] projects select failed:", res.error, { orgId: state.orgId });
      return [];
    }
    state.projects = res.data || [];
    state.projectsError = "";
    var saved = num(localStorage.getItem("np_active_project") || "0");
    if (saved > 0 && state.projects.some(function (p) { return num(p.id) === saved; })) {
      state.activeProjectId = saved;
    } else {
      state.activeProjectId = state.projects.length ? num(state.projects[0].id) : 0;
      try { localStorage.setItem("np_active_project", String(state.activeProjectId)); } catch (e) {}
    }
    return state.projects;
  }

  function activeProject() {
    var list = Array.isArray(state.projects) ? state.projects : [];
    for (var i = 0; i < list.length; i++) {
      if (num(list[i].id) === num(state.activeProjectId)) return list[i];
    }
    return null;
  }

  function setActiveProject(projectId) {
    state.activeProjectId = num(projectId);
    try { localStorage.setItem("np_active_project", String(state.activeProjectId)); } catch (e) {}
    var project = activeProject();
    if (project) toast("Активный объект: " + (project.name || "объект"));
  }

  /// Публичная ссылка на обложку объекта (бакет object_covers).
  /// V194.8.3 (ТЗ §1.3): сначала `cover_url` — полная публичная HTTPS-ссылка
  /// (единый контракт Web ↔ Flutter), затем `cover_path` (ключ Storage).
  /// Локальные пути телефона (/data/..., file://, content://) обложкой не считаются.
  function objectCoverUrl(project) {
    if (!project) return "";
    var direct = String(project.cover_url || "").trim();
    if (/^https?:\/\//i.test(direct)) return direct;
    var path = String(project.cover_path || "").trim();
    if (!path) return "";
    if (/^(file:|content:|\/data\/|[A-Za-z]:\\)/i.test(path)) return "";
    if (/^https?:\/\//i.test(path)) return path;
    try {
      var res = sb.storage.from(OBJECT_COVER_BUCKET).getPublicUrl(path);
      var url = (res && res.data && res.data.publicUrl) || "";
      if (!url) return "";
      // V194.5.3 (ТЗ §4.1): сброс кэша после замены обложки.
      // V194.5.5-C: реальная колонка `cover_updated_at`, фолбэк — `created_at`
      // (колонки `updated_at` в `public.projects` нет).
      var stamp = project.cover_updated_at || project.created_at || "";
      if (stamp) url += (url.indexOf("?") >= 0 ? "&" : "?") + "v=" + encodeURIComponent(String(stamp));
      return url;
    } catch (e) {
      return "";
    }
  }

  /// V194.6.5: обложка карточки объекта — своё фото, иначе аккуратный фон
  /// по умолчанию (assets/default_object_cover.jpg). Белый текст и кнопки
  /// «Паспорт / Фотоотчёт / Камера» читаются благодаря тёмному градиенту CSS.
  function objectCoverDisplayUrl(project) {
    return objectCoverUrl(project) || DEFAULT_OBJECT_COVER;
  }

  /// V195.6 (ТЗ §3.1): обои объекта в шапке модуля. Источник — единый
  /// `projects.cover_url` (телефон ↔ сайт), при отсутствии фото — фирменный
  /// градиент-заглушка; тёмный градиент поверх фото держит читаемость текста.
  function objectHeroHtml(project, options) {
    var opts = options || {};
    var own = objectCoverUrl(project);
    var title = String((project && project.name) || opts.title || "Объект");
    var sub = [project && project.city, project && project.address]
      .filter(function (v) { return String(v || "").trim(); }).join(", ");
    var editable = opts.editable !== false && canEditObjectPassport() &&
      num(project && project.id) > 0;
    return '<div class="np-object-hero' + (own ? "" : " is-placeholder") + '">' +
      (own ? '<img class="np-object-hero-img" src="' + esc(own) +
        '" alt="" loading="lazy" />' : '<span class="np-object-hero-mark">N</span>') +
      '<div class="np-object-hero-shade"></div>' +
      '<div class="np-object-hero-body">' +
      '<div class="np-object-hero-kicker">' + esc(opts.kicker || "Объект") + "</div>" +
      '<div class="np-object-hero-title">' + esc(title) + "</div>" +
      (sub ? '<div class="np-object-hero-sub">' + esc(sub) + "</div>" : "") +
      "</div>" +
      (editable
        ? '<div class="np-object-hero-actions"><button class="btn btn-outline btn-sm" ' +
          'data-obj-cover-hero="' + esc(project.id) + '" type="button">' +
          (own ? "Сменить обои" : "Загрузить обои") + "</button></div>"
        : "") +
      "</div>";
  }


  /// Любая ошибка декодирования не блокирует загрузку: уходит исходный файл.
  async function compressCoverImage(file) {
    try {
      if (!window.URL || !window.URL.createObjectURL || !document.createElement) return file;
      var objectUrl = URL.createObjectURL(file);
      var loaded = await new Promise(function (resolve, reject) {
        var image = new window.Image();
        image.onload = function () { resolve(image); };
        image.onerror = function () { reject(new Error("image_decode_failed")); };
        image.src = objectUrl;
      });
      var widthSrc = loaded.naturalWidth || loaded.width || 0;
      var heightSrc = loaded.naturalHeight || loaded.height || 0;
      if (!widthSrc || !heightSrc) { URL.revokeObjectURL(objectUrl); return file; }
      var scale = Math.min(1, 1400 / Math.max(widthSrc, heightSrc));
      var width = Math.max(1, Math.round(widthSrc * scale));
      var height = Math.max(1, Math.round(heightSrc * scale));
      var canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      var ctx = canvas.getContext("2d");
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(loaded, 0, 0, width, height);
      URL.revokeObjectURL(objectUrl);
      var blob = await new Promise(function (resolve) {
        canvas.toBlob(resolve, "image/jpeg", 0.85);
      });
      if (!blob) return file;
      return new File([blob], "cover.jpg", { type: "image/jpeg" });
    } catch (e) {
      console.warn("[cover] сжатие в браузере недоступно:", (e && e.message) || e);
      return file;
    }
  }

  /// Расширение обложки по MIME: ключ в Storage остаётся строго ASCII.
  function objectCoverExtension(file) {
    var type = String((file && file.type) || "").toLowerCase();
    if (type.indexOf("png") >= 0) return "png";
    if (type.indexOf("webp") >= 0) return "webp";
    return "jpg";
  }

  /// ASCII-ключ обложки: «{organization_id}/{project_id}-{timestamp}.{ext}».
  /// Имя загружаемого файла не используется никогда (кириллица в ключе ломает
  /// публичную ссылку), поэтому ключ собирается только из чисел и времени.
  function objectCoverKey(projectId, file) {
    var stamp = new Date().toISOString().replace(/[^0-9]/g, "").slice(0, 14);
    return String(num(state.orgId)) + "/" + String(num(projectId)) + "-" + stamp +
      "." + objectCoverExtension(file);
  }

  /// Локальный патч обложки: превью и карточка Кабинета обновляются мгновенно.
  /// V194.8.3: кроме ключа Storage храним публичный `cover_url` (контракт БД).
  function applyProjectCover(projectId, path, stamp, url) {
    var list = Array.isArray(state.projects) ? state.projects : [];
    for (var i = 0; i < list.length; i++) {
      if (num(list[i].id) === num(projectId)) {
        list[i].cover_path = String(path || "");
        list[i].cover_updated_at = stamp || null;
        if (url !== undefined) list[i].cover_url = String(url || "");
      }
    }
  }

  /// V194.8.3 (ТЗ §1.3): обложка пишется в `cover_url` (полная HTTPS-ссылка)
  /// и в `cover_path` (ключ Storage — совместимость с приложением).
  /// Если колонки `cover_url` на инстансе ещё нет, сохраняем только `cover_path`.
  async function saveProjectCoverFields(projectId, patch) {
    var attempt = await sb.from("projects").update(patch)
      .eq("id", num(projectId))
      .eq("organization_id", state.orgId)
      .select("id");
    if (attempt.error && /cover_url/i.test(String(attempt.error.message || ""))) {
      var legacy = Object.assign({}, patch);
      delete legacy.cover_url;
      attempt = await sb.from("projects").update(legacy)
        .eq("id", num(projectId))
        .eq("organization_id", state.orgId)
        .select("id");
    }
    if (attempt.error) throw attempt.error;
    return (attempt.data || []).length > 0;
  }

  /// V194.5.3 (ТЗ §4.1): мягкий сброс обложки объекта.
  async function removeObjectCover(project) {
    if (!project || project.id == null) return;
    // V194.8.3 (ТЗ §3.1): сброс обложки — только при праве на паспорт объекта.
    if (!canEditObjectPassport()) {
      toast("Сбросить обложку может директор, админ или сотрудник с правом управления объектом", 7000);
      return;
    }
    var id = num(project.id);
    var path = String(project.cover_path || "").trim();
    try {
      if (path && !/^https?:/i.test(path)) {
        var del = await sb.storage.from(OBJECT_COVER_BUCKET).remove([path]);
        if (del.error) console.warn("[cover] файл не удалён:", del.error.message);
      }
      // V194.8.3: сброс обложки — `cover_url` и `cover_path` пустой строкой
      // (NOT NULL DEFAULT ''), чтобы в приложении вернулась светлая обложка.
      var stamp = new Date().toISOString();
      var saved = await saveProjectCoverFields(id, {
        cover_url: "", cover_path: "", cover_updated_at: stamp,
      });
      if (!saved) throw new Error("нет прав на объект");
      applyProjectCover(id, "", stamp, "");
      toast("Обложка сброшена — вернулась светлая обложка по умолчанию");
      renderRoute();
    } catch (e) {
      toast("Не удалось сбросить обложку: " + ((e && e.message) || e), 7000);
    }
  }

  /// Компактная «пилюля» активного объекта для всех внутренних разделов.
  function objectSwitcherHtml() {
    var project = activeProject();
    var cover = project ? objectCoverDisplayUrl(project) : "";
    var title = project ? (project.name || "Объект без названия") : "Все объекты";
    var sub = project
      ? [project.city, project.address].filter(function (v) { return String(v || "").trim(); }).join(" · ")
      : "выберите объект из списка";
    return '<div class="object-switcher" id="object-switcher" role="button" tabindex="0">' +
      (cover
        ? '<img src="' + esc(cover) + '" alt="" onerror="this.style.display=\'none\'" />'
        : '<span class="os-ph">' + esc((title || "О").slice(0, 1).toUpperCase()) + "</span>") +
      '<span class="os-text"><span class="os-title">' + esc(title) + "</span>" +
      '<span class="os-sub">' + esc(sub || "без адреса") + "</span></span>" +
      '<span class="os-caret">▾</span></div>';
  }

  /// Заполняет слот пилюли (если раздел её предусмотрел).
  function mountObjectSwitcher() {
    var slot = $("#obj-switcher-slot");
    if (!slot) return;
    // V195.6 (ТЗ §3.1): в шапке модуля объекта — его обои (телефон ↔ сайт).
    var hero = "";
    if (slot.getAttribute("data-hero") === "1") {
      var project = activeProject();
      if (project) hero = objectHeroHtml(project, { kicker: "Модуль объекта" });
    }
    slot.innerHTML = hero + objectSwitcherHtml();
    var node = $("#object-switcher");
    if (node) node.addEventListener("click", openObjectPicker);
  }

  /// Быстрое переключение активного объекта.
  async function openObjectPicker() {
    if (!(state.projects || []).length) await loadProjectsList();
    var list = state.projects || [];
    var rows = list.map(function (project) {
      var cover = objectCoverDisplayUrl(project);
      var active = num(project.id) === num(state.activeProjectId);
      return '<div class="calc-row mt-8" data-pick="' + esc(project.id) + '">' +
        '<div class="cr-icon"><img src="' + esc(cover) +
        '" style="width:30px;height:30px;border-radius:8px;object-fit:cover;" alt="" /></div>' +
        '<div class="cr-main"><div class="cr-title">' + esc(project.name || "Объект") + "</div>" +
        '<div class="cr-sub">' + esc([project.city, project.address].filter(Boolean).join(" · ") || "адрес не задан") + "</div></div>" +
        '<div class="cr-right">' + (active ? pill("Активный", "ok") : "") + "</div></div>";
    }).join("");
    openModal("Активный объект",
      '<div class="flex" style="justify-content:space-between;align-items:center;">' +
      '<span class="small muted">Переключение влияет на «Финансы», «Штаб стройки» и фотоотчёты.</span>' +
      '<button class="btn btn-navy btn-sm" id="obj-new" type="button">+ Создать объект</button></div>' +
      (rows || '<div class="warn-box mt-16">Объектов пока нет — создайте первый.</div>'));
    var createBtn = $("#obj-new");
    if (createBtn) createBtn.addEventListener("click", function () { openObjectEditor(null); });
    $all("[data-pick]").forEach(function (node) {
      node.addEventListener("click", function () {
        setActiveProject(node.getAttribute("data-pick"));
        closeModal();
        renderRoute();
      });
    });
  }

  /// Вкладка «Объекты»: сетка карточек с обложкой, адресом и действиями.
  async function renderObjects(root) {
    root.innerHTML = '<div class="muted">Загрузка объектов…</div>';
    if (!(await requireAuth(root))) return;
    if (orgMissing()) {
      renderNoOrgMode(root, { title: "Объекты недоступны без организации" });
      return;
    }
    await loadProjectsList();
    var list = state.projects || [];
    var cards = list.map(objectCardHtml).join("");
    root.innerHTML =
      '<div class="flex-between" style="gap:10px;align-items:flex-start;">' +
      '<div><h2 class="section-title" style="margin:0;">Объекты организации</h2>' +
      '<p class="section-sub" style="margin:4px 0 0;">Паспорт объекта, обложка в общем облаке, ' +
      "фотоотчёт и LIVE-камера — внутри карточки объекта.</p></div>" +
      '<button class="btn btn-navy" id="obj-create" type="button">+ Создать объект</button></div>' +
      '<div id="obj-switcher-slot" class="mt-16"></div>' +
      (cards
        ? '<div class="objects-grid mt-16">' + cards + "</div>"
        : (state.projectsError
          ? '<div class="warn-box mt-16">' + esc(state.projectsError) + "</div>"
          : '<div class="warn-box mt-16">Объектов пока нет. Создайте первый — он появится и на телефоне, ' +
            "и на сайте у всех сотрудников организации.</div>"));
    mountObjectSwitcher();
    var create = $("#obj-create");
    if (create) create.addEventListener("click", function () { openObjectEditor(null); });
    $all("[data-obj-open]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        location.hash = "#/cabinet/object?id=" + encodeURIComponent(btn.getAttribute("data-obj-open"));
      });
    });
    $all("[data-obj-cover]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        pickObjectCover(btn.getAttribute("data-obj-cover"));
      });
    });
    $all("[data-obj-edit]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var project = (state.projects || []).filter(function (p) {
          return String(p.id) === String(btn.getAttribute("data-obj-edit"));
        })[0];
        openObjectEditor(project || null);
      });
    });
    $all("[data-obj-del]").forEach(function (btn) {
      btn.addEventListener("click", function () { deleteObject(btn.getAttribute("data-obj-del")); });
    });
  }

  function objectCardHtml(project) {
    // V194.8.2 (ТЗ §2): без своего фото — светлая стеклянная обложка.
    var ownCover = objectCoverUrl(project);
    var cover = ownCover || DEFAULT_OBJECT_COVER;
    var camera = String(project.camera_stream_url || "").trim();
    var address = [project.city, project.address].filter(function (v) {
      return String(v || "").trim();
    }).join(", ");
    return '<div class="object-card' + (ownCover ? "" : " project-card--default-cover") + '">' +
      '<div class="oc-cover"><img src="' + esc(cover) + '" alt="" loading="lazy" /></div>' +
      '<div class="oc-body"><div class="oc-title">' + esc(project.name || "Объект") + "</div>" +
      '<div class="oc-sub">' + esc(address || "адрес не задан") + "</div>" +
      '<div class="oc-actions">' +
      (camera ? '<span class="oc-chip">LIVE</span>' : "") +
      '<span class="oc-chip">' + esc(projectStatusTitle(project.status)) + "</span></div>" +
      '<div class="oc-actions">' +
      '<button class="btn btn-navy btn-sm" data-obj-open="' + esc(project.id) + '" type="button">Открыть</button>' +
      (canEditObjectPassport()
        ? '<button class="btn btn-outline btn-sm" data-obj-cover="' + esc(project.id) + '" type="button">Обложка</button>' +
          '<button class="btn btn-outline btn-sm" data-obj-edit="' + esc(project.id) + '" type="button">Изменить</button>'
        : "") +
      (canManageOrg()
        ? '<button class="btn btn-outline btn-sm" data-obj-del="' + esc(project.id) + '" type="button">Удалить</button>'
        : "") +
      "</div></div></div>";
  }

  /// Карточка объекта: паспорт, обложка в облаке, LIVE-камера и фотоотчёт.
  async function renderObjectDetail(root, projectId) {
    root.innerHTML = '<div class="muted">Загрузка объекта…</div>';
    if (!(await requireAuth(root))) return;
    if (orgMissing()) {
      renderNoOrgMode(root, { title: "Паспорт объекта недоступен" });
      return;
    }
    // V194.5.5-C2 (ТЗ §1): любой сбой паспорта показывается блоком с «Повторить»,
    // экран больше не зависает на «Загрузка объекта…».
    try {
      if (!(state.projects || []).length) await loadProjectsList();
      var project = (state.projects || []).filter(function (p) {
        return String(p.id) === String(projectId);
      })[0] || null;
    if (!project) {
      renderFailure(root, "Объект не найден",
        "Объект недоступен этой организации: он удалён либо привязан к другой компании.",
        function () { renderObjectDetail(root, projectId); });
      return;
    }
    setActiveProject(project.id);
    var cover = objectCoverDisplayUrl(project);
    var camera = String(project.camera_stream_url || "").trim();
    var mediaRes = await sb.from("project_media")
      .select("id, project_id, organization_id, file_path, remote_url, media_type, " +
        "stage_name, capture_date, created_at, comment")
      .eq("project_id", num(project.id))
      .eq("organization_id", state.orgId)
      .order("id", { ascending: false }).limit(24);
    if (mediaRes && mediaRes.error) throw mediaRes.error;
    var media = (mediaRes && mediaRes.data) || [];
    var photos = media.filter(function (row) {
      return String(row.media_type || "image").indexOf("video") < 0;
    });
    var gallery = photos.map(function (row, index) {
      var url = String(row.remote_url || "").trim();
      var path = String(row.file_path || "").trim();
      return '<div class="oc-thumb" data-photo="' + index + '" data-path="' + esc(path) + '">' +
        (url ? '<img src="' + esc(url) + '" alt="" />' : '<span class="oc-thumb-ph">📷</span>') +
        '<span class="small muted">' + esc(String(row.capture_date || row.created_at || "").slice(0, 10)) +
        "</span></div>";
    }).join("");
    // V194.5.5-C2: плитки фотоотчёта объявлены явно — раньше переменная
    // `mediaTiles` отсутствовала, ReferenceError оставлял экран на «Загрузка объекта…».
    var mediaTiles = photos.slice(0, 6).map(function (row) {
      var tileUrl = String(row.remote_url || "").trim();
      var tilePath = String(row.file_path || "").trim();
      return '<div class="oc-thumb" data-photo="' + photos.indexOf(row) +
        '" data-path="' + esc(tilePath) + '">' +
        (tileUrl ? '<img src="' + esc(tileUrl) + '" alt="" />' : '<span class="oc-thumb-ph">📷</span>') +
        "</div>";
    }).join("");
    root.innerHTML =
      '<div class="flex-between" style="gap:10px;align-items:flex-start;">' +
      '<div><a class="small muted" href="#/cabinet/objects">← Все объекты</a>' +
      '<h2 class="section-title" style="margin:2px 0 0;">' + esc(project.name || "Объект") + "</h2>" +
      '<p class="section-sub" style="margin:4px 0 0;">' +
      esc([project.city, project.address].filter(Boolean).join(", ") || "адрес не задан") + "</p></div>" +
      '<div class="flex">' +
      (canEditObjectPassport()
        ? '<button class="btn btn-outline btn-sm" id="obj-cover" type="button">Обложка</button>'
        : '<span class="small muted">Паспорт доступен только для просмотра</span>') +
      "</div></div>" +
      '<div id="obj-switcher-slot" class="mt-16"></div>' +
      '<div class="grid grid-2 mt-16">' +
      '<div class="card"><div class="oc-cover oc-cover--detail" id="obj-cover-preview">' +
        '<img src="' + esc(cover) + '" alt="" />' +
        (canEditObjectPassport()
          ? '<div class="oc-cover-actions">' +
            '<button class="btn btn-navy btn-sm" id="obj-cover-replace" type="button">Сменить обложку</button>' +
            '<button class="btn btn-danger btn-sm" id="obj-cover-remove" type="button">Сбросить обложку</button>' +
            "</div>"
          : "") + "</div>" +
      '<p class="small muted mt-8">Обложка 16:9 (JPG/PNG/WebP) хранится в общем облаке организации ' +
      "и сразу обновляется в карточке Кабинета, приложении и на сайте.</p></div>" +
      '<div class="card"><div class="flex-between"><h3 style="margin:0 0 6px;">Паспорт объекта</h3>' +
      (canEditObjectPassport()
        ? '<button class="btn btn-outline btn-sm" id="obj-edit" type="button">Редактировать</button>'
        : "") + "</div>" +
      passportRow("Статус", projectStatusTitle(project.status)) +
      passportRow("Заказчик", project.client) +
      passportRow("Подрядчик", project.contractor) +
      passportRow("Проектировщик", project.designer) +
      passportRow("Технадзор", project.supervision) +
      passportRow("Бюджет", project.budget ? money(project.budget) : "") +
      // V194.1 (ТЗ §1.1): реквизиты договора — шапки КС-2/КС-3 заполняются сами.
      passportRow("Договор подряда", [project.contract_number, project.contract_date]
        .filter(Boolean).join(" от ")) +
      passportRow("Инвестор", project.investor_name) +
      passportRow("Заказчик (юрлицо)", [project.customer_name, project.customer_inn
        ? "ИНН " + project.customer_inn : ""].filter(Boolean).join(", ")) +
      passportRow("Подрядчик (юрлицо)", [project.contractor_name, project.contractor_inn
        ? "ИНН " + project.contractor_inn : ""].filter(Boolean).join(", ")) +
      passportRow("Ставка НДС актов", project.vat_rate == null ? "" :
        (num(project.vat_rate) > 0 ? String(num(project.vat_rate)) + "%" : "Без НДС")) +
      "</div></div>" +
      '<div class="grid grid-2 mt-16">' +
      '<div class="card"><div class="flex-between"><h3 style="margin:0;">LIVE-камера объекта</h3>' +
      '<button class="btn btn-outline btn-sm" id="obj-camera" type="button">' +
      (camera ? "Изменить ссылку" : "Добавить камеру") + "</button></div>" +
      (camera ? cameraBlock(camera) :
        '<p class="small muted mt-8">Ссылка на поток не задана. Добавьте её — поток появится и в приложении, ' +
        "и на сайте.</p>") + "</div>" +
      '<div class="card"><div class="flex-between"><h3 style="margin:0;">Фотоотчёт объекта</h3>' +
      '<label class="btn btn-navy btn-sm" for="obj-photo" style="cursor:pointer;">+ Добавить фото / видео</label>' +
      '<input id="obj-photo" type="file" accept="image/*,video/*" class="hidden" multiple /></div>' +
      (mediaTiles
        ? '<div class="oc-media-grid">' + mediaTiles + "</div>" +
          (media.length > 6
            ? '<div class="mt-8"><button class="btn btn-outline btn-sm" id="obj-photos-all" type="button">' +
              "Показать все " + media.length + " фото</button></div>"
            : "")
        : '<p class="small muted mt-8">Фотографий пока нет — добавьте первые кадры с площадки.</p>') +
      "</div></div>" +
      // V194.5.5-C2 (ТЗ §2): опасная зона Паспорта — только владелец/директор.
      (canManageOrg()
        ? '<div class="card danger-zone mt-16"><h3 style="margin:0 0 6px;">Опасная зона</h3>' +
          '<p class="small muted">Удаление объекта необратимо: паспорт, фотоотчёт и обложка исчезнут ' +
          "у всех сотрудников организации и в мобильном приложении. Сметы и расчёты остаются " +
          "в архиве организации.</p>" +
          '<button class="btn btn-danger" id="obj-delete" type="button">Удалить объект</button></div>'
        : "");
    mountObjectSwitcher();
    var editBtn = $("#obj-edit");
    if (editBtn) editBtn.addEventListener("click", function () { openObjectEditor(project); });
    var coverBtn = $("#obj-cover");
    if (coverBtn) coverBtn.addEventListener("click", function () { pickObjectCover(project.id); });
    // V194.5.3 (ТЗ §4.1): замена и мягкое удаление обложки прямо в карточке.
    var replaceCoverBtn = $("#obj-cover-replace");
    if (replaceCoverBtn) replaceCoverBtn.addEventListener("click", function () { pickObjectCover(project.id); });
    var removeCoverBtn = $("#obj-cover-remove");
    if (removeCoverBtn) removeCoverBtn.addEventListener("click", function () { removeObjectCover(project); });
    // V194.5.5-C2 (ТЗ §2): удаление объекта из Паспорта (владелец/директор).
    var objDeleteBtn = $("#obj-delete");
    if (objDeleteBtn) objDeleteBtn.addEventListener("click", function () { deleteObject(project.id); });
    var camBtn = $("#obj-camera");
    if (camBtn) camBtn.addEventListener("click", function () { openObjectEditor(project, true); });
    var photoInput = $("#obj-photo");
    if (photoInput) {
      photoInput.addEventListener("change", function (event) {
        uploadObjectPhotos(project, event.target.files);
        event.target.value = "";
      });
    }
    $all("[data-photo]").forEach(function (node) {
      node.addEventListener("click", function () { openObjectPhoto(node.getAttribute("data-path")); });
    });
    // V194.5.3 (ТЗ §4.2): все медиа объекта одной лентой.
    var allPhotosBtn = $("#obj-photos-all");
    if (allPhotosBtn) {
      allPhotosBtn.addEventListener("click", function () {
        openModal("Фотоотчёт объекта · " + media.length,
          '<div class="objects-grid" style="grid-template-columns:repeat(auto-fill,minmax(120px,1fr));">' +
          gallery + "</div>");
        $all("[data-photo]").forEach(function (node) {
          node.addEventListener("click", function () { openObjectPhoto(node.getAttribute("data-path")); });
        });
      });
    }
    } catch (err) {
      console.error("[object] паспорт не загрузился:", err);
      var reason = (err && err.message) ? err.message : String(err);
      renderFailure(root, "Паспорт объекта не загрузился",
        reason + ". Проверьте соединение и повторите — данные объекта не изменены.",
        function () { renderObjectDetail(root, projectId); });
    }
  }

  function passportRow(label, value) {
    var text = String(value == null ? "" : value).trim();
    return '<div class="rights-row"><span class="muted">' + esc(label) + "</span><span>" +
      esc(text || "—") + "</span></div>";
  }

  function cameraBlock(url) {
    var lower = url.toLowerCase();
    var body = lower.indexOf(".mp4") >= 0
      ? '<video src="' + esc(url) + '" controls playsinline style="width:100%;border-radius:12px;"></video>'
      : '<iframe src="' + esc(url) + '" allow="autoplay; fullscreen" ' +
        'style="width:100%;height:46vh;border:0;border-radius:12px;background:#0F172A;"></iframe>';
    return '<div class="mt-8">' + body +
      '<p class="small muted mt-8">Ссылка: ' + esc(url) + "</p></div>";
  }

  async function openObjectPhoto(path) {
    if (!path) { toast("У фото нет файла в облаке"); return; }
    var signed = await sb.storage.from("project_media").createSignedUrl(path, 3600);
    if (signed.error) { toast("Не удалось открыть фото: " + signed.error.message); return; }
    openModal("Фото объекта",
      '<img src="' + esc(signed.data.signedUrl) + '" alt="" style="width:100%;border-radius:12px;" />');
  }

  /// Паспорт объекта: создание и редактирование (камера — отдельным акцентом).
  /// V194.8.3 (ТЗ §3.3): все поля контракта `public.projects`; юрлица
  /// заказчика и подрядчика заполняются по ИНН через DaData.
  function openObjectEditor(project, focusCamera) {
    var isEdit = !!project;
    var data = project || {};
    var vatCurrent = data.vat_rate == null ? 22 : num(data.vat_rate);
    var vatRates = [22, 20, 10, 0];
    if (vatRates.indexOf(vatCurrent) < 0) vatRates.push(vatCurrent);
    openModal(isEdit ? "Паспорт объекта" : "Новый объект",
      '<label class="field"><span>Название объекта</span>' +
      '<input type="text" id="ob-name" value="' + esc(data.name || "") + '" placeholder="ЖК «Северный», секция 1" /></label>' +
      '<div class="grid grid-2 mt-8">' +
      '<label class="field"><span>Город</span><input type="text" id="ob-city" value="' + esc(data.city || "") + '" /></label>' +
      '<label class="field"><span>Адрес объекта</span><input type="text" id="ob-address" value="' + esc(data.address || "") + '" /></label>' +
      '<label class="field"><span>Статус</span><select id="ob-status">' +
      PROJECT_STATUSES.map(function (row) {
        return '<option value="' + row.code + '"' +
          (projectStatusCode(data.status) === row.code ? " selected" : "") + ">" +
          esc(row.title) + "</option>";
      }).join("") + "</select></label>" +
      '<label class="field"><span>Бюджет, ₽</span><input type="number" step="0.01" id="ob-budget" value="' +
      (num(data.budget) || 0) + '" /></label>' +
      '<label class="field"><span>Заказчик (представитель)</span><input type="text" id="ob-client" value="' + esc(data.client || "") + '" /></label>' +
      '<label class="field"><span>Подрядчик (представитель)</span><input type="text" id="ob-contractor" value="' + esc(data.contractor || "") + '" /></label>' +
      '<label class="field"><span>Проектировщик</span><input type="text" id="ob-designer" value="' + esc(data.designer || "") + '" /></label>' +
      '<label class="field"><span>Технадзор</span><input type="text" id="ob-supervision" value="' + esc(data.supervision || "") + '" /></label>' +
      '<label class="field"><span>Инвестор</span><input type="text" id="ob-investor" value="' + esc(data.investor_name || "") + '" /></label>' +
      '<label class="field"><span>Договор подряда №</span><input type="text" id="ob-contract-number" value="' + esc(data.contract_number || "") + '" placeholder="14/2026" /></label>' +
      '<label class="field"><span>Дата договора</span><input type="date" id="ob-contract-date" value="' +
      esc((data.contract_date || "").toString().slice(0, 10)) + '" /></label>' +
      '<label class="field"><span>Ставка НДС актов</span><select id="ob-vat">' +
      vatRates.map(function (rate) {
        return '<option value="' + rate + '"' + (vatCurrent === rate ? " selected" : "") + ">" +
          (rate > 0 ? rate + "%" : "Без НДС") + "</option>";
      }).join("") + "</select></label>" +
      "</div>" +
      '<h4 class="mt-16" style="margin-bottom:6px;font-size:13px;">Заказчик — юрлицо</h4>' +
      '<div class="grid grid-2">' +
      '<label class="field"><span>Наименование</span><input type="text" id="ob-customer-name" value="' + esc(data.customer_name || "") + '" /></label>' +
      '<label class="field"><span>ИНН</span><span class="inn-row">' +
      '<input type="text" id="ob-customer-inn" value="' + esc(data.customer_inn || "") + '" inputmode="numeric" placeholder="10 или 12 цифр" />' +
      '<button class="btn btn-outline btn-sm" id="ob-customer-inn-fill" type="button">Заполнить по ИНН</button>' +
      "</span></label></div>" +
      '<h4 class="mt-8" style="margin-bottom:6px;font-size:13px;">Подрядчик — юрлицо</h4>' +
      '<div class="grid grid-2">' +
      '<label class="field"><span>Наименование</span><input type="text" id="ob-contractor-name" value="' + esc(data.contractor_name || "") + '" /></label>' +
      '<label class="field"><span>ИНН</span><span class="inn-row">' +
      '<input type="text" id="ob-contractor-inn" value="' + esc(data.contractor_inn || "") + '" inputmode="numeric" placeholder="10 или 12 цифр" />' +
      '<button class="btn btn-outline btn-sm" id="ob-contractor-inn-fill" type="button">Заполнить по ИНН</button>' +
      "</span></label></div>" +
      '<div class="small" id="ob-inn-status" style="min-height:16px;color:#1D4ED8;"></div>' +
      '<label class="field mt-8"><span>Ссылка на LIVE-камеру (HLS/MP4/iframe)</span>' +
      '<input type="text" id="ob-camera" value="' + esc(data.camera_stream_url || "") + '" placeholder="https://…" /></label>' +
      '<div class="mt-16 flex"><button class="btn btn-navy" id="ob-save" type="button">' +
      (isEdit ? "Сохранить" : "Создать объект") + "</button>" +
      '<button class="btn btn-outline" id="ob-cancel" type="button">Отмена</button>' +
      (isEdit ? '<span class="small muted">Изменения сразу видны в приложении</span>' : "") + "</div>");
    var nameField = $("#ob-name");
    if (nameField && (focusCamera || !isEdit)) {
      (focusCamera ? $("#ob-camera") : nameField).focus();
    }
    var cancelBtn = $("#ob-cancel");
    if (cancelBtn) cancelBtn.addEventListener("click", function () { closeModal(true); });
    var customerInnBtn = $("#ob-customer-inn-fill");
    if (customerInnBtn) customerInnBtn.addEventListener("click", function () {
      fillObjectLegalByInn("customer");
    });
    var contractorInnBtn = $("#ob-contractor-inn-fill");
    if (contractorInnBtn) contractorInnBtn.addEventListener("click", function () {
      fillObjectLegalByInn("contractor");
    });
    var saving = false;
    var saveBtn = $("#ob-save");
    if (!saveBtn) return;
    saveBtn.addEventListener("click", async function () {
      // V194.8.3: защита от двойного клика — «Сохраняем…» до ответа сервера.
      if (saving) return;
      var payload = {
        name: String(($("#ob-name") || {}).value || "").trim(),
        city: String(($("#ob-city") || {}).value || "").trim(),
        address: String(($("#ob-address") || {}).value || "").trim(),
        client: String(($("#ob-client") || {}).value || "").trim(),
        contractor: String(($("#ob-contractor") || {}).value || "").trim(),
        designer: String(($("#ob-designer") || {}).value || "").trim(),
        supervision: String(($("#ob-supervision") || {}).value || "").trim(),
        budget: num(($("#ob-budget") || {}).value),
        // V194.8.3: статус — код active/paused/completed/archived (единый с Flutter).
        status: projectStatusCode(($("#ob-status") || {}).value),
        camera_stream_url: String(($("#ob-camera") || {}).value || "").trim(),
        contract_number: String(($("#ob-contract-number") || {}).value || "").trim(),
        contract_date: String(($("#ob-contract-date") || {}).value || "").trim() || null,
        investor_name: String(($("#ob-investor") || {}).value || "").trim(),
        customer_name: String(($("#ob-customer-name") || {}).value || "").trim(),
        customer_inn: String(($("#ob-customer-inn") || {}).value || "").replace(/\D+/g, ""),
        contractor_name: String(($("#ob-contractor-name") || {}).value || "").trim(),
        contractor_inn: String(($("#ob-contractor-inn") || {}).value || "").replace(/\D+/g, ""),
        vat_rate: num(($("#ob-vat") || {}).value),
        organization_id: state.orgId,
      };
      if (!payload.name) { toast("Укажите название объекта"); return; }
      saving = true;
      saveBtn.disabled = true;
      saveBtn.textContent = "Сохраняем…";
      try {
        var res = isEdit
          ? await sb.from("projects").update(payload)
            .eq("id", num(project.id))
            .eq("organization_id", state.orgId)
            .select("id")
          : await sb.from("projects").insert(payload).select("id").maybeSingle();
        if (res.error) throw res.error;
        if (isEdit && !(res.data || []).length) {
          throw new Error("нет прав на изменение объекта");
        }
        closeModal(true);
        await loadProjectsList();
        if (!isEdit && res.data && res.data.id) setActiveProject(res.data.id);
        toast(isEdit ? "Паспорт объекта сохранён" : "Объект создан");
        renderRoute();
      } catch (err) {
        toast("Не удалось сохранить объект: " + ((err && err.message) || err), 8000);
      } finally {
        saving = false;
        if (document.body.contains(saveBtn)) {
          saveBtn.disabled = false;
          saveBtn.textContent = isEdit ? "Сохранить" : "Создать объект";
        }
      }
    });
  }

  /// V194.8.3 (ТЗ §3.3): автозаполнение юрлица по ИНН (registration-gateway,
  /// action lookup_inn → DaData: наименование, ИНН, КПП, ОГРН, город/адрес).
  async function fillObjectLegalByInn(kind) {
    var prefix = kind === "contractor" ? "ob-contractor" : "ob-customer";
    var innNode = $("#" + prefix + "-inn");
    var nameNode = $("#" + prefix + "-name");
    var cityNode = $("#ob-city");
    var addressNode = $("#ob-address");
    var statusNode = $("#ob-inn-status");
    var button = $("#" + prefix + "-inn-fill");
    var inn = String((innNode && innNode.value) || "").replace(/\D+/g, "");
    if (inn.length !== 10 && inn.length !== 12) {
      if (statusNode) statusNode.textContent = "ИНН — 10 цифр у юрлица или 12 у ИП";
      return;
    }
    if (button) { button.disabled = true; button.textContent = "Проверяем ИНН…"; }
    if (statusNode) statusNode.textContent = "Проверяем ИНН в DaData…";
    try {
      var data = await invokeRegistration({ action: "lookup_inn", inn: inn });
      if (!data || data.ok !== true) {
        if (statusNode) {
          statusNode.textContent = (data && (data.message || data.error)) || "ИНН не проверен";
        }
        return;
      }
      if (nameNode && data.name) nameNode.value = String(data.name);
      if (innNode && data.inn) innNode.value = String(data.inn);
      if (addressNode && data.address && !String(addressNode.value || "").trim()) {
        addressNode.value = String(data.address);
      }
      if (cityNode && data.city && !String(cityNode.value || "").trim()) {
        cityNode.value = String(data.city);
      }
      var details = [];
      if (data.name) details.push(String(data.name));
      if (data.inn) details.push("ИНН " + data.inn);
      if (data.kpp) details.push("КПП " + data.kpp);
      if (data.ogrn) details.push("ОГРН " + data.ogrn);
      if (data.address) details.push(String(data.address));
      if (statusNode) {
        statusNode.textContent = data.manual_fill
          ? "DaData недоступна — введите наименование вручную"
          : details.filter(Boolean).join(" · ");
      }
      toast(kind === "contractor" ? "Подрядчик заполнен по ИНН" : "Заказчик заполнен по ИНН");
    } catch (err) {
      if (statusNode) {
        statusNode.textContent = "DaData недоступна: " + ((err && err.message) || err);
      }
    } finally {
      if (button && document.body.contains(button)) {
        button.disabled = false;
        button.textContent = "Заполнить по ИНН";
      }
    }
  }

  /// Выбор и загрузка общей обложки объекта в бакет object_covers.
  function pickObjectCover(projectId) {
    var input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.addEventListener("change", function () {
      var file = input.files && input.files[0];
      if (file) uploadObjectCover(projectId, file);
    });
    input.click();
  }

  /// V194.5.5-C2 (ТЗ §2): загрузка обложки JPG/PNG/WebP со строго ASCII-ключом.
  async function uploadObjectCover(projectId, file) {
    var id = num(projectId);
    if (!id || !state.orgId) { toast("Объект или организация не определены"); return; }
    if (!file) return;
    var name = String(file.name || "").toLowerCase();
    var type = String(file.type || "").toLowerCase();
    var allowed = type.indexOf("image/jpeg") >= 0 || type.indexOf("image/png") >= 0 ||
      type.indexOf("image/webp") >= 0 || /\.(jpe?g|png|webp)$/.test(name);
    if (!allowed) { toast("Обложка — только JPG, PNG или WebP", 6000); return; }
    if (!canEditObjectPassport()) {
      toast("Менять обложку может директор, админ или сотрудник с правом управления объектом", 7000);
      return;
    }
    // V194.8.3 (ТЗ §3.2): сжатие в браузере (1400 px, JPEG 0.85) перед загрузкой.
    var packed = await compressCoverImage(file);
    var key = objectCoverKey(id, packed);
    if (!/^[\x20-\x7E]+$/.test(key)) { toast("Ключ файла обложки должен быть ASCII"); return; }
    var previous = "";
    (state.projects || []).forEach(function (row) {
      if (num(row.id) === id) previous = String(row.cover_path || "").trim();
    });
    toast("Загружаем обложку…");
    try {
      var up = await sb.storage.from(OBJECT_COVER_BUCKET)
        .upload(key, packed, {
          upsert: true,
          contentType: packed.type || "image/jpeg",
          cacheControl: "0",
        });
      if (up.error) throw up.error;
      var stamp = new Date().toISOString();
      // V194.8.3 (ТЗ §1.3): публичная HTTPS-ссылка в projects.cover_url.
      var publicRes = sb.storage.from(OBJECT_COVER_BUCKET).getPublicUrl(key);
      var publicUrl = String((publicRes && publicRes.data && publicRes.data.publicUrl) || "");
      var saved = await saveProjectCoverFields(id, {
        cover_url: publicUrl,
        cover_path: key,
        cover_updated_at: stamp,
      });
      if (!saved) {
        throw new Error("путь обложки не сохранён: нет прав на объект");
      }
      // Мгновенное обновление превью и карточки Кабинета без ожидания сети.
      applyProjectCover(id, key, stamp, publicUrl);
      renderRoute();
      toast("Обложка обновлена — её видят все сотрудники организации");
      if (previous && previous !== key) {
        try { await sb.storage.from(OBJECT_COVER_BUCKET).remove([previous]); } catch (e2) {}
      }
    } catch (e) {
      toast("Ошибка загрузки обложки: " + ((e && e.message) || e), 7000);
    }
  }

  /// Фотографии объекта: Storage project_media + запись в project_media.
  async function uploadObjectPhotos(project, files) {
    if (!project || !files || !files.length) return;
    var total = 0;
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      var path = state.orgId + "/" + num(project.id) + "/" + (i + 1) + "_" +
        makeSafeStorageFileName(file.name || "photo.jpg");
      try {
        var up = await sb.storage.from("project_media")
          .upload(path, file, { upsert: true, contentType: file.type || "image/jpeg" });
        if (up.error) { toast("Фото не загружено: " + up.error.message, 7000); continue; }
        var ins = await sb.from("project_media").insert({
          project_id: num(project.id),
          organization_id: state.orgId,
          file_path: path,
          media_type: "image",
          stage_name: "",
          capture_date: new Date().toISOString().slice(0, 10),
          author_name: (state.profile && (state.profile.full_name || state.profile.name)) || "",
          author_id: state.userId || null,
          comment: "",
        });
        if (ins.error) { toast("Запись фото не сохранена: " + ins.error.message, 7000); continue; }
        total++;
      } catch (e) {
        toast("Ошибка загрузки фото: " + e, 7000);
      }
    }
    if (total) {
      toast("Фотоотчёт объекта пополнен: " + total);
      renderRoute();
    }
  }

  /// V194.5.5-C2 (ТЗ §2): удаление объекта из Паспорта с подтверждением.
  /// Доступно владельцу платформы и директору организации (RLS projects_delete_org).
  function deleteObject(projectId) {
    var id = num(projectId);
    if (!id) return;
    if (!canManageOrg()) {
      toast("Удалить объект может только владелец или директор организации");
      return;
    }
    var project = (state.projects || []).filter(function (row) {
      return num(row.id) === id;
    })[0] || null;
    var expected = String((project && project.name) || "").trim();
    openModal("Удаление объекта",
      '<p class="small">Объект «' + esc(expected || "без названия") + '» и его фотоотчёт исчезнут ' +
      "у всех сотрудников организации и в мобильном приложении. Сметы и расчёты остаются в архиве.</p>" +
      '<label class="field mt-8"><span>Введите название объекта для подтверждения</span>' +
      '<input type="text" id="del-object-name" autocomplete="off" placeholder="' +
      esc(expected) + '" /></label>' +
      '<div class="small" id="del-object-error" style="color:#B91C1C;min-height:18px;"></div>' +
      '<div class="mt-16 flex"><button class="btn btn-danger" id="del-object-submit" type="button">' +
      "Удалить объект</button>" +
      '<button class="btn btn-outline" id="del-object-cancel" type="button">Отмена</button></div>');
    var cancel = $("#del-object-cancel");
    if (cancel) cancel.addEventListener("click", closeModal);
    var field = $("#del-object-name");
    if (field) field.focus();
    var submit = $("#del-object-submit");
    if (submit) {
      submit.addEventListener("click", function () {
        var typed = String(($("#del-object-name") || {}).value || "").trim();
        var errorNode = $("#del-object-error");
        if (expected && typed.toLowerCase() !== expected.toLowerCase()) {
          if (errorNode) errorNode.textContent = "Название не совпадает — объект не удалён";
          return;
        }
        deleteProjectObject(id, project);
      });
    }
  }

  /// Каскадное удаление: фотоотчёт и файлы → запись объекта. FK/RLS объясняются словами.
  async function deleteProjectObject(id, project) {
    var btn = $("#del-object-submit");
    var errorNode = $("#del-object-error");
    if (btn) { btn.disabled = true; btn.textContent = "Удаляем…"; }
    if (errorNode) errorNode.textContent = "";
    try {
      var mediaRes = await sb.from("project_media")
        .select("id, file_path")
        .eq("project_id", id)
        .eq("organization_id", state.orgId)
        .limit(1000);
      if (mediaRes.error) throw mediaRes.error;
      var media = mediaRes.data || [];
      if (media.length) {
        var mediaDel = await sb.from("project_media").delete()
          .eq("project_id", id)
          .eq("organization_id", state.orgId);
        if (mediaDel.error) throw mediaDel.error;
        var paths = media.map(function (row) {
          return String(row.file_path || "").trim();
        }).filter(Boolean);
        if (paths.length) {
          try { await sb.storage.from("project_media").remove(paths); } catch (e2) {}
        }
      }
      var del = await sb.from("projects").delete()
        .eq("id", id)
        .eq("organization_id", state.orgId)
        .select("id");
      if (del.error) throw del.error;
      if (!(del.data || []).length) {
        throw new Error("нет прав на удаление или объект уже удалён");
      }
      var coverPath = String((project && project.cover_path) || "").trim();
      if (coverPath) {
        try { await sb.storage.from(OBJECT_COVER_BUCKET).remove([coverPath]); } catch (e3) {}
      }
      state.projects = (state.projects || []).filter(function (row) {
        return num(row.id) !== id;
      });
      if (num(state.activeProjectId) === id) {
        state.activeProjectId = state.projects.length ? num(state.projects[0].id) : 0;
        try { localStorage.setItem("np_active_project", String(state.activeProjectId)); } catch (e4) {}
      }
      closeModal();
      toast("Объект удалён");
      try { await loadProjectsList(); } catch (e5) { /* список обновит Кабинет */ }
      location.hash = "#/cabinet";
      renderRoute();
    } catch (e) {
      var text = String((e && e.message) || e);
      var hint = text;
      if ((e && e.code === "23503") || text.indexOf("violates foreign key") >= 0) {
        hint = "объект связан с документами организации — сначала удалите сметы, ГПР и акты";
      } else if ((e && e.code === "42501") || text.indexOf("row-level security") >= 0 ||
        text.indexOf("permission") >= 0 || text.indexOf("нет прав") >= 0) {
        hint = "недостаточно прав: удаляет владелец или директор организации";
      }
      var message = "Объект не удалён: " + hint;
      if (errorNode) errorNode.textContent = message;
      else toast(message, 8000);
      if (btn) { btn.disabled = false; btn.textContent = "Удалить объект"; }
    }
  }

  /// Пользовательское соглашение (оферта) и статус расчётов ИИ.
  function renderLegal(root) {
    root.innerHTML =
      '<article class="card legal-body" style="max-width:900px;margin:0 auto;">' +
      "<h2 class=\"section-title\" style=\"margin-top:0;\">Пользовательское соглашение (Оферта)</h2>" +
      '<p class="small muted">Редакция V193.10 · сервис «НейроПлан» (neyroplan.ru)</p>' +
      "<h3>1. Предмет соглашения</h3>" +
      "<p>Сервис предоставляет программные инструменты обработки документов: разбор смет и проектной " +
      "документации, формирование ведомостей объёмов, справочных рыночных цен, себестоимости и " +
      "коммерческих предложений. Сервис не оказывает услуги проектирования, экспертизы или " +
      "сметного нормирования в смысле Градостроительного кодекса РФ.</p>" +
      "<h3>2. Ограничение ответственности и статус расчётов ИИ</h3>" +
      "<p><strong>Все расчёты объёмов, себестоимости, рыночных цен и КП, формируемые сервисом, носят " +
      "исключительно справочно-информационный характер.</strong> Они не являются проектной или " +
      "сметной экспертизой, не имеют юридической силы и <strong>требуют обязательной проверки " +
      "специалистом ПТО/сметчиком до подписания договоров, актов и иных документов</strong>.</p>" +
      "<p>Правообладатель не несёт ответственности за прямые и косвенные убытки, упущенную выгоду, " +
      "штрафы и иные последствия, возникшие при использовании расчётов без профессиональной проверки, " +
      "а также за решения, принятые на их основе.</p>" +
      "<h3>3. Исходные данные</h3>" +
      "<p>Ответственность за полноту, актуальность и достоверность загружаемых документов несёт " +
      "пользователь. Качество распознавания сканов и чертежей зависит от исходного файла.</p>" +
      "<h3>4. Персональные данные</h3>" +
      "<p>Обработка персональных данных выполняется в объёме, необходимом для работы сервиса, " +
      "в соответствии с 152-ФЗ; анонимная статистика посещений не содержит ФИО и контактов.</p>" +
      "<h3>5. Принятие условий</h3>" +
      '<p>Использование сервиса означает согласие с настоящей Офертой. ' +
      '<a href="#/">Вернуться на главную</a> · <a href="#/cabinet/objects">В кабинет</a></p>' +
      "</article>";
  }

  // ═════════ V194.2 (ТЗ §2): рабочая смета, материалы и «Сверх сметы» ═════════
  // Единый источник — те же таблицы, что у Flutter: work_statement_items,
  // finance_transactions (work_item_id/off_budget_type), material_requests.
  var WS_TABS = [
    { key: "works", label: "Работы" },
    { key: "materials", label: "Материалы" },
    { key: "offbudget", label: "Сверх сметы" },
  ];
  var WS_OFF_LABELS = { consumables: "Расходники / Малоценка", extra_works: "Допработы" };
  var WS_REQ_STATUS = { new: "Новая", in_progress: "В закупке", delivered: "На объекте", cancelled: "Отменена" };

  function wsNum(value) {
    var parsed = Number(String(value == null ? "" : value).replace(",", "."));
    return isFinite(parsed) ? parsed : 0;
  }

  function wsProjectName() {
    var row = (state.projects || []).filter(function (p) {
      return num(p.id) === num(state.activeProjectId);
    })[0];
    return row ? String(row.name || "") : "";
  }

  function wsItems(kind) {
    return (state.wsItems || []).filter(function (item) {
      return String(item.item_type || "work") === kind;
    });
  }

  function wsToBuy(item) {
    var need = wsNum(item.plan_qty) - wsNum(item.purchased_qty);
    return need > 0 ? need : 0;
  }

  async function renderWorks(root) {
    root.innerHTML = '<div class="muted">Загрузка рабочей сметы…</div>';
    if (!(await requireAuth(root))) return;
    if (!(state.projects || []).length) await loadProjectsList();
    if (!state.wsTab) state.wsTab = "works";
    if (!state.wsSelected) state.wsSelected = {};
    if (!state.wsMaterialView) state.wsMaterialView = "sections";
    if (state.wsOffFilter === undefined) state.wsOffFilter = "";
    var projectId = num(state.activeProjectId) || 0;
    if (!projectId) {
      root.innerHTML = '<div class="card"><h3>Объект не выбран</h3>' +
        '<p class="small muted">Выберите объект в разделе «Объекты», чтобы вести рабочую смету.</p></div>';
      return;
    }
    var itemsRes = await sb.from("work_statement_items").select("*")
      .eq("organization_id", state.orgId).eq("project_id", projectId)
      .order("sort_order", { ascending: true }).limit(2000);
    var finRes = await sb.from("finance_transactions").select("*")
      .eq("organization_id", state.orgId).eq("project_id", projectId)
      .order("date", { ascending: false }).limit(1000);
    var reqRes = await sb.from("material_requests").select("*")
      .eq("organization_id", state.orgId).eq("project_id", projectId)
      .order("request_number", { ascending: false }).limit(200);
    state.wsItems = itemsRes.data || [];
    state.wsFin = finRes.data || [];
    state.wsRequests = reqRes.data || [];
    // V195.6 (ТЗ §3.4): обои объекта — атмосферный фон «Рабочей сметы»;
    // карточки и таблицы лежат поверх как матовые стеклянные панели.
    var workProject = activeProject();
    var workCover = objectCoverUrl(workProject);
    root.innerHTML = '<div class="np-work-bg' + (workCover ? " has-cover" : "") + '"' +
      (workCover ? ' style="--np-cover-url:url(&quot;' + esc(workCover) + '&quot;)"' : "") +
      ">" + objectSectionNav("works") + wsHeaderHtml() + wsTabsHtml() +
      '<div id="ws-body" class="mt-16"></div></div>';
    $all("[data-ws-tab]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.wsTab = btn.getAttribute("data-ws-tab");
        renderRoute();
      });
    });
    wsRenderBody();
    var reqBtn = $("#ws-requests");
    if (reqBtn) reqBtn.addEventListener("click", wsOpenRequests);
    var offBtn = $("#ws-off-add");
    if (offBtn) offBtn.addEventListener("click", wsOpenOffBudget);
    // V194.5.6-B (ТЗ §1): очистка, применение другой сметы, разворот разделов.
    var applyBtn = $("#ws-apply");
    if (applyBtn) applyBtn.addEventListener("click", wsOpenApplyEstimate);
    var clearBtn = $("#ws-clear");
    if (clearBtn) clearBtn.addEventListener("click", function () { wsClearStatement(false); });
    var expandBtn = $("#ws-expand-all");
    if (expandBtn) {
      expandBtn.addEventListener("click", function () {
        state.wsExpandAll = true;
        wsToggleGroups(true);
      });
    }
    var collapseBtn = $("#ws-collapse-all");
    if (collapseBtn) {
      collapseBtn.addEventListener("click", function () {
        state.wsExpandAll = false;
        wsToggleGroups(false);
      });
    }
  }

  /// Свёрнутые по умолчанию разделы: развернуть/свернуть все группы разом.
  function wsToggleGroups(expand) {
    $all("details[data-ws-group]").forEach(function (node) { node.open = !!expand; });
  }

  /// «Очистить смету»: удаление позиций работ/материалов выбранного объекта.
  async function wsClearStatement(silent) {
    var projectId = num(state.activeProjectId);
    if (!state.orgId || !projectId) { toast("Выберите объект"); return false; }
    if (!silent && !window.confirm("Очистить рабочую смету объекта? Позиции работ " +
        "и материалов будут удалены безвозвратно.")) return false;
    var res = await sb.from("work_statement_items").delete()
      .eq("organization_id", state.orgId)
      .eq("project_id", projectId);
    if (res.error) { toast("Не очищено: " + res.error.message, 8000); return false; }
    state.wsSelected = {};
    toast("Рабочая смета очищена");
    if (!silent) renderRoute();
    return true;
  }

  /// «Применить другую смету»: выбор из разобранных смет и расчётов ПД/РД объекта.
  async function wsOpenApplyEstimate() {
    var projectId = num(state.activeProjectId);
    if (!state.orgId || !projectId) { toast("Выберите объект"); return; }
    var jobsRes = await sb.from("estimate_jobs")
      .select("id, source_name, status, contract_total, created_at")
      .eq("organization_id", state.orgId)
      .order("created_at", { ascending: false }).limit(40);
    var calcRes = await sb.from("project_calc_jobs")
      .select("id, project_title, status, created_at")
      .eq("org_id", state.orgId)
      .order("created_at", { ascending: false }).limit(40);
    var jobs = (jobsRes.data || []).filter(function (row) {
      return String(row.status || "") === "done";
    });
    var calcs = (calcRes.data || []).filter(function (row) {
      return String(row.status || "") === "done";
    });
    var rows = "";
    jobs.forEach(function (job) {
      rows += '<div class="calc-row mt-8" data-ws-apply-job="' + esc(job.id) + '">' +
        '<div class="cr-icon">📊</div><div class="cr-main">' +
        '<div class="cr-title">' + esc(job.source_name || "Смета") + "</div>" +
        '<div class="cr-sub">Смета · ' + esc(fmtDate(job.created_at)) + " · " +
        money(job.contract_total) + "</div></div></div>";
    });
    calcs.forEach(function (job) {
      rows += '<div class="calc-row mt-8" data-ws-apply-calc="' + esc(job.id) + '">' +
        '<div class="cr-icon">📐</div><div class="cr-main">' +
        '<div class="cr-title">' + esc(job.project_title || "Расчёт по ПД/РД") + "</div>" +
        '<div class="cr-sub">ПД/РД · ' + esc(fmtDate(job.created_at)) + "</div></div></div>";
    });
    openModal("Применить другую смету",
      '<p class="small muted">Текущие позиции рабочей сметы будут заменены выбранной ' +
      "сметой (работы и материалы объекта).</p>" +
      (rows || '<div class="warn-box mt-16">Разобранных смет и расчётов пока нет.</div>'));
    $all("[data-ws-apply-job]").forEach(function (node) {
      node.addEventListener("click", function () {
        wsApplyEstimate("job", node.getAttribute("data-ws-apply-job"));
      });
    });
    $all("[data-ws-apply-calc]").forEach(function (node) {
      node.addEventListener("click", function () {
        wsApplyEstimate("calc", node.getAttribute("data-ws-apply-calc"));
      });
    });
  }

  /// Импорт позиций выбранной сметы/расчёта в `work_statement_items`.
  async function wsApplyEstimate(source, sourceId) {
    var projectId = num(state.activeProjectId);
    if (!state.orgId || !projectId) { toast("Выберите объект"); return; }
    var items = [];
    try {
      if (source === "job") {
        var jobRes = await sb.from("estimate_jobs").select("id, estimate_id")
          .eq("id", sourceId).maybeSingle();
        var estimateId = jobRes.data && jobRes.data.estimate_id;
        var estRes = await sb.from("estimate_items")
          .select("section, code, name, unit, quantity, price, item_type")
          .eq("estimate_id", estimateId).limit(2000);
        items = (estRes.data || []).map(function (row) {
          return {
            section_name: String(row.section || "").trim() || "Смета",
            item_type: String(row.item_type || "work") === "material" ? "material" : "work",
            code: row.code || null,
            name: String(row.name || "Позиция"),
            unit: String(row.unit || ""),
            plan_qty: num(row.quantity),
            unit_price_cost: num(row.price),
            unit_price_client: num(row.price),
          };
        });
      } else {
        var calcRes = await sb.from("project_calc_jobs").select("volumes_json")
          .eq("id", sourceId).maybeSingle();
        var volumes = (calcRes.data && calcRes.data.volumes_json) || {};
        var atoms = (volumes.atoms || []).concat(volumes.derived || []);
        items = atoms.map(function (row) {
          return {
            section_name: String(row.section || "").trim() || "Расчёт ПД/РД",
            item_type: String(row.kind || "") === "work" ? "work" : "material",
            code: row.code || null,
            name: String(row.title || "Позиция"),
            unit: String(row.unit || ""),
            plan_qty: num(row.qty),
            unit_price_cost: num(row.unit_price),
            unit_price_client: num(row.unit_price),
          };
        });
      }
    } catch (e) {
      toast("Не удалось прочитать источник: " + ((e && e.message) || e), 8000);
      return;
    }
    items = items.filter(function (row) { return row.name && row.plan_qty > 0; });
    if (!items.length) { toast("В выбранной смете нет позиций"); return; }
    if (!(await wsClearStatement(true))) return;
    var pack = items.slice(0, 2000).map(function (row, index) {
      return Object.assign({}, row, {
        organization_id: state.orgId,
        project_id: projectId,
        estimate_id: String(sourceId),
        sort_order: index,
      });
    });
    var added = 0;
    for (var start = 0; start < pack.length; start += 200) {
      var chunk = pack.slice(start, start + 200);
      var ins = await sb.from("work_statement_items").insert(chunk);
      if (ins.error) {
        toast("Импорт прерван: " + ins.error.message, 8000);
        break;
      }
      added += chunk.length;
    }
    closeModal();
    toast("Рабочая смета обновлена: " + added + " позиций");
    renderRoute();
  }

  function wsHeaderHtml() {
    var offTotal = (state.wsFin || []).filter(function (row) {
      return String(row.off_budget_type || "") !== "";
    }).reduce(function (sum, row) { return sum + num(row.amount); }, 0);
    var materials = wsItems("material");
    var toBuyCount = materials.filter(function (m) { return wsToBuy(m) > 0; }).length;
    return '<div class="flex-between" style="gap:10px;align-items:flex-start;">' +
      '<div><h2 class="section-title" style="margin:0;">Рабочая смета</h2>' +
      '<p class="section-sub" style="margin:4px 0 0;">' + esc(wsProjectName() || "Объект не выбран") +
      " · работ: " + wsItems("work").length + " · материалов: " + materials.length +
      " · докупить: " + toBuyCount + "</p></div>" +
      '<div class="flex"><button class="btn btn-outline btn-sm" id="ws-requests" type="button">Заявки (' +
      (state.wsRequests || []).length + ")</button>" +
      // V194.5.6-B (ТЗ §1): применение другой сметы, сворачивание разделов и очистка.
      '<button class="btn btn-outline btn-sm" id="ws-apply" type="button">Применить другую смету</button>' +
      '<button class="btn btn-outline btn-sm" id="ws-expand-all" type="button">Развернуть все</button>' +
      '<button class="btn btn-outline btn-sm" id="ws-collapse-all" type="button">Свернуть все</button>' +
      '<button class="btn btn-danger btn-sm" id="ws-clear" type="button">Очистить смету</button>' +
      '<button class="btn btn-navy btn-sm" id="ws-off-add" type="button">+ Расход сверх сметы</button></div></div>' +
      '<div class="grid grid-3 mt-16">' +
      '<div class="card"><div class="small muted">Затраты сверх сметы</div><div style="font-size:18px;font-weight:800;">' +
      money(offTotal) + "</div></div>" +
      '<div class="card"><div class="small muted">Материалов к закупке</div><div style="font-size:18px;font-weight:800;">' +
      toBuyCount + "</div></div>" +
      '<div class="card"><div class="small muted">Заявок в работе</div><div style="font-size:18px;font-weight:800;">' +
      (state.wsRequests || []).filter(function (r) {
        return String(r.status || "new") !== "delivered" && String(r.status || "new") !== "cancelled";
      }).length + "</div></div></div>";
  }

  function wsTabsHtml() {
    return '<div class="mt-16" style="display:flex;gap:8px;flex-wrap:wrap;">' +
      WS_TABS.map(function (tab) {
        var active = state.wsTab === tab.key;
        return '<button class="btn ' + (active ? "btn-navy" : "btn-outline") +
          ' btn-sm" type="button" data-ws-tab="' + tab.key + '">' + esc(tab.label) + "</button>";
      }).join("") + "</div>";
  }

  function wsRenderBody() {
    var box = $("#ws-body");
    if (!box) return;
    if (state.wsTab === "materials") {
      box.innerHTML = wsMaterialsHtml();
      wsBindMaterials();
      return;
    }
    if (state.wsTab === "offbudget") {
      box.innerHTML = wsOffBudgetHtml();
      wsBindOffBudget();
      return;
    }
    box.innerHTML = wsWorksHtml();
  }

  /// V194.6.2 (ТЗ §7.1): составные разделы материалов (`A; B; C`) больше не
  /// плодят десятки групп — все они собраны в одну «Общие материалы».
  var WS_MULTI_MATERIALS_TITLE = "Общие материалы (несколько разделов)";

  function wsSectionParts(value) {
    return String(value || "").split(";").map(function (part) {
      return part.trim();
    }).filter(function (part) { return !!part; });
  }

  function wsMaterialGroupName(item) {
    if (state.wsMaterialView === "flat") return "Все материалы";
    var parts = wsSectionParts(item.section_name);
    if (parts.length > 1) return WS_MULTI_MATERIALS_TITLE;
    return String(item.section_name || "").trim() || "Прочее";
  }

  function wsGroupSort(a, b) {
    if (a === WS_MULTI_MATERIALS_TITLE) return 1;
    if (b === WS_MULTI_MATERIALS_TITLE) return -1;
    return a.localeCompare(b, "ru");
  }

  function wsGroupedHtml(items, type) {
    var groups = {};
    var order = [];
    items.forEach(function (item) {
      var name = type === "material"
        ? wsMaterialGroupName(item)
        : (String(item.section_name || "").trim() || "Прочее");
      if (!groups[name]) { groups[name] = []; order.push(name); }
      groups[name].push(item);
    });
    if (type === "material") order.sort(wsGroupSort);
    return order.map(function (name) {
      var rows = groups[name];
      var total = rows.reduce(function (sum, item) {
        return sum + num(item.plan_qty) * num(item.unit_price_client);
      }, 0);
      var body = type === "material" ? wsMaterialRowsHtml(rows) : wsWorkRowsHtml(rows);
      var open = state.wsExpandAll ? " open" : "";
      return '<details class="ws-group" data-ws-group' + open + ">" +
        '<summary class="ws-acc"><span class="ws-acc-arrow" aria-hidden="true">▸</span>' +
        '<span class="ws-group-title">' + esc(name) + "</span>" +
        '<span class="ws-acc-meta">позиций: ' + rows.length +
        " · итог: " + money(total) + "</span></summary>" +
        '<div class="ws-group-body">' + body + "</div></details>";
    }).join("");
  }

  function wsWorkRowsHtml(works) {
    return '<div class="table-wrap" style="max-height:60vh;overflow:auto;">' +
      '<table class="data"><thead><tr><th>№</th><th>Наименование работ</th><th>Ед.</th>' +
      '<th class="num">План</th><th class="num">Выполнено</th><th class="num">Сумма работ, ₽</th>' +
      "</tr></thead><tbody>" + works.map(function (item, index) {
        var done = wsNum(item.completed_qty);
        var price = wsNum(item.unit_price_client);
        return "<tr><td>" + (index + 1) + "</td>" +
          "<td>" + esc(item.name || "") + "</td>" +
          "<td>" + esc(item.unit || "") + "</td>" +
          '<td class="num">' + wsNum(item.plan_qty) + "</td>" +
          '<td class="num">' + done + "</td>" +
          '<td class="num">' + money(done * price) + "</td></tr>";
      }).join("") + "</tbody></table></div>";
  }

  function wsMaterialRowsHtml(materials) {
    return '<div class="table-wrap" style="max-height:58vh;overflow:auto;">' +
      '<table class="data"><thead><tr><th></th><th>Материал</th><th>Ед.</th>' +
      '<th class="num">План</th><th class="num">Куплено</th><th class="num">Использовано</th>' +
      '<th class="num">Докупить</th><th></th></tr></thead><tbody>' +
      materials.map(function (item) {
        var id = String(item.id);
        var toBuy = wsToBuy(item);
        var checked = state.wsSelected && state.wsSelected[id] != null;
        return '<tr><td><input type="checkbox" data-ws-pick="' + esc(id) + '"' +
          (checked ? " checked" : "") + " /></td>" +
          "<td>" + esc(item.name || "") +
          (wsSectionParts(item.section_name).length > 1
            ? '<div class="ws-sections-note">Разделы: ' +
              esc(wsSectionParts(item.section_name).join("; ")) + "</div>"
            : "") + "</td>" +
          "<td>" + esc(item.unit || "") + "</td>" +
          '<td class="num">' + wsNum(item.plan_qty) + "</td>" +
          '<td class="num">' + wsNum(item.purchased_qty) + "</td>" +
          '<td class="num"><a href="#" data-ws-used="' + esc(id) + '">' +
          wsNum(item.used_qty) + "</a></td>" +
          '<td class="num" style="' + (toBuy > 0 ? "color:#B91C1C;font-weight:700;" : "") +
          '">' + toBuy + "</td>" +
          '<td><button class="btn btn-outline btn-sm" type="button" data-ws-buy="' +
          esc(id) + '">Купить</button></td></tr>';
      }).join("") + "</tbody></table></div>";
  }

  function wsWorksHtml() {
    var works = wsItems("work");
    if (!works.length) {
      return '<div class="card"><p class="small muted">Работы не загружены. ' +
        "Загрузите позиции из сметы в приложении (ГПР — КС-2 / КС-3 → «Рабочая смета»).</p></div>";
    }
    return wsGroupedHtml(works, "work");
  }

  function wsMaterialsHtml() {
    var materials = wsItems("material");
    if (!materials.length) {
      return '<div class="card"><p class="small muted">Материалы не загружены. ' +
        "Импорт позиций из сметы доступен в приложении (Рабочая смета → «Загрузить из сметы / ПД»).</p></div>";
    }
    var selectedCount = Object.keys(state.wsSelected || {}).length;
    var flat = state.wsMaterialView === "flat";
    return '<div class="flex-between mt-8" style="gap:8px;flex-wrap:wrap;">' +
      '<div class="flex" style="gap:6px;align-items:center;">' +
      '<span class="small muted">Вид:</span>' +
      '<button class="btn btn-sm ' + (flat ? "btn-outline" : "btn-navy") +
      '" data-ws-view="sections" type="button">По разделам</button>' +
      '<button class="btn btn-sm ' + (flat ? "btn-navy" : "btn-outline") +
      '" data-ws-view="flat" type="button">Единым списком</button></div>' +
      '<div class="small muted">Отмечено к закупке: ' + selectedCount + "</div>" +
      '<button class="btn btn-navy btn-sm" id="ws-order" type="button"' +
      (selectedCount ? "" : " disabled") + ">Заказать остаток (" + selectedCount + ")</button></div>" +
      '<div class="mt-8">' + wsGroupedHtml(materials, "material") + "</div>";
  }

  // ── обработчики вкладки «Материалы» ──
  function wsBindMaterials() {
    $all("[data-ws-view]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.wsMaterialView = btn.getAttribute("data-ws-view");
        wsRenderBody();
      });
    });
    $all("[data-ws-pick]").forEach(function (node) {
      node.addEventListener("change", function () {
        var id = node.getAttribute("data-ws-pick");
        var item = wsItemById(id);
        if (!state.wsSelected) state.wsSelected = {};
        if (node.checked) {
          state.wsSelected[id] = item ? wsToBuy(item) : 0;
        } else {
          delete state.wsSelected[id];
        }
        wsRenderBody();
      });
    });
    $all("[data-ws-buy]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        wsOpenPurchase(btn.getAttribute("data-ws-buy"));
      });
    });
    $all("[data-ws-used]").forEach(function (node) {
      node.addEventListener("click", function (event) {
        event.preventDefault();
        wsOpenUsed(node.getAttribute("data-ws-used"));
      });
    });
    var orderBtn = $("#ws-order");
    if (orderBtn) orderBtn.addEventListener("click", wsOpenOrder);
  }

  function wsItemById(id) {
    return (state.wsItems || []).filter(function (row) {
      return String(row.id) === String(id);
    })[0] || null;
  }

  function wsOpenUsed(id) {
    var item = wsItemById(id);
    if (!item) return;
    openModal("Использовано · " + (item.name || "материал"),
      '<label class="field"><span>Использовано, ' + esc(item.unit || "") + "</span>" +
      '<input type="number" step="0.001" id="ws-used-qty" value="' + wsNum(item.used_qty) + '" /></label>' +
      '<p class="small muted mt-8">Куплено: ' + wsNum(item.purchased_qty) + " " + esc(item.unit || "") +
      ". Списание не меняет закупки — только фактический расход.</p>" +
      '<div class="flex mt-16"><button class="btn btn-navy" id="ws-used-save" type="button">Сохранить</button></div>');
    $("#ws-used-save").addEventListener("click", async function () {
      var qty = wsNum($("#ws-used-qty").value);
      var res = await sb.from("work_statement_items").update({ used_qty: qty }).eq("id", id);
      if (res.error) { toast("Не сохранено: " + res.error.message, 6000); return; }
      closeModal();
      toast("Использовано сохранено");
      renderRoute();
    });
  }

  function wsOpenPurchase(id) {
    var item = wsItemById(id);
    if (!item) return;
    var need = wsToBuy(item);
    openModal("Покупка · " + (item.name || "материал"),
      '<div class="grid grid-2 mt-8">' +
      '<label class="field"><span>Количество, ' + esc(item.unit || "") + "</span>" +
      '<input type="number" step="0.001" id="ws-buy-qty" value="' + (need > 0 ? need : 0) + '" /></label>' +
      '<label class="field"><span>Сумма по чеку, ₽</span>' +
      '<input type="number" step="0.01" id="ws-buy-amount" /></label>' +
      '<label class="field"><span>Поставщик</span><input type="text" id="ws-buy-supplier" /></label>' +
      '<label class="field"><span>Дата</span><input type="date" id="ws-buy-date" value="' +
      new Date().toISOString().slice(0, 10) + '" /></label>' +
      "</div>" +
      '<p class="small muted mt-8">Закупка сразу уменьшит «Докупить»: purchased_qty пересчитывает триггер БД.</p>' +
      '<div class="flex mt-16"><button class="btn btn-navy" id="ws-buy-save" type="button">Сохранить покупку</button></div>');
    $("#ws-buy-save").addEventListener("click", async function () {
      var qty = wsNum($("#ws-buy-qty").value);
      var amount = wsNum($("#ws-buy-amount").value);
      if (qty <= 0 || amount <= 0) { toast("Укажите количество и сумму"); return; }
      var res = await sb.from("finance_transactions").insert({
        organization_id: state.orgId,
        project_id: num(state.activeProjectId),
        date: $("#ws-buy-date").value || new Date().toISOString().slice(0, 10),
        type: "расход",
        category: "Материалы",
        amount: amount,
        counterparty: $("#ws-buy-supplier").value.trim(),
        payment_status: "paid",
        comment: "Покупка материала",
        work_item_id: id,
        material_qty: qty,
        material_unit: item.unit || null,
      });
      if (res.error) { toast("Не сохранено: " + res.error.message, 7000); return; }
      closeModal();
      toast("Покупка сохранена");
      renderRoute();
    });
  }

  // ── заявка «Заказать остаток» ──
  function wsOpenOrder() {
    var ids = Object.keys(state.wsSelected || {});
    var selected = ids.map(wsItemById).filter(Boolean);
    if (!selected.length) { toast("Отметьте материалы галочками"); return; }
    var rows = selected.map(function (item) {
      var id = String(item.id);
      var qty = state.wsSelected[id] || wsToBuy(item);
      return '<tr><td>' + esc(item.name || "") + "</td><td>" + esc(item.unit || "") + "</td>" +
        '<td><input type="number" step="0.001" data-ws-order-qty="' + esc(id) + '" value="' + qty +
        '" style="width:110px;" /></td></tr>';
    }).join("");
    openModal("Заявка на закупку · " + selected.length + " поз.",
      '<div class="table-wrap" style="max-height:40vh;overflow:auto;"><table class="data">' +
      "<thead><tr><th>Материал</th><th>Ед.</th><th class=\"num\">Количество</th></tr></thead><tbody>" +
      rows + "</tbody></table></div>" +
      '<div class="grid grid-2 mt-8">' +
      '<label class="field"><span>Нужно к дате</span><input type="date" id="ws-order-date" value="' +
      new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10) + '" /></label>' +
      '<label class="field"><span>Комментарий</span><input type="text" id="ws-order-comment" /></label>' +
      "</div>" +
      '<label class="small muted mt-8" style="display:flex;gap:8px;align-items:center;">' +
      '<input type="checkbox" id="ws-order-chat" checked /> Отправить в Штаб стройки</label>' +
      '<div class="flex mt-16"><button class="btn btn-navy" id="ws-order-save" type="button">Сохранить заявку</button></div>');
    $("#ws-order-save").addEventListener("click", async function () {
      var items = selected.map(function (item) {
        var id = String(item.id);
        var qty = wsNum($('[data-ws-order-qty="' + id + '"]').value);
        return { work_item_id: id, name: item.name || "", unit: item.unit || "", qty: qty, note: "" };
      }).filter(function (item) { return item.qty > 0; });
      if (!items.length) { toast("Укажите количество больше нуля"); return; }
      var maxNumber = (state.wsRequests || []).reduce(function (max, row) {
        return Math.max(max, num(row.request_number));
      }, 0);
      var comment = $("#ws-order-comment").value.trim();
      var neededBy = $("#ws-order-date").value || null;
      var res = await sb.from("material_requests").insert({
        organization_id: state.orgId,
        project_id: num(state.activeProjectId),
        request_number: maxNumber + 1,
        status: "new",
        needed_by_date: neededBy,
        comment: comment,
        items_json: items,
      }).select("id, request_number").maybeSingle();
      if (res.error) { toast("Заявка не сохранена: " + res.error.message, 7000); return; }
      if ($("#ws-order-chat").checked) {
        var lines = ["🧾 Заявка №" + (maxNumber + 1) + " на закупку"];
        if (wsProjectName()) lines.push("Объект: " + wsProjectName());
        if (neededBy) lines.push("Нужно к: " + neededBy);
        lines.push("");
        items.forEach(function (item, index) {
          lines.push((index + 1) + ". " + item.name + " — " + item.qty + " " + item.unit);
        });
        if (comment) { lines.push(""); lines.push("Комментарий: " + comment); }
        try {
          await sb.from("chat_messages").insert({
            organization_id: state.orgId,
            channel: (typeof activeChatChannel === "function" ? activeChatChannel() : wsProjectName()),
            sender_name: (state.profile && (state.profile.full_name || state.profile.role)) || "Рабочая смета",
            sender_role: (state.profile && state.profile.role) || "Прораб",
            message: lines.join("\n"),
            timestamp: new Date().toISOString(),
          });
        } catch (e) { /* чат не критичен для заявки */ }
      }
      state.wsSelected = {};
      closeModal();
      toast("Заявка №" + (maxNumber + 1) + " сохранена");
      renderRoute();
    });
  }

  function wsOpenRequests() {
    var rows = (state.wsRequests || []);
    if (!rows.length) {
      openModal("Заявки на закупку",
        '<p class="small muted">Заявок пока нет. Отметьте материалы на вкладке «Материалы» и нажмите «Заказать остаток».</p>');
      return;
    }
    openModal("Заявки на закупку",
      '<div class="table-wrap" style="max-height:50vh;overflow:auto;"><table class="data">' +
      "<thead><tr><th>№</th><th>Дата</th><th>Позиций</th><th>Нужно к</th><th>Статус</th></tr></thead><tbody>" +
      rows.map(function (row) {
        var items = Array.isArray(row.items_json) ? row.items_json : [];
        var status = String(row.status || "new");
        var options = Object.keys(WS_REQ_STATUS).map(function (key) {
          return '<option value="' + key + '"' + (key === status ? " selected" : "") + ">" +
            esc(WS_REQ_STATUS[key]) + "</option>";
        }).join("");
        return "<tr><td>" + num(row.request_number) + "</td>" +
          "<td>" + esc(String(row.created_at || "").slice(0, 10)) + "</td>" +
          "<td>" + items.length + "</td>" +
          "<td>" + esc(row.needed_by_date || "—") + "</td>" +
          '<td><select data-ws-req="' + esc(row.id) + '">' + options + "</select></td></tr>";
      }).join("") + "</tbody></table></div>");
    $all("[data-ws-req]").forEach(function (select) {
      select.addEventListener("change", async function () {
        var res = await sb.from("material_requests")
          .update({ status: select.value }).eq("id", select.getAttribute("data-ws-req"));
        if (res.error) { toast("Статус не изменён: " + res.error.message, 6000); return; }
        toast("Статус заявки обновлён");
      });
    });
  }

  // ── вкладка «Сверх сметы» ──
  function wsOffBudgetHtml() {
    var rows = (state.wsFin || []).filter(function (row) {
      return String(row.off_budget_type || "") !== "";
    }).filter(function (row) {
      return !state.wsOffFilter || String(row.off_budget_type) === state.wsOffFilter;
    });
    var chips = [{ key: "", label: "Все" },
      { key: "consumables", label: "Расходники / Малоценка" },
      { key: "extra_works", label: "Допработы" }].map(function (chip) {
        var active = String(state.wsOffFilter || "") === chip.key;
        return '<button class="btn ' + (active ? "btn-navy" : "btn-outline") +
          ' btn-sm" type="button" data-ws-off="' + chip.key + '">' + esc(chip.label) + "</button>";
      }).join("");
    if (!rows.length) {
      return '<div class="mt-8" style="display:flex;gap:8px;flex-wrap:wrap;">' + chips + "</div>" +
        '<div class="card mt-16"><p class="small muted">Затрат сверх сметы нет. ' +
        "Добавьте расходники, малоценку или допработы кнопкой «+ Расход сверх сметы».</p></div>";
    }
    return '<div class="mt-8" style="display:flex;gap:8px;flex-wrap:wrap;">' + chips + "</div>" +
      '<div class="table-wrap mt-8" style="max-height:56vh;overflow:auto;">' +
      '<table class="data"><thead><tr><th>Дата</th><th>Вид затрат</th><th>Контрагент</th>' +
      '<th>Комментарий</th><th class="num">Сумма, ₽</th></tr></thead><tbody>' +
      rows.map(function (row) {
        return "<tr><td>" + esc(row.date || "") + "</td>" +
          "<td>" + esc(WS_OFF_LABELS[row.off_budget_type] || row.off_budget_type) + "</td>" +
          "<td>" + esc(row.counterparty || "—") + "</td>" +
          '<td class="small muted">' + esc(row.comment || "") + "</td>" +
          '<td class="num" style="color:#B91C1C;font-weight:700;">' + money(row.amount) + "</td></tr>";
      }).join("") + "</tbody></table></div>";
  }

  function wsBindOffBudget() {
    $all("[data-ws-off]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.wsOffFilter = btn.getAttribute("data-ws-off");
        wsRenderBody();
      });
    });
  }

  function wsOpenOffBudget() {
    openModal("Расход сверх сметы",
      '<div class="grid grid-2 mt-8">' +
      '<label class="field"><span>Вид затрат</span><select id="ws-off-type">' +
      '<option value="consumables">Расходники / Малоценка</option>' +
      '<option value="extra_works">Допработы</option></select></label>' +
      '<label class="field"><span>Сумма, ₽</span><input type="number" step="0.01" id="ws-off-amount" /></label>' +
      '<label class="field"><span>Контрагент</span><input type="text" id="ws-off-counterparty" /></label>' +
      '<label class="field"><span>Дата</span><input type="date" id="ws-off-date" value="' +
      new Date().toISOString().slice(0, 10) + '" /></label>' +
      "</div>" +
      '<label class="field mt-8"><span>Комментарий</span><input type="text" id="ws-off-comment" /></label>' +
      '<div class="flex mt-16"><button class="btn btn-navy" id="ws-off-save" type="button">Сохранить</button></div>');
    $("#ws-off-save").addEventListener("click", async function () {
      var amount = wsNum($("#ws-off-amount").value);
      if (amount <= 0) { toast("Укажите сумму больше нуля"); return; }
      var type = $("#ws-off-type").value;
      var res = await sb.from("finance_transactions").insert({
        organization_id: state.orgId,
        project_id: num(state.activeProjectId),
        date: $("#ws-off-date").value || new Date().toISOString().slice(0, 10),
        type: "расход",
        category: WS_OFF_LABELS[type] || type,
        amount: amount,
        counterparty: $("#ws-off-counterparty").value.trim(),
        payment_status: "paid",
        comment: $("#ws-off-comment").value.trim(),
        off_budget_type: type,
      });
      if (res.error) { toast("Не сохранено: " + res.error.message, 7000); return; }
      closeModal();
      toast("Расход сверх сметы сохранён");
      renderRoute();
    });
  }

  /// V194.5.5-C (ТЗ §1.2): текущий путь маршрута без hash/query.
  /// Вызывался в модуле Биржи (`currentPath() !== "/marketplace"`), но нигде не
  /// был объявлен — публикация объявления падала с `ReferenceError`.
  function currentPath() {
    var hash = String(location.hash || "").replace(/^#/, "");
    var path = hash.split("?")[0] || "/";
    if (path.length > 1 && path.charAt(path.length - 1) === "/") {
      path = path.slice(0, -1);
    }
    return path || "/";
  }

  /// V194.5.5-C: нужен ли во внутреннем разделе возврат «← В Кабинет».
  function needsBackBar(path) {
    var value = String(path || "");
    if (value.indexOf("/cabinet/") === 0) return true;
    return value === "/admin";
  }

  /// V194.5.5-C: кнопка «← В Кабинет» после любого рендера раздела.
  /// Функция идемпотентна: если панель уже есть — повторно не вставляется,
  /// поэтому MutationObserver на #app не зацикливается.
  function ensureBackBar() {
    var host = $("#app");
    if (!host) return;
    var existing = $("#np-back-bar");
    if (!needsBackBar(currentPath())) {
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      return;
    }
    if (existing) return;
    var bar = document.createElement("div");
    bar.id = "np-back-bar";
    bar.className = "np-back-bar";
    var button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-outline btn-sm";
    button.textContent = "← В Кабинет";
    button.addEventListener("click", function () { location.hash = "#/cabinet"; });
    bar.appendChild(button);
    host.insertBefore(bar, host.firstChild);
  }

  var backBarTimer = 0;

  /// V194.5.5-C: отложенная доставка панели возврата (без лишних перерисовок).
  function scheduleBackBar() {
    if (backBarTimer) clearTimeout(backBarTimer);
    backBarTimer = setTimeout(function () {
      backBarTimer = 0;
      ensureBackBar();
    }, 60);
  }

  // ═════════ V194.6.2 (ТЗ §7.4): «Акты КС» на компьютере ═════════
  /// Единая навигация раздела объекта: График ГПР · Рабочая смета · Акты КС.
  function objectSectionNav(active) {
    var items = [
      { key: "gpr", label: "График ГПР", href: "#/cabinet/gpr" },
      { key: "works", label: "Рабочая смета", href: "#/cabinet/works" },
      { key: "acts", label: "Акты КС", href: "#/cabinet/acts" },
    ];
    var nav = '<div class="object-nav">' + items.map(function (item) {
      return '<a class="object-nav-item' + (item.key === active ? " is-active" : "") +
        '" href="' + item.href + '">' + esc(item.label) + "</a>";
    }).join("") + "</div>";
    // V195.6 (ТЗ §3.1): в шапке модулей ГПР / Рабочая смета / Акты КС — обои объекта.
    var project = activeProject();
    return (project ? objectHeroHtml(project, { kicker: "Модуль объекта" }) : "") + nav;
  }

  function engineBaseUrl() {
    return String(CFG.engineHealthUrl || "").replace(/\/health.*$/, "");
  }

  async function renderKsActs(root) {
    root.innerHTML = '<div class="muted">Загрузка актов КС…</div>';
    if (!(await requireAuth(root))) return;
    if (!(state.projects || []).length) await loadProjectsList();
    var project = activeProject();
    if (!project) {
      root.innerHTML = objectSectionNav("acts") +
        '<div class="card mt-16"><h3>Объект не выбран</h3>' +
        '<p class="small muted">Выберите объект в разделе «Объекты», чтобы формировать акты КС-2 и КС-3.</p></div>';
      return;
    }
    var projectId = num(project.id);
    var actsRes = await sb.from("ks_acts")
      .select("id, act_number, act_date, period_from, period_to, contract_number, vat_rate, " +
        "subtotal_amount, vat_amount, total_amount, status, ks2_storage_path, ks3_storage_path")
      .eq("organization_id", state.orgId).eq("project_id", projectId)
      .order("act_number", { ascending: false }).limit(200);
    var worksRes = await sb.from("work_statement_items")
      .select("id, section_name, name, unit, plan_qty, closed_ks_qty, unit_price_client, sort_order")
      .eq("organization_id", state.orgId).eq("project_id", projectId)
      .eq("item_type", "work").order("sort_order", { ascending: true }).limit(2000);
    if (actsRes.error) {
      root.innerHTML = objectSectionNav("acts") +
        '<div class="warn-box mt-16">Акты не загрузились: ' + esc(actsRes.error.message) + "</div>";
      return;
    }
    state.ksActs = actsRes.data || [];
    state.ksWorks = worksRes.error ? [] : (worksRes.data || []);
    var acts = state.ksActs;
    var remaining = state.ksWorks.filter(function (row) {
      return num(row.plan_qty) - num(row.closed_ks_qty) > 0;
    }).length;
    var rowsHtml = acts.length ? acts.map(function (act) {
      var draft = String(act.status || "draft") === "draft";
      return "<tr><td><strong>№ " + esc(String(act.act_number || "")) + "</strong></td>" +
        '<td class="small">' + esc(fmtDate(act.act_date)) + "</td>" +
        '<td class="small">' + esc(fmtDate(act.period_from)) + " — " + esc(fmtDate(act.period_to)) + "</td>" +
        '<td class="num">' + money(act.total_amount) + "</td>" +
        "<td>" + (draft ? pill("Черновик", "warn") : pill("Подписан", "ok")) + "</td>" +
        '<td><div class="flex" style="gap:6px;flex-wrap:wrap;">' +
        '<button class="btn btn-outline btn-sm" data-ks-download="' + esc(act.id) +
        '" data-ks-kind="ks2" type="button">Скачать КС-2 (.xlsx)</button>' +
        '<button class="btn btn-outline btn-sm" data-ks-download="' + esc(act.id) +
        '" data-ks-kind="ks3" type="button">Скачать КС-3 (.xlsx)</button>' +
        '<button class="btn btn-danger btn-sm" data-ks-del="' + esc(act.id) +
        '" type="button">Удалить</button></div></td></tr>';
    }).join("") : '<tr><td colspan="6" class="muted">Актов пока нет — сформируйте первый.</td></tr>';
    root.innerHTML = objectSectionNav("acts") +
      '<div class="flex-between mt-16" style="gap:10px;align-items:flex-start;">' +
      '<div><h2 class="section-title" style="margin:0;">Акты КС-2 / КС-3</h2>' +
      '<p class="section-sub" style="margin:4px 0 0;">' + esc(project.name || "объект") +
      " · сформировано актов: " + acts.length + " · работ в остатке: " + remaining + "</p></div>" +
      '<button class="btn btn-navy" id="ks-generate" type="button"' +
      (remaining ? "" : " disabled") + ">Сформировать КС-2 / КС-3</button></div>" +
      '<div class="card mt-16"><div class="table-wrap" style="max-height:58vh;overflow:auto;">' +
      '<table class="data"><thead><tr><th>Акт</th><th>Дата</th><th>Период</th>' +
      '<th class="num">Сумма</th><th>Статус</th><th>Действия</th></tr></thead><tbody>' +
      rowsHtml + "</tbody></table></div></div>";
    var genBtn = $("#ks-generate");
    if (genBtn) genBtn.addEventListener("click", openKsGenerateModal);
    $all("[data-ks-download]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        downloadKsFile(btn.getAttribute("data-ks-download"), btn.getAttribute("data-ks-kind"));
      });
    });
    $all("[data-ks-del]").forEach(function (btn) {
      btn.addEventListener("click", function () { deleteKsAct(btn.getAttribute("data-ks-del")); });
    });
  }

  function openKsGenerateModal() {
    var works = (state.ksWorks || []).filter(function (row) {
      return num(row.plan_qty) - num(row.closed_ks_qty) > 0;
    });
    if (!works.length) { toast("В рабочей смете нет незакрытых работ"); return; }
    var today = new Date().toISOString().slice(0, 10);
    var nextNumber = (state.ksActs || []).reduce(function (max, act) {
      return Math.max(max, num(act.act_number));
    }, 0) + 1;
    openModal("Сформировать КС-2 / КС-3",
      '<div class="form-row">' +
      '<label class="field"><span>Номер акта</span><input type="number" id="ks-number" value="' +
      nextNumber + '" /></label>' +
      '<label class="field"><span>Дата акта</span><input type="date" id="ks-date" value="' +
      today + '" /></label>' +
      '<label class="field"><span>Период с</span><input type="date" id="ks-from" value="' +
      today + '" /></label>' +
      '<label class="field"><span>Период по</span><input type="date" id="ks-to" value="' +
      today + '" /></label>' +
      '<label class="field"><span>НДС, %</span><select id="ks-vat">' +
      [0, 5, 7, 10, 22].map(function (rate) {
        return '<option value="' + rate + '"' + (rate === 22 ? " selected" : "") + ">" +
          (rate === 0 ? "Без НДС" : rate + " %") + "</option>";
      }).join("") + "</select></label></div>" +
      '<p class="small muted mt-8">Отметьте работы и фактический объём — связанные материалы ' +
      "попадут в акт автоматически, пропорционально объёму работ.</p>" +
      '<div class="table-wrap" style="max-height:44vh;overflow:auto;"><table class="data">' +
      '<thead><tr><th></th><th>Работа</th><th>Ед.</th><th class="num">Остаток</th>' +
      '<th class="num">В акт</th></tr></thead><tbody>' +
      works.map(function (row) {
        var left = round2(num(row.plan_qty) - num(row.closed_ks_qty));
        return '<tr><td><input type="checkbox" data-ks-pick="' + esc(row.id) + '" /></td>' +
          "<td>" + esc(row.name || "Работа") +
          '<div class="small muted">' + esc(row.section_name || "") + "</div></td>" +
          "<td>" + esc(row.unit || "") + '</td><td class="num">' + left + "</td>" +
          '<td class="num"><input type="number" step="0.001" min="0" style="width:100px;' +
          'text-align:right;" data-ks-qty="' + esc(row.id) + '" value="' + left +
          '" disabled /></td></tr>';
      }).join("") + "</tbody></table></div>" +
      '<div class="small" id="ks-error" style="color:#B91C1C;min-height:18px;"></div>' +
      '<div class="flex mt-8"><button class="btn btn-navy" id="ks-submit" type="button">' +
      "Сформировать</button>" +
      '<button class="btn btn-outline" id="ks-cancel" type="button">Отмена</button></div>');
    $("#ks-cancel").addEventListener("click", closeModal);
    $all("[data-ks-pick]").forEach(function (checkbox) {
      checkbox.addEventListener("change", function () {
        var qty = document.querySelector('[data-ks-qty="' +
          checkbox.getAttribute("data-ks-pick") + '"]');
        if (qty) qty.disabled = !checkbox.checked;
      });
    });
    $("#ks-submit").addEventListener("click", async function () {
      var items = [];
      $all("[data-ks-pick]").forEach(function (checkbox) {
        if (!checkbox.checked) return;
        var id = checkbox.getAttribute("data-ks-pick");
        var qtyInput = document.querySelector('[data-ks-qty="' + id + '"]');
        var qty = num(qtyInput && qtyInput.value);
        if (qty > 0) items.push({ work_item_id: id, qty: qty });
      });
      var errorNode = $("#ks-error");
      if (!items.length) {
        if (errorNode) errorNode.textContent = "Отметьте хотя бы одну работу и объём";
        return;
      }
      var base = engineBaseUrl();
      if (!base) { if (errorNode) errorNode.textContent = "Воркер не настроен"; return; }
      var session = (await sb.auth.getSession()).data.session;
      if (!session) { if (errorNode) errorNode.textContent = "Сессия истекла"; return; }
      var button = $("#ks-submit");
      if (button) { button.disabled = true; button.textContent = "Формируем…"; }
      try {
        var resp = await fetch(base + "/api/ks/generate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + session.accessToken,
          },
          body: JSON.stringify({
            project_id: num(state.activeProjectId),
            act_number: num($("#ks-number").value) || undefined,
            act_date: $("#ks-date").value,
            period_from: $("#ks-from").value,
            period_to: $("#ks-to").value,
            vat_rate: num($("#ks-vat").value),
            items: items,
            include_linked_materials: true,
          }),
        });
        var data = await resp.json().catch(function () { return {}; });
        if (!resp.ok || !data || data.ok !== true) {
          var reason = (data && (data.error || data.detail)) || ("HTTP " + resp.status);
          if (errorNode) errorNode.textContent = "Не сформировано: " + reason;
          return;
        }
        closeModal();
        toast("КС-2 и КС-3 сформированы");
        renderRoute();
      } catch (e) {
        if (errorNode) errorNode.textContent = "Не сформировано: " + ((e && e.message) || e);
      } finally {
        if (button) { button.disabled = false; button.textContent = "Сформировать"; }
      }
    });
  }

  async function downloadKsFile(actId, kind) {
    var act = (state.ksActs || []).filter(function (row) {
      return String(row.id) === String(actId);
    })[0];
    if (!act) return;
    var path = kind === "ks3" ? act.ks3_storage_path : act.ks2_storage_path;
    if (!path) { toast("Файл " + (kind === "ks3" ? "КС-3" : "КС-2") + " не сформирован", 6000); return; }
    var signed = await sb.storage.from("ks_documents").createSignedUrl(path, 3600);
    if (signed.error) {
      toast("Не удалось получить ссылку: " + signed.error.message, 8000);
      return;
    }
    window.open(signed.data.signedUrl, "_blank", "noopener");
  }

  /// Удаление акта через серверный воркер (возврат объёмов в остаток),
  /// с локальным откатом, если воркер недоступен.
  async function deleteKsAct(actId) {
    if (!actId) return;
    if (!window.confirm("Удалить акт КС-2/КС-3? Закрытые объёмы вернутся в остаток " +
        "рабочей сметы. Подписанный акт удалить нельзя.")) return;
    var base = engineBaseUrl();
    var session = (await sb.auth.getSession()).data.session;
    var removed = false;
    if (base && session) {
      try {
        var resp = await fetch(base + "/api/ks/delete", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + session.accessToken,
          },
          body: JSON.stringify({ act_id: actId }),
        });
        var data = await resp.json().catch(function () { return {}; });
        if (resp.ok && data && data.ok === true) removed = true;
        else if (data && data.error) toast("Воркер: " + data.error, 8000);
      } catch (e) { /* ниже — локальный откат */ }
    }
    if (!removed) {
      var ok = await rollbackKsActLocally(actId);
      if (!ok) { toast("Не удалось удалить акт — проверьте права доступа", 9000); return; }
    }
    toast("Акт удалён, объёмы возвращены в остаток");
    renderRoute();
  }

  async function rollbackKsActLocally(actId) {
    var actRes = await sb.from("ks_acts").select("id, ks2_storage_path, ks3_storage_path")
      .eq("id", actId).eq("organization_id", state.orgId).maybeSingle();
    if (actRes.error || !actRes.data) return false;
    var itemsRes = await sb.from("ks_act_items").select("work_item_id, qty").eq("act_id", actId);
    var items = itemsRes.data || [];
    for (var i = 0; i < items.length; i++) {
      var workId = items[i].work_item_id;
      if (!workId) continue;
      var workRes = await sb.from("work_statement_items").select("closed_ks_qty")
        .eq("id", workId).maybeSingle();
      var closed = num(workRes.data && workRes.data.closed_ks_qty);
      var next = round2(Math.max(0, closed - num(items[i].qty)));
      await sb.from("work_statement_items").update({ closed_ks_qty: next }).eq("id", workId);
    }
    var paths = [actRes.data.ks2_storage_path, actRes.data.ks3_storage_path]
      .filter(function (path) { return !!path; });
    if (paths.length) {
      try { await sb.storage.from("ks_documents").remove(paths); } catch (e) { /* нет файла */ }
    }
    await sb.from("ks_act_items").delete().eq("act_id", actId);
    var del = await sb.from("ks_acts").delete().eq("id", actId);
    return !del.error;
  }



  // ═════════ V195.6 (ТЗ §1.3): перерисовка раздела не сбрасывает прокрутку ═════════
  // Раньше любой renderRoute() заменял #app целиком: страница «прыгала» наверх,
  // а внутренние таблицы теряли горизонтальную/вертикальную позицию.
  var routeScrollMemo = { key: "", y: 0, inner: [], tick: 0 };
  var routeScrollUserTick = 0;
  var ROUTE_SCROLL_SELECTOR =
    "#app .table-wrap, #app #pj-tabs, #app .np-chat-log, #app .audit-panels, " +
    "#app .np-object-hero";

  function markRouteScrollIntent() { routeScrollUserTick++; }

  /// Снимок позиции окна и внутренних скролл-контейнеров текущего раздела.
  function captureRouteScroll() {
    var inner = [];
    $all(ROUTE_SCROLL_SELECTOR).forEach(function (node, index) {
      if (node.scrollTop > 0 || node.scrollLeft > 0) {
        inner.push({ id: node.id || "", index: index,
          top: node.scrollTop, left: node.scrollLeft });
      }
    });
    routeScrollMemo = {
      key: String(location.hash || "#/"),
      y: window.scrollY || window.pageYOffset || 0,
      inner: inner,
      tick: routeScrollUserTick,
    };
    return routeScrollMemo;
  }

  /// Восстановление позиции. Пользовательские wheel/touch/key события
  /// отменяют восстановление — «залипания» прокрутки не будет.
  function restoreRouteScroll(snapshot) {
    if (!snapshot) return;
    if (!(snapshot.y > 0) && !snapshot.inner.length) return;
    var apply = function () {
      if (String(location.hash || "#/") !== snapshot.key) return;
      if (routeScrollUserTick !== snapshot.tick) return;
      var html = document.documentElement;
      var previous = html.style.scrollBehavior;
      try {
        html.style.scrollBehavior = "auto";
        window.scrollTo(0, snapshot.y);
      } catch (e) { /* старый браузер */ }
      html.style.scrollBehavior = previous;
      snapshot.inner.forEach(function (item) {
        var node = item.id ? document.getElementById(item.id) : null;
        if (!node) node = $all(ROUTE_SCROLL_SELECTOR)[item.index];
        if (!node) return;
        node.scrollTop = item.top;
        node.scrollLeft = item.left;
      });
    };
    apply();
    window.requestAnimationFrame(apply);
    window.setTimeout(apply, 220);
    window.setTimeout(apply, 700);
  }

  function renderRoute() {
    var snapshot = captureRouteScroll();
    try {
      renderRouteBody();
    } finally {
      restoreRouteScroll(snapshot);
    }
  }

  function renderRouteBody() {
    var hash = (location.hash || "#/").replace(/^#/, "");
    var path = hash.split("?")[0];
    var query = hash.split("?")[1] || "";
    var queryId = (query.match(/(?:^|&)id=([^&]+)/) || [])[1] || "";
    // V194.8.5: вне раздела расчёта ПД/РД polling очереди не нужен.
    if (path !== "/cabinet/project" && typeof stopCalcPolling === "function") {
      stopCalcPolling();
    }
    // V194.8.6: автообновление статусов ИИ живёт только в разделе «Чертежи».
    if (path !== "/cabinet/drawings" && typeof stopDrawingAiPolling === "function") {
      stopDrawingAiPolling();
    }
    var root = $("#app");
    // V195.6.1 (ТЗ §1): «Договоры» и «Контрагенты» — на всю ширину экрана,
    // остальные разделы сохраняют прежнюю комфортную колонку 1240px.
    // V195.6.1 (ТЗ Блок 4 §3): модуль «ПД/РД» — тоже на всю ширину.
    root.classList.toggle("app--wide",
      path === "/cabinet/contractors" || path === "/cabinet/project");
    // V193.10: «Для партнёров» и «Регистрация» — только на Главной.
    var isLanding = path === "" || path === "/" || path === "/qr" || path === "/legal";
    $all(".landing-only").forEach(function (node) {
      node.classList.toggle("is-hidden", !isLanding);
    });
    // Живая лента чата подписана только на открытом разделе «Штаб стройки».
    if (state.chatChannel && path !== "/cabinet/chat") {
      try { state.chatChannel.unsubscribe(); } catch (e) {}
      state.chatChannel = null;
    }
    renderSessionBadge();
    // V194.6.3 (доп.): пока пароль не задан — кабинет закрыт, открыт только шаг пароля.
    if (state.pendingReg && path.indexOf("/cabinet") === 0) {
      root.innerHTML = '<div class="card"><h3>Регистрация не завершена</h3>' +
        '<p class="small">Остался один шаг — придумать пароль для аккаунта. ' +
        "После сохранения кабинет откроется автоматически.</p>" +
        '<div class="mt-16 flex">' +
        '<button class="btn btn-navy" id="reg-continue" type="button">Задайте пароль</button>' +
        '<button class="btn btn-outline" id="reg-exit" type="button">Выйти</button></div></div>';
      var continueBtn = $("#reg-continue");
      if (continueBtn) continueBtn.addEventListener("click", function () {
        enforceRegistrationPasswordStep();
      });
      var exitBtn = $("#reg-exit");
      if (exitBtn) exitBtn.addEventListener("click", regLogoutLocked);
      enforceRegistrationPasswordStep();
      return;
    }
    if (path === "" || path === "/") { renderLanding(root); return; }
    // V194.5.5-C2 (ТЗ §3): аккаунт без организации не роняет интерфейс —
    // любой раздел Кабинета подменяется понятным Демо-режимом.
    if (path.indexOf("/cabinet") === 0 && orgMissing()) {
      renderNoOrgMode(root, { title: "Раздел доступен после привязки организации" });
      return;
    }
    if (path === "/legal") { renderLegal(root); return; }
    if (path === "/cabinet") { renderCabinet(root); return; }
    if (path === "/cabinet/estimates") { renderEstimates(root); return; }
    // V194.8.4 (ТЗ §4): полноширинный разбор сметы.
    if (path === "/cabinet/estimate") { renderEstimateAudit(root, queryId); return; }
    if (path === "/cabinet/gpr") { renderGpr(root); return; }
    if (path === "/cabinet/shifts") { renderShifts(root); return; }
    if (path === "/marketplace") { renderMarketplaceBoard(root); return; }
    if (path === "/cabinet/objects") { renderObjects(root); return; }
    if (path === "/cabinet/drawings") { renderDrawings(root); return; }
    if (path === "/cabinet/object") { renderObjectDetail(root, queryId); return; }
    // Старый адрес фотоотчётов ведёт в карточку объекта (меню обновлено).
    if (path === "/cabinet/photos") { renderObjects(root); return; }
    if (path === "/cabinet/rates") { renderRates(root); return; }
    if (path === "/cabinet/project") {
      // V193.0: «Прораб»/«Бригадир» не видят себестоимость и маржу без разрешения.
      if (!canUseProjectCalc()) {
        root.innerHTML = '<div class="card"><h3>Доступ ограничен</h3>' +
          '<p class="small muted">Модуль «Расчёт объекта по ПД/РД» содержит коммерческую ' +
          'себестоимость и маржу. Доступ открывает директор компании.</p></div>';
        return;
      }
      renderProjectCalc(root);
      return;
    }
    if (path === "/cabinet/finance") { renderFinance(root); return; }
    if (path === "/cabinet/works") { renderWorks(root); return; }
    if (path === "/cabinet/acts") { renderKsActs(root); return; }
    if (path === "/cabinet/team") { renderTeam(root); return; }
    if (path === "/cabinet/chat") { renderSiteChat(root); return; }
    if (path === "/cabinet/org") { renderOrgProfile(root); return; }
    if (path === "/cabinet/contractors") { renderContractors(root); return; }
    if (path === "/admin") { renderAdmin(root); return; }
    if (path === "/qr") { renderLanding(root); openQrLogin(); return; }
    if (path === "/join") {
      var joinCode = (hash.split("?")[1] || "").replace(/^.*code=/, "").split("&")[0];
      renderLanding(root);
      openRegistration("employee", decodeURIComponent(joinCode || ""));
      return;
    }
    renderLanding(root);
  }

  // ═════════ V193.3: анонимная посещаемость (152-ФЗ: только случайный ID) ═════════
  function siteVisitorId() {
    try {
      var key = "np_visitor_id";
      var existing = localStorage.getItem(key);
      if (existing) return existing;
      var value = (window.crypto && typeof crypto.randomUUID === "function")
        ? crypto.randomUUID()
        : "v-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
      localStorage.setItem(key, value);
      return value;
    } catch (e) {
      return "";
    }
  }

  /// Один визит за сессию: visitor_id + путь + referrer (никаких ФИО/e-mail).
  async function trackSiteVisit() {
    try {
      if (sessionStorage.getItem("np_visit_sent") === "1") return;
      var visitor = siteVisitorId();
      if (!visitor) return;
      sessionStorage.setItem("np_visit_sent", "1");
      await sb.from("site_visits").insert({
        visitor_id: visitor,
        page_path: String(location.hash || "/").slice(0, 200),
        referrer: String(document.referrer || "").slice(0, 300),
      });
    } catch (e) {
      /* аналитика не должна мешать порталу */
    }
  }

  /// V195.6 (ТЗ §1.1): тихое обновление сессии — только бейдж профиля.
  /// Никаких renderRoute()/innerHTML: раздел, скролл и чекбоксы не трогаются.
  function silentAuthRefresh(session) {
    try {
      if (session && session.user && session.user.email) {
        state.userEmail = String(session.user.email);
      }
      renderSessionBadge();
    } catch (e) {
      console.warn("[auth] silent refresh:", e);
    }
  }

  // ═════════ V195.6 (ТЗ §1.2): новая версия портала — без серого оверлея ═════════
  var PORTAL_VERSION_POLL_MS = 5 * 60 * 1000;
  var portalVersionTimer = 0;

  /// Ненавязчивая плашка внизу: «Доступна новая версия — Обновить».
  /// Перезагрузка — ТОЛЬКО по явному нажатию, никогда автоматически.
  function showPortalUpdatePlate(nextRelease) {
    var plate = document.getElementById("np-update-plate");
    if (!plate) {
      plate = document.createElement("div");
      plate.id = "np-update-plate";
      plate.className = "np-update-plate";
      plate.setAttribute("role", "status");
      plate.innerHTML = '<span class="np-update-plate-text"></span>' +
        '<button class="btn btn-primary btn-sm" id="np-update-apply" type="button">' +
        "Обновить</button>" +
        '<button class="icon-btn np-update-close" id="np-update-dismiss" type="button" ' +
        'aria-label="Скрыть">×</button>';
      document.body.appendChild(plate);
      var applyBtn = document.getElementById("np-update-apply");
      if (applyBtn) applyBtn.addEventListener("click", function () {
        // Единственная точка перезагрузки портала — осознанное действие человека.
        window.location.reload();
      });
      var dismissBtn = document.getElementById("np-update-dismiss");
      if (dismissBtn) dismissBtn.addEventListener("click", function () {
        try { sessionStorage.setItem("np_update_dismissed", String(nextRelease || "")); } catch (e) {}
        plate.classList.remove("is-visible");
      });
    }
    var textNode = plate.querySelector(".np-update-plate-text");
    if (textNode) {
      textNode.textContent = "Доступна новая версия НейроПлана" +
        (nextRelease ? " (" + nextRelease + ")" : "") +
        " — можно обновить, текущая работа не потеряется.";
    }
    plate.classList.add("is-visible");
  }

  /// Сверяет release из config.js с текущим — портал статический, поэтому
  /// проверка идёт по метаданным, а не по service worker.
  async function checkPortalVersion() {
    if (document.hidden) return;
    try {
      var res = await fetch("./config.js?np_check=" + Date.now(), { cache: "no-store" });
      if (!res || !res.ok) return;
      var text = await res.text();
      var match = text.match(/release\s*:\s*["']([^"']+)["']/);
      var live = match ? String(match[1]).trim() : "";
      var current = String((CFG && CFG.release) || "").trim();
      if (!live || !current || live === current) return;
      try {
        if (sessionStorage.getItem("np_update_dismissed") === live) return;
      } catch (e) { /* приватный режим */ }
      showPortalUpdatePlate(live);
    } catch (e) {
      /* офлайн/кэш: повторим на следующем такте, работу не блокируем */
    }
  }

  function startPortalVersionWatch() {
    if (portalVersionTimer) return;
    portalVersionTimer = window.setInterval(checkPortalVersion, PORTAL_VERSION_POLL_MS);
    window.setTimeout(checkPortalVersion, 20000);
  }

  function init() {
    // V193.3: анонимный счётчик посещаемости (один раз за сессию).
    trackSiteVisit();
    // V195.6 (ТЗ §1.2): плашка новой версии вместо принудительного reload.
    startPortalVersionWatch();
    // V195.6 (ТЗ §3.1): смена обоев объекта из шапки любого модуля.
    document.addEventListener("click", function (event) {
      var node = event.target && event.target.closest
        ? event.target.closest("[data-obj-cover-hero]") : null;
      if (!node) return;
      event.preventDefault();
      pickObjectCover(node.getAttribute("data-obj-cover-hero"));
    });
    // V195.6 (ТЗ §1.3): осознанная прокрутка отменяет восстановление позиции.
    ["wheel", "touchmove", "keydown", "mousedown"].forEach(function (name) {
      window.addEventListener(name, markRouteScrollIntent, { passive: true });
    });
    // V195.6: отложенное обновление #pj-tabs после потери фокуса в КП.
    document.addEventListener("focusout", function () {
      if (!state.calcPaintPending) return;
      window.setTimeout(function () {
        if (state.calcPaintPending) paintCalcLive();
      }, 180);
    });
    $("#modal-close").addEventListener("click", closeModal);
    $("#modal-backdrop").addEventListener("click", function (event) {
      if (event.target === $("#modal-backdrop")) closeModal();
    });
    $("#btn-login").addEventListener("click", openEmailLogin);
    var partnersBtn = $("#btn-partners");
    if (partnersBtn) partnersBtn.addEventListener("click", function () {
      openFeedbackModal("partnership");
    });
    // V194.5.6-C (ТЗ §4): единая кнопка «Связаться с разработчиком».
    var feedbackBtn = $("#btn-feedback");
    if (feedbackBtn) feedbackBtn.addEventListener("click", function () {
      openFeedbackModal("support");
    });
    // V194.8.2 (ТЗ §3): кнопка «Установить на iPhone» в подвале + скрытие в PWA.
    var footerIos = $("#footer-ios-install");
    if (footerIos) footerIos.addEventListener("click", openIosInstallModal);
    updateIosInstallVisibility();
    try {
      var standaloneQuery = window.matchMedia
        ? window.matchMedia("(display-mode: standalone)") : null;
      if (standaloneQuery && standaloneQuery.addEventListener) {
        standaloneQuery.addEventListener("change", updateIosInstallVisibility);
      }
    } catch (e) { /* старый Safari — обновления режима не будет */ }
    var regBtn = $("#btn-register");
    if (regBtn) regBtn.addEventListener("click", function () { openRegistration("company_owner"); });
    $("#btn-logout").addEventListener("click", async function () {
      // V192.2 (ТЗ §1): ручной выход останавливает наблюдение и чистит локальный токен.
      stopSessionWatch();
      clearWebSession();
      // V192.6: вместе с сессией снимается и подтверждение доступа суперадмина.
      clearAdminVerified();
      closeAdminVerifyTimers();
      await sb.auth.signOut({ scope: "local" });
      // V194.6.3 (доп.): черновик регистрации не должен достаться другому аккаунту.
      regClearPending();
      if (state.reg) {
        regStopOtpTimer();
        state.reg.locked = false;
      }
      state.reg = null;
      state.profile = null;
      state.userId = null;
      state.userEmail = "";
      state.orgName = "";
      state.isSuper = false;
      state.pendingReg = false;
      state.legalV2 = null;
      renderSessionBadge();
      toast("Вы вышли из кабинета");
      location.hash = "#/";
    });
    var releaseNode = $("#release-tag");
    if (releaseNode) releaseNode.textContent = "Релиз " + (CFG.release || "");
    // V194.6.1 (ТЗ §1): верхние кнопки шапки «Тарифы» и «Обучение»
    // (десктоп — в topnav, телефон — в topbar-actions, topnav там скрыт).
    [["nav-tariffs", openTariffsModal], ["nav-tariffs-mobile", openTariffsModal],
     ["nav-learn", openLearningModal], ["nav-learn-mobile", openLearningModal]]
      .forEach(function (pair) {
        var node = $("#" + pair[0]);
        if (node) node.addEventListener("click", pair[1]);
      });

    // V195.6 (ТЗ §1.1): НЕ перерисовываем экран на TOKEN_REFRESHED/INITIAL_SESSION.
    // Причина моргания: раньше любое событие Supabase вызывало loadSession(),
    // а тот — renderRoute() с полной заменой #app: сбрасывался scrollY и галочки.
    sb.auth.onAuthStateChange(function (event, session) {
      var kind = String((event && event.event) || event || "").toUpperCase();
      if (kind === "TOKEN_REFRESHED" || kind === "USER_UPDATED" ||
          kind === "INITIAL_SESSION") {
        silentAuthRefresh(session);
        return;
      }
      if (kind === "SIGNED_IN" || kind === "SIGNED_OUT") {
        var nextUser = String((session && session.user && session.user.id) || "");
        if (kind === "SIGNED_IN" && nextUser && nextUser === state.userId &&
            !state.pendingReg) {
          silentAuthRefresh(session);
          return;
        }
        setTimeout(loadSession, 0);
      }
    });
    window.addEventListener("hashchange", function () {
      renderRoute();
      scheduleBackBar();
    });
    // V194.5.5-web: кнопка «← В Кабинет» доставляется после любого рендера.
    var backHost = $("#app");
    if (backHost && window.MutationObserver) {
      new MutationObserver(function () { ensureBackBar(); })
        .observe(backHost, { childList: true });
    }
    loadSession();
  }

  async function loadSession() {
    // V194.6.3 (доп.): «призрачная» сессия удалённого аккаунта гасится сразу —
    // getUser() проверяет живого пользователя на сервере, а не только JWT.
    var liveUser = await verifyLiveSession();
    await loadProfile();
    renderSessionBadge();
    // V194.6.3: незавершённая регистрация (нет пароля) не пускает в кабинет.
    try {
      await maybeResumeRegistration(liveUser);
    } catch (e) {
      console.warn("[reg] восстановление регистрации:", e);
    }
    // V193.10: права сотрудника подтягиваются вместе с профилем и скрывают пункты меню.
    try {
      await loadMyPermissions();
      applyNavPermissions();
    } catch (e) {
      console.warn("[permissions]", e);
    }
    if (state.userId) {
      // V192.2 (ТЗ §1): после перезагрузки страницы слежение восстанавливается.
      var saved = readWebSession();
      if (saved && (saved.token || saved.session_id)) {
        startSessionWatch(saved.token, saved.session_id);
        checkSessionAlive();
      }
    } else {
      stopSessionWatch();
      clearWebSession();
    }
    renderRoute();
  }

  document.addEventListener("DOMContentLoaded", init);
})();












