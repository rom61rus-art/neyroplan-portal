/* V198.2.10 (ТЗ «Загрузка APK прямо из Суперадминки с автопубликацией
   app_releases и живой подписью APK на сайте»): карточка «Обновления Android
   (app_releases)» в Суперадминке портала (`window.NP_AdminReleases`).

   Отдельный лёгкий модуль портала, чтобы не раздувать `web_portal/app.js`
   (правило 5.9 .clinerules): в `renderAdminDashboard` остаётся только
   контейнер `#admin-releases` и тонкий вызов `NP_AdminReleases.mount(...)`.

   V198.2.10 добавил публикацию APK в один клик:
     * выбор `neyroplan-beta.apk` → проверка расширения/размера/ZIP-заголовка
       (`PK`) → потоковая загрузка в Storage `releases/neyroplan-latest.apk`
       через `XMLHttpRequest` (реальный прогресс-бар, кнопка «Отмена»);
     * сразу после `200 OK` — автоматический upsert строки
       `public.app_releases` (версия, дата, ссылка) без правки `config.js`
       и без `git push`;
     * живая подпись APK на главной и в подвале обновляется через
       `ctx.onReleaseSaved(...)` (в app.js — `applyLiveApkRelease`).

   RLS: таблица `public.app_releases` уже на проде —
     * SELECT: `app_releases_public_read` (authenticated, anon);
     * INSERT/UPDATE: `app_releases_admin_write` (is_superadmin()).
   Миграция `supabase/migrations/20261247_v198_2_10_releases_storage_and_grants.sql`
   добавляет табличные GRANT-ы `authenticated` и RLS-политики записи в бакет
   Storage `releases` (INSERT/UPDATE/DELETE — только суперадмин). */
