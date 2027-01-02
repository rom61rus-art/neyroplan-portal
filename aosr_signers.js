// V196.6.79 (ТЗ V196.6.79, только Web): Справочник подписантов объекта
// (public.project_signers) + полная интеграция в мастер АОСР: блок 5 ролей
// комиссии, вложения в бакет aosr_attachments, пикеры ведомости/томов ПД/РД.
// Отдельный модуль (index.html ?v=196.6.79 перед app.js, §5.9 — не раздувает
// app.js). Паритет Web↔Android 1-в-1 (V196.6.78): lib/services/
// project_signers_service.dart, lib/widgets/project_signers_sheet.dart,
// lib/aosr_screen.dart, lib/services/aosr_register_picker.dart,
// python_engine/aosr_generator.py:_person_line.
// Ошибки Supabase/Storage НЕ глушатся — показываются текстом (§5.8, без «тихих»
// заглушек). Слово «прораб» в видимом UI не выводится.
(function (global) {
  "use strict";
  var ROLE_CODES = ["tech_supervision", "contractor_rep", "contractor_control_rep", "author_supervision", "subcontractor_rep"];
  var ROLE_LABELS = {
    tech_supervision: "Представитель стройконтроля заказчика (технадзор)",
    contractor_rep: "Представитель подрядчика",
    contractor_control_rep: "Представитель стройконтроля подрядчика",
    author_supervision: "Представитель авторского надзора",
    subcontractor_rep: "Представитель субподрядчика (лица, выполнившего работы)"
  };
  var ROLE_SHORT_LABELS = {
    tech_supervision: "Стройконтроль заказчика",
    contractor_rep: "Представитель подрядчика (производитель работ)",
    contractor_control_rep: "Стройконтроль подрядчика",
    author_supervision: "Авторский надзор",
    subcontractor_rep: "Субподрядчик"
  };
  var ROLE_SIG_LABELS = {
    tech_supervision: "Подпись: стройконтроль заказчика",
    contractor_rep: "Подпись: подрядчик",
    contractor_control_rep: "Подпись: стройконтроль подрядчика",
    author_supervision: "Подпись: авторский надзор",
    subcontractor_rep: "Подпись: субподрядчик"
  };
  var ROLE_POSITION_HINT = { contractor_rep: "Производитель работ / Начальник участка / Главный инженер" };
  // 1-в-1 с ProjectSignersService.roleSignatureKeys и полями формы АОСР.
  var ROLE_SIGNATURE_KEYS = {
    tech_supervision: "sig_tech_supervision",
    contractor_rep: "sig_contractor",
    contractor_control_rep: "sig_contractor_control",
    author_supervision: "sig_author",
    subcontractor_rep: "sig_subcontractor"
  };
  var _ctx = {
    sb: function () { return global.sb; },
    getOrgId: function () { return Number(global.state && global.state.orgId ? global.state.orgId : 0); },
    getOrg: function () { return (global.state && global.state.orgRow) ? global.state.orgRow : null; },
    getProjectId: function () { return 0; },
    getProject: function () { return null; },
    toast: function (m) { if (global.console && global.console.log) global.console.log("[aosr] " + m); }
  };
  function setContext(c) {
    if (!c) return;
    if (typeof c.sb === "function") _ctx.sb = c.sb;
    if (typeof c.getOrgId === "function") _ctx.getOrgId = c.getOrgId;
    if (typeof c.getOrg === "function") _ctx.getOrg = c.getOrg;
    if (typeof c.getProjectId === "function") _ctx.getProjectId = c.getProjectId;
    if (typeof c.getProject === "function") _ctx.getProject = c.getProject;
    if (typeof c.toast === "function") _ctx.toast = c.toast;
  }
  function sb() { var c = (typeof _ctx.sb === "function") ? _ctx.sb() : null; return (c && typeof c.from === "function") ? c : (global.sb || null); }
  function notify(msg) { try { if (typeof _ctx.toast === "function") _ctx.toast(String(msg == null ? "" : msg)); } catch (e) { /* тост не критичен */ } }
  function errText(e) {
    if (!e) return "неизвестная ошибка";
    if (typeof e === "string") return e;
    var parts = [];
    if (e.message) parts.push(String(e.message));
    if (e.code) parts.push("code=" + String(e.code));
    if (e.details) parts.push(String(e.details));
    if (e.hint) parts.push(String(e.hint));
    return parts.length ? parts.join(" · ") : String(e);
  }
  // Полноценное HTML-экранирование: кавычки в ООО «…» больше не ломают верстку.
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }
  // V196.6.82 (ТЗ Блок 2.4): паритет с Python `initials()` — хвост после
  // фамилии разбирается через split(/[\s.]+/), слитные инициалы («Кузнецов Д.С.»)
  // больше не обрезаются до «Кузнецов Д.».
  function shortSignature(fullName) {
    var tokens = String(fullName == null ? "" : fullName).trim().split(/[\s.]+/).filter(Boolean);
    if (!tokens.length) return "";
    if (tokens.length === 1) return tokens[0];
    var surname = tokens[0];
    var initials = tokens.slice(1, 3).map(function (p) { return p.charAt(0).toUpperCase() + "."; }).join("");
    return (surname + " " + initials).trim();
  }
  // V196.6.80 (ТЗ Блок 3): дата в человеческом виде ДД.ММ.ГГГГ (в <input type=date>
  // всегда передаётся строго YYYY-MM-DD — конвертация только для подписи).
  function ruDate(v) {
    var s = String(v == null ? "" : v).trim().slice(0, 10);
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    return m ? (m[3] + "." + m[2] + "." + m[1]) : s;
  }
  function firstNonEmpty(list) {
    for (var i = 0; i < list.length; i++) {
      var s = String(list[i] == null ? "" : list[i]).trim();
      if (s) return s;
    }
    return "";
  }
  // Должность для UI/карточки: пустые заглушки «Сотрудник» и значения со словом
  // «прораб» отбрасываются (1-в-1 с ProjectSignersService._firstCleanPosition).
  function firstCleanPosition(list) {
    for (var i = 0; i < list.length; i++) {
      var s = String(list[i] == null ? "" : list[i]).trim();
      if (!s) continue;
      var low = s.toLowerCase();
      if (low === "сотрудник" || low.indexOf("прораб") >= 0) continue;
      return s;
    }
    return "";
  }
  // Строка представителя для бланка АОСР: «Должность ФИО, Организация, № НРС …,
  // приказ/доверенность …» без висячих запятых (1-в-1 с Android signerLine и
  // python_engine/aosr_generator.py:_person_line).
  function signerLine(s) {
    var it = s || {};
    var parts = [];
    var head = (String(it.position || "").trim() + " " + String(it.full_name || it.fio || "").trim()).trim();
    if (head) parts.push(head);
    var company = String(it.company_name || it.company || "").trim();
    if (company) parts.push(company);
    var nrs = String(it.nrs_number || it.nrs || "").trim();
    if (nrs) parts.push("№ НРС " + nrs);
    var order = String(it.order_doc || it.order || "").trim();
    if (order) parts.push("приказ/доверенность " + order);
    return parts.join(", ");
  }
  // Краткая подпись «Фамилия И.О.»: сохранённая в карточке, иначе из ФИО.
  function signerShortSignature(s) {
    var it = s || {};
    var own = String(it.short_signature || it.sig || "").trim();
    if (own) return own;
    return shortSignature(it.full_name || it.fio || "");
  }
  function defaultForRole(signers, roleCode) {
    var list = signers || [];
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].role_code || "") === String(roleCode) && list[i].is_default) return list[i];
    }
    return null;
  }
  async function listSigners(projectId, orgId) {
    var c = sb(); if (!c || !projectId || !orgId) return [];
    var r = await c.from("project_signers").select("*").eq("organization_id", orgId).eq("project_id", projectId).order("role_code").order("full_name");
    if (r && r.error) throw r.error;
    return (r && r.data) || [];
  }
  async function saveSigner(signer) {
    var c = sb(); if (!c) throw new Error("Supabase client недоступен");
    var orgId = Number(signer.organization_id), projId = Number(signer.project_id), role = String(signer.role_code || "");
    if (!orgId || !projId || !role || !String(signer.full_name || "").trim()) throw new Error("Заполните роль и ФИО подписанта");
    var rec = {
      organization_id: orgId, project_id: projId, role_code: role, full_name: String(signer.full_name || "").trim(),
      short_signature: String(signer.short_signature || shortSignature(signer.full_name)).trim(),
      position: String(signer.position || "").trim(),
      company_name: String(signer.company_name || "").trim(), company_inn: String(signer.company_inn || "").trim(),
      company_ogrn: String(signer.company_ogrn || "").trim(), nrs_number: String(signer.nrs_number || "").trim(),
      order_doc: String(signer.order_doc || "").trim(), is_default: !!signer.is_default,
      source_user_id: signer.source_user_id ? String(signer.source_user_id) : null
    };
    if (rec.is_default) {
      var u = await c.from("project_signers").update({ is_default: false }).eq("organization_id", orgId).eq("project_id", projId).eq("role_code", role);
      if (u && u.error) throw u.error;
    }
    if (signer.id) {
      var r = await c.from("project_signers").update(rec).eq("id", Number(signer.id)).eq("organization_id", orgId).select("*").single();
      if (r && r.error) throw r.error;
      return r && r.data;
    }
    var r2 = await c.from("project_signers").insert(rec).select("*").single();
    if (r2 && r2.error) throw r2.error;
    return r2 && r2.data;
  }
  async function deleteSigner(id, orgId) {
    var c = sb(); if (!c || !id) throw new Error("Supabase client недоступен");
    var r = await c.from("project_signers").delete().eq("id", Number(id)).eq("organization_id", orgId);
    if (r && r.error) throw r.error;
  }
  // V196.6.79 (ТЗ Блок 1.2): 1-в-1 с ProjectSignersService.pullFromTeam (Android
  // V196.6.78). В public.project_users НЕТ user_id — связь через auth_id (uuid).
  // Ошибки Supabase пробрасываются честно (throw), «тихих» catch больше нет.
  async function pullFromTeam(projectId, orgId) {
    var c = sb(); if (!c || !projectId || !orgId) return [];
    var pu = await c.from("project_users")
      .select("id,auth_id,project_id,name,title,custom_title,position,email,nrs_id,order_info")
      .eq("organization_id", orgId);
    if (pu && pu.error) throw pu.error;
    var rawRows = (pu && pu.data) || [];
    var scoped = [], shared = [];
    rawRows.forEach(function (row) {
      var pid = (row && row.project_id != null) ? Number(row.project_id) : null;
      if (pid === null) shared.push(row);
      else if (pid === Number(projectId)) scoped.push(row);
    });
    var rows = [], seenAuth = {}, seenEmail = {}, seenName = {};
    scoped.concat(shared).forEach(function (row) {
      var auth = String(row.auth_id || "").trim();
      var email = String(row.email || "").trim().toLowerCase();
      var name = String(row.name || "").trim().toLowerCase();
      if (auth && seenAuth[auth]) return;
      if (email && seenEmail[email]) return;
      if (name && seenName[name]) return;
      if (auth) seenAuth[auth] = 1;
      if (email) seenEmail[email] = 1;
      if (name) seenName[name] = 1;
      rows.push(row);
    });
    var authIds = [];
    rows.forEach(function (r) { var a = String(r.auth_id || "").trim(); if (a && authIds.indexOf(a) < 0) authIds.push(a); });
    var profMap = {};
    if (authIds.length) {
      var pr = await c.from("profiles").select("id,full_name,position,email,organization_id").in("id", authIds);
      if (pr && pr.error) throw pr.error;
      ((pr && pr.data) || []).forEach(function (p) { profMap[String(p.id || "")] = p; });
    }
    var orgIds = [];
    if (Number(orgId) > 0) orgIds.push(Number(orgId));
    Object.keys(profMap).forEach(function (k) {
      var oid = Number(profMap[k].organization_id || 0);
      if (oid > 0 && orgIds.indexOf(oid) < 0) orgIds.push(oid);
    });
    var orgMap = {};
    if (orgIds.length) {
      var o = await c.from("organizations").select("id,name,inn,ogrn").in("id", orgIds);
      if (o && o.error) throw o.error;
      ((o && o.data) || []).forEach(function (x) { orgMap[Number(x.id)] = x; });
    }
    var out = [];
    rows.forEach(function (row) {
      var auth = String(row.auth_id || "").trim();
      var p = auth ? profMap[auth] : null;
      var pOrg = p ? Number(p.organization_id || 0) : 0;
      var org = orgMap[pOrg] || orgMap[Number(orgId)] || null;
      var fullName = firstNonEmpty([p ? p.full_name : "", row.name]);
      var position = firstCleanPosition([row.custom_title, row.position, p ? p.position : "", row.title]);
      var item = {
        source_user_id: auth ? auth : null,
        email: firstNonEmpty([p ? p.email : "", row.email]),
        full_name: fullName,
        position: position,
        company_name: org ? String(org.name || "") : "",
        company_inn: org ? String(org.inn || "") : "",
        company_ogrn: org ? String(org.ogrn || "") : "",
        nrs_number: String(row.nrs_id || "").trim(),
        order_doc: String(row.order_info || "").trim()
      };
      if (String(item.full_name).trim()) out.push(item);
    });
    return out;
  }
  function parseSignersJson(v) {
    if (!v) return {};
    if (typeof v === "object") return Array.isArray(v) ? {} : v;
    if (typeof v === "string") {
      var s = v.trim();
      if (!s) return {};
      try {
        var parsed = JSON.parse(s);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
        return { additional_info: s };
      } catch (e) { return { additional_info: s }; }
    }
    return { additional_info: String(v) };
  }
  function signersToFlat(signersJson) {
    var s = parseSignersJson(signersJson) || {}, flat = {};
    ROLE_CODES.forEach(function (code) {
      var it = s[code] || {};
      var fio = it.fio || it.full_name || "";
      var sig = it.sig || it.short_signature || "";
      if (!sig && fio) sig = shortSignature(fio);
      flat[code + "_fio"] = fio;
      flat[code + "_position"] = it.position || "";
      flat[code + "_company"] = it.company || it.company_name || "";
      flat[code + "_company_inn"] = it.company_inn || "";
      flat[code + "_company_ogrn"] = it.company_ogrn || "";
      flat[code + "_nrs"] = it.nrs || it.nrs_number || "";
      flat[code + "_order"] = it.order || it.order_doc || "";
      flat[code + "_source_user_id"] = it.source_user_id || "";
      flat[code + "_sig"] = sig;
      flat[ROLE_SIGNATURE_KEYS[code]] = sig;
      flat[code + "_line"] = it.line || "";
    });
    ["object_name", "object_address", "client_info", "contractor_info", "designer_info", "work_executor", "additional_info"].forEach(function (k) { flat[k] = s[k] || ""; });
    return flat;
  }
  // ═══ Справочник подписантов объекта (модальное окно, 1-в-1 с Android
  // ProjectSignersSheet V196.6.78): список по 5 ролям + форма с раздельными
  // полями и «Подтянуть из команды объекта». ═══
  function openSignersModal(opts) {
    var d = global.document; if (!d) return;
    opts = opts || {};
    var st = {
      orgId: Number(opts.orgId || 0), projectId: Number(opts.projectId || 0),
      projectName: String(opts.projectName || ""),
      onChanged: typeof opts.onChanged === "function" ? opts.onChanged : null,
      signers: [], editing: null, sigTouched: false, sourceUserId: null, team: []
    };
    var old = d.getElementById("aosr-signers-ov");
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var ov = d.createElement("div");
    ov.id = "aosr-signers-ov";
    ov.className = "aosr-ov";
    ov.style.zIndex = "2100";
    // V196.6.80 (ТЗ Блок 4): липкая шапка, прокручиваемое тело, липкий футер —
    // вместо жёстких inline-стилей (вёрстка в styles.css, .aosr-*).
    ov.innerHTML = "<div class='aosr-dialog aosr-dialog--lg' role='dialog' aria-modal='true' aria-label='Справочник подписантов'>" +
      "<div class='aosr-dialog-head'>" +
        "<div><h3 class='aosr-dialog-title'>Подписанты ИД / АОСР</h3>" +
        "<p class='aosr-dialog-sub' id='sf-project'>" + esc(st.projectName) + "</p></div>" +
        "<button class='aosr-dialog-close' id='sf-close' type='button' title='Закрыть' aria-label='Закрыть'>✕</button>" +
      "</div>" +
      "<div class='aosr-dialog-body'>" +
        "<div class='aosr-toolbar'>" +
          "<button class='btn btn-navy btn-sm' id='sf-add' type='button'>Добавить подписанта</button>" +
          "<button class='btn btn-outline btn-sm' id='sf-reload' type='button'>Обновить список</button>" +
          "<span class='small muted' id='sf-status'></span>" +
        "</div>" +
        "<div id='sf-form-host'></div>" +
        "<div id='sf-list'></div>" +
      "</div>" +
      "<div class='aosr-dialog-foot'>" +
        "<button class='btn btn-outline btn-sm' id='sf-close-foot' type='button'>Закрыть</button>" +
      "</div>" +
    "</div>";
    d.body.appendChild(ov);
    function el(id) { return d.getElementById(id); }
    function setStatus(text) { var s = el("sf-status"); if (s) s.textContent = String(text || ""); }
    function findSigner(id) {
      for (var i = 0; i < st.signers.length; i++) { if (String(st.signers[i].id) === String(id)) return st.signers[i]; }
      return null;
    }
    function onEsc(e) {
      if (e && (e.key === "Escape" || e.keyCode === 27)) closeModal();
    }
    function closeModal() {
      if (typeof d.removeEventListener === "function") d.removeEventListener("keydown", onEsc);
      if (ov && ov.parentNode) ov.parentNode.removeChild(ov);
      if (st.onChanged) { try { st.onChanged(); } catch (e) { /* колбэк обновления списков */ } }
    }
    if (typeof d.addEventListener === "function") d.addEventListener("keydown", onEsc);
    if (ov.addEventListener) ov.addEventListener("click", function (e) { if (e && e.target === ov) closeModal(); });
    el("sf-close").addEventListener("click", closeModal);
    var sfFootClose = el("sf-close-foot");
    if (sfFootClose) sfFootClose.addEventListener("click", closeModal);
    el("sf-add").addEventListener("click", function () { openForm(null); });
    el("sf-reload").addEventListener("click", function () { loadList(); });
    function renderListError(msg) {
      var host = el("sf-list"); if (!host) return;
      host.innerHTML = "<div class='warn-box' style='border:1px solid #fecaca;background:#fef2f2;color:#991b1b;border-radius:10px;padding:10px'>" +
        "<b>Справочник подписантов не загружен</b><div class='small' style='margin-top:4px'>" + esc(msg) + "</div>" +
        "<div style='margin-top:8px'><button class='btn btn-outline btn-sm' id='sf-retry' type='button'>Повторить</button></div></div>";
      var r = el("sf-retry"); if (r) r.addEventListener("click", function () { loadList(); });
    }
    function renderList() {
      var host = el("sf-list"); if (!host) return;
      if (!st.orgId || !st.projectId) {
        host.innerHTML = "<div class='warn-box'>Не выбран объект — справочник подписантов ведётся по объекту.</div>";
        return;
      }
      var html = "";
      ROLE_CODES.forEach(function (role) {
        var items = st.signers.filter(function (s) { return String(s.role_code || "") === role; });
        html += "<div class='aosr-role-card'>" +
          "<div class='aosr-role-head'><span class='aosr-role-title'>" + esc(ROLE_LABELS[role] || role) + "</span>" +
          "<span class='small muted'>" + String(items.length) + "</span></div>";
        if (!items.length) {
          html += "<div class='aosr-empty'>Подписанты этой роли не добавлены</div></div>";
          return;
        }
        items.forEach(function (s) {
          var details = [];
          if (String(s.position || "").trim()) details.push(esc(String(s.position).trim()));
          if (String(s.company_name || "").trim()) details.push(esc(String(s.company_name).trim()));
          var reqs = [];
          if (String(s.company_inn || "").trim()) reqs.push("ИНН " + esc(String(s.company_inn).trim()));
          if (String(s.company_ogrn || "").trim()) reqs.push("ОГРН " + esc(String(s.company_ogrn).trim()));
          if (reqs.length) details.push(reqs.join(" · "));
          if (String(s.nrs_number || "").trim()) details.push("№ НРС " + esc(String(s.nrs_number).trim()));
          if (String(s.order_doc || "").trim()) details.push("Приказ/доверенность: " + esc(String(s.order_doc).trim()));
          html += "<div class='aosr-signer-card'>" +
            "<div class='aosr-signer-head'>" +
              "<b>" + esc(String(s.full_name || "")) + "</b>" +
              (s.is_default ? "<span class='pill pill-ok'>По умолчанию</span>" : "") +
            "</div>" +
            (String(s.short_signature || "").trim() ? "<div class='small' style='color:#334155'>Подпись: " + esc(String(s.short_signature).trim()) + "</div>" : "") +
            details.map(function (x) { return "<div class='small muted'>" + x + "</div>"; }).join("") +
            "<div class='aosr-signer-actions'>" +
              "<button class='btn btn-outline btn-sm sf-edit' type='button' data-id='" + esc(String(s.id)) + "'>Редактировать</button>" +
              "<button class='btn btn-outline btn-sm sf-del' type='button' data-id='" + esc(String(s.id)) + "'>Удалить</button>" +
            "</div></div>";
        });
        html += "</div>";
      });
      host.innerHTML = html;
      Array.prototype.forEach.call(host.querySelectorAll(".sf-edit"), function (b) {
        b.addEventListener("click", function () { var s = findSigner(b.getAttribute("data-id")); if (s) openForm(s); });
      });
      Array.prototype.forEach.call(host.querySelectorAll(".sf-del"), function (b) {
        b.addEventListener("click", function () { confirmDelete(b.getAttribute("data-id")); });
      });
    }
    async function loadList() {
      if (!st.orgId || !st.projectId) { renderList(); return; }
      setStatus("Загрузка справочника подписантов…");
      try {
        st.signers = await listSigners(st.projectId, st.orgId);
        setStatus(st.signers.length ? "" : "Справочник пуст — добавьте подписантов кнопкой «Добавить подписанта».");
        renderList();
      } catch (e) {
        setStatus("");
        renderListError(errText(e));
      }
    }
    async function confirmDelete(id) {
      var s = findSigner(id); if (!s) return;
      var ok = global.confirm("Удалить подписанта?\n" + String(s.full_name || "") + "\n" + (ROLE_LABELS[String(s.role_code || "")] || String(s.role_code || "")));
      if (!ok) return;
      try {
        await deleteSigner(s.id, st.orgId);
      } catch (e) {
        global.alert("Не удалось удалить подписанта: " + errText(e));
        return;
      }
      notify("Подписант «" + String(s.full_name || "") + "» удалён");
      if (st.onChanged) { try { st.onChanged(); } catch (e2) { /* обновление списков мастера */ } }
      await loadList();
    }
    function formField(label, cls, ph) {
      return "<label class='aosr-field'><span>" + esc(label) + "</span>" +
        "<input type='text' class='" + esc(cls) + "' placeholder='" + esc(ph || "") + "' /></label>";
    }
    function closeForm() {
      st.editing = null;
      var host = el("sf-form-host"); if (host) host.innerHTML = "";
    }
    function openForm(signer) {
      var host = el("sf-form-host"); if (!host) return;
      st.editing = signer || null;
      st.sigTouched = !!(signer && String(signer.short_signature || "").trim());
      st.sourceUserId = signer && signer.source_user_id ? String(signer.source_user_id) : null;
      st.team = [];
      var role = (signer && ROLE_CODES.indexOf(String(signer.role_code || "")) >= 0) ? String(signer.role_code) : ROLE_CODES[0];
      var hint = ROLE_POSITION_HINT[role] || "";
      var opts = ROLE_CODES.map(function (c) {
        return "<option value='" + esc(c) + "'" + (c === role ? " selected" : "") + ">" + esc(ROLE_LABELS[c] || c) + "</option>";
      }).join("");
      host.innerHTML = "<div class='aosr-section aosr-section--soft'>" +
        "<div class='aosr-role-head'>" +
          "<span class='aosr-section-title'>" + (signer ? "Подписант объекта" : "Новый подписант") + "</span>" +
          "<button class='btn btn-outline btn-sm' id='sf-form-close' type='button'>Свернуть</button></div>" +
        "<label class='aosr-field'><span>Роль в АОСР</span><select class='sf-role'>" + opts + "</select></label>" +
        "<div class='aosr-toolbar'>" +
          "<button class='btn btn-outline btn-sm sf-pull' type='button'>Подтянуть из команды объекта</button>" +
          "<span class='small muted sf-pull-status'></span></div>" +
        "<div class='sf-team'></div>" +
        "<div class='aosr-grid-2'>" +
          formField("ФИО *", "sf-fio", "Иванов Иван Иванович") + formField("Краткая подпись («Фамилия И.О.»)", "sf-sig") +
          formField("Должность", "sf-pos", hint) + formField("Организация", "sf-company", "ООО «Ромашка»") +
          formField("ИНН", "sf-inn", "7701234567") + formField("ОГРН", "sf-ogrn", "1177700000000") +
          formField("№ в НРС", "sf-nrs", "Н-001234") + formField("№ и дата приказа / доверенности", "sf-order", "Приказ №17 от 14.12.2026") +
        "</div>" +
        "<label class='aosr-check'>" +
          "<input type='checkbox' class='sf-default' /> <span>По умолчанию для этой роли</span></label>" +
        "<div class='aosr-form-actions'>" +
          "<button class='btn btn-outline btn-sm' id='sf-form-cancel' type='button'>Отмена</button>" +
          "<button class='btn btn-navy btn-sm sf-save' type='button'>Сохранить</button></div>" +
        "</div>";
      // V196.6.80 (ТЗ Блок 4): форма открывается в верхней части тела модалки и
      // плавно прокручивается в видимую область.
      if (typeof host.scrollIntoView === "function") {
        try { host.scrollIntoView({ behavior: "smooth", block: "nearest" }); }
        catch (e) { host.scrollIntoView(false); }
      }
      var fioIn = host.querySelector(".sf-fio"), sigIn = host.querySelector(".sf-sig"), posIn = host.querySelector(".sf-pos");
      var compIn = host.querySelector(".sf-company"), innIn = host.querySelector(".sf-inn"), ogrnIn = host.querySelector(".sf-ogrn");
      var nrsIn = host.querySelector(".sf-nrs"), orderIn = host.querySelector(".sf-order"), defCb = host.querySelector(".sf-default");
      var roleSel = host.querySelector(".sf-role"), saveBtn = host.querySelector(".sf-save");
      if (signer) {
        fioIn.value = String(signer.full_name || "");
        sigIn.value = String(signer.short_signature || "");
        posIn.value = String(signer.position || "");
        compIn.value = String(signer.company_name || "");
        innIn.value = String(signer.company_inn || "");
        ogrnIn.value = String(signer.company_ogrn || "");
        nrsIn.value = String(signer.nrs_number || "");
        orderIn.value = String(signer.order_doc || "");
        defCb.checked = !!signer.is_default;
      }
      fioIn.addEventListener("input", function () { if (!st.sigTouched) sigIn.value = shortSignature(fioIn.value); });
      sigIn.addEventListener("input", function () { st.sigTouched = true; });
      roleSel.addEventListener("change", function () { posIn.placeholder = ROLE_POSITION_HINT[roleSel.value] || ""; });
      host.querySelector("#sf-form-close").addEventListener("click", closeForm);
      host.querySelector("#sf-form-cancel").addEventListener("click", closeForm);
      host.querySelector(".sf-pull").addEventListener("click", async function () {
        var stEl = host.querySelector(".sf-pull-status"), teamBox = host.querySelector(".sf-team");
        stEl.textContent = "Загрузка команды объекта…";
        try {
          st.team = await pullFromTeam(st.projectId, st.orgId);
        } catch (e) {
          stEl.textContent = "";
          teamBox.innerHTML = "<div class='small' style='color:#991b1b'>Не удалось подтянуть команду объекта: " + esc(errText(e)) + "</div>";
          return;
        }
        stEl.textContent = st.team.length ? "Выберите сотрудника из команды:" : "В команде объекта не найдено участников с ФИО";
        teamBox.innerHTML = st.team.map(function (t, i) {
          var sub = [t.position, t.company_name].filter(Boolean).join(" · ");
          return "<div class='aosr-team-row'>" +
            "<div><b class='small'>" + esc(t.full_name) + "</b>" + (sub ? "<div class='small muted'>" + esc(sub) + "</div>" : "") + "</div>" +
            "<button class='btn btn-outline btn-sm sf-team-pick' type='button' data-i='" + String(i) + "'>Взять</button></div>";
        }).join("");
        Array.prototype.forEach.call(teamBox.querySelectorAll(".sf-team-pick"), function (b) {
          b.addEventListener("click", function () {
            var t = st.team[Number(b.getAttribute("data-i"))]; if (!t) return;
            fioIn.value = String(t.full_name || "").trim();
            sigIn.value = shortSignature(fioIn.value);
            st.sigTouched = false;
            posIn.value = String(t.position || "").trim();
            compIn.value = String(t.company_name || "").trim();
            innIn.value = String(t.company_inn || "").trim();
            ogrnIn.value = String(t.company_ogrn || "").trim();
            nrsIn.value = String(t.nrs_number || "").trim();
            orderIn.value = String(t.order_doc || "").trim();
            st.sourceUserId = t.source_user_id ? String(t.source_user_id) : null;
            stEl.textContent = "Подставлено из команды: " + String(t.full_name || "");
            teamBox.innerHTML = "";
          });
        });
      });
      saveBtn.addEventListener("click", async function () {
        var fullName = String(fioIn.value || "").trim();
        if (!fullName) { global.alert("Укажите ФИО подписанта"); return; }
        var sig = String(sigIn.value || "").trim() || shortSignature(fullName);
        var rec = {
          id: st.editing ? st.editing.id : null,
          organization_id: st.orgId, project_id: st.projectId, role_code: String(roleSel.value || ""),
          full_name: fullName, short_signature: sig,
          position: String(posIn.value || "").trim(), company_name: String(compIn.value || "").trim(),
          company_inn: String(innIn.value || "").trim(), company_ogrn: String(ogrnIn.value || "").trim(),
          nrs_number: String(nrsIn.value || "").trim(), order_doc: String(orderIn.value || "").trim(),
          is_default: !!defCb.checked, source_user_id: st.sourceUserId
        };
        saveBtn.disabled = true;
        try {
          await saveSigner(rec);
        } catch (e) {
          saveBtn.disabled = false;
          global.alert("Не удалось сохранить подписанта: " + errText(e));
          return;
        }
        saveBtn.disabled = false;
        notify(st.editing ? "Подписант обновлён" : "Подписант добавлен в справочник");
        closeForm();
        if (st.onChanged) { try { st.onChanged(); } catch (e2) { /* обновление списков мастера */ } }
        await loadList();
      });
    }
    loadList();
  }
  // ═══ Блок подписантов внутри Мастера АОСР: 5 ролей комиссии (1-в-1 с Android
  // V196.6.78). Рендерится в #aosr-signers-host; line/sig — обычные input,
  // collectSignersJson читает их актуальные значения. ═══
  function masterSignerState(host) { return (host && host.__aosrMs) ? host.__aosrMs : null; }
  function masterProjectName() {
    try {
      var p = (typeof _ctx.getProject === "function") ? _ctx.getProject() : null;
      return p ? String(p.name || "") : "";
    } catch (e) { return ""; }
  }
  function roleLinePrefill(flat, role) {
    var line = String(flat[role + "_line"] || "").trim();
    if (line) return line;
    return signerLine({
      position: flat[role + "_position"] || "",
      fio: flat[role + "_fio"] || "",
      company: flat[role + "_company"] || "",
      nrs: flat[role + "_nrs"] || "",
      order: flat[role + "_order"] || ""
    });
  }
  function refreshMasterSignerSelects(host) {
    var st = masterSignerState(host); if (!st) return;
    ROLE_CODES.forEach(function (role) {
      var sel = host.querySelector(".aosr-ms-pick[data-role='" + role + "']"); if (!sel) return;
      var current = String(sel.value || "");
      var pickedId = st.picked[role] ? String(st.picked[role].id || "") : "";
      var items = st.signers.filter(function (s) { return String(s.role_code || "") === role; });
      var opts = "<option value=''>— из справочника —</option>";
      items.forEach(function (s) {
        opts += "<option value='" + esc(String(s.id)) + "'>" + esc(String(s.full_name || "")) + (s.is_default ? " · по умолчанию" : "") + "</option>";
      });
      if (!items.length) opts += "<option value='' disabled>В справочнике нет подписантов этой роли</option>";
      sel.innerHTML = opts;
      var has = function (id) { return !!id && items.some(function (s) { return String(s.id) === id; }); };
      if (has(current)) sel.value = current;
      else if (has(pickedId)) sel.value = pickedId;
    });
  }
  function applySignerToRole(host, role, signer, force) {
    var st = masterSignerState(host); if (!st || !signer) return;
    st.picked[role] = signer;
    var lineEl = host.querySelector(".aosr-ms-line[data-role='" + role + "']");
    var sigEl = host.querySelector(".aosr-ms-sig[data-role='" + role + "']");
    if (lineEl && (force || !String(lineEl.value || "").trim())) lineEl.value = signerLine(signer);
    if (sigEl && (force || !String(sigEl.value || "").trim())) sigEl.value = signerShortSignature(signer);
    var sel = host.querySelector(".aosr-ms-pick[data-role='" + role + "']");
    if (sel && signer.id) sel.value = String(signer.id);
  }
  async function loadMasterSigners(host) {
    var st = masterSignerState(host); if (!st) return;
    var errEl = host.querySelector(".aosr-ms-error");
    if (!st.orgId || !st.projectId) {
      if (errEl) errEl.textContent = "Не выбран объект — справочник подписантов недоступен, заполните роли вручную.";
      return;
    }
    if (errEl) errEl.textContent = "Загрузка справочника подписантов…";
    try {
      st.signers = await listSigners(st.projectId, st.orgId);
    } catch (e) {
      if (errEl) errEl.textContent = "Справочник подписантов не загружен: " + errText(e);
      return;
    }
    if (errEl) errEl.textContent = st.signers.length ? "" : "Справочник подписантов объекта пуст — откройте «Справочник подписантов объекта» и добавьте подписантов.";
    refreshMasterSignerSelects(host);
    if (st.isNew && !st.defaultsApplied) {
      st.defaultsApplied = true;
      ROLE_CODES.forEach(function (role) {
        var def = defaultForRole(st.signers, role);
        if (def) applySignerToRole(host, role, def, true);
      });
    }
  }
  function mountMasterSigners(hostId, opts) {
    var d = global.document; if (!d) return null;
    var host = d.getElementById(hostId); if (!host) return null;
    opts = opts || {};
    var orgId = Number(opts.orgId || 0), projectId = Number(opts.projectId || 0);
    var initial = String(opts.initialSignersJson || "");
    var parsed = parseSignersJson(initial) || {};
    var flat = signersToFlat(initial);
    var legacy = parsed.additional_info ? String(parsed.additional_info) : "";
    var st = { orgId: orgId, projectId: projectId, signers: [], picked: {}, flat: flat, parsed: parsed, legacy: legacy,
      isNew: !initial.trim(), defaultsApplied: false };
    host.__aosrMs = st;
    host.dataset.wired = "1";
    var html = "<div class='aosr-section aosr-section--soft'>" +
      "<div class='aosr-toolbar'>" +
        "<button class='btn btn-outline btn-sm aosr-ms-dir' type='button'>Справочник подписантов объекта</button></div>" +
      "<div class='small muted aosr-ms-error'></div>" +
      (legacy ? "<div class='small muted'>Старый формат подписантов (произвольная строка, сохраняется без изменений): " + esc(legacy) + "</div>" : "");
    ROLE_CODES.forEach(function (role) {
      var lineVal = roleLinePrefill(flat, role);
      var sigVal = String(flat[role + "_sig"] || "").trim();
      if (!sigVal && flat[role + "_fio"]) sigVal = shortSignature(flat[role + "_fio"]);
      // V196.6.80 (ТЗ Блок 4): карточка роли — верхняя строка (название + select
      // справочника), ниже ровная сетка: «Представитель…» на всю ширину и
      // «Подпись (Фамилия И.О.)» половина строки на десктопе / 1fr на мобильном.
      html += "<div class='aosr-role-card aosr-ms-role' data-role='" + esc(role) + "'>" +
        "<div class='aosr-role-head'>" +
          "<span class='aosr-role-title'>" + esc(ROLE_SHORT_LABELS[role] || role) + "</span>" +
          "<select class='aosr-ms-pick' data-role='" + esc(role) + "'><option value=''>— из справочника —</option></select>" +
        "</div>" +
        "<div class='aosr-role-grid'>" +
          "<label class='aosr-field aosr-field--wide'><span>Представитель: должность, ФИО, реквизиты</span>" +
            "<input type='text' class='aosr-ms-line' data-role='" + esc(role) + "' value='" + esc(lineVal) + "' /></label>" +
          "<label class='aosr-field'><span>" + esc(ROLE_SIG_LABELS[role] || "Подпись") + "</span>" +
            "<input type='text' class='aosr-ms-sig' data-role='" + esc(role) + "' value='" + esc(sigVal) + "' /></label>" +
        "</div>" +
      "</div>";
    });
    html += "</div>";
    host.innerHTML = html;
    var dirBtn = host.querySelector(".aosr-ms-dir");
    if (dirBtn) dirBtn.addEventListener("click", function () {
      openSignersModal({
        orgId: st.orgId, projectId: st.projectId, projectName: masterProjectName(),
        onChanged: function () { loadMasterSigners(host); }
      });
    });
    ROLE_CODES.forEach(function (role) {
      var sel = host.querySelector(".aosr-ms-pick[data-role='" + role + "']");
      if (!sel) return;
      sel.addEventListener("change", function () {
        var id = String(sel.value || "");
        if (!id) { st.picked[role] = null; return; }
        var found = null;
        st.signers.forEach(function (s) { if (String(s.id) === id) found = s; });
        if (found) applySignerToRole(host, role, found, true);
      });
    });
    loadMasterSigners(host);
    return st;
  }
  // Единый signers_json (объект 5 ролей) 1-в-1 с Android V196.6.78:
  // { tech_supervision: { fio, position, company, company_inn, company_ogrn,
  //   nrs, order, source_user_id, line, sig }, ... }. line/sig берутся из
  // актуальных input-полей формы (ручные правки сохраняются).
  function collectSignersJson(hostId, extra) {
    var d = global.document; if (!d) return "";
    var host = d.getElementById(hostId); if (!host) return "";
    var st = masterSignerState(host); if (!st) return "";
    var out = {};
    ROLE_CODES.forEach(function (role) {
      var picked = st.picked[role] || null;
      var src = (st.parsed && st.parsed[role] && typeof st.parsed[role] === "object") ? st.parsed[role] : {};
      var block = picked ? {
        fio: String(picked.full_name || "").trim(),
        position: String(picked.position || "").trim(),
        company: String(picked.company_name || "").trim(),
        company_inn: String(picked.company_inn || "").trim(),
        company_ogrn: String(picked.company_ogrn || "").trim(),
        nrs: String(picked.nrs_number || "").trim(),
        order: String(picked.order_doc || "").trim(),
        source_user_id: picked.source_user_id ? String(picked.source_user_id) : ""
      } : {
        fio: String(st.flat[role + "_fio"] || src.fio || ""),
        position: String(st.flat[role + "_position"] || src.position || ""),
        company: String(st.flat[role + "_company"] || src.company || ""),
        company_inn: String(st.flat[role + "_company_inn"] || src.company_inn || ""),
        company_ogrn: String(st.flat[role + "_company_ogrn"] || src.company_ogrn || ""),
        nrs: String(st.flat[role + "_nrs"] || src.nrs || ""),
        order: String(st.flat[role + "_order"] || src.order || ""),
        source_user_id: String(st.flat[role + "_source_user_id"] || src.source_user_id || "")
      };
      var lineEl = host.querySelector(".aosr-ms-line[data-role='" + role + "']");
      var sigEl = host.querySelector(".aosr-ms-sig[data-role='" + role + "']");
      block.line = lineEl ? String(lineEl.value || "").trim() : "";
      block.sig = sigEl ? String(sigEl.value || "").trim() : "";
      out[role] = block;
    });
    if (st.legacy) out.additional_info = st.legacy;
    // V196.6.80 (ТЗ Блок 3 п.2): реквизиты объекта/организации формы мастера
    // (#aosr-obj-name → object_name, #aosr-obj-addr → object_address,
    // #aosr-org-name → contractor_info) — 1-в-1 с signersToFlat и Android.
    // Сохранённые ранее значения переносятся, непустые значения формы их перекрывают.
    ["object_name", "object_address", "client_info", "contractor_info", "designer_info", "work_executor"].forEach(function (k) {
      var saved = (st.parsed && st.parsed[k]) ? String(st.parsed[k]).trim() : "";
      if (saved) out[k] = saved;
    });
    if (extra && typeof extra === "object") {
      Object.keys(extra).forEach(function (k) {
        var v = String(extra[k] == null ? "" : extra[k]).trim();
        if (v) out[k] = v;
      });
    }
    return JSON.stringify(out);
  }
  // ═══ Вложения АОСР (бакет aosr_attachments): паспорта/сертификаты,
  // исполнительные схемы, фото скрытого узла. Ошибки Storage показываются
  // текстом (§5.8), «тихих» заглушек нет. ═══
  var AOSR_BUCKET = "aosr_attachments";
  // V196.6.81 (ТЗ Блок 1): Supabase Storage отклоняет кириллицу в ключе
  // (`Invalid key: org_59/act_2/certificates/АОСР_ШАБЛОН.pdf · code=InvalidKey`).
  // Таблица транслитерации: ключ в бакете — строго ASCII, а в интерфейсе и
  // печати остаётся оригинальное русское имя файла (`meta.name = f.name`).
  var TRANSLIT_MAP = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e",
    "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
    "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
    "ф": "f", "х": "h", "ц": "c", "ч": "ch", "ш": "sh", "щ": "sch",
    "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
    "і": "i", "ї": "yi", "є": "ye", "ґ": "g", "ў": "u"
  };
  var SAFE_NAME_MAX = 80;
  var SAFE_NAME_EXTS = [".jpeg", ".webp", ".docx", ".doc", ".pdf", ".jpg", ".png", ".xlsx", ".txt"];
  function translitAscii(s) {
    var src = String(s == null ? "" : s);
    var out = "";
    for (var i = 0; i < src.length; i++) {
      var ch = src.charAt(i);
      var low = ch.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(TRANSLIT_MAP, low)) {
        var tr = TRANSLIT_MAP[low];
        out += (ch === low) ? tr : (tr ? tr.charAt(0).toUpperCase() + tr.slice(1) : "");
      } else {
        out += ch;
      }
    }
    return out;
  }
  // Строго ASCII-ключ: [a-zA-Z0-9._-], повторы «_» схлопываются, длина имени
  // ограничена 80 символами с сохранением расширения (V196.6.81 Блок 1).
  function safeName(fn) {
    var raw = String(fn == null ? "" : fn).trim() || "file";
    raw = raw.replace(/[\\/:"*?<>|]+/g, "_");
    var ascii = translitAscii(raw).replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/_+/g, "_");
    ascii = ascii.replace(/^[_.]+|[_.]+$/g, "") || "file";
    var ext = "";
    var low = ascii.toLowerCase();
    for (var i = 0; i < SAFE_NAME_EXTS.length; i++) {
      var e = SAFE_NAME_EXTS[i];
      if (low.length > e.length && low.slice(-e.length) === e) { ext = ascii.slice(-e.length); break; }
    }
    var stem = ext ? ascii.slice(0, ascii.length - ext.length) : ascii;
    if (!stem) stem = "file";
    var room = SAFE_NAME_MAX - ext.length;
    if (stem.length > room) stem = stem.slice(0, Math.max(1, room)).replace(/[_.]+$/g, "") || "file";
    return stem + ext;
  }
  function baseName(path) { var s = String(path || ""); var i = s.lastIndexOf("/"); return i >= 0 ? s.slice(i + 1) : s; }
  // V196.6.81 (ТЗ Блок 1): короткий уникальный префикс — повторная загрузка
  // файла с тем же именем не перезатирает прежний объект и не даёт коллизий.
  function buildPath(orgId, actIdOrTmp, category, fileName) {
    return "org_" + String(orgId) + "/act_" + String(actIdOrTmp || "tmp") + "/" +
      String(category) + "/" + Date.now().toString(36) + "_" + safeName(fileName);
  }
  async function uploadAosrAttachment(opts) {
    var c = sb(); if (!c) throw new Error("Supabase client недоступен");
    var f = opts.file; if (!f || !f.name) throw new Error("Выберите файл для загрузки");
    var path = buildPath(Number(opts.orgId), opts.actIdOrTmp || "tmp", opts.category || "certificates", f.name);
    var bucket = c.storage.from(AOSR_BUCKET);
    var r = await bucket.upload(path, f, { upsert: true });
    if (r && r.error) throw r.error;
    var pub = await bucket.getPublicUrl(path);
    var url = (pub && pub.data && pub.data.publicUrl) || "";
    // meta.name — ОРИГИНАЛЬНОЕ русское имя: пользователь видит «АОСР_ШАБЛОН.pdf».
    return { name: f.name, cloud_path: path, url: url, category: opts.category || "certificates", size: Number(f.size || 0), uploaded_at: new Date().toISOString() };
  }
  async function deleteAosrAttachment(path) {
    var c = sb(); if (!c || !path) throw new Error("Supabase client недоступен");
    var r = await c.storage.from(AOSR_BUCKET).remove([String(path)]);
    if (r && r.error) throw r.error;
  }
  // «Открыть»: createSignedUrl(3600) → getPublicUrl → сохранённый url — файл из
  // приватного/RLS бакета открывается гарантированно.
  async function openAttachment(meta) {
    var m = meta || {};
    var path = String(m.cloud_path || "").trim();
    var url = String(m.url || "").trim();
    var c = sb();
    if (path && c && c.storage) {
      var bucket = c.storage.from(AOSR_BUCKET);
      var signedErr = "";
      try {
        var sg = await bucket.createSignedUrl(path, 3600);
        if (sg && !sg.error && sg.data && sg.data.signedUrl) { global.open(String(sg.data.signedUrl), "_blank"); return; }
        if (sg && sg.error) signedErr = errText(sg.error);
      } catch (e) { signedErr = errText(e); }
      try {
        var pub = await bucket.getPublicUrl(path);
        var pubUrl = (pub && pub.data && pub.data.publicUrl) ? String(pub.data.publicUrl) : "";
        if (pubUrl.indexOf("http") === 0) { global.open(pubUrl, "_blank"); return; }
      } catch (e2) { signedErr = signedErr || errText(e2); }
      if (url.indexOf("http") === 0) { global.open(url, "_blank"); return; }
      global.alert("Не удалось открыть файл " + path + (signedErr ? ": " + signedErr : ""));
      return;
    }
    if (url.indexOf("http") === 0) { global.open(url, "_blank"); return; }
    global.alert("У вложения нет пути в хранилище и ссылки.");
  }
  // Разбор certificates_json / schemes_json. Текст старой формы (не JSON-массив)
  // НЕ ломаем: возвращаем raw и не перезаписываем поле, пока не загружен новый файл.
  function parseAttachmentList(v) {
    if (!v) return { items: [], raw: "" };
    if (Array.isArray(v)) return { items: v.filter(Boolean), raw: "" };
    var s = String(v).trim();
    if (!s) return { items: [], raw: "" };
    try {
      var parsed = JSON.parse(s);
      if (Array.isArray(parsed)) return { items: parsed.filter(Boolean), raw: "" };
    } catch (e) { /* не JSON — сохраняем текст как есть */ }
    return { items: [], raw: s };
  }
  function readAttachmentField(targetId) {
    var d = global.document; var el = d ? d.getElementById(targetId) : null;
    if (!el) return { items: [], raw: "" };
    return parseAttachmentList(el.value || "");
  }
  function writeAttachmentField(targetId, items) {
    var d = global.document; var el = d ? d.getElementById(targetId) : null;
    if (!el) return;
    el.value = JSON.stringify(items || []);
  }
  var IMAGE_EXT_RE = /\.(jpe?g|png|webp|bmp|gif)$/i;
  // V196.6.81 (ТЗ Блок 2): единый резолвер ссылки вложения —
  // createSignedUrl(3600) → getPublicUrl → сохранённый meta.url.
  async function resolveAttachmentUrl(meta) {
    var m = meta || {};
    var path = String(m.cloud_path || "").trim();
    var url = String(m.url || "").trim();
    var c = sb();
    if (path && c && c.storage) {
      var bucket = c.storage.from(AOSR_BUCKET);
      try {
        var sg = await bucket.createSignedUrl(path, 3600);
        if (sg && !sg.error && sg.data && sg.data.signedUrl) return String(sg.data.signedUrl);
      } catch (e) { /* пробуем публичную ссылку */ }
      try {
        var pub = await bucket.getPublicUrl(path);
        var pubUrl = (pub && pub.data && pub.data.publicUrl) ? String(pub.data.publicUrl) : "";
        if (pubUrl.indexOf("http") === 0) return pubUrl;
      } catch (e2) { /* ниже — сохранённый url */ }
    }
    return url.indexOf("http") === 0 ? url : "";
  }
  function isImageAttachment(meta) {
    var m = meta || {};
    var name = String(m.name || "").trim() || baseName(m.cloud_path || m.url || "");
    return IMAGE_EXT_RE.test(name) || String(m.category || "") === "photo";
  }
  function attachmentRowHtml(meta) {
    var m = meta || {};
    if (m.legacy) {
      return "<div class='aosr-file-item aosr-file-legacy' data-path=''>" +
        "<span class='aosr-file-name small muted'>Текст из старой формы акта (сохранён без изменений): " + esc(String(m.text || "")) + "</span></div>";
    }
    var name = String(m.name || baseName(m.cloud_path) || "Файл");
    var size = m.size ? " (" + String(Number(m.size)) + " б)" : "";
    // V196.6.81 (ТЗ Блок 2): имя файла — отдельной строкой с многоточием и
    // title (не рвётся на вертикальные столбики в узкой карточке), кнопки
    // «Открыть/Удалить» — компактно под ним; для картинок/фото — миниатюра.
    var thumb = isImageAttachment(m)
      ? "<img class='aosr-photo-thumb aosr-photo-pending' alt='' title='Открыть фото в полном размере' />"
      : "";
    return "<div class='aosr-file-item' data-path='" + esc(String(m.cloud_path || m.url || "")) + "'>" +
      thumb +
      "<span class='aosr-file-name' title='" + esc(name) + "'>" + esc(name) + size + "</span>" +
      "<span class='aosr-file-actions'>" +
        "<button class='btn btn-outline btn-sm aosr-file-open' type='button'>Открыть</button>" +
        "<button class='btn btn-outline btn-sm aosr-file-del' type='button'>Удалить</button>" +
      "</span></div>";
  }
  function buildAttachmentBlock(cfg) {
    var d = global.document; if (!d) return;
    var box = d.createElement("div");
    box.className = "aosr-att-card";
    box.setAttribute("data-aosr-att", String(cfg.category || ""));
    box.innerHTML = "<div class='aosr-att-title'>" + esc(cfg.title) + "</div>" +
      "<input type='file' class='aosr-file-input' accept='" + esc(cfg.accept || "") + "' />" +
      "<div class='aosr-file-list'></div>";
    cfg.host.appendChild(box);
    var input = box.querySelector(".aosr-file-input"), list = box.querySelector(".aosr-file-list");
    function photoMeta(p) {
      var s = String(p || "").trim();
      if (!s) return null;
      return s.indexOf("http") === 0 ? { cloud_path: "", url: s, name: baseName(s) } : { cloud_path: s, url: "", name: baseName(s) };
    }
    function metaForPath(path) {
      var meta = null;
      if (cfg.mode === "photo") meta = photoMeta(cfg.photoPath);
      else (cfg.items || []).forEach(function (m) { if (m && String(m.cloud_path || m.url || "") === path) meta = m; });
      return meta || { cloud_path: path };
    }
    // V196.6.81 (ТЗ Блок 2): миниатюра фото/картинки — signed URL → public →
    // meta.url; клик открывает файл в полном размере (openAttachment).
    function loadThumbs() {
      Array.prototype.forEach.call(list.querySelectorAll(".aosr-photo-pending"), function (img) {
        var row = img.closest ? img.closest(".aosr-file-item") : null;
        var path = row ? String(row.getAttribute("data-path") || "") : "";
        var meta = metaForPath(path);
        img.classList.remove("aosr-photo-pending");
        img.classList.add("aosr-photo-loading");
        Promise.resolve(resolveAttachmentUrl(meta)).then(function (url) {
          img.classList.remove("aosr-photo-loading");
          if (url) { img.src = url; img.classList.add("aosr-photo-ready"); }
          else { img.classList.add("aosr-photo-failed"); img.alt = "Фото недоступно"; }
        }).catch(function () {
          img.classList.remove("aosr-photo-loading");
          img.classList.add("aosr-photo-failed");
          img.alt = "Фото недоступно";
        });
        img.addEventListener("click", function () { openAttachment(meta); });
      });
    }
    function renderRows() {
      var html = "";
      if (cfg.mode === "photo") {
        var pm = photoMeta(cfg.photoPath);
        if (pm) html = attachmentRowHtml(pm);
      } else {
        (cfg.items || []).forEach(function (m) { html += attachmentRowHtml(m); });
      }
      list.innerHTML = html;
      loadThumbs();
      Array.prototype.forEach.call(list.querySelectorAll(".aosr-file-open"), function (b) {
        b.addEventListener("click", function () {
          var row = b.closest ? b.closest(".aosr-file-item") : null;
          var path = row ? String(row.getAttribute("data-path") || "") : "";
          openAttachment(metaForPath(path));
        });
      });
      Array.prototype.forEach.call(list.querySelectorAll(".aosr-file-del"), function (b) {
        b.addEventListener("click", function () { removeRow(b); });
      });
    }
    async function removeRow(btn) {
      var row = btn.closest ? btn.closest(".aosr-file-item") : null;
      var path = row ? String(row.getAttribute("data-path") || "") : "";
      if (!path) return;
      if (!global.confirm("Удалить вложение из хранилища?\n" + path)) return;
      if (path.indexOf("http") !== 0) {
        try { await deleteAosrAttachment(path); }
        catch (e) { global.alert("Не удалось удалить вложение: " + errText(e)); return; }
      }
      if (cfg.mode === "photo") {
        cfg.photoPath = "";
        var hidden = d.getElementById("aosr-photo-path"); if (hidden) hidden.value = "";
      } else {
        cfg.items = (cfg.items || []).filter(function (m) { return !m || String(m.cloud_path || "") !== path; });
        writeAttachmentField(cfg.target, cfg.items);
      }
      renderRows();
    }
    input.addEventListener("change", async function () {
      var f = input.files && input.files[0]; if (!f) return;
      try {
        var meta = await uploadAosrAttachment({ file: f, orgId: cfg.orgId, actIdOrTmp: cfg.actIdOrTmp, category: cfg.category });
        if (cfg.mode === "photo") {
          cfg.photoPath = meta.cloud_path;
          var hidden = d.getElementById("aosr-photo-path"); if (hidden) hidden.value = meta.cloud_path;
        } else {
          var cur = readAttachmentField(cfg.target);
          var items = cur.items.slice();
          if (cur.raw) items.push({ legacy: true, text: cur.raw, name: "Текст из старой формы акта" });
          items = items.filter(function (m) { return !m || String(m.cloud_path || "") !== String(meta.cloud_path); });
          items.push(meta);
          cfg.items = items;
          writeAttachmentField(cfg.target, items);
        }
        input.value = "";
        renderRows();
        notify("Файл загружен: " + meta.name);
      } catch (e) {
        global.alert("Не удалось загрузить «" + cfg.title + "»: " + errText(e));
      }
    });
    renderRows();
  }
  // Блок вложений мастера АОСР. При открытии существующего акта СРАЗУ
  // проставляем сохранённый photo_path в #aosr-photo-path — иначе повторное
  // сохранение затрёт привязанное фото/скан. Текст старой формы в
  // certificates_json / schemes_json не затирается без загрузки новых файлов.
  function mountMasterAttachments(hostId, opts) {
    var d = global.document; if (!d) return;
    var host = d.getElementById(hostId); if (!host) return;
    opts = opts || {};
    var orgId = Number(opts.orgId || 0);
    var actIdOrTmp = (opts.actIdOrTmp == null || opts.actIdOrTmp === "") ? "tmp" : String(opts.actIdOrTmp);
    var certs = parseAttachmentList(opts.certsJson);
    var schemes = parseAttachmentList(opts.schemesJson);
    var photoPath = String(opts.photoPath || "").trim();
    // V196.6.82 (ТЗ Блок 2.3): загруженный оригинал акта (PDF/DOCX/DOC или /aosr/)
    // — это НЕ «Фото скрытого узла». Показываем его отдельной плашкой, а скрытое
    // #aosr-photo-path сохраняем без затирания, пока пользователь сам не загрузит
    // новое фото.
    var uploadedDoc = isUploadedDocPath(photoPath);
    host.innerHTML = "";
    var pHidden = d.getElementById("aosr-photo-path");
    if (!pHidden) {
      pHidden = d.createElement("input");
      pHidden.type = "hidden";
      pHidden.id = "aosr-photo-path";
      host.appendChild(pHidden);
    }
    pHidden.value = photoPath;
    if (uploadedDoc) {
      var plate = d.createElement("div");
      plate.className = "aosr-uploaded-plate";
      plate.innerHTML = "<div class='aosr-uploaded-info'>" +
        "<span class='aosr-uploaded-title'>Загруженный оригинал акта</span>" +
        "<span class='aosr-file-name' title='" + esc(photoPath) + "'>" +
        esc(baseName(photoPath) || photoPath) + "</span></div>";
      var openBtn = d.createElement("button");
      openBtn.type = "button";
      openBtn.className = "btn btn-outline btn-sm";
      openBtn.textContent = "Открыть";
      openBtn.addEventListener("click", function () {
        var isHttp = photoPath.indexOf("http") === 0;
        openAttachment({ cloud_path: isHttp ? "" : photoPath, url: isHttp ? photoPath : "" });
      });
      plate.appendChild(openBtn);
      host.appendChild(plate);
    }
    // V196.6.80 (ТЗ Блок 2/4): технические поля хранения (`#aosr-certs`,
    // `#aosr-attachments`, `#aosr-photo-path`) вынесены в `<div hidden>` мастера —
    // пустых видимых обёрток и «белых провалов» в форме нет. Три карточки
    // вложений — в адаптивной сетке `.aosr-att-grid`.
    var grid = d.createElement("div");
    grid.className = "aosr-att-grid";
    host.appendChild(grid);
    buildAttachmentBlock({
      host: grid, orgId: orgId, actIdOrTmp: actIdOrTmp, category: "certificates",
      title: "Паспорта и сертификаты (PDF/JPG/PNG)", accept: ".pdf,.jpg,.jpeg,.png,.webp",
      target: "aosr-certs", mode: "json", items: certs.items
    });
    buildAttachmentBlock({
      host: grid, orgId: orgId, actIdOrTmp: actIdOrTmp, category: "schemes",
      title: "Исполнительные схемы (PDF/JPG/PNG)", accept: ".pdf,.jpg,.jpeg,.png,.webp",
      target: "aosr-attachments", mode: "json", items: schemes.items
    });
    buildAttachmentBlock({
      host: grid, orgId: orgId, actIdOrTmp: actIdOrTmp, category: "photo",
      title: "Фото скрытого узла (JPG/PNG/WebP)", accept: ".jpg,.jpeg,.png,.webp",
      target: "aosr-photo-path", mode: "photo",
      // загруженный документ акта внутри карточки фото не показываем
      photoPath: uploadedDoc ? "" : photoPath
    });
  }
  // ═══ Пикеры с чекбоксами (1-в-1 с Android AosrRegisterPicker): ведомость
  // (work_statement_items → estimate_jobs.summary → project_calc_jobs) и тома
  // ПД/РД (project_drawings → project_calc_tomes). ═══
  /// V198.2.0 (ТЗ Блок 1): точность объёма материалов 3–4 знака после запятой
  /// (мелкие позиции `0.004 т` / `0.0025 т` больше не схлопываются в `0.00 т`),
  /// хвостовые нули у целых/ровных чисел обрезаются (`12.5`, `0.0045`, `150`).
  function formatQty(v) {
    var n = Number(String(v == null ? "" : v).replace(/\s/g, "").replace(",", "."));
    if (!isFinite(n)) return "0";
    var text = n.toFixed(4);
    text = text.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
    return text === "-0" ? "0" : text;
  }
  function openPickerModal(cfg) {
    var d = global.document; if (!d) return;
    var old = d.getElementById("aosr-picker-ov");
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var ov = d.createElement("div");
    ov.id = "aosr-picker-ov";
    ov.className = "aosr-ov";
    ov.style.zIndex = "2200";
    // V196.6.80 (ТЗ Блок 4): пикер — на общей системе классов (.aosr-dialog):
    // липкая шапка с ✕, тело со скроллом, футер с «Отмена / Подставить».
    ov.innerHTML = "<div class='aosr-dialog' role='dialog' aria-modal='true'>" +
      "<div class='aosr-dialog-head'>" +
        "<div><h3 class='aosr-dialog-title'>" + esc(cfg.title || "Выбор позиций") + "</h3></div>" +
        "<button class='aosr-dialog-close' id='pk-close' type='button' title='Закрыть' aria-label='Закрыть'>✕</button></div>" +
      "<div class='aosr-dialog-body'>" +
        "<input type='text' id='pk-search' class='form-input' placeholder='Поиск по наименованию' />" +
        "<div id='pk-list' class='aosr-file-list'><div class='small muted'>Загрузка…</div></div>" +
      "</div>" +
      "<div class='aosr-dialog-foot'>" +
        "<button class='btn btn-outline btn-sm' id='pk-cancel' type='button'>Отмена</button>" +
        "<button class='btn btn-navy btn-sm' id='pk-apply' type='button' disabled>Подставить (0)</button>" +
      "</div>" +
    "</div>";
    d.body.appendChild(ov);
    var list = d.getElementById("pk-list"), search = d.getElementById("pk-search"), applyBtn = d.getElementById("pk-apply");
    var items = [], selected = {};
    function onPickerEsc(e) { if (e && (e.key === "Escape" || e.keyCode === 27)) close(); }
    function close() {
      if (typeof d.removeEventListener === "function") d.removeEventListener("keydown", onPickerEsc);
      if (ov && ov.parentNode) ov.parentNode.removeChild(ov);
    }
    if (typeof d.addEventListener === "function") d.addEventListener("keydown", onPickerEsc);
    if (ov.addEventListener) ov.addEventListener("click", function (e) { if (e && e.target === ov) close(); });
    var pkClose = d.getElementById("pk-close");
    if (pkClose) pkClose.addEventListener("click", close);
    d.getElementById("pk-cancel").addEventListener("click", close);
    function refreshApply() {
      var n = 0;
      Object.keys(selected).forEach(function (k) { if (selected[k]) n++; });
      applyBtn.disabled = n === 0;
      applyBtn.textContent = "Подставить (" + String(n) + ")";
    }
    function render() {
      var q = String(search.value || "").trim().toLowerCase();
      var html = "";
      items.forEach(function (it, i) {
        if (q && String(it.label).toLowerCase().indexOf(q) < 0 && String(it.sub || "").toLowerCase().indexOf(q) < 0) return;
        html += "<label class='aosr-pick-row'>" +
          "<input type='checkbox' class='pk-cb' data-i='" + String(i) + "'" + (selected[i] ? " checked" : "") + " />" +
          "<span><span class='small'>" + esc(String(it.label)) + "</span>" +
          (it.sub ? "<div class='small muted'>" + esc(String(it.sub)) + "</div>" : "") + "</span></label>";
      });
      list.innerHTML = html || "<div class='small muted'>Позиции не найдены.</div>";
      Array.prototype.forEach.call(list.querySelectorAll(".pk-cb"), function (cb) {
        cb.addEventListener("change", function () { selected[Number(cb.getAttribute("data-i"))] = !!cb.checked; refreshApply(); });
      });
      refreshApply();
    }
    search.addEventListener("input", render);
    applyBtn.addEventListener("click", function () {
      var picked = [];
      items.forEach(function (it, i) { if (selected[i]) picked.push(it); });
      if (!picked.length) return;
      close();
      try { cfg.onPick(picked); } catch (e) { global.alert("Не удалось подставить выбранные позиции: " + errText(e)); }
    });
    Promise.resolve().then(function () { return cfg.loader(); }).then(function (rows) {
      items = (cfg.mapItems ? cfg.mapItems(rows || []) : (rows || []));
      if (!items.length) { list.innerHTML = "<div class='small muted'>Позиции не найдены — заполните поле вручную.</div>"; return; }
      render();
    }).catch(function (e) {
      list.innerHTML = "<div class='small' style='color:#991b1b'>Ошибка загрузки: " + esc(errText(e)) + "</div>";
    });
  }
  function asText(v, fb) { var s = String(v == null ? "" : v).trim(); return s || String(fb == null ? "" : fb); }
  function asNum(v) { var n = Number(String(v == null ? "" : v).replace(/\s/g, "").replace(",", ".")); return isFinite(n) ? n : 0; }
  // Порт KsActsService.parseJobRows (Android): positions / sections[].works_labor /
  // key_positions / supply_materials → плоские строки ведомости.
  function parseJobRows(summary) {
    if (!summary || typeof summary !== "object") return [];
    var rows = [], seen = {};
    function push(it) {
      var name = asText(it.name), unit = asText(it.unit, "шт"), type = asText(it.item_type, "work");
      var qty = asNum(it.plan_qty);
      if (!name || qty <= 0) return;
      var key = type + "|" + name.toLowerCase() + "|" + unit;
      if (seen[key]) return;
      seen[key] = 1;
      rows.push({ section_name: asText(it.section_name), item_type: type, code: asText(it.code), name: name, unit: unit, plan_qty: qty });
    }
    var analysis = summary.analysis;
    var sections = (analysis && typeof analysis === "object" && Array.isArray(analysis.sections)) ? analysis.sections
      : (Array.isArray(summary.sections) ? summary.sections : []);
    var titles = {};
    sections.forEach(function (sec) {
      if (!sec || typeof sec !== "object") return;
      var nm = asText(sec.name || sec.title || sec.section_name);
      var no = asText(sec.sn || sec.section_number || sec.number || sec.no);
      if (no && nm) titles[no] = nm;
    });
    (Array.isArray(summary.positions) ? summary.positions : []).forEach(function (p) {
      if (!p || typeof p !== "object") return;
      var isMat = p.is_supply === true || p.is_equipment === true;
      push({ section_name: titles[asText(p.section_no)] || "", item_type: isMat ? "material" : "work", code: p.code, name: p.name, unit: p.unit, plan_qty: Math.abs(asNum(p.quantity != null ? p.quantity : p.qty)) });
    });
    sections.forEach(function (sec) {
      if (!sec || typeof sec !== "object") return;
      var sectionName = asText(sec.name || sec.title || sec.section_name);
      (Array.isArray(sec.works_labor) ? sec.works_labor : []).forEach(function (w) {
        if (!w || typeof w !== "object") return;
        var excl = asText(w.excluded_as).toLowerCase();
        if (excl === "material" || excl === "machine") return;
        push({ section_name: sectionName, item_type: "work", code: w.code, name: w.name != null ? w.name : w.title, unit: w.unit, plan_qty: asNum(w.quantity != null ? w.quantity : w.qty) });
      });
      (Array.isArray(sec.key_positions) ? sec.key_positions : []).forEach(function (p) {
        if (!p || typeof p !== "object") return;
        var kind = asText(p.kind).toLowerCase();
        push({ section_name: sectionName, item_type: (kind.indexOf("material") >= 0 || kind.indexOf("equip") >= 0) ? "material" : "work", code: p.code, name: p.name, unit: p.unit, plan_qty: asNum(p.quantity != null ? p.quantity : (p.qty != null ? p.qty : p.volume)) });
      });
    });
    var mats = Array.isArray(summary.supply_materials) ? summary.supply_materials
      : (Array.isArray(summary.materials_report) ? summary.materials_report : []);
    mats.forEach(function (m) {
      if (!m || typeof m !== "object") return;
      push({ section_name: asText(m.section_name || m.section), item_type: "material", code: m.code, name: m.name, unit: m.unit, plan_qty: asNum(m.quantity != null ? m.quantity : (m.plan_quantity != null ? m.plan_quantity : m.qty)) });
    });
    return rows;
  }
  // V196.6.83 (ТЗ Блок 2): честное разделение work / material / machinery
  // 1-в-1 с Android (KsActsService.costModelItemType) и движком
  // (python_engine/project_calc_engine.py: WORK_NAME_PREFIXES, cost_bucket).
  var WORK_ACTION_PREFIXES = ["демонтаж", "монтаж", "устройство", "заделка",
    "усиление", "погрузка", "вывоз", "разработка", "бетонирование",
    "армирование", "бурение", "кладка", "выемка", "разборка",
    "технологический регламент", "восстановление"];
  var MACHINERY_WORDS = ["автокран", "экскаватор", "бетононасос", "самосвал", "погрузчик"];
  var PLASTER_WORK_UNITS = ["м2", "м²", "кв.м", "компл", "компл.", "ком.п.л", "комплект"];
  function normName(v) { return asText(v).toLowerCase().replace(/ё/g, "е"); }
  function costModelItemType(raw) {
    var r = raw || {};
    var kind = normName(r.kind), bucketName = normName(r.bucket);
    var name = normName(r.title != null ? r.title : r.name);
    var unit = normName(r.unit).replace(/\s+/g, "");
    var isMachinery = bucketName.indexOf("machin") >= 0 || bucketName === "mech" ||
      bucketName.indexOf("mech") >= 0 || bucketName.indexOf("tech") >= 0 ||
      kind.indexOf("machin") >= 0 || kind === "mech" || kind.indexOf("tech") >= 0 ||
      MACHINERY_WORDS.some(function (w) { return name.indexOf(w) >= 0; });
    if (isMachinery) return "machinery";
    var isMaterial = bucketName === "materials" || bucketName === "equipment" ||
      kind.indexOf("mat") >= 0 || kind.indexOf("equip") >= 0;
    if (!isMaterial) return "work";
    if (WORK_ACTION_PREFIXES.some(function (p) { return name.indexOf(p) === 0; })) return "work";
    if (name.indexOf("штукатурка") === 0 && PLASTER_WORK_UNITS.indexOf(unit) >= 0) return "work";
    return "material";
  }
  function rowFromCostModel(raw) {
    var r = raw || {};
    return {
      section_name: asText(r.section || r.folder), item_type: costModelItemType(raw), code: "",
      name: asText(r.title != null ? r.title : r.name, "Позиция"), unit: asText(r.unit), plan_qty: asNum(r.qty)
    };
  }
  async function loadStatementRows(orgId, projectId) {
    var c = sb(); if (!c || !orgId || !projectId) return [];
    var r = await c.from("work_statement_items")
      .select("id,section_name,item_type,code,name,unit,plan_qty,sort_order")
      .eq("organization_id", orgId).eq("project_id", projectId)
      .order("sort_order", { ascending: true }).limit(2000);
    if (r && r.error) throw r.error;
    return (r && r.data) || [];
  }
  // Фолбэк-цепочка 1-в-1 с AosrRegisterPicker.loadItems (Android):
  // work_statement_items → estimate_jobs.summary → project_calc_jobs.cost_model_json.
  // V196.6.83 (ТЗ Блок 2): строгая изоляция объекта — при projectId > 0
  // читаются ТОЛЬКО сметы (`object_id`) и расчёты (`project_id`) этого объекта;
  // чужие сметы/расчёты компании в АОСР не попадают. Ничего нет — пустой [].
  async function loadAosrRows(orgId, projectId) {
    var rows = await loadStatementRows(orgId, projectId);
    if (rows.length) return rows;
    var c = sb(); if (!c) return [];
    var pid = Number(projectId || 0);
    var ejq = c.from("estimate_jobs").select("id,source_name,status,object_id,created_at")
      .eq("organization_id", orgId);
    if (pid > 0) ejq = ejq.eq("object_id", pid);
    var ej = await ejq.order("created_at", { ascending: false }).limit(80);
    if (ej && ej.error) throw ej.error;
    var jobs = ((ej && ej.data) || []).filter(function (j) { return String(j.status || "") !== "failed"; });
    if (pid > 0) {
      jobs = jobs.filter(function (j) { return Number(j.object_id) === pid; });
    } else {
      jobs.sort(function (a, b) {
        var ao = Number(a.object_id) === pid ? 0 : 1;
        var bo = Number(b.object_id) === pid ? 0 : 1;
        return ao - bo;
      });
    }
    for (var i = 0; i < Math.min(5, jobs.length); i++) {
      var s = await c.from("estimate_jobs").select("summary").eq("id", jobs[i].id).maybeSingle();
      if (s && s.error) throw s.error;
      var parsed = parseJobRows(s && s.data ? s.data.summary : null);
      if (parsed.length) return parsed;
    }
    var cjq = c.from("project_calc_jobs")
      .select("id,project_id,project_title,status,cost_model_json,created_at")
      .eq("org_id", orgId).eq("status", "done");
    if (pid > 0) cjq = cjq.eq("project_id", pid);
    var cj = await cjq.order("created_at", { ascending: false }).limit(30);
    if (cj && cj.error) throw cj.error;
    var calc = (cj && cj.data) || [];
    if (pid > 0) {
      calc = calc.filter(function (job) { return Number(job.project_id) === pid; });
    }
    for (var k = 0; k < Math.min(3, calc.length); k++) {
      var model = calc[k].cost_model_json;
      var rws = (model && typeof model === "object" && Array.isArray(model.rows)) ? model.rows : [];
      if (rws.length) return rws.map(rowFromCostModel).filter(function (x) { return x && x.name; });
    }
    return [];
  }
  // Тома ПД/РД: реестр чертежей объекта (project_drawings) → тома расчётов
  // (project_calc_tomes). Колонки сверены по supabase/schema_snapshot.sql.
  async function loadTomeRows(orgId, projectId) {
    var c = sb(); if (!c || !orgId || !projectId) return [];
    var r = await c.from("project_drawings").select("id,code,title")
      .eq("organization_id", orgId).eq("project_id", projectId).limit(500);
    if (r && r.error) throw r.error;
    var rows = ((r && r.data) || []).map(function (x) {
      var code = String(x.code || "").trim(), title = String(x.title || "").trim();
      return { code: code, title: title, line: (code && title) ? (code + " — " + title) : (code || title) };
    }).filter(function (x) { return x.line; });
    if (rows.length) return rows;
    var t = await c.from("project_calc_tomes").select("id,title,file_name")
      .eq("org_id", orgId).eq("project_id", projectId).limit(500);
    if (t && t.error) throw t.error;
    return ((t && t.data) || []).map(function (x) {
      var title = String(x.title || x.file_name || "").trim();
      return { code: "", title: title, line: title };
    }).filter(function (x) { return x.line; });
  }
  function appendLines(targetId, lines, sep) {
    var d = global.document; if (!d) return;
    var el = d.getElementById(targetId); if (!el) return;
    var add = (lines || []).filter(function (l) { return String(l || "").trim(); });
    if (!add.length) return;
    var cur = String(el.value || "").replace(/\s+$/, "");
    el.value = cur ? (cur + (sep || "\n") + add.join(sep || "\n")) : add.join(sep || "\n");
  }
  function openWorksPicker(opts) {
    var o = opts || {};
    var orgId = Number(o.orgId || 0), projectId = Number(o.projectId || 0), targetId = o.targetId || "aosr-work-name";
    openPickerModal({
      title: "Работы из ведомости",
      loader: function () { return loadAosrRows(orgId, projectId); },
      mapItems: function (rows) {
        // V196.6.83 (ТЗ Блок 2): строго работы — без фолбэка на материалы/технику.
        var works = rows.filter(function (r) { return asText(r.item_type, "work") === "work"; });
        return works.map(function (r) {
          var qty = (formatQty(r.plan_qty) + " " + asText(r.unit, "")).trim();
          var sub = [asText(r.section_name), asText(r.code)].filter(Boolean).join(" · ");
          return { label: asText(r.name, "Позиция") + " — " + qty, sub: sub };
        });
      },
      onPick: function (picked) {
        var d = global.document;
        var el = d ? d.getElementById(targetId) : null;
        var base = el ? String(el.value || "").split(/\r?\n/).filter(function (s) { return String(s).trim(); }).length : 0;
        var lines = picked.map(function (it, i) { return String(base + i + 1) + ". " + it.label; });
        appendLines(targetId, lines, "\n");
      }
    });
  }
  function openMaterialsPicker(opts) {
    var o = opts || {};
    var orgId = Number(o.orgId || 0), projectId = Number(o.projectId || 0), targetId = o.targetId || "aosr-materials";
    openPickerModal({
      title: "Материалы из ведомости",
      loader: function () { return loadAosrRows(orgId, projectId); },
      mapItems: function (rows) {
        // V196.6.83 (ТЗ Блок 2): строго материалы — без фолбэка на работы.
        var mats = rows.filter(function (r) { return asText(r.item_type, "material") === "material"; });
        return mats.map(function (r) {
          var qty = (formatQty(r.plan_qty) + " " + asText(r.unit, "")).trim();
          var sub = [asText(r.section_name), asText(r.code)].filter(Boolean).join(" · ");
          return { label: asText(r.name, "Позиция") + " — " + qty, sub: sub };
        });
      },
      onPick: function (picked) {
        appendLines(targetId, picked.map(function (it) { return it.label; }), "; ");
      }
    });
  }
  function openTomesPicker(opts) {
    var o = opts || {};
    var orgId = Number(o.orgId || 0), projectId = Number(o.projectId || 0), targetId = o.targetId || "aosr-pd";
    openPickerModal({
      title: "Тома проектной документации",
      loader: function () { return loadTomeRows(orgId, projectId); },
      mapItems: function (rows) {
        return rows.map(function (r) { return { label: r.line, sub: "" }; });
      },
      onPick: function (picked) {
        appendLines(targetId, picked.map(function (it) { return it.label; }), "\n");
      }
    });
  }
  // ═══ V196.6.81 (ТЗ Блок 3/5): Предпросмотр 344/пр, печатный форматтер,
  // распознавание полей из загруженного файла (/api/aosr/parse-file) и
  // выгрузка бланка DOCX (/api/aosr/generate). Вся вёрстка — здесь, в
  // app.js только точечные вызовы. ═══
  function apiBaseUrl() {
    try {
      if (typeof _ctx.apiBase === "function") {
        var b = String(_ctx.apiBase() || "").trim();
        if (b) return b.replace(/\/+$/, "");
      }
    } catch (e) { /* ниже конфиг */ }
    var cfg = global.NEYROPLAN_CONFIG || {};
    var health = String(cfg.engineHealthUrl || "").trim();
    return health ? health.replace(/\/health(?:\?.*)?$/, "") : "";
  }
  async function sessionToken() {
    try {
      if (typeof _ctx.token === "function") {
        var t = await _ctx.token();
        if (t) return String(t);
      }
    } catch (e) { /* ниже — прямой запрос сессии */ }
    try {
      var c = sb();
      if (c && c.auth && typeof c.auth.getSession === "function") {
        var s = await c.auth.getSession();
        return String((s && s.data && s.data.session && s.data.session.access_token) || "");
      }
    } catch (e2) { /* нет сессии */ }
    return "";
  }
  async function postEngineJson(path, body) {
    var base = apiBaseUrl();
    if (!base) throw new Error("Адрес сервера обработки не настроен");
    var token = await sessionToken();
    if (!token) throw new Error("Сессия истекла — войдите заново");
    var resp = await fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
      body: JSON.stringify(body || {})
    });
    var raw = await resp.text();
    var data = null;
    try { data = raw ? JSON.parse(raw) : null; } catch (e) { data = null; }
    if (!resp.ok) {
      var msg = (data && (data.error || data.message || (data.detail && (data.detail.message || data.detail)))) || raw || ("HTTP " + resp.status);
      throw new Error(String(msg).slice(0, 400));
    }
    return data || {};
  }
  // Человеческий список приложений акта (никакого сырого JSON в UI и печати).
  function actAttachmentNames(act) {
    var a = act || {};
    var out = [];
    ["certificates_json", "schemes_json"].forEach(function (key) {
      var parsed = parseAttachmentList(a[key]);
      (parsed.items || []).forEach(function (m) {
        if (!m) return;
        if (m.legacy) { if (String(m.text || "").trim()) out.push({ name: String(m.text).trim().slice(0, 200), legacy: true }); return; }
        var name = String(m.name || baseName(m.cloud_path || m.url || "") || "Файл").trim();
        if (name) out.push({ name: name, meta: m });
      });
      if (parsed.raw) out.push({ name: String(parsed.raw).slice(0, 200), legacy: true });
    });
    var photo = String(a.photo_path || "").trim();
    // V196.6.82 (ТЗ Блок 2.3): загруженный оригинал акта (PDF/DOCX/DOC или /aosr/)
    // НЕ является «Фото скрытого узла» — в список «Приложения» он не попадает.
    if (photo && !isUploadedDocPath(photo)) {
      out.push({ name: "Фото скрытого узла: " + (baseName(photo) || photo), meta: { cloud_path: photo.indexOf("http") === 0 ? "" : photo, url: photo.indexOf("http") === 0 ? photo : "" }, photo: true });
    }
    return out;
  }
  function attachmentsText(act) {
    var names = actAttachmentNames(act).map(function (it) { return it.name; });
    return names.length ? names.join("; ") : "—";
  }
  // Реквизиты акта: signers_json → объект/организация из контекста.
  function actRequisites(act) {
    var a = act || {};
    var flat = {};
    try { flat = signersToFlat(String(a.signers_json || "")) || {}; } catch (e) { flat = {}; }
    var proj = null;
    try {
      if (typeof _ctx.getProject === "function") proj = _ctx.getProject();
    } catch (e2) { proj = null; }
    // V196.6.82 (ТЗ Блок 2.4): организация читается через getOrg() контекста
    // (app.js передаёт state.orgRow), резерв — global.state.orgRow. Иначе строка
    // «Лицо, осуществляющее строительство» оставалась пустой в Предпросмотре,
    // печати и .docx.
    var org = null;
    try {
      if (typeof _ctx.getOrg === "function") org = _ctx.getOrg();
    } catch (e3) { org = null; }
    if (!org) org = (global.state && global.state.orgRow) ? global.state.orgRow : null;
    var orgInfo = String(flat.contractor_info || "").trim();
    if (!orgInfo && org) {
      orgInfo = [String(org.name || ""), org.inn ? "ИНН " + org.inn : "", org.ogrn ? "ОГРН " + org.ogrn : "",
        org.legal_address ? String(org.legal_address) : ""].filter(Boolean).join(", ");
    }
    return {
      flat: flat,
      object_name: String(flat.object_name || (proj && proj.name) || "").trim(),
      object_address: String(flat.object_address || (proj && proj.address) || "").trim(),
      contractor_info: orgInfo
    };
  }
  // ── Чистый форматтер бланка 344/пр (лист предпросмотра и печать) ────────────
  function aosrSheetRows(act) {
    var a = act || {};
    function v(x) { var s = String(x == null ? "" : x).trim(); return s || "—"; }
    var axes = String(a.axes_and_marks || "").trim();
    var rows = [
      ["1. К освидетельствованию предъявлены следующие работы", v(a.work_name) + (axes ? " · " + axes : "")],
      ["2. Работы выполнены по проектной документации", v(a.project_doc)],
      ["3. При выполнении работ применены", v(a.materials_used)],
      ["4. Предъявлены документы, подтверждающие соответствие", v(a.schemes_and_tests)],
      ["5. Даты: начала работ / окончания работ", (ruDate(a.start_date) || "—") + " / " + (ruDate(a.end_date) || "—")],
      ["6. Работы выполнены в соответствии с", v(a.sp_regulations)],
      ["7. Разрешается производство последующих работ", v(a.next_work_allowed)],
      ["Количество экземпляров", v(a.copies_count || 5)]
    ];
    return rows;
  }
  function aosrSheetSigners(act) {
    var flat = {};
    try { flat = signersToFlat(String((act || {}).signers_json || "")) || {}; } catch (e) { flat = {}; }
    return ROLE_CODES.map(function (code) {
      var line = String(flat[code + "_line"] || "").trim();
      var fio = String(flat[code + "_fio"] || "").trim();
      var sig = String(flat[code + "_sig"] || "").trim();
      return {
        code: code,
        role: String(ROLE_LABELS[code] || code),
        who: line || fio || "—",
        sig: sig || "—"
      };
    });
  }
  // Лист А4 для модального предпросмотра: белая страница, чёткая типографика.
  function previewSheetHtml(act) {
    var a = act || {};
    var req = actRequisites(a);
    var num = String(a.act_number || "—");
    var dateText = ruDate(a.act_date) || "—";
    var h = "<div class='aosr-preview-sheet'>";
    h += "<div class='aosr-sheet-org'>Объект капитального строительства</div>";
    h += "<div class='aosr-sheet-object'>" + esc(req.object_name || "—") +
      (req.object_address ? "<div class='aosr-sheet-addr'>" + esc(req.object_address) + "</div>" : "") + "</div>";
    h += "<div class='aosr-sheet-org'>Лицо, осуществляющее строительство</div>";
    h += "<div class='aosr-sheet-object'>" + esc(req.contractor_info || "—") + "</div>";
    h += "<div class='aosr-sheet-title'>АКТ освидетельствования скрытых работ № " + esc(num) + "</div>";
    h += "<div class='aosr-sheet-date'>от " + esc(dateText) + " г.</div>";
    h += "<table class='aosr-sheet-table'><tbody>";
    aosrSheetRows(a).forEach(function (r) {
      h += "<tr><th>" + esc(r[0]) + "</th><td>" + esc(r[1]) + "</td></tr>";
    });
    h += "</tbody></table>";
    h += "<div class='aosr-sheet-sub'>Представители комиссии</div>";
    h += "<table class='aosr-sheet-signers'><tbody><tr><th>Роль</th><th>ФИО и реквизиты</th><th>Подпись</th></tr>";
    aosrSheetSigners(a).forEach(function (s) {
      h += "<tr><td>" + esc(s.role) + "</td><td>" + esc(s.who) + "</td><td>" + esc(s.sig) + "</td></tr>";
    });
    h += "</tbody></table>";
    h += "<div class='aosr-sheet-sub'>Приложения</div>";
    var apps = actAttachmentNames(a);
    if (!apps.length) h += "<div class='aosr-sheet-empty'>Приложений нет.</div>";
    else {
      h += "<ul class='aosr-sheet-apps'>";
      apps.forEach(function (it, i) {
        h += "<li><span class='aosr-sheet-app-name'>" + esc(it.name) + "</span>" +
          (it.legacy ? "" : "<button class='btn btn-outline btn-sm aosr-sheet-app-open' type='button' data-app='" + String(i) + "'>Открыть</button>") +
          "</li>";
      });
      h += "</ul>";
    }
    h += "<div class='aosr-sheet-photo' id='aosr-sheet-photo'></div>";
    h += "</div>";
    return h;
  }
  // Печатная версия (тот же чистый форматтер, без сырого JSON вложений).
  function buildPrintHtml(act) {
    var a = act || {};
    var req = actRequisites(a);
    var rows = aosrSheetRows(a).map(function (r) {
      return "<tr><td style='border:1px solid #334155;padding:4px 6px;font-weight:600;width:44%'>" + esc(r[0]) +
        "</td><td style='border:1px solid #334155;padding:4px 6px'>" + esc(r[1]) + "</td></tr>";
    }).join("");
    var signers = aosrSheetSigners(a).map(function (s) {
      return "<tr><td style='border:1px solid #334155;padding:4px 6px'>" + esc(s.role) +
        "</td><td style='border:1px solid #334155;padding:4px 6px'>" + esc(s.who) +
        "</td><td style='border:1px solid #334155;padding:4px 6px'>" + esc(s.sig) + "</td></tr>";
    }).join("");
    return "<html><head><meta charset='utf-8'><title>АОСР № " + esc(a.act_number || "") + "</title>" +
      "<style>body{font-family:system-ui,Arial,sans-serif;margin:22px;color:#0f172a}" +
      "h1{font-size:16px;margin:0 0 4px}p{font-size:12px;margin:2px 0}" +
      "table{border-collapse:collapse;width:100%;margin-top:8px}" +
      "td,th{border:1px solid #334155;padding:4px 6px;font-size:11px;vertical-align:top}" +
      ".sub{font-size:12px;font-weight:700;margin:12px 0 2px}</style></head><body>" +
      "<p><b>Объект капитального строительства:</b> " + esc(req.object_name || "—") +
      (req.object_address ? " · " + esc(req.object_address) : "") + "</p>" +
      "<p><b>Лицо, осуществляющее строительство:</b> " + esc(req.contractor_info || "—") + "</p>" +
      "<h1>АКТ освидетельствования скрытых работ № " + esc(a.act_number || "—") + "</h1>" +
      "<p>от " + esc(ruDate(a.act_date) || "—") + " г.</p>" +
      "<table><tbody>" + rows + "</tbody></table>" +
      "<div class='sub'>Представители комиссии</div>" +
      "<table><tbody><tr><th>Роль</th><th>ФИО и реквизиты</th><th>Подпись</th></tr>" + signers + "</tbody></table>" +
      "<div class='sub'>Приложения</div><p>" + esc(attachmentsText(a)) + "</p>" +
      "</body></html>";
  }
  // V196.6.82 (ТЗ Блок 2.3): путь загруженного ДОКУМЕНТА акта — PDF/DOCX/DOC
  // либо объект в папке /aosr/. Фото скрытого узла (/photo/, .jpg/.png/.webp)
  // документом акта не считается.
  function isUploadedDocPath(path) {
    var p = String(path || "").trim().toLowerCase();
    if (!p) return false;
    if (p.indexOf("/aosr/") >= 0) return true;
    return /\.(pdf|docx|doc)$/.test(p);
  }
  // V196.6.81 (ТЗ Блок 2.2): «Загруженный файл» — только если есть готовый скан
  // (`signed_scan_url`) ИЛИ путь похож на документ (`/aosr/` либо .pdf/.docx/.doc).
  // Обычное фото скрытого узла (`/photo/` или .jpg/.png/.webp) источник акта
  // Мастера НЕ меняет.
  function isUploadedFileAct(act) {
    var a = act || {};
    if (String(a.signed_scan_url || "").trim()) return true;
    return isUploadedDocPath(a.photo_path);
  }
  // Признак: у акта есть загруженный документ для распознавания (pdf/docx).
  function hasParseableFile(act) {
    var a = act || {};
    var path = String(a.photo_path || "").trim().toLowerCase();
    if (/\.(pdf|docx)$/.test(path)) return true;
    var url = String(a.signed_scan_url || "").trim().toLowerCase();
    return /\.(pdf|docx)(\?|$)/.test(url);
  }
  // V196.6.81 (ТЗ Блок 5): распознавание полей из загруженного файла.
  // storage_path передаётся в /api/aosr/parse-file (сервер проверяет org_{orgId}/).
  async function recognizeAosrFile(opts) {
    var o = opts || {};
    var orgId = Number(o.orgId || (typeof _ctx.getOrgId === "function" ? _ctx.getOrgId() : 0) || 0);
    var path = String(o.storagePath || "").trim();
    if (!path) throw new Error("У акта нет файла в хранилище для распознавания");
    var data = await postEngineJson("/api/aosr/parse-file", {
      org_id: orgId,
      project_id: Number(o.projectId || 0),
      storage_path: path,
      file_name: String(o.fileName || baseName(path) || "")
    });
    if (!data || data.ok === false) throw new Error(String((data && (data.error || data.message)) || "Сервер не распознал файл"));
    return data;
  }
  // Сохранение распознанных полей в aosr_acts (только непустые значения;
  // привязанный файл — photo_path/signed_scan_url — не трогаем).
  async function saveRecognizedFields(actId, fields, opts) {
    var o = opts || {};
    var c = sb(); if (!c) throw new Error("Supabase client недоступен");
    var f = fields || {};
    var payload = {};
    ["act_number", "act_date", "work_name", "axes_and_marks", "project_doc", "materials_used",
      "schemes_and_tests", "start_date", "end_date", "sp_regulations", "next_work_allowed"].forEach(function (k) {
      var v = String(f[k] == null ? "" : f[k]).trim();
      if (v) payload[k] = v;
    });
    if (f.copies_count && Number(f.copies_count) > 0) payload.copies_count = Math.round(Number(f.copies_count));
    if (o.signersJson) payload.signers_json = String(o.signersJson);
    if (!Object.keys(payload).length) return 0;
    var r = await c.from("aosr_acts").update(payload)
      .eq("id", Number(actId)).eq("organization_id", Number(o.orgId || 0));
    if (r && r.error) throw r.error;
    return Object.keys(payload).length;
  }
  // V196.6.81 (ТЗ Блок 3): «Скачать DOCX (344/пр)» — бланк из шаблона репозитория.
  async function downloadAosrDocx(act, opts) {
    var a = act || {};
    var o = opts || {};
    var req = actRequisites(a);
    var flat = req.flat || {};
    var payload = {
      organization_id: Number(o.orgId || 0),
      project_id: Number(a.project_id || o.projectId || 0) || null,
      act_number: String(a.act_number || ""),
      act_date: String(a.act_date || "").slice(0, 10),
      object_name: req.object_name,
      object_address: req.object_address,
      contractor_info: req.contractor_info,
      work_name: String(a.work_name || ""),
      axes_and_marks: String(a.axes_and_marks || ""),
      project_doc: String(a.project_doc || ""),
      materials_used: String(a.materials_used || ""),
      schemes_and_tests: String(a.schemes_and_tests || ""),
      start_date: String(a.start_date || "").slice(0, 10),
      end_date: String(a.end_date || "").slice(0, 10),
      sp_regulations: String(a.sp_regulations || ""),
      next_work_allowed: String(a.next_work_allowed || ""),
      copies_count: Number(a.copies_count || 5),
      attachments: attachmentsText(a),
      // V196.6.82 (ТЗ Блок 2.4): полная выгрузка реквизитов и подписей в .docx.
      client_info: String(flat.client_info || "").trim(),
      designer_info: String(flat.designer_info || "").trim(),
      work_executor: String(flat.work_executor || "").trim(),
      additional_info: String(flat.additional_info || "").trim()
    };
    ROLE_CODES.forEach(function (code) {
      payload[code + "_fio"] = String(flat[code + "_fio"] || "").trim();
      payload[code + "_position"] = String(flat[code + "_position"] || "").trim();
      payload[code + "_nrs"] = String(flat[code + "_nrs"] || "").trim();
      payload[code + "_order"] = String(flat[code + "_order"] || "").trim();
      // подпись «Фамилия И.О.» для нижних полей бланка (sig_*)
      var sigKey = ROLE_SIGNATURE_KEYS[code] || (code + "_sig");
      payload[sigKey] = String(flat[sigKey] || flat[code + "_sig"] || "").trim();
    });
    var data = await postEngineJson("/api/aosr/generate", payload);
    var b64 = String((data && data.docx_base64) || "");
    if (!b64) throw new Error("Сервер не вернул файл бланка (.docx)");
    var bin = global.atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
    var url = global.URL.createObjectURL(blob);
    var link = global.document.createElement("a");
    link.href = url;
    link.download = String((data && data.filename) || ("АОСР_" + String(a.act_number || "") + ".docx"));
    global.document.body.appendChild(link);
    link.click();
    if (link.parentNode) link.parentNode.removeChild(link);
    global.setTimeout(function () { try { global.URL.revokeObjectURL(url); } catch (e) { /* уже освобождён */ } }, 4000);
    return String(link.download || "");
  }
  // V196.6.81 (ТЗ Блок 3): модальный Предпросмотр АОСР (лист 344/пр).
  // Вкладки «Бланк 344/пр» / «Оригинал файла», распознавание полей из файла,
  // липкий футер: Редактировать · Скачать DOCX (344/пр) · Печать · Закрыть.
  function previewBlankFields(act) {
    var a = act || {};
    var keys = ["work_name", "project_doc", "materials_used", "sp_regulations", "next_work_allowed"];
    var empty = 0;
    keys.forEach(function (k) { if (!String(a[k] || "").trim()) empty++; });
    return empty;
  }
  async function openPreviewModal(act, opts) {
    var d = global.document; if (!d) return;
    var o = opts || {};
    var a = act || {};
    var old = d.getElementById("aosr-preview-ov");
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var uploaded = isUploadedFileAct(a);
    var parseable = hasParseableFile(a);
    var filePath = String(a.photo_path || "").trim();
    var fileUrlRaw = String(a.signed_scan_url || "").trim();
    var ov = d.createElement("div");
    ov.id = "aosr-preview-ov";
    ov.className = "aosr-ov";
    ov.style.zIndex = "2150";
    var tabs = (uploaded || filePath)
      ? "<div class='aosr-tabs'>" +
          "<button class='aosr-tab aosr-tab--active' id='aosr-tab-blank' type='button'>Бланк 344/пр</button>" +
          "<button class='aosr-tab' id='aosr-tab-file' type='button'>Оригинал файла</button>" +
        "</div>"
      : "";
    var recognizeBtn = (parseable && previewBlankFields(a) >= 2)
      ? "<div class='aosr-preview-rec'><button class='btn btn-navy btn-sm' id='aosr-recognize' type='button'>Распознать поля из файла</button>" +
        "<span class='small muted' id='aosr-recognize-status'>Поля бланка ещё не заполнены — распознаем из загруженного файла</span></div>"
      : "";
    ov.innerHTML = "<div class='aosr-dialog aosr-dialog--lg' role='dialog' aria-modal='true'>" +
      "<div class='aosr-dialog-head'>" +
        "<div><h3 class='aosr-dialog-title'>АОСР № " + esc(String(a.act_number || "—")) + " · Предпросмотр</h3>" +
        "<p class='aosr-dialog-sub'>" + esc(uploaded ? "Загруженный файл" : "Мастер 344/пр") +
        " · Приказ Минстроя РФ № 344/пр</p></div>" +
        "<button class='aosr-dialog-close' id='aosr-preview-x' type='button' title='Закрыть' aria-label='Закрыть'>✕</button>" +
      "</div>" +
      "<div class='aosr-dialog-body'>" +
        tabs + recognizeBtn +
        "<div id='aosr-preview-blank' class='aosr-preview-blank'>" + previewSheetHtml(a) + "</div>" +
        "<div id='aosr-preview-file' class='aosr-preview-file' hidden><div class='small muted'>Загрузка файла…</div></div>" +
      "</div>" +
      "<div class='aosr-dialog-foot'>" +
        "<button class='btn btn-outline btn-sm' id='aosr-preview-close' type='button'>Закрыть</button>" +
        "<button class='btn btn-outline btn-sm' id='aosr-preview-print' type='button'>Печать</button>" +
        "<button class='btn btn-outline btn-sm' id='aosr-preview-docx' type='button'>Скачать DOCX (344/пр)</button>" +
        "<button class='btn btn-navy btn-sm' id='aosr-preview-edit' type='button'>Редактировать</button>" +
      "</div>" +
    "</div>";
    d.body.appendChild(ov);
    var current = a;
    function onEsc(e) { if (e && (e.key === "Escape" || e.keyCode === 27)) close(); }
    function close() {
      if (typeof d.removeEventListener === "function") d.removeEventListener("keydown", onEsc);
      if (ov && ov.parentNode) ov.parentNode.removeChild(ov);
    }
    if (typeof d.addEventListener === "function") d.addEventListener("keydown", onEsc);
    if (ov.addEventListener) ov.addEventListener("click", function (e) { if (e && e.target === ov) close(); });
    var xBtn = d.getElementById("aosr-preview-x"), cBtn = d.getElementById("aosr-preview-close");
    if (xBtn) xBtn.addEventListener("click", close);
    if (cBtn) cBtn.addEventListener("click", close);
    var blankBox = d.getElementById("aosr-preview-blank");
    var fileBox = d.getElementById("aosr-preview-file");
    // Кнопки «Открыть» у приложений листа + встроенное фото скрытого узла.
    function wireSheet() {
      if (!blankBox) return;
      var apps = actAttachmentNames(current);
      Array.prototype.forEach.call(blankBox.querySelectorAll(".aosr-sheet-app-open"), function (b) {
        b.addEventListener("click", function () {
          var idx = Number(b.getAttribute("data-app") || -1);
          var item = apps[idx];
          if (item && item.meta) openAttachment(item.meta);
        });
      });
      var photoBox = blankBox.querySelector("#aosr-sheet-photo");
      var photoPath = String(current.photo_path || "").trim();
      if (photoBox && photoPath && !isUploadedFileAct(current)) {
        var pm = { cloud_path: photoPath.indexOf("http") === 0 ? "" : photoPath,
                   url: photoPath.indexOf("http") === 0 ? photoPath : "" };
        Promise.resolve(resolveAttachmentUrl(pm)).then(function (url) {
          if (!url) return;
          photoBox.innerHTML = "<img class='aosr-preview-photo' src='" + esc(url) + "' alt='Фото скрытого узла' title='Открыть фото в полном размере' />";
          var img = photoBox.querySelector("img");
          if (img) img.addEventListener("click", function () { openAttachment(pm); });
        }).catch(function () { /* фото не критично для предпросмотра */ });
      }
    }
    wireSheet();
    function showTab(which) {
      var tBlank = d.getElementById("aosr-tab-blank"), tFile = d.getElementById("aosr-tab-file");
      var isBlank = which !== "file";
      if (tBlank) tBlank.className = "aosr-tab" + (isBlank ? " aosr-tab--active" : "");
      if (tFile) tFile.className = "aosr-tab" + (isBlank ? "" : " aosr-tab--active");
      if (blankBox) blankBox.hidden = !isBlank;
      if (fileBox) fileBox.hidden = isBlank;
    }
    var tBlankBtn = d.getElementById("aosr-tab-blank"), tFileBtn = d.getElementById("aosr-tab-file");
    if (tBlankBtn) tBlankBtn.addEventListener("click", function () { showTab("blank"); });
    if (tFileBtn) tFileBtn.addEventListener("click", async function () {
      showTab("file");
      if (!fileBox || fileBox.getAttribute("data-loaded") === "1") return;
      fileBox.innerHTML = "<div class='small muted'>Загрузка файла…</div>";
      var isHttp = filePath.indexOf("http") === 0;
      var url = await resolveAttachmentUrl({ cloud_path: isHttp ? "" : filePath, url: fileUrlRaw || (isHttp ? filePath : "") });
      if (!url) {
        fileBox.innerHTML = "<div class='small' style='color:#991b1b'>Файл не доступен по публичной или подписанной ссылке.</div>";
        return;
      }
      var low = (filePath + " " + fileUrlRaw).toLowerCase();
      if (low.indexOf(".pdf") >= 0) {
        fileBox.innerHTML = "<iframe class='aosr-pdf-frame' src='" + esc(url) + "' title='Оригинал файла'></iframe>";
      } else {
        fileBox.innerHTML = "<div class='aosr-doc-card'><div class='aosr-doc-name'>" + esc(baseName(filePath || fileUrlRaw) || "Оригинал файла") +
          "</div><a class='btn btn-outline btn-sm' href='" + esc(url) + "' target='_blank' rel='noopener'>Скачать / Открыть оригинал</a></div>";
      }
      fileBox.setAttribute("data-loaded", "1");
    });
    var recBtn = d.getElementById("aosr-recognize");
    if (recBtn) recBtn.addEventListener("click", async function () {
      var st = d.getElementById("aosr-recognize-status");
      recBtn.disabled = true;
      recBtn.textContent = "Распознаём поля акта…";
      if (st) st.textContent = "Отправляем файл на разбор (PDF/DOCX → поля 344/пр)…";
      try {
        var res = await recognizeAosrFile({ orgId: o.orgId, projectId: o.projectId, storagePath: filePath, fileName: baseName(filePath) });
        var fields = (res && res.fields) || {};
        var filled = Number((res && res.filled_count) || 0);
        // V196.6.82 (ТЗ Блок 2.4): parse_mode === "empty" / filled_count === 0 —
        // понятное сообщение с причинами (warnings), а не тихое «не распозналось».
        var parseMode = String((res && res.parse_mode) || "");
        var warns = (res && Object.prototype.toString.call(res.warnings) === "[object Array]") ? res.warnings : [];
        if (filled <= 0 || parseMode === "empty") {
          var reasonText = warns.length ? (" Причины: " + warns.join("; ")) : "";
          if (st) st.textContent = "Поля не распознались автоматически." + reasonText + " Заполните их в Мастере вручную.";
          notify("Поля не распознались автоматически — заполните их вручную");
        } else {
          if (current.id) {
            await saveRecognizedFields(current.id, fields, {
              orgId: o.orgId,
              signersJson: (!String(current.signers_json || "").trim() && res.signers_json) ? String(res.signers_json) : ""
            });
          }
          var merged = {};
          Object.keys(current).forEach(function (k) { merged[k] = current[k]; });
          Object.keys(fields).forEach(function (k) {
            if (k === "signers") return;
            if (fields[k] != null && String(fields[k]).trim() !== "") merged[k] = fields[k];
          });
          if (!String(current.signers_json || "").trim() && res.signers_json) merged.signers_json = String(res.signers_json);
          current = merged;
          if (blankBox) blankBox.innerHTML = previewSheetHtml(current);
          wireSheet();
          // кэш реестра обновляется сразу — «Предпросмотр»/«Править» видят новые поля
          var regList = (global.state && Object.prototype.toString.call(global.state.__aosrList) === "[object Array]") ? global.state.__aosrList : null;
          if (regList) {
            for (var ri = 0; ri < regList.length; ri++) {
              if (String(regList[ri].id) === String(current.id)) { regList[ri] = current; break; }
            }
          }
          if (typeof o.onUpdated === "function") { try { o.onUpdated(current); } catch (e) { /* реестр обновится позже */ } }
          if (st) st.textContent = "Распознано полей: " + String(filled) + " — проверьте в Мастере и сохраните.";
          notify("Распознано полей из файла: " + String(filled));
        }
        recBtn.textContent = "Распознать поля из файла";
        recBtn.disabled = false;
      } catch (e) {
        recBtn.textContent = "Распознать поля из файла";
        recBtn.disabled = false;
        if (st) st.textContent = "Ошибка распознавания: " + errText(e);
        global.alert("Не удалось распознать поля из файла: " + errText(e));
      }
    });
    var editBtn = d.getElementById("aosr-preview-edit");
    if (editBtn) editBtn.addEventListener("click", function () {
      close();
      if (typeof o.onEdit === "function") { try { o.onEdit(current); } catch (e) { /* мастер не открылся */ } }
    });
    var printBtn = d.getElementById("aosr-preview-print");
    if (printBtn) printBtn.addEventListener("click", function () {
      if (typeof o.onPrint === "function") { try { o.onPrint(current); return; } catch (e) { /* печать по умолчанию */ } }
      var w = global.open("", "_blank", "width=820,height=760");
      if (!w) return;
      try { w.document.write(buildPrintHtml(current)); w.document.close(); global.setTimeout(function () { w.focus(); w.print(); }, 300); } catch (e2) { /* окно закрыто */ }
    });
    var docxBtn = d.getElementById("aosr-preview-docx");
    if (docxBtn) docxBtn.addEventListener("click", async function () {
      docxBtn.disabled = true;
      var label = docxBtn.textContent;
      docxBtn.textContent = "Формируем бланк…";
      try {
        await downloadAosrDocx(current, { orgId: o.orgId, projectId: o.projectId });
        notify("Бланк 344/пр (.docx) сформирован и скачан");
      } catch (e) {
        global.alert("Не удалось сформировать бланк .docx: " + errText(e));
      }
      docxBtn.textContent = label;
      docxBtn.disabled = false;
    });
  }
  // ═══ V196.6.81 (ТЗ Блок 4): два свёрнутых спойлера Секции 1 —
  // «Журнал общих работ» (shift_items, КС-6а) и «Ведомость объёмов работ»
  // (общий загрузчик openWorksPicker). Оба подставляют отмеченные работы в
  // #aosr-work-name нумерованными строками, НЕ затирая уже введённое. ═══
  function appendNumberedLines(targetId, texts) {
    var d = global.document; var el = d && d.getElementById(targetId); if (!el) return 0;
    var add = (texts || []).map(function (t) { return String(t == null ? "" : t).trim(); })
      .filter(function (t) { return !!t; });
    if (!add.length) return 0;
    var cur = String(el.value || "").replace(/\s+$/, "");
    var base = cur ? cur.split(/\r?\n/).filter(function (s) { return String(s).trim(); }).length : 0;
    var lines = add.map(function (t, i) { return String(base + i + 1) + ". " + t; });
    el.value = cur ? (cur + "\n" + lines.join("\n")) : lines.join("\n");
    return lines.length;
  }
  function spoilerCheckboxHtml(cls, idx, label, sub) {
    return "<label class='aosr-pick-row'><input type='checkbox' class='" + cls + "' data-i='" + String(idx) + "' />" +
      "<span><span class='small'>" + esc(label) + "</span>" +
      (sub ? "<div class='small muted'>" + esc(sub) + "</div>" : "") + "</span></label>";
  }
  function mountFillSpoilers(hostId, opts) {
    var d = global.document; if (!d) return;
    var host = d.getElementById(hostId); if (!host) return;
    var o = opts || {};
    var orgId = Number(o.orgId || 0), projectId = Number(o.projectId || 0);
    var targetId = o.targetId || "aosr-work-name";
    host.innerHTML =
      "<details class='aosr-spoiler' id='aosr-ojr-spoiler'>" +
        "<summary class='aosr-spoiler-sum'>Заполнить из Журнала общих работ <span class='small muted' id='aosr-fill-count'></span></summary>" +
        "<div class='aosr-spoiler-body'>" +
          "<div class='aosr-toolbar'>" +
            "<input type='text' id='aosr-ojr-filter' class='form-input' placeholder='Фильтр по названию работ' />" +
            "<button class='btn btn-outline btn-sm' id='aosr-ojr-dates' type='button'>Заполнить даты и реквизиты</button>" +
            "<button class='btn btn-navy btn-sm' id='aosr-ojr-apply' type='button' disabled>Подставить выбранные (0)</button>" +
          "</div>" +
          "<div class='small muted' id='aosr-ojr-range'></div>" +
          "<div class='aosr-work-list' id='aosr-ojr-list'><div class='small muted'>Раскройте спойлер — работы загрузятся автоматически.</div></div>" +
        "</div>" +
      "</details>" +
      "<details class='aosr-spoiler' id='aosr-vor-spoiler'>" +
        "<summary class='aosr-spoiler-sum'>Заполнить из Ведомости объёмов работ <span class='small muted' id='aosr-vor-count'></span></summary>" +
        "<div class='aosr-spoiler-body'>" +
          "<div class='aosr-toolbar'>" +
            "<input type='text' id='aosr-vor-filter' class='form-input' placeholder='Поиск по наименованию, разделу, шифру' />" +
            "<button class='btn btn-navy btn-sm' id='aosr-vor-apply' type='button' disabled>Подставить выбранные (0)</button>" +
          "</div>" +
          "<div class='aosr-work-list' id='aosr-vor-list'><div class='small muted'>Раскройте спойлер — ведомость загрузится автоматически.</div></div>" +
        "</div>" +
      "</details>";
    // ── Спойлер 1: Журнал общих работ (shift_items, КС-6а) ─────────────────────
    var ojrList = d.getElementById("aosr-ojr-list"), ojrFilter = d.getElementById("aosr-ojr-filter");
    var ojrApply = d.getElementById("aosr-ojr-apply"), ojrCount = d.getElementById("aosr-fill-count");
    var ojrRange = d.getElementById("aosr-ojr-range"), ojrSpoiler = d.getElementById("aosr-ojr-spoiler");
    var ojrItems = [], ojrPicked = {}, ojrLoaded = false;
    function ojrRefresh() {
      var n = 0; Object.keys(ojrPicked).forEach(function (k) { if (ojrPicked[k]) n++; });
      if (ojrApply) { ojrApply.disabled = n === 0; ojrApply.textContent = "Подставить выбранные (" + String(n) + ")"; }
    }
    function ojrRender() {
      if (!ojrList) return;
      var q = String(ojrFilter && ojrFilter.value || "").trim().toLowerCase();
      var html = "";
      ojrItems.forEach(function (it, i) {
        if (q && String(it.label).toLowerCase().indexOf(q) < 0) return;
        html += spoilerCheckboxHtml("ojr-cb", i, it.label, it.sub);
      });
      ojrList.innerHTML = html || "<div class='small muted'>Работы не найдены — заполните наименование вручную.</div>";
      Array.prototype.forEach.call(ojrList.querySelectorAll(".ojr-cb"), function (cb) {
        cb.checked = !!ojrPicked[Number(cb.getAttribute("data-i"))];
        cb.addEventListener("change", function () { ojrPicked[Number(cb.getAttribute("data-i"))] = !!cb.checked; ojrRefresh(); });
      });
      ojrRefresh();
    }
    async function ojrLoad() {
      if (ojrLoaded) return;
      ojrLoaded = true;
      var c = sb(); if (!c) { if (ojrList) ojrList.innerHTML = "<div class='small muted'>Supabase client недоступен.</div>"; return; }
      try {
        var q = c.from("shift_items").select("name,qty,unit,shift_date").eq("organization_id", orgId);
        if (projectId > 0) q = q.eq("project_id", projectId);
        var r = await q.limit(300);
        if (r && r.error) throw r.error;
        var rows = (r && r.data) || [];
        var seen = {}, dmin = "", dmax = "";
        rows.forEach(function (w) {
          var name = String(w.name || "").trim(); if (!name) return;
          var unit = String(w.unit || "").trim();
          var key = name.toLowerCase() + "|" + unit;
          var d0 = String(w.shift_date || "").slice(0, 10);
          if (d0) { if (!dmin || d0 < dmin) dmin = d0; if (!dmax || d0 > dmax) dmax = d0; }
          if (seen[key]) return;
          seen[key] = 1;
          var qty = (w.qty != null) ? (" · " + formatQty(w.qty) + (unit ? " " + unit : "")) : (unit ? " · " + unit : "");
          ojrItems.push({ label: name + qty, sub: d0 ? ("Смена: " + (ruDate(d0) || d0)) : "", text: name });
        });
        if (ojrRange) {
          ojrRange.textContent = dmin
            ? ("Диапазон дат Журнала общих работ: " + (ruDate(dmin) || dmin) + " – " + (ruDate(dmax) || dmax))
            : "Смен по объекту нет — даты заполните вручную.";
        }
        if (ojrCount) ojrCount.textContent = ojrItems.length ? ("· работ: " + String(ojrItems.length)) : "· работ нет";
        ojrRender();
      } catch (e) {
        ojrLoaded = false;
        if (ojrList) ojrList.innerHTML = "<div class='small' style='color:#991b1b'>Ошибка загрузки журнала: " + esc(errText(e)) + "</div>";
      }
    }
    if (ojrSpoiler) ojrSpoiler.addEventListener("toggle", function () { if (ojrSpoiler.open) ojrLoad(); });
    if (ojrFilter) ojrFilter.addEventListener("input", ojrRender);
    if (ojrApply) ojrApply.addEventListener("click", function () {
      var picked = ojrItems.filter(function (it, i) { return ojrPicked[i]; });
      if (!picked.length) return;
      var added = appendNumberedLines(targetId, picked.map(function (it) { return it.text || it.label; }));
      ojrPicked = {};
      ojrRender();
      if (added) notify("Добавлено работ из Журнала общих работ: " + String(added));
    });
    var ojrDatesBtn = d.getElementById("aosr-ojr-dates");
    if (ojrDatesBtn) ojrDatesBtn.addEventListener("click", async function () {
      await ojrLoad();
      if (typeof o.onFillDates === "function") { try { await o.onFillDates(); } catch (e) { /* статус покажет app.js */ } }
    });
    // ── Спойлер 2: Ведомость объёмов работ (общий загрузчик loadAosrRows) ──────
    var vorList = d.getElementById("aosr-vor-list"), vorFilter = d.getElementById("aosr-vor-filter");
    var vorApply = d.getElementById("aosr-vor-apply"), vorCount = d.getElementById("aosr-vor-count");
    var vorSpoiler = d.getElementById("aosr-vor-spoiler");
    var vorItems = [], vorPicked = {}, vorLoaded = false;
    function vorRefresh() {
      var n = 0; Object.keys(vorPicked).forEach(function (k) { if (vorPicked[k]) n++; });
      if (vorApply) { vorApply.disabled = n === 0; vorApply.textContent = "Подставить выбранные (" + String(n) + ")"; }
    }
    function vorRender() {
      if (!vorList) return;
      var q = String(vorFilter && vorFilter.value || "").trim().toLowerCase();
      var html = "";
      vorItems.forEach(function (it, i) {
        if (q && String(it.label).toLowerCase().indexOf(q) < 0 && String(it.sub || "").toLowerCase().indexOf(q) < 0) return;
        html += spoilerCheckboxHtml("vor-cb", i, it.label, it.sub);
      });
      vorList.innerHTML = html || "<div class='small muted'>Позиции не найдены — заполните наименование вручную.</div>";
      Array.prototype.forEach.call(vorList.querySelectorAll(".vor-cb"), function (cb) {
        cb.checked = !!vorPicked[Number(cb.getAttribute("data-i"))];
        cb.addEventListener("change", function () { vorPicked[Number(cb.getAttribute("data-i"))] = !!cb.checked; vorRefresh(); });
      });
      vorRefresh();
    }
    async function vorLoad() {
      if (vorLoaded) return;
      vorLoaded = true;
      try {
        var rows = await loadAosrRows(orgId, projectId) || [];
        // V196.6.83 (ТЗ Блок 2): в спойлер работ попадают строго работы
        // (материалы/техника отсекаются, фолбэка на все строки нет).
        var works = rows.filter(function (r) { return asText(r.item_type, "work") === "work"; });
        vorItems = works.map(function (r) {
          var qty = (formatQty(r.plan_qty) + " " + asText(r.unit, "")).trim();
          var sub = [asText(r.section_name), asText(r.code)].filter(Boolean).join(" · ");
          return { label: asText(r.name, "Позиция") + (qty ? " — " + qty : ""), sub: sub, text: asText(r.name, "Позиция") };
        });
        if (vorCount) vorCount.textContent = vorItems.length ? ("· позиций: " + String(vorItems.length)) : "· позиций нет";
        vorRender();
      } catch (e) {
        vorLoaded = false;
        if (vorList) vorList.innerHTML = "<div class='small' style='color:#991b1b'>Ошибка загрузки ведомости: " + esc(errText(e)) + "</div>";
      }
    }
    if (vorSpoiler) vorSpoiler.addEventListener("toggle", function () { if (vorSpoiler.open) vorLoad(); });
    if (vorFilter) vorFilter.addEventListener("input", vorRender);
    if (vorApply) vorApply.addEventListener("click", function () {
      var picked = vorItems.filter(function (it, i) { return vorPicked[i]; });
      if (!picked.length) return;
      var added = appendNumberedLines(targetId, picked.map(function (it) { return it.text || it.label; }));
      vorPicked = {};
      vorRender();
      if (added) notify("Добавлено работ из Ведомости: " + String(added));
    });
  }
  // Монтированием управляет app.js (mountMasterSigners / mountMasterAttachments),
  // поэтому авто-монтажа легаси-панели здесь нет — только дефолтный контекст.
  function initAosrSigners() { /* bootstrap: контекст задаёт app.js через setContext */ }
  global.AosrSigners = {
    ROLE_CODES: ROLE_CODES, ROLE_LABELS: ROLE_LABELS, ROLE_SHORT_LABELS: ROLE_SHORT_LABELS,
    ROLE_SIG_LABELS: ROLE_SIG_LABELS, ROLE_POSITION_HINT: ROLE_POSITION_HINT, ROLE_SIGNATURE_KEYS: ROLE_SIGNATURE_KEYS,
    setContext: setContext, shortSignature: shortSignature, ruDate: ruDate,
    signerLine: signerLine, signerShortSignature: signerShortSignature,
    defaultForRole: defaultForRole, listSigners: listSigners, saveSigner: saveSigner, deleteSigner: deleteSigner,
    pullFromTeam: pullFromTeam, parseSignersJson: parseSignersJson, signersToFlat: signersToFlat,
    collectSignersJson: collectSignersJson, openSignersModal: openSignersModal,
    mountMasterSigners: mountMasterSigners, mountMasterAttachments: mountMasterAttachments,
    openWorksPicker: openWorksPicker, openMaterialsPicker: openMaterialsPicker, openTomesPicker: openTomesPicker,
    uploadAosrAttachment: uploadAosrAttachment, deleteAosrAttachment: deleteAosrAttachment,
    openAttachment: openAttachment, buildPath: buildPath, init: initAosrSigners,
    // V196.6.81 (ТЗ Блок 1-5): ASCII-ключи Storage, предпросмотр 344/пр,
    // распознавание полей из файла, печатный форматтер и спойлеры Секции 1.
    safeName: safeName, translitAscii: translitAscii, resolveAttachmentUrl: resolveAttachmentUrl,
    isUploadedFileAct: isUploadedFileAct, isUploadedDocPath: isUploadedDocPath,
    hasParseableFile: hasParseableFile,
    actAttachmentNames: actAttachmentNames, attachmentsText: attachmentsText,
    buildPrintHtml: buildPrintHtml, openPreviewModal: openPreviewModal,
    recognizeAosrFile: recognizeAosrFile, saveRecognizedFields: saveRecognizedFields,
    downloadAosrDocx: downloadAosrDocx, mountFillSpoilers: mountFillSpoilers,
    appendNumberedLines: appendNumberedLines
  };
})(typeof window !== "undefined" ? window : globalThis);