(function (root, factory) {
  "use strict";
  var api = factory(root);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.NP_AdminReleases = api;
})(typeof window !== "undefined" ? window : globalThis, function (root) {
  "use strict";

  var PLATFORM_ANDROID = "android";
  var DEFAULT_APK_URL =
    "https://db.neyroplan.ru/storage/v1/object/public/releases/neyroplan-latest.apk";
  var VERSION_RE = /^\d+\.\d+\.\d+$/;
  // V198.2.10: путь в бакете Storage и границы размера APK
  // (валидация ДО отправки в сеть, лимит бакета — 250 МБ).
  var APK_STORAGE_BUCKET = "releases";
  var APK_STORAGE_NAME = "neyroplan-latest.apk";
  var APK_MIME = "application/vnd.android.package-archive";
  var MIN_APK_BYTES = 5 * 1024 * 1024;
  var MAX_APK_BYTES = 250 * 1024 * 1024;

  function str(value) { return String(value == null ? "" : value).trim(); }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  /// Версия без ведущей «V»/«v» и пробелов.
  function cleanVersion(value) {
    return str(value).replace(/^[vV]/, "").trim();
  }

  /// Формат версии `X.Y.Z` (обязателен для корректного сравнения на клиенте).
  function isValidVersion(value) {
    return VERSION_RE.test(cleanVersion(value));
  }

  /// Ссылка на APK должна быть https (http/относительные пути отклоняем).
  function isValidUrl(value) {
    return /^https:\/\/\S+$/i.test(str(value));
  }

  /// V198.2.10: версия `X.Y.Z` из имени файла (`neyroplan-198.2.10.apk`,
  /// `neyroplan_v198.2.11_arm64.apk` → `198.2.11`); для `neyroplan-beta.apk`
  /// возвращает пустую строку (версию придётся указать руками).
  function extractVersionFromFilename(filename) {
    var name = str(filename);
    if (!name) return "";
    var match = name.match(/(\d+)\.(\d+)\.(\d+)/);
    return match ? match[0] : "";
  }

  /// V198.2.10: APK — это ZIP-архив, первые два байта обязаны быть `PK`
  /// (0x50 0x4B). Защита от случайной заливки HTML/текста вместо APK.
  function isZipApkHeader(bytes) {
    if (!bytes || typeof bytes.length !== "number" || bytes.length < 2) {
      return false;
    }
    return Number(bytes[0]) === 0x50 && Number(bytes[1]) === 0x4b;
  }

  /// V198.2.10: ISO-дата (`updated_at` из app_releases) → `ДД.ММ.ГГГГ`.
  /// Считаем в UTC, чтобы подпись не «прыгала» между часовыми поясами;
  /// пустая или битая дата → пустая строка.
  function formatRuDate(isoString) {
    var raw = str(isoString);
    if (!raw) return "";
    var date = new Date(raw);
    if (isNaN(date.getTime())) return "";
    var day = String(date.getUTCDate());
    var month = String(date.getUTCMonth() + 1);
    if (day.length < 2) day = "0" + day;
    if (month.length < 2) month = "0" + month;
    return day + "." + month + "." + String(date.getUTCFullYear());
  }

  /// V198.2.10: единая подпись кнопок скачивания APK на сайте:
  /// `Скачать для Android (APK · V198.2.10 от 31.12.2026)`
  /// (без даты — `Скачать для Android (APK · V198.2.10)`).
  function buildApkLabel(version, dateStr) {
    var clean = cleanVersion(version);
    if (!clean) return "";
    var date = str(dateStr);
    return "Скачать для Android (APK · V" + clean +
      (date ? " от " + date : "") + ")";
  }

  /// V198.2.10: размер файла в мегабайтах одной цифрой после точки (`77.5`).
  function formatMb(bytes) {
    var value = Number(bytes);
    if (!isFinite(value) || value < 0) value = 0;
    return (value / (1024 * 1024)).toFixed(1);
  }

  /// V198.2.10: публичная мета релиза для главной страницы и подвала
  /// (лёгкий SELECT, доступен всем — включая гостей `anon`).
  /// Никогда не бросает исключение наверх: при ошибке/отсутствии данных null.
  async function fetchPublicMeta(sb) {
    if (!sb || typeof sb.from !== "function") return null;
    try {
      var res = await sb.from("app_releases")
        .select("latest_version, download_url, updated_at, is_active")
        .eq("platform", PLATFORM_ANDROID)
        .eq("is_active", true)
        .maybeSingle();
      if (!res || res.error || !res.data) return null;
      var row = res.data;
      var version = cleanVersion(row.latest_version);
      if (!version) return null;
      var date = formatRuDate(row.updated_at);
      var url = str(row.download_url);
      return {
        version: version,
        date: date,
        label: buildApkLabel(version, date),
        downloadUrl: isValidUrl(url) ? url : ""
      };
    } catch (err) {
      return null;
    }
  }

  /// V198.2.10: блок «Загрузить APK на сайт (автопубликация)» в верхней части
  /// карточки релиза. Прогресс-бар и кнопка «Отмена» скрыты до старта загрузки.
  function uploadBlockHtml() {
    return '<div class="mt-16" id="admin-rel-upload-box" ' +
      'style="border:1px dashed rgba(15,43,74,.28);border-radius:12px;padding:12px;">' +
      '<h4 style="margin:0 0 6px;">Загрузить APK на сайт (автопубликация)</h4>' +
      '<p class="small muted" style="margin:0 0 10px;">Файл уйдёт в ' +
      "<code>releases/neyroplan-latest.apk</code>, версия и дата в " +
      "<code>app_releases</code> обновятся сразу после загрузки — главная и " +
      "подвал подтянут свежую подпись сами.</p>" +
      '<div class="flex" style="gap:8px;flex-wrap:wrap;align-items:center;">' +
      '<input type="file" id="admin-rel-file" ' +
      'accept=".apk,application/vnd.android.package-archive" />' +
      '<button class="btn btn-navy btn-sm" id="admin-rel-upload-btn" type="button">' +
      "Загрузить APK и опубликовать</button>" +
      '<button class="btn btn-ghost btn-sm hidden" id="admin-rel-cancel-btn" ' +
      'type="button">Отмена</button></div>' +
      '<div class="small muted" id="admin-rel-file-info" style="margin-top:8px;"></div>' +
      '<div class="small muted" id="admin-rel-version-hint" style="margin-top:4px;"></div>' +
      '<div id="admin-rel-progress-wrap" class="hidden" style="margin-top:10px;">' +
      '<div style="height:8px;border-radius:999px;background:rgba(15,43,74,.12);' +
      'overflow:hidden;"><div id="admin-rel-progress-bar" ' +
      'style="height:100%;width:0%;background:linear-gradient(90deg,#0F2B4A,#2E7CF6);' +
      'transition:width .12s linear;"></div></div>' +
      '<div class="small muted" id="admin-rel-progress-text" style="margin-top:6px;"></div>' +
      "</div></div>";
  }

  /// Карточка управления релизом (поля + кнопка + памятка).
  /// row — текущая строка `app_releases` (может быть null — пустая форма).
  function cardHtml(row, ctx) {
    var r = row || {};
    var e = (ctx && typeof ctx.esc === "function") ? ctx.esc : esc;
    var latest = cleanVersion(r.latest_version || "");
    var minRequired = cleanVersion(r.min_required_version || "");
    var url = str(r.download_url || "");
    var changelog = String(r.changelog || "");
    var isActive = r.is_active == null ? true : r.is_active === true;
    var updatedAt = str(r.updated_at || "").slice(0, 16).replace("T", " ");
    return '<div class="card mt-16" id="admin-releases-card">' +
      '<div class="flex-between" style="gap:10px;flex-wrap:wrap;">' +
      '<div><h3 style="margin:0;">Обновления Android (app_releases)</h3>' +
      '<p class="small muted" style="margin:4px 0 0;">Публикация релиза без SQL: ' +
      "телефоны увидят обновление автоматически (проверка при старте и при " +
      "возврате из фона раз в 6 часов).</p></div>" +
      (updatedAt ? '<span class="small muted">Обновлено: ' + e(updatedAt) + "</span>" : "") +
      "</div>" +
      uploadBlockHtml() +
      '<div class="grid grid-2 mt-16">' +
      '<label class="field"><span>Актуальная версия (latest_version)</span>' +
      '<input type="text" id="admin-rel-latest" placeholder="198.2.9" value="' +
      e(latest) + '" /></label>' +
      '<label class="field"><span>Минимальная обязательная (min_required_version)</span>' +
      '<input type="text" id="admin-rel-min" placeholder="пусто или 198.2.0" value="' +
      e(minRequired) + '" />' +
      '<span class="small muted">Если версия на телефоне ниже — откроется экран ' +
      "обязательного обновления.</span></label></div>" +
      '<label class="field mt-16"><span>Ссылка на APK (download_url)</span>' +
      '<div class="flex" style="gap:8px;flex-wrap:wrap;align-items:center;">' +
      '<input type="text" id="admin-rel-url" style="flex:1 1 320px;" ' +
      'placeholder="https://…/neyroplan-latest.apk" value="' + e(url) + '" />' +
      '<button class="btn btn-outline btn-sm" id="admin-rel-url-preset" type="button" ' +
      'title="Подставить ссылку боевого APK в Storage">Боевой APK</button></div></label>' +
      '<label class="field mt-16"><span>Что нового (changelog) — увидят пользователи ' +
      'в плашке на телефоне</span>' +
      '<textarea id="admin-rel-changelog" rows="3" maxlength="600" ' +
      'placeholder="Например: встроенный загрузчик обновлений, быстрее график ГПР">' +
      e(changelog) + "</textarea></label>" +
      '<label class="small mt-16" style="display:flex;gap:8px;align-items:center;">' +
      '<input type="checkbox" id="admin-rel-active"' + (isActive ? " checked" : "") +
      " /> Проверка обновлений активна (is_active)</label>" +
      '<div class="flex mt-16" style="gap:8px;flex-wrap:wrap;align-items:center;">' +
      '<button class="btn btn-navy btn-sm" id="admin-rel-save" type="button">' +
      "Сохранить без перезагрузки APK</button>" +
      '<span class="small muted" id="admin-rel-status"></span></div>' +
      '<p class="small muted mt-16" style="margin-bottom:0;">Свежий APK грузите ' +
      "кнопкой «Загрузить APK и опубликовать» выше (версия и дата уйдут в " +
      "<code>app_releases</code> автоматически). Ручное сохранение нужно, чтобы " +
      "поправить <code>changelog</code>, <code>min_required_version</code> или " +
      "переключить <code>download_url</code> на RuStore без перезаливки файла." +
      "</p></div>";
  }

  /// Чтение строки релиза Android (null — записи ещё нет).
  function fetchRow(sb) {
    return sb.from("app_releases")
      .select("platform, latest_version, min_required_version, download_url, " +
        "changelog, is_active, updated_at")
      .eq("platform", PLATFORM_ANDROID)
      .maybeSingle();
  }

  /// V198.2.10: проверка первых двух байт файла (ZIP-заголовок `PK`).
  /// Никогда не бросает исключение наверх.
  async function readApkHeaderOk(file) {
    try {
      if (!file || typeof file.slice !== "function") return false;
      var buf = await file.slice(0, 2).arrayBuffer();
      return isZipApkHeader(new Uint8Array(buf));
    } catch (err) {
      return false;
    }
  }

  /// V198.2.10: потоковая загрузка APK в Storage через XMLHttpRequest
  /// (реальный прогресс-бар вместо «непрозрачного» fetch).
  /// Возвращает промис { ok, status, text, aborted }; не бросает наверх.
  function uploadApkToStorage(opts) {
    var o = opts || {};
    return new Promise(function (resolve) {
      var xhr = new XMLHttpRequest();
      var done = false;
      function finish(result) {
        if (done) return;
        done = true;
        resolve(result);
      }
      if (typeof o.onXhr === "function") o.onXhr(xhr);
      var url = String(o.supabaseUrl || "").replace(/\/+$/, "") +
        "/storage/v1/object/" + APK_STORAGE_BUCKET + "/" + APK_STORAGE_NAME;
      xhr.open("POST", url, true);
      xhr.setRequestHeader("Authorization", "Bearer " + String(o.accessToken || ""));
      xhr.setRequestHeader("apikey", String(o.supabaseAnonKey || ""));
      xhr.setRequestHeader("x-upsert", "true");
      xhr.setRequestHeader("Content-Type", APK_MIME);
      xhr.upload.onprogress = function (ev) {
        if (!ev || !ev.lengthComputable || !ev.total) return;
        if (typeof o.onProgress === "function") o.onProgress(ev.loaded, ev.total);
      };
      xhr.onload = function () {
        var status = Number(xhr.status) || 0;
        finish({
          ok: status >= 200 && status < 300,
          status: status,
          text: String(xhr.responseText || "").slice(0, 400),
          aborted: false
        });
      };
      xhr.onerror = function () {
        finish({ ok: false, status: 0, aborted: false,
          text: "сетевая ошибка: нет соединения со Storage" });
      };
      xhr.ontimeout = function () {
        finish({ ok: false, status: 0, aborted: false, text: "таймаут загрузки" });
      };
      xhr.onabort = function () {
        finish({ ok: false, status: 0, aborted: true, text: "загрузка отменена" });
      };
      try {
        xhr.send(o.file);
      } catch (err) {
        finish({ ok: false, status: 0, aborted: false,
          text: (err && err.message) || String(err) });
      }
    });
  }

  /// V198.2.10: сообщить порталу о новой мете релиза (живая подпись APK
  /// на главной и в подвале — `applyLiveApkRelease` в app.js).
  function notifyReleaseSaved(ctx, meta) {
    if (!ctx || typeof ctx.onReleaseSaved !== "function") return;
    try {
      ctx.onReleaseSaved(meta);
    } catch (err) {
      console.log("[admin-releases] onReleaseSaved:",
        (err && err.message) || err);
    }
  }


  /// V198.2.10: обработчики блока «Загрузить APK на сайт (автопубликация)»:
  /// выбор файла (имя, размер, версия из имени), прогресс-бар, «Отмена» и
  /// автоматический upsert `public.app_releases` сразу после `200 OK`.
  function wireUploadBlock(container, c, toast, sb) {
    var fileInput = container.querySelector("#admin-rel-file");
    var uploadBtn = container.querySelector("#admin-rel-upload-btn");
    var cancelBtn = container.querySelector("#admin-rel-cancel-btn");
    var fileInfo = container.querySelector("#admin-rel-file-info");
    var versionHint = container.querySelector("#admin-rel-version-hint");
    var progressWrap = container.querySelector("#admin-rel-progress-wrap");
    var progressBar = container.querySelector("#admin-rel-progress-bar");
    var progressText = container.querySelector("#admin-rel-progress-text");
    var statusNode = container.querySelector("#admin-rel-status");
    var activeXhr = null;

    function paintProgress(loaded, total) {
      var pct = total > 0 ? Math.min(100, (loaded / total) * 100) : 0;
      if (progressBar) progressBar.style.width = pct.toFixed(1) + "%";
      if (progressText) {
        progressText.textContent = "Загрузка APK: " + formatMb(loaded) + " из " +
          formatMb(total) + " МБ (" + pct.toFixed(1) + "%)";
      }
    }

    function setUploading(on) {
      if (uploadBtn) {
        uploadBtn.disabled = !!on;
        uploadBtn.textContent = on
          ? "Загружаем…"
          : "Загрузить APK и опубликовать";
      }
      if (fileInput) fileInput.disabled = !!on;
      if (cancelBtn) {
        if (on) cancelBtn.classList.remove("hidden");
        else cancelBtn.classList.add("hidden");
      }
      if (progressWrap) {
        if (on) progressWrap.classList.remove("hidden");
        else progressWrap.classList.add("hidden");
      }
      if (!on && progressBar) progressBar.style.width = "0%";
    }

    if (fileInput) {
      fileInput.addEventListener("change", function () {
        var file = fileInput.files && fileInput.files[0];
        if (!file) {
          if (fileInfo) fileInfo.textContent = "";
          if (versionHint) versionHint.textContent = "";
          return;
        }
        if (fileInfo) {
          fileInfo.textContent = file.name + " · " + formatMb(file.size) + " МБ";
        }
        var found = extractVersionFromFilename(file.name);
        var latestInput = container.querySelector("#admin-rel-latest");
        if (found && latestInput && cleanVersion(latestInput.value) !== found) {
          latestInput.value = found;
          if (versionHint) {
            versionHint.textContent = "Определена версия из файла: " + found;
          }
        } else if (versionHint) {
          versionHint.textContent = found
            ? ("Версия из файла: " + found)
            : "Версию из имени файла определить не удалось — укажите её вручную (X.Y.Z)";
        }
      });
    }

    if (cancelBtn) {
      cancelBtn.addEventListener("click", function () {
        if (!activeXhr) return;
        try {
          activeXhr.abort();
        } catch (err) {
          console.log("[admin-releases] abort:", (err && err.message) || err);
        }
      });
    }
    if (!uploadBtn) return;

    uploadBtn.addEventListener("click", async function () {
      var file = fileInput && fileInput.files ? fileInput.files[0] : null;
      if (!file) {
        toast("Выберите файл APK", 7000);
        return;
      }
      if (!/\.apk$/i.test(String(file.name || ""))) {
        toast("Файл должен иметь расширение .apk", 8000);
        return;
      }
      if (file.size < MIN_APK_BYTES) {
        toast("Файл слишком мал для APK: " + formatMb(file.size) +
          " МБ (минимум 5 МБ)", 9000);
        return;
      }
      if (file.size > MAX_APK_BYTES) {
        toast("Файл больше 250 МБ — Storage не примет", 9000);
        return;
      }
      if (!(await readApkHeaderOk(file))) {
        toast("Файл не похож на APK: нет ZIP-заголовка PK — загрузка отменена", 9000);
        return;
      }
      var latestInput = container.querySelector("#admin-rel-latest");
      var latest = cleanVersion(latestInput ? latestInput.value : "");
      var minRequired = cleanVersion(
        (container.querySelector("#admin-rel-min") || {}).value);
      if (!isValidVersion(latest)) {
        toast("Укажите актуальную версию в формате X.Y.Z, например 198.2.10", 8000);
        if (latestInput) latestInput.focus();
        return;
      }
      if (minRequired && !isValidVersion(minRequired)) {
        toast("Минимальная версия должна быть в формате X.Y.Z", 8000);
        return;
      }
      if (!c.supabaseUrl || !c.supabaseAnonKey) {
        toast("Не заданы supabaseUrl/supabaseAnonKey — загрузка в Storage невозможна", 9000);
        return;
      }
      var accessToken = "";
      try {
        var sess = await sb.auth.getSession();
        accessToken = String((sess && sess.data && sess.data.session &&
          sess.data.session.access_token) || "");
      } catch (err) {
        accessToken = "";
      }
      if (!accessToken) {
        toast("Нет активной сессии — войдите в Суперадминку заново", 9000);
        return;
      }
      setUploading(true);
      if (statusNode) statusNode.textContent = "";
      paintProgress(0, file.size);
      var result = await uploadApkToStorage({
        file: file,
        supabaseUrl: c.supabaseUrl,
        supabaseAnonKey: c.supabaseAnonKey,
        accessToken: accessToken,
        onXhr: function (xhr) { activeXhr = xhr; },
        onProgress: function (loaded, total) { paintProgress(loaded, total); }
      });
      activeXhr = null;
      setUploading(false);
      if (result.aborted) {
        if (progressText) progressText.textContent = "";
        toast("Загрузка APK отменена — релиз в базе не менялся", 7000);
        return;
      }
      if (!result.ok) {
        var detail = String(result.text || "");
        if (detail.length > 220) detail = detail.slice(0, 220) + "…";
        if (statusNode) {
          statusNode.textContent = "Ошибка Storage: HTTP " + result.status;
        }
        toast("APK не загружен (HTTP " + result.status + ")" +
          (detail ? ": " + detail : ""), 12000);
        return;
      }
      // 200 OK → автопубликация строки public.app_releases (без SQL и git push)
      var urlInput = container.querySelector("#admin-rel-url");
      var url = str(urlInput ? urlInput.value : "");
      if (!isValidUrl(url)) {
        url = DEFAULT_APK_URL;
        if (urlInput) urlInput.value = url;
      }
      var activeBox = container.querySelector("#admin-rel-active");
      var payload = {
        platform: PLATFORM_ANDROID,
        latest_version: latest,
        min_required_version: minRequired,
        download_url: url,
        changelog: String((container.querySelector("#admin-rel-changelog") ||
          {}).value || "").trim(),
        is_active: activeBox ? !!activeBox.checked : true,
        updated_at: new Date().toISOString()
      };
      try {
        var up = await sb.from("app_releases")
          .upsert(payload, { onConflict: "platform" });
        if (up && up.error) {
          var message = String(up.error.message || up.error);
          if (statusNode) statusNode.textContent = "Ошибка: " + message;
          toast("APK загружен, но релиз не сохранён: " + message, 12000);
          return;
        }
      } catch (err) {
        var fail = (err && err.message) || String(err);
        if (statusNode) statusNode.textContent = "Ошибка: " + fail;
        toast("APK загружен, но релиз не сохранён: " + fail, 12000);
        return;
      }
      toast("APK загружен и опубликован: V" + latest, 9000);
      notifyReleaseSaved(c, {
        version: latest,
        date: formatRuDate(payload.updated_at),
        downloadUrl: url
      });
      await mount(container, c);
    });
  }


  /// Монтирование карточки в контейнер Суперадминки.
  /// ctx: { sb, esc, toast, supabaseUrl, supabaseAnonKey, onReleaseSaved }
  async function mount(container, ctx) {
    if (!container) return;
    var c = ctx || {};
    var sb = c.sb;
    var e = typeof c.esc === "function" ? c.esc : esc;
    var toast = typeof c.toast === "function"
      ? c.toast
      : function (message) { console.log("[admin-releases]", message); };
    if (!sb) {
      container.innerHTML = '<div class="warn-box mt-16">Supabase-клиент ' +
        "недоступен — карточка релизов не загружена.</div>";
      return;
    }
    container.innerHTML = '<div class="card mt-16"><h3>Обновления Android ' +
      '(app_releases)</h3><div class="muted small">Загрузка…</div></div>';
    var row = null;
    var errorText = "";
    try {
      var res = await fetchRow(sb);
      if (res && res.error) errorText = String(res.error.message || res.error);
      else row = res ? res.data : null;
    } catch (err) {
      errorText = (err && err.message) || String(err);
    }
    if (errorText) {
      container.innerHTML = '<div class="warn-box mt-16">Релиз не прочитан ' +
        "(app_releases): " + e(errorText) + "</div>";
      return;
    }
    container.innerHTML = cardHtml(row, c);

    var presetBtn = container.querySelector("#admin-rel-url-preset");
    if (presetBtn) {
      presetBtn.addEventListener("click", function () {
        var input = container.querySelector("#admin-rel-url");
        if (input) input.value = DEFAULT_APK_URL;
      });
    }
    // V198.2.10 (ТЗ Блок 2.2): блок загрузки APK с прогресс-баром и
    // автопубликацией app_releases.
    wireUploadBlock(container, c, toast, sb);
    var saveBtn = container.querySelector("#admin-rel-save");
    if (!saveBtn) return;
    saveBtn.addEventListener("click", async function () {
      var latest = cleanVersion(
        (container.querySelector("#admin-rel-latest") || {}).value);
      var minRequired = cleanVersion(
        (container.querySelector("#admin-rel-min") || {}).value);
      var url = str((container.querySelector("#admin-rel-url") || {}).value);
      var changelog = String(
        (container.querySelector("#admin-rel-changelog") || {}).value || "").trim();
      var activeBox = container.querySelector("#admin-rel-active");
      var statusNode = container.querySelector("#admin-rel-status");
      if (!isValidVersion(latest)) {
        toast("Версия должна быть в формате X.Y.Z, например 198.2.9", 7000);
        return;
      }
      if (minRequired && !isValidVersion(minRequired)) {
        toast("Минимальная версия должна быть в формате X.Y.Z", 7000);
        return;
      }
      if (!isValidUrl(url)) {
        toast("Ссылка на APK должна начинаться с https://", 7000);
        return;
      }
      var payload = {
        platform: PLATFORM_ANDROID,
        latest_version: latest,
        min_required_version: minRequired,
        download_url: url,
        changelog: changelog,
        is_active: !!(activeBox && activeBox.checked),
        updated_at: new Date().toISOString()
      };
      saveBtn.disabled = true;
      var prevText = saveBtn.textContent;
      saveBtn.textContent = "Сохраняем…";
      if (statusNode) statusNode.textContent = "";
      try {
        var up = await sb.from("app_releases")
          .upsert(payload, { onConflict: "platform" });
        if (up && up.error) {
          var message = String(up.error.message || up.error);
          if (statusNode) statusNode.textContent = "Ошибка: " + message;
          toast("Релиз не сохранён: " + message, 10000);
          return;
        }
        toast("Релиз Android сохранён: V" + latest, 7000);
        notifyReleaseSaved(c, {
          version: latest,
          date: formatRuDate(payload.updated_at),
          downloadUrl: url
        });
        await mount(container, c);
      } catch (err) {
        var fail = (err && err.message) || String(err);
        if (statusNode) statusNode.textContent = "Ошибка: " + fail;
        toast("Релиз не сохранён: " + fail, 10000);
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = prevText;
      }
    });
  }

  return {
    PLATFORM_ANDROID: PLATFORM_ANDROID,
    DEFAULT_APK_URL: DEFAULT_APK_URL,
    APK_STORAGE_BUCKET: APK_STORAGE_BUCKET,
    APK_STORAGE_NAME: APK_STORAGE_NAME,
    APK_MIME: APK_MIME,
    MIN_APK_BYTES: MIN_APK_BYTES,
    MAX_APK_BYTES: MAX_APK_BYTES,
    cleanVersion: cleanVersion,
    isValidVersion: isValidVersion,
    isValidUrl: isValidUrl,
    extractVersionFromFilename: extractVersionFromFilename,
    isZipApkHeader: isZipApkHeader,
    formatRuDate: formatRuDate,
    buildApkLabel: buildApkLabel,
    formatMb: formatMb,
    fetchPublicMeta: fetchPublicMeta,
    cardHtml: cardHtml,
    uploadBlockHtml: uploadBlockHtml,
    fetchRow: fetchRow,
    uploadApkToStorage: uploadApkToStorage,
    mount: mount
  };
});
