// V192.0 (ТЗ §1.4): публичная конфигурация портала neyroplan.ru.
// Здесь ТОЛЬКО публичные значения (anon key предназначен для браузера).
// Service-role ключи и любые секреты в статический портал не попадают никогда.
// V196.6.72 (ТЗ «Web V196.6.72»): страховка удаления «Неоплачено» (KPI «Неоплаченные
// счета» + «Экономика объекта» + кэш «Портфеля», честный текст подтверждения для
// неоплаченной проводки), «Журнал смен (КС-6а)» — период «Свой период» (с/по) и
// «За всё время» без жёсткого лимита 30 дней, «Справочник статей бюджета» — живые
// выпадающие списки «Финансов»/«Подотчёта» + «Экономика» без перезагрузки, защита от
// дублей и inline-переименование, сохранение подвкладки «Подотчёта».
// #footer-release только «НейроПлан · Версия V196.6.77» (без тех. changelog,
// эндпоинтов и имён полей БД); из правого столбца убран префикс «Технические
// домены …». Таблица «Сметы»: в прогресе — только человекочитаемое название
// этапа + процент (без сырого stage-кода), в «Действиях» для queued/processing
// прогресс не дублируется, «Рынок, ₽»/«Маржа» — «—» до завершения Контура Б.
// История изменений — только в комментариях config.js и commit-сообщениях.
window.NEYROPLAN_CONFIG = {
  supabaseUrl: "https://db.neyroplan.ru",
  supabaseAnonKey:
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiIsImlzcyI6InN1cGFiYXNlIiwiaWF0IjoxNzk1ODA2MDY5LCJleHAiOjE5NTM0ODYwNjl9.4fLfWfnHI1uNylPXNQZMJ5qRktVg7hxmnEz1mwneMIg",
  qrFunction: "qr-auth",
  // V192.7: шлюз регистрации (проверка ИНН через DaData, инвайты, согласия 152-ФЗ).
  registrationFunction: "registration-gateway",
  // V196.5.0 (Этап 3): интерактивное рабочее место ПТО — 4 вкладки
  // (Ведомость, КП, Финмодель и Аудит ПТО, Паспорт), инлайн-правки и
  // мгновенный пересчёт с пересборкой Excel без повторного Vision.
  // V196.6.0: единый авто-цикл расчёта (Шаг 1 → Шаг 2 → техкарты → стоимость),
  // кэш Шага 1 без промахов, лимиты вывода Шага 1/2, химические анкеры и UI ПТО.
  // V196.6.1: инвайты только после Email OTP, «Команда» из public.employees,
  // принудительный разлогин удалённых, ставка организации на монолит как нижняя
  // граница цены, марка бетона конструктива в аудите ПТО и файловые логи.
  // V196.6.2: «Инвайт → Команда → Права» в одном источнике (employees+profiles),
  // распределение наценки/НДС по строкам КП, договор в стиле КП и сохранение
  // арматуры/выемки грунта между Шагом 1 и Шагом 2.
  // V196.6.3: жёсткий режим «Гостя», единые типы Финансов/Подотчёта (Web↔Flutter),
  // подотчёт вкладкой «Финансов», единая математика Финмодель↔КП и чистка ПД/РД.
  // V196.6.4: сквозной Email OTP на экране «Присоединиться по инвайту», профиль
  // и право биллинга (can_view_billing), дедупликация проводок в SQLite,
  // фирменные вкладки «Финансы / Подотчётные средства» без двойной шапки.
  // V196.6.5: фикс ложных вылетов при протухании JWT (refresh до getUser),
  // НДС 0 % в kp.docx/kp.xlsx, схлопывание мусора в т/м³, нулевые дубли
  // Финмодели и верная классификация ж/б балок vs стального проката.
  // V196.6.6: премиальный редизайн портала «Сапфир и Мрамор» (опаловые подложки
  // по модулям, стекло, светящиеся сапфировые кнопки и кристаллы Кабинета),
  // экран «Договоры» в стандарте «КП Заказчику» (лист A4, селектор версий,
  // сворачиваемая панель ИИ), свободное поле «Должность» и синк «Команды»
  // на телефоне из public.employees.
  // V196.6.10: кристаллические WebP-текстуры на 4 плитках «ИИ-модули» (сайт и
  // телефон), компактный диалог «Должность и права доступа», меню «...» поверх
  // viewport в ПД/РД и «Договорах», подпись роли в шапке без «Сотрудник / Прораб».
  // V196.6.11: завершение регистрации приглашённого сотрудника без проверки ИНН
  // (шлюз не ставит ему account_type «company_owner»), обложка объекта на
  // карточке Кабинета и выровненные плитки «ИИ-модули» / «Производство».
  // V196.6.12: 6 мраморных WebP-текстур на плитках «Производство и управление»
  // и отключаемое новогоднее оформление (Главная + Кабинет).
  // V196.6.13: 4 плитки «ИИ-модули» без квадратных пиктограмм, усиленный
  // новогодний декор (волнистая гирлянда, резные снежинки, еловые ветки),
  // рабочее меню «⋯» в «Тома и расчёты» и автоподстановка «Комплектности».
  // V196.6.14: еловая ветка с шарами — общий WebP-ассет с прозрачностью
  // (уголки Главной и панель итогов Кабинета) + пять исправлений движка ПТО.
  // V196.6.15: hotfix меню «⋯» в «Тома и расчёты» — панель больше не «гасится»
  // правилом .hidden, координаты зажимаются в окно, прокрутка не закрывает меню.
  // V196.6.16: обои объекта (cover_url) полупрозрачным фоном на весь экран
  // «Тома и расчёты» ПД/РД — как в «Рабочей смете», с мягкой светлой вуалью.
  // V196.6.17: меню «⋯» открывается строго у нажатой кнопки (координаты из
  // getBoundingClientRect без scroll-смещений, inline-important) — больше не
  // улетает в правый верхний угол страницы.
  // V196.6.18: Кабинет — сворачиваемый блок «Мой тариф и лимиты» (аккордеон с
  // памятью в localStorage, дефолт — свёрнут), хранилище в ГБ/МБ, пунктирная
  // карточка «+ Создать объект» в сетке, бейдж «Камера · скоро», контраст
  // стрелок на мраморных карточках, «СМЕТА» из последнего расчёта ПД/РД при
  // отсутствии разобранной ГРАНД-Сметы и мягкая вуаль обложки в «Тома и расчёты».
  // V196.6.19: убрана дублирующая верхняя полоска Кабинета (QR-вход переехал в
  // «Профиль»), тариф и лимиты скрываются по праву can_view_billing, загрузка
  // смет больше не автозапускает ИИ-аудит (status uploaded → кнопка «Рассчитать»),
  // визуальная гигиена таблиц/шапки/«Команды» и снежинки под контентом.
  // V196.6.20: честный инженерный аудит — жёлтое предупреждение «аудит не
  // завершился полностью (таймаут этапа)» вместо «рисков не выявлено» при
  // risks_audit_partial; версия движка V196.6.17 (цены, риски, чистый Excel).
  // V196.6.20 (веб-портал): визуальная полировка новогоднего декора —
  // провисающий кабель с объёмными лампами в цоколях и разнофазным мерцанием
  // (золото/сапфир/изумруд/рубин), еловые ветки в углах Кабинета фоновым
  // слоем под карточками и рабочая кнопка «+ Камера» на карточке объекта
  // (открывает паспорт с фокусом на поле ссылки на камеру).
  // V196.6.21 (веб-портал + движок): Контур Б собран из пяти прозрачных слоёв
  // (материалы, оборудование, работы/ФОТ, логистика, ОХР) — ОХР и логистика
  // больше не обнуляются, если модель недоступна (берутся нормы и перевозка
  // документа); «Пересчитать» в меню «⋯» реестра томов ПД/РД без сброса
  // распознавания; меню «…» в рабочем месте расчёта не обрезается.
  // V196.6.22: Главная в приложении — «Договоры и Подрядчики» отдельной крупной
  // горизонтальной плашкой под «Объект по ПД/РД», разнотонные мраморные плитки
  // (своя вуаль и рамка у каждой), сборка APK 196.6.22+2171 для Android.
  // V196.6.23: исправлен вход по коду приглашения — шлюз регистрации ищет код
  // и в org_invites, и в legacy-таблице invitations, нормализация кода едина
  // для портала, приложения и сервера («Код приглашения не найден» на другом
  // устройстве больше не возникает), сборка APK 196.6.23+2172.
  // V196.6.24: единая матрица прав (Web = APK), должность в шапке без мигания,
  // whitelist доступа к объектам (public.project_access), RPC
  // save_team_member_access, инвайты 24 ч с автоочисткой и кнопкой «Удалить»,
  // выход при удалённой учётке. Сборка APK 196.6.24+2173.
  // V196.6.25: живой мрамор плиток «МОДУЛИ» (контраст прожилок, мягкий
  // оттенок модуля, перенос длинных названий), контрастный бейдж «ИИ-юрист»
  // и реалистичная мерцающая гирлянда на сайте. Сборка APK 196.6.25+2174.
  // V196.6.30: фикс падения «Чертежей» (String→int), прозрачная математика
  // «Портфеля проектов», карточка владельца в «Команде» и фикс RPC прав,
  // должность владельца в суперадминке, плавный скролл и тёмный статус-бар.
  // V196.6.31: убрана нижняя сводная полоса Кабинета, редактирование профиля
  // и логотипа организации в Web, синк логотипа на втором телефоне, роль
  // Кленина в личном профиле, фильтрация участников по объекту в «Команде».
  // Сборка APK 196.6.32+2181.
  // V196.6.39 (ТЗ «Смены за 30 дней: просмотр и удаление закрытых смен КС-6а
  // 1-в-1 с Android»): журнал смен — интерактивная строка с hover-откликом и
  // бейджем «фото» + колонка действий «Открыть / Удалить» (удаление строго при
  // can_delete_reports и никогда у webGuestOnly); «Объём» без склейки разних
  // единиц (разбивка по единицам); модалка смены (дата/время, этап ГПР, «Сдал»
  // из profiles, комментарий, все позиции без обрезки, фотоотчёт через signed
  // URL project_media + фолбэк stroyka-files и daily_reports, Lightbox, честный
  // статус без тихих ошибок); удаление смены — проверка прав и в UI, и в
  // deleteShift, подтверждение с датой и числом позиций, честный .select("id")
  // (0 строк при отказе RLS = ошибка, а не «успешно»), удаление daily_reports
  // ровно как Android, откат work_statement_items.completed_qty (пустые
  // work_item_id пропускаются) и пересчёт gpr_stages.fact_volume по Варианту A
  // (Σ completed_qty×unit_price_client / Σ plan_qty×unit_price_client, как
  // Android _stageProgressRatio; фолбэк — вычитание, не ниже 0) — тот же
  // пересчёт подключён и в submitShiftForm после сохранения смены; без
  // перезагрузки обновляются таблица смен, «Остаток» формы «Сдать смену»
  // (закрытая на 100% позиция снова открывается) и график ГПР. Правка Android
  // и SQL-миграция не требуются (tombstone для смен в схеме нет — ограничение
  // честно зафиксировано в отчёте).
  // V196.8.3: версия портала синхронна cache-busting `?v=196.6.40` в index.html.
  // V196.6.40 (Web+Android+SQL): «Сдал» в модалке смены (created_by в
  // shift_items/daily_reports, фолбэк state.profile для своей смены, profiles
  // org-scoped RLS уже читает ФИО/должность своей org); фото веб-смен пишется
  // подписанным URL в daily_reports.photo_path (+ маркер «Веб-портал» в
  // coordinates — телефон больше не показывает «Фиксация смены выполнена в
  // автономном режиме»); tombstone deleted_shifts при deleteShift — Android
  // гарантированно удаляет смену из SQLite при синке (двусторонний синк
  // удаления, 1-в-1 deleted_gpr_stages; shift_date строго YYYY-MM-DD|null).
  // V196.6.42 (Срез 1 P0): полная изоляция аккаунтов/SQLite на Android
  // (clearLocalDataForAccountSwitch/stopSyncAndClearOnLogout + last_auth_id/
  // last_org_id guard до первого push/pull), двусторонний синк удаления объектов
  // (deleted_projects tombstone Web⇄Android, 1-в-1 deleted_shifts), ghost-sweep
  // «призраков» удалённых на Web до tombstone (cloud_synced маркер), аудит
  // фильтра organization_id=activeOrgId (рабочие модули; Суперадминку не трогаем)
  // и закрепление контракта docs/SYNC_CONTRACT.md + .clinerules 5.9. APK не
  // собирается, миграция на VPS не накатывается (только идемпотентный SQL).
  // V196.6.44 (Срез 2, Этап 2Б): парные операции «Финансы ↔ Подотчёт» переведены
  // на единые серверные RPC (issue_subaccount_advance / write_off_subaccount /
  // return_subaccount), двойной учёт выдачи убран (клиент больше не пишет
  // finance_transactions вручную и не ставит tombstone — сервер атомарно).
  // Вкладка «Финансы» 1-в-1 с Android: автоподстановка активного объекта,
  // 3 режима учёта («По рабочей смете»/«Расходники»/«Допработы»), чекбокс НДС 22%
  // с авторасчётом vat_amount, динамическая подпись «Источник/Контрагент»,
  // org-scoped список сотрудников (роль ≠ «Заказчик»), даты DD.MM.YYYY и
  // суммы «+ зелёным / − красным». Вкладка «Подотчёт»: остаток = given − spent −
  // returned, чипы/карточка по user_name из операций, «Сканировать чек AI»
  // (sb.functions.invoke scan-receipt, без прямых api.neyroplan.ru и без названий
  // моделей). Новая вкладка «Налоги и НДС» (incomeVat22/expenseVat22/vatToPay/
  // netRevenue/netExpense/profitBeforeTax/incomeTax/cleanProfit, 20% прибыль).
  // Cache-busting ?v=196.6.44 в index.html.
      // V196.6.45 (Срез 2 хотфикс): фикс имён колонок финансовых RPC (created_by
    // finance_transactions, deleted_by/deleted_at tombstone), разметка таблицы
    // «Операции» (приоритет тернарного оператора), полоса 3 режимов учёта,
    // дата по умолчанию и автосинх «Источник/НДС».
    // V196.6.47 (Срез 2Б финал): память активной подвкладки и фильтров «Финансов» при
    // удалении/добавлении операций; панель «Подотчётные средства» 1-в-1 с Android — кнопка
    // «Сканировать чек AI» в шапке (выбор файла → scan-receipt → автоформа списания с
    // предзаполненными суммой/датой/НДС/комментарием/категорией + фото чека; предпросмотр
    // чека в таблице уже был); «Статьи бюджета» в шапке «Финансов» (public.finance_categories,
    // фильтр organization_id, список/добавить/удалить); пресеты ИИ Суперадминки:
    // google/gemini-4-hydrogen → google/gemini-helium, добавлен meta/muse-glimmer-1.5.
    // V196.6.48 (Web only, ТЗ «Финансы»): «Портфель проектов» вынесен отдельной директорской кнопкой
    // #fin-portfolio-btn в шапке «Финансы» (только can_view_portfolio); в ряду вкладок ровно 3
    // (Операции · Подотчётные средства · Налоги и НДС, 1-в-1 с Android, «Налоги» больше не за «Портфелем»).
    // «Статьи бюджета» (#fin-categories) — только вкладка «Операции»; «Выдать в подотчёт» убрано с
    // вкладки «Подотчётные средства» (выдача через «Новая операция» на «Операциях»). Панель действий
    // «Подотчётные средства» (Сканировать чек AI / Внести расход / Возврат из подотчёта / Отчёт PDF)
    // — под карточками ПОЛУЧЕНО/СПИСАНО/ОСТАТОК, 1-в-1 с Android; память подвкладки и фильтров сохранена.
    // V196.6.49 (ТЗ V196.6.49, Этап А): КС-6а — точность остатков 4 знака без хвостовых
    // нулей + step="any" и запятая→точка, зажим Math.min(qty, remain) с допуском 1e-6
    // (кейс «0.068 т»); кнопка «Закрыть весь этап» у выбора этапа ГПР (переключатель
    // выделения и автоподстановки остатков); жёсткий лимит «Смены за 30 дней» убран —
    // архив за всё время по умолчанию + фильтр периода/автора, «Показать ещё» (300),
    // .eq('organization_id', state.orgId) и исключение deleted_shifts; счётчик плитки
    // Кабинета — уникальные смены (shift_date|shift_ref), не строки shift_items.
    // «Строительные отчёты (PDF сводки)» возвращены на портал 1-в-1 с Android
    // (плитка #/cabinet/reports по can_view_reports, штамп должности/роли/ФИО,
    // карточки «Сводный отчёт по объекту» и «Журнал суточных смен (Фото + GPS)»,
    // печать window.print() на А4, кириллица системным шрифтом, фото — signed URL
    // с защитой от тяжёлых картинок; 3-я карточка — печатный ОЖР, Приказ № 1026/пр).
    // Вкладка «Общий журнал работ (ОЖР)» внутри #/cabinet/shifts: Титул + Раздел 1
    // (ojr_meta.title_data), Раздел 3 (readonly: daily_reports + shift_items),
    // Разделы 4–5 (CRUD ojr_remarks + tombstone deleted_ojr_remarks), Раздел 6
    // (aosr_acts + документы объекта), печать ОЖР. Миграция
    // supabase/migrations/20261220_v196_6_49_ojr.sql (ojr_meta, ojr_remarks,
    // deleted_ojr_remarks, org-scoped RLS, GRANT, NOTIFY pgrst) — накатка на VPS
    // вручную перед проверкой записи ОЖР. Cache-busting ?v=196.6.49 в index.html.
    // V196.6.50 (ТЗ Броки 1–5, один релиз): вкладка «Налоги и НДС» → «Экономика
    // объекта (Смета · Цель · Факт · Зазор)» — честная экономика по объекту
    // (полоса Cash Flow, таблица по статьям: Контур А estimate_summaries /
    // Контур Б project_calc_jobs.cost_model_json с фолбэком work_statement_items /
    // Факт finance_transactions+subaccount_operations через finance_categories.econ_group
    // + клиентский фолбэк по имени), нижний блок «Налоги и НДС (справочно)» без
    // «Чистой прибыли» с авансов; авто-window.print() убран — листы А4 открываются
    // предпросмотром с верхней панелью (Печать / Сохранить PDF, Закрыть) и фирменной
    // шапкой (org_branding + реквизиты organizations); зависание «Строительных
    // отчётов» (try/catch + Повторить + предзагрузка списка объектов); тариф Кабинета —
    // пилюля «Тариф ▾» с попапом в шапке, дублирующая плитка «+ Создать объект» убрана.
    // Cache-busting ?v=196.6.50 в index.html; миграция 20261221_v196_6_50_finance_econ_group.sql.
    // V196.6.51 (ТЗ релиза, web_portal): фикс roleLabel is not defined и открытие
    // предпросмотра «Отчёт (PDF)» (окно открывается до loadOrgRequisites, текст
    // «Формируем отчёт…», a4PreviewShell(opts.win)); сдача смен — 4 знака без
    // хвостовых нулей (shiftQtyText + snap к plan_qty при закрытии этапа); фоновая
    // подгрузка названия тарифа в пилюлю шапки при входе (state.tariffSummary кэш +
    // tariffPillApply); «Экономика объекта» — точные Контур А/Б (estimate_jobs
    // status=done приоритет, contour_b_cost_layers), маржа overrun/руб+%, подотчёт
    // суммой ₽ + «N оп.», примечание без техфразы, таблица/примечание в белой
    // карточке .econ-card; деловой .xlsx по Финансам (стили s=1..9, шапка/реквизиты/
    // объект+период, зебра, деньги #,##0.00 "₽", ширины A–I, альбом А4 fitToWidth,
    // закрепление шапки). Cache-busting ?v=196.6.51 в index.html.
    // V196.6.52 (ТЗ релиза, web_portal): «Сводный отчёт по объекту» — деньги
    // (plan_qty*unit_price_client) и % готовности по work_statement_items
    // (item_type=work, группировка по gpr_stage_id) + строка ИТОГО по объекту;
    // подпись А4 — ФИО из профиля/user_metadata, без дубля названия организации
    // в orgRequisitesShort; статус приёмки списаний подотчёта (бейджи «Не принято ·
    // требуются документы»/«Без чека» + кнопки бухгалтера; rejected не вычитается
    // из остатка на руках); единый financeCombinedReportData для PDF/Excel финансов
    // (принятые списания подотчёта «Расход (подотчёт)», 4 итога без двойного счёта,
    // лист .xlsx строго 9 колонок A–I без забытых data.push/старого blob); «Экономика
    // объекта» — НДС-карточки от контракта и все принятые списания в «Фактически
    // израсходовано»/«Факт расхода» (отбрасывается только payment_status=rejected).
    // V196.6.53 (ТЗ релиза, web_portal): OOXML-валидность Excel «Финансов» — numFmtId 164,
    // обязательный слот gray125 во fills (сдвиг fillId шапки/зебры/итогов), <diagonal/> в
    // каждом border, <cellStyles> Normal, адрес r="A1" у всех ячеек (колонки A–I),
    // <sheetPr> fitToPage, <selection> при freeze, строгий порядок printOptions/pageMargins/
    // pageSetup после mergeCells, заголовок xlsx строго 9 колонок A–I (строки 1–2). Переход
    // «Общий журнал работ (ОЖР)» из «Строительных отчётов» на #/cabinet/shifts (shiftTab=ojr),
    // дубль подписи «Сформировал» убран из reportShiftJournalHtml (рисует a4PreviewShell).
    // Cache-busting ?v=196.6.54 в index.html.
    // V196.6.56 (hotfix, web_portal only): фикс SyntaxError "Invalid or unexpected
   // token" в app.js:6900 (белый экран neyroplan.ru) — удвоенные escape-бэкслэши
   // (\\" в HTML-шаблоне printA4Sheet и \\/ в regex fetchReportPdfBlob), порождённые
   // правкой reportSummaryData/reportShiftJournalData/renderReports (V196.6.55);
   // cache-busting ?v=196.6.56 в index.html. python_engine/, lib/, APK не трогаем.
   // V196.6.59 (Этап 1 «Финансы»): контрагент из org_contractors (по org_id) + «Найти по ИНН»
// (справочник → DaData lookup_inn → автосохранение поставщика, phone "", specialization
// «Поставщик», counterparty_inn в finance_transactions), «📎 Загрузить счёт» у «Счёт №»
// (бакет receipts, путь org_<org>/receipts/<owner>/<ts>_<safe>, receipt_storage_path + явный
// toast без тихого проглатывания; бейдж 📎 Счёт/Чек в таблице), компактный мультивыбор позиций
// закупки из Рабочей сметы (живой поиск, 0/1/несколько позиций → finance_transaction_items,
// 1 позиция — legacy work_item_id/material_qty/material_unit для Android, ровно 1 инкремент
// purchased_qty; >1 — SECURITY DEFINER RPC apply_finance_item_purchases), проводки кликабельны
// (карточка: реквизиты, НДС, статус оплаты, открыть/заменить файл счёта, купленные материалы по смете).
  // V196.6.64 (hotfix, portal): addFinanceOperation — null-safe обращения к полям формы (убраны мёртвые
  // #fin-new-work-item/#fin-new-material-qty → TypeError до проводки), try/catch/finally + защита от
  // двойного клика на #fin-add («Проводим…»/«Провести операцию»), has_vat/vat_amount в finance_transactions,
  // unit_price из it.unit_price (иначе amount/qty) и work_item_id: it.id || null в finOpItems, после успеха
  // сброс state.finInvoiceFile/#fin-new-doc-file/#fin-new-doc-card + URL.revokeObjectURL; карточка счёта
  // #fin-new-doc-card вынесена из <label> на .form-row (grid-column:span 2, ≤768px 1/-1), дубли #fin-new-doc-name/#fin-new-doc-reset убраны, модалка предпросмотра вне <label>; fillFinanceInvoiceResult — имя без «→ Позиция».
  // V196.6.65 (hotfix, portal + SQL): честные счётчики тарифа после сброса в
  // get_org_subscription_summary (usage.*_used = расход пакета, *_used_total = полный
  // факт за месяц; лимиты + extra_* как consume_org_quota; usage_history 6 мес и
  // usage_all_time в JSON, суперадминку не трогаем). Кабинет — подпись «Всего за месяц»
  // под шкалой когда был сброс, бейдж «Лимит обновлён в этом месяце: N×», сворачиваемая
  // «История расхода по месяцам»; applyReset сбрасывает кэш тарифа и перерисовывает
  // пилюлю без F5. Модалка предпросмотра счёта #fin-invoice-preview-modal создаётся в
  // document.body (position:fixed, z-index:10050) — кнопка «Закрыть» не обрезается;
  // закрытие по «Закрыть»/«✕»/клику по фону/Escape (снятие обработчика + revoke).
  // Карточка #fin-new-doc-card: grid-column/align-self в .fin-doc-card (media-query
  // ≤768px реально срабатывает), компактные кнопки, имя/размер уже; addFinanceOperation —
  // invoice_item_name: it.invoice || it.name, document_no/comment без «{}».value.trim().
  // Версии V196.6.65+2189. Cache-busting ?v=196.6.65 в index.html.
  // V196.6.67 (ТЗ Блок 1-4): «Операции» — isFinanceReturnRow (income+«возврат» в category/comment, любой регистр), KPI 4 корзины (возврат не раздувает Приход, уменьшает Расход), «Не оплачено» везде (таблица/карточка/кнопка/toast/экспорт), дата операции редактируется в карточце (#fin-card-date + «Сохранить дату»), #fin-new-date не перезаписывается датой счёта (дата документа → «Счёт №» «от ДД.ММ.ГГГГ»), «Чеки/Счета» (Web). «Чеки/Счета» в лимитах (Android). gemini-helium — нативный PDF + low-reasoning; server: consume_invoice_quota (ocr) до ИИ-разбора счёта + верхнеуровневые error/details (HTTP 402 → quotaToast ocr). SQL: 20261222_v196_6_67_finance_returns_and_date_fix (type='returned' без lower()).
  // V196.6.68 (hotfix, portal, ТЗ «Фикс NOT NULL при ручной проводке без файла счёта и ИНН»):
  //   addFinanceOperation — receipt_storage_path/counterparty_inn/counterparty/payment_status/
  //   document_no всегда непустые строки (String(...||"").trim(), убраны `|| null`); тот же
  //   null-safe для p_receipt_storage_path/p_counterparty в issue/return/write_off_subaccount
  //   и прямых insert finance_transactions (wsOpenPurchase/wsOpenOffBudget). ?v=196.6.68 в index.html.
  // V196.6.72 (ТЗ «Web V196.6.72»): страховка удаления «Неоплачено» — после
  // deleteFinanceOperation синхронно пересчитываются KPI «Неоплаченные счета»
  // (renderFinanceTable), «Экономика объекта» (сброс data-econ-ready +
  // renderTaxPaneIfVisible) и кэш «Портфеля» (сброс data-loaded); в подтверждении
  // для неоплаченной проводки — честное пояснение «не изменит оплаченный остаток».
  // «Журнал смен (КС-6а)»: период «Свой период» с полями «с»/«по»
  // (state.shiftFrom/shiftTo), по умолчанию «За всё время» без жёсткого лимита 30 дней.
  // «Справочник статей бюджета»: выпадающие списки «Финансов»/«Подотчёта»
  // (fin-category-list/sub-category-list) и группировка «Экономики объекта»
  // обновляются без перезагрузки после добавления/переименования/удаления статьи +
  // toast при дубле; переименование статьи inline. Подвкладка «Подотчёт» сохраняется.
  // V196.6.79 (ТЗ V196.6.79, только Web): полная доработка
  // web_portal/aosr_signers.js (esc & setContext, pullFromTeam через
  // project_users.auth_id, openSignersModal, блок 5 ролей мастера +
  // collectSignersJson, вложения aosr_attachments с открытием через
  // createSignedUrl, пикеры ведомости/томов) + точечные хуки
  // window.AosrSigners в app.js (Паспорт объекта, реестр АОСР, мастер,
  // печать подписантов, organizations.legal_address).
  // V196.6.80 (ТЗ «Правка вёрстки и UX Мастера АОСР, Справочника подписантов,
  // автоподстановки и DOM-guard toast()», ТОЛЬКО web_portal/):
  // styles.css — система классов модалок АОСР (.aosr-ov/.aosr-dialog с липкими
  // шапкой и футером/.aosr-section/.aosr-grid-*/.aosr-field/.aosr-role-card/
  // .aosr-att-card/.aosr-file-item + @media ≤720px → 1 колонка); app.js —
  // DOM-guard toast() (узел создаётся на лету), пересборка aosrOpenMaster и
  // aosrOpenUpload на .aosr-*, скрытые техполя в одном <div hidden> (нет
  // «белых провалов»), человеческий подзаголовок с названием объекта вместо
  // organization_id/project_id, закрытие по ✕/«Отмена»/Escape, автоподстановка
  // адреса из public.projects + сроки КС-6а в DD.MM.YYYY, сохранение
  // object_name/object_address/contractor_info в signers_json, DOM-guard при
  // удалении оверлея и перерисовке реестра; aosr_signers.js — справочник
  // подписантов, 5 ролей мастера, вложения и пикеры на .aosr-* (без inline
  // width:48%), collectSignersJson(hostId, extra). Версии: config.js V196.6.80,
  // index.html ?v=196.6.80 + #footer-release V196.6.80 (клиентский APK/Android
  // и python_engine не трогались).
  // V196.6.81 (ТЗ V196.6.81, только web_portal): Блок 1 — safeName(fn) с
  // транслитерацией кириллицы (Storage больше не падает с InvalidKey), ASCII-ключ
  // ≤80 симв. с сохранением расширения, префикс Date.now().toString(36)+"_" в
  // buildPath, оригинальное русское имя в meta.name; aosrUploadSave использует
  // AosrSigners.safeName. Блок 2 — миниатюра .aosr-photo-thumb (signed URL →
  // public → meta.url, клик = полный размер), имя файла одной строкой с
  // многоточием/title, aosrSourceBadge учитывает только signed_scan_url либо
  // /aosr/|.pdf|.docx|.doc (фото скрытого узла источник не меняет). Блок 3 —
  // AosrSigners.openPreviewModal: лист А4 по 344/пр (7 пунктов, 5 подписантов,
  // человеческий список приложений + фото), вкладки «Бланк 344/пр»/«Оригинал
  // файла» (iframe PDF / карточка DOCX), «Распознать поля из файла», футер
  // Редактировать / Скачать DOCX (344/пр) / Печать / Закрыть; реестр: кнопки
  // Предпросмотр · Править · (Файл) · Печать · Удалить, тех. приписка убрана;
  // aosrPrintHtml — единый чистый форматтер (без сырого JSON). Блок 4 — два
  // свёрнутых спойлера Секции 1 (mountFillSpoilers): «Журнал общих работ»
  // (shift_items, чекбоксы, фильтр, даты, «Подставить выбранные (N)» без
  // затирания введённого) и «Ведомость объёмов работ» (общий loadAosrRows,
  // ленивая загрузка на toggle); кнопка «Из ведомости» у скрытых работ убрана.
  // Блок 5 — авторазбор .docx/.pdf после загрузки (POST /api/aosr/parse-file,
  // приоритет полей формы, сбой парсера не срывает загрузку) и кнопка
  // «Распознать поля из загруженного файла» в Мастере. Версии: config.js
  // V196.6.81, index.html ?v=196.6.81 + #footer-release V196.6.81.
  // V196.6.82 (ТЗ «АОСР — починка разбора файлов (344/пр), генерации .docx,
  // реквизитов, вложений и UX Мастера»): Блок 2.1 — широкое окно Мастера
  // `.aosr-dialog--xl` (styles.css: --xl min(1260px,94vw), --lg min(1080px,94vw));
  // Блок 2.2 — Мастер не закрывается кликом по тёмному фону, флаг `dirty`
  // (input/change/распознавание/вложения) + подтверждение в aosrCloseMaster,
  // сброс и закрытие force=true после сохранения; Блок 2.3 — «Загруженный
  // оригинал акта» (PDF/DOCX/DOC, /aosr/) отделён от «Фото скрытого узла»:
  // не попадает в «Приложения» (actAttachmentNames) и показывается отдельной
  // плашкой в Мастере (mountMasterAttachments), #aosr-photo-path не затирается;
  // Блок 2.4 — getOrg() в setContext/actRequisites (строка «Лицо, осуществляющее
  // строительство»), shortSignature через split(/[\s.]+/) (слитные инициалы),
  // downloadAosrDocx передаёт client_info/designer_info/work_executor/
  // additional_info + sig_*; понятные сообщения распознавания при
  // filled_count=0/parse_mode=empty (warnings) и обновление кэша
  // state.__aosrList. Версии: config.js V196.6.82, index.html ?v=196.6.82 +
  // #footer-release V196.6.82.
  // V196.6.83 (ТЗ «ПД/РД — единый список на Android 1-в-1 с Web + АОСР —
  // строгая изоляция объекта и разделение работ/материалов»):
  // Web (aosr_signers.js) — `loadAosrRows` строго по объекту (`estimate_jobs`
  // .eq("object_id", projectId), `project_calc_jobs` .eq("project_id", projectId)
  // + `project_id` в select; ничего нет — []), `rowFromCostModel` честно делит
  // work / material / machinery (техника по bucket/kind/названию, работы и
  // регламенты не попадают в материалы), пикеры работ/материалов и спойлер
  // «Ведомость объёмов работ» — строго `item_type === "work"` / `"material"`
  // без фолбэка на все строки. Android — паритет: KsActsService.strictProject
  // (loadEstimateOptions/loadCalcJobs), costModelItemType + rowFromCostModel,
  // AosrRegisterPicker.loadItems(strictProject: true) и pickMaterials без
  // фолбэка, AosrWorkSpoilers (_vorAllItems + только работы в чекбоксах,
  // честное пустое состояние), ПД/РД — единый список «Тома и расчёты»
  // 1-в-1 с вебом (`_jobForTome` по job_id и storage_path, `_soloJobs` вместо
  // перевёрнутого `_visibleJobs`, чипы папок, бейдж статуса с суммой, меню ⋮
  // «Открыть PDF / Переместить в папку / Сбросить расчёт / Удалить файл»,
  // понятный SnackBar «Файл PDF был удалён из хранилища»). Версии:
  // config.js V196.6.83, index.html ?v=196.6.83 + #footer-release V196.6.83,
  // pubspec 196.6.83+2203, app_version V196.6.83. SQL-миграции не требуются.
  // V196.6.84 (ТЗ «ГПР: план / факт / % этапа»): единый контракт расчёта
  // плана/факта/% этапа ГПР для Web (`gprStageModel` в app.js) и Android
  // (`lib/services/gpr_stage_math.dart`). План этапа = деньги клиента
  // Σ(plan_qty × unit_price_client), единица 'руб.'; % = Σ(completed×цена) /
  // Σ(plan×цена) с clamp [0..1]; факт = round4(план × %). Цены не заполнены
  // (planSum <= 0) → plan_volume НЕ перезаписывается, % по физическим объёмам
  // Σ min(completed, plan)/Σ plan + предупреждение «нет цен клиента»; работ нет
  // → ручной режим. Ручной план сметчика (unit ≠ 'этап'/'руб.') сохраняется.
  // Исправлено: Web-импорт сметы создавал этапы с plan_volume = 0 (и Android —
  // с числом позиций), из-за чего пересчёт уходил в фолбэк `fact - removedQty`
  // и факт/% навсегда оставались 0; Android при сдаче смены писал факт
  // аддитивно (`fact + addedVolume`) вместо Варианта A и не обновлял локальный
  // SQLite при удалении смены; «Общий прогресс» Android считался средним долей
  // вместо взвешенного Σфакт/Σплан. Добавлены: кнопка «Пересчитать по смете»
  // (Web + Android, бэкфилл этапов объекта с отчётом «обновлено N, пропусков
  // M»), явные ошибки вместо тихого успеха (0 строк обновлено / этап не
  // найден / organization_id IS NULL), org-фильтр в update work_statement_items.
  // SQL: supabase/migrations/20261241_v196_6_84_gpr_stage_org_backfill.sql —
  // дозаполнение organization_id у этапов/строк рабочей сметы/смен (иначе
  // gpr_stages_org_update даёт 0 строк). Версии: config.js V196.6.84,
  // index.html ?v=196.6.84 + #footer-release V196.6.84, pubspec 196.6.84+2204,
  // app_version V196.6.84.
  release: "V197.0.2",
  // V197.0.0 (ТЗ «Единая версия стека, фикс импорта Рабочей сметы / ГПР, паритет
  // КС-2/КС-3 (Web ↔ Android) и доработка Excel-генератора КС-2/КС-3»):
  //   * импорт «Рабочей сметы»: дедупликация только внутри раздела и с учётом
  //     номера позиции сметы (одноимённые работы/материалы разных разделов
  //     больше не схлопываются), опция «Включить НР и СП в цену заказчика»
  //     (по умолчанию включена), `estimate_position_no`/`nr_amount`/`sp_amount`
  //     в work_statement_items, защита факта прораба при переимпорте;
  //   * ГПР: деньги с разделителем тысяч и запятой, подпись базы расчёта
  //     «· база: работы рабочей сметы, без НДС», автопересчёт этапов сразу
  //     после импорта сметы;
  //   * КС-2/КС-3: две кнопки («из сданных смен» и «вручную»), предпросмотр
  //     со связанными материалами, фильтр по разделу, поиск, «Выбрать все
  //     видимые», живая сводка; Android печатает дату смены ДД.ММ.ГГГГ;
  //   * Excel-генератор КС-2/КС-3 (python_engine V197.0.0): реквизиты
  //     Подрядчика из organizations (legal_address/director_name), раздельные
  //     «Должность»/«Расшифровка подписи», точность объёмов 6 знаков,
  //     «Итого: Раздел 1 …» без дубля, живые формулы + fullCalcOnLoad.
  //   * SQL: supabase/migrations/20261242_v197_0_0_work_statement_pos_and_nr_sp.sql.
  // Версии синхронны: config.js V197.0.0, index.html ?v=197.0.0 + footer,
  // pubspec 197.0.0+2205, app_version V197.0.0, python_engine V197.0.0.
  // V196.6.78 (ТЗ V196.6.78, только Android + маркер версии Web): фикс
  // pullFromTeam в lib/services/project_signers_service.dart (в public.project_users
  // нет user_id — связь через auth_id uuid; участники объекта + команда без
  // объекта project_id=null, дедуп по auth_id/email/name; profiles +
  // organizations одним запросом; должность custom_title → position → title без
  // «Сотрудник»/«прораб»; ошибки Supabase пробрасываются). Новый виджет
  // lib/widgets/project_signers_sheet.dart (CRUD справочника подписантов ИД/АОСР:
  // 5 ролей, карточки, «По умолчанию», форма с «Подтянуть из команды объекта»).
  // lib/main.dart: кнопка «Подписанты ИД / АОСР» в Паспорте объекта (isEditing).
  // lib/aosr_screen.dart: кнопка «Подписанты» в AppBar реестра; в форме АОСР —
  // загрузка справочника для нового и редактируемого акта (is_default приоритетнее
  // _buildCommissionFromUsers()), кнопка «Из справочника» у 5 ролей, signers_json
  // при сохранении (line/sig из текущих полей, структура из выбранного подписанта
  // или исходного signers_json), обратная совместимость через signersToFlat.
  // Web (app.js/aosr_signers.js/python_engine/migrations) НЕ трогали — V196.6.79.
  // Версии синхронно §5.9.6: config.js V196.6.78, index.html ?v=196.6.78 + footer,
  // pubspec 196.6.78+2198, app_version V196.6.78. Строго локально, без git push.
  // V196.6.77 (ТЗ V196.6.77 «Срез 3А финал до APK»): Блок 1 крит. фиксы aosr_signers.js (shortSignature 1-в-1 python/Android, parseSignersJson строка, pullFromTeam 2 запроса+organizations, signersToFlat точные sig_* + *_sig фолбэк, setContext); app.js диспетчеризация aosr-master-opened + __aosrMasterAct + setContext (панель подписантов реально монтируется в мастере АОСР); lib/services/project_signers_service.dart (pullFromTeam 2 запроса+organizations, signersToFlat sig_* + shortSignature). Версии: config.js V196.6.77, pubspec 196.6.77+2197, app_version V196.6.77. 0 BOM/0 mojibake; node --check aosr_signers.js/app.js/config.js exit 0; flutter analyze project_signers_service+app_version=0; строго локально. (left(...,4)='act_' + org_id-only + photo_report), отдельный модуль web_portal/aosr_signers.js (CRUD project_signers, маппинг signers_json в плоские поля /api/aosr/generate, 3 блока загрузки вложений в aosr_attachments вместо сырого JSON), Справочник подписантов ИД/АОСР в карточке объекта + быстрая ссылка из мастера АОСР; index.html ?v=196.6.76 x6 + aosr_signers.js?v=196.6.76 перед app.js + footer V196.6.76. Android: lib/services/project_signers_service.dart + экран подписантов в карточке объекта + сквозная синхронизация aosr_acts (project_id+organization_id). Чистка UI от «прораб» → «Малый бизнес» (small_business). Версии: config.js V196.6.76, pubspec 196.6.76+2196, app_version V196.6.76. 0 BOM/0 mojibake; node --check aosr_signers.js/app.js/config.js exit 0; flutter analyze — 0 ошибок; NEED_SQL (миграция на VPS).
  // V196.6.75: Web AOSR master 344/pr (deterministic fill from object+KS-6a, upload ready PDF/DOCX to aosr_attachments, registry search/action/print, @media print). ?v=196.6.75.
  // V196.6.75.1 (hotfix portal+index): index.html restored to clean UTF-8 (0 BOM, 0 mojibake), all ?v=196.6.75.1 + #footer-release=V196.6.75.1; 7 AOSR fixes in app.js — dedup aosrOpenMaster, dropped non-existent 'source' column, project_id 0->null (FK), honest if(res.error)throw in save/upload/delete/list (no silent green toasts), getPublicUrl signed-URL v2 for aosr_attachments + signed fallback, edit no longer overwrites photo_path/signed_scan_url + sp_regulations from #aosr-sp (not signers) + shift_items cols qty/shift_date, registry/print dates DD.MM.YYYY nowrap + #aosr-tbody/#aosr-count live search (no root.innerHTML), /cabinet/aosr in routeFlags + tile gated by can_manage_aosr||can_sign_aosr + 'aosr' badge icon + css.
  // V196.6.75.2 (micro-patch AOSR 3 tails + Section 5 OJR sync): cabinetOpsTilesHtml AOSR tile moved to its own showAosr gate can("can_manage_aosr")||can("can_sign_aosr") with arg fallback, canAosr passed from renderCabinetShell; #aosr-search live search s+26 -> s+aosrTbodyTag.length (focus kept, aosrWireActions(tbody)); aosrNextNumber selects act_number,project_id + server .eq(project_id) + if(r.error)throw; aosrPrintHtml dates via aosrFmtDate||"-" (DD.MM.YYYY); renderOjrTab/ojrPrintSheet/buildOjrPdfPayload read real aosr_acts cols (act_number/act_date/work_name/project_doc), ar.error logged console.warn + honest row, ojrDateDDMMYYYY + white-space:nowrap, columns renamed. ?v=196.6.75.2. "Ne oplacheno" rule + KPI, KS-6a period switcher, project_id in PD/RD, AOSR cleanup, tonnage 3-4 decimals.
  // V196.6.75.3 (hotfix web): SyntaxError app.js:5204 'Unexpected identifier aosr' - restored missing comma in OPS_BADGE_ICONS before aosr:; fixed aosr/ojr big-string HTML attr quote collisions (id=aosr-count / aosr-tbody quotes now match enclosing JS string delimiter); verified canAosr declared in renderCabinetShell before cabinetOpsTilesHtml(..., canAosr); app.js fully parses (deno check + new Function). ?v=196.6.75.3.
  // V196.6.75.4 (hotfix web, node --check clean): SyntaxError app.js:7558 'aosr' fixed - <tbody id="aosr-tbody"> double quotes inside aosrRegistryHtml double-quoted JS string changed to id='aosr-tbody'; aosrRenderScreen now uses aosrTbodyTag variable (double-quoted JS string) in full.indexOf(aosrTbodyTag). Version bump config.js release V196.6.75.4 + changelog, index.html ?v=196.6.75.4 x6 + footer V196.6.75.4. 0 BOM/0 mojibake; check_app_js_refs exit 0; node --check app.js+config.js exit 0.

  // V196.6.70 (ТЗ V196.9.6 Блок 4): честный статус «В очереди» (queued) в «Чертежи» — runDrawingAi
  // пишет ai_status:"queued"+locked_by/locked_at:null, drawingAiPillHtml «В очереди» (pill-warn),
  // поллинг крутится пока есть queued/indexing; кнопка «ИИ-анализ» блокируется на queued/indexing.
  // V196.6.69 (ТЗ «Финансы» Блок 1, портал): неоплаченные finance_transactions (payment_status!=="paid")
  // НЕ идут в Приход/Расход/Остаток «Операций», Cash Flow/НДС «Экономики объекта» и факт «Портфеля» —
  // только справочно «Неоплаченные счета»/«Счета к оплате (не списаны)» и в отчётах (PDF/Excel) строкой
  // «Неоплаченные счета (в остаток не входят)». Статус счёта переключает таблицу+KPI «Операций» и «Экономику»
  // (сброс data-econ-ready + renderTaxPaneIfVisible). Сохранение подвкладки «Подотчёта» (financeUiState.tab)
  // при выдаче/списании/возврате/приёмке/удалении (через renderRoute → finance) без сброса на «Операции».
  // ?v=196.6.69 в index.html.
  // V196.6.63 (Этап 2 «Финансы», портал): карточка прикреплённого счёта/УПД в форме «Новая операция»
  // (миниатюра-превью 44×44 / бейдж PDF / XLS, имя+размер, «👁 Просмотр» — модалка предпросмотра до
  // проведения, «✨ Разобрать счёт», «✕» со сбросом input.value и URL.revokeObjectURL); единый
  // formatQuotaError/quotaToast — человекочитаемое исчерпание любой квоты тарифа без сырого кода и
  // «проверьте организацию и сессию»; разбор счёта — без ai_invalid_json: и слова «модель».
  // V196.6.62 (Этап 2 «Финансы», портал): «✨ Разобрать счёт» — ИИ-разбор файла счёта/УПД
  // «📎 Загрузить счёт» и «Найти по ИНН» (и живой поиск/«+ Добавить материал»/смена
  // объекта). V196.6.59 вешал биндинги одноразово на верхнем уровне IIFE ДО вставки
  // формы «Новая операция» в DOM (guard `if ($("#..."))` коротил на null) и после
  // перерисовки innerHTML они не восстанавливались → клик не срабатывал. Перенесены
  // на делегирование document (переживает перерисовку). «Найти по ИНН»: guard-сброс
  // «Поиск…»/disabled+finally, поиск сначала в org_contractors, lookup_inn той же
  // сигнатурой что в регистрации (res.lookup||res.data||res), НЕ затираем название в
  // форме при ошибке INSERT org_contractors + явный toast с текстом ошибки. Файл
  // счёта: имя+размер у «Счёт №», сброс input.value="" для повторного выбора того же
  // файла, загрузка в receipts и receipt_storage_path для всех типов (вкл. выдачу в
  // подотчёт). Версии V196.6.61+2185.
  // V196.6.60 (hotfix): падение портала при загрузке `Uncaught ReferenceError: setFinMode is not
  // defined` (app.js ~18591) — удалена мёртвая обёртка window.__finSetModeWrap, читавшая вложенный
  // setFinMode из внешней области видимости; 0-состояние «очистка позиций закупки при уходе с
  // “По рабочей смете”» перенесено внутрь setFinMode (dedup 4× .fin-mode-pane). tool/check_app_js_refs.py:
  // проверка window-экспортов + scope-leak function-declarations + deno smoke. Версии V196.6.60+2184.
  // V196.6.41 (Cleanup): из маршрутов ИИ Суперадминки выпилен неиспользуемый прямой
  // провайдер gigachat_direct (остаются routerai и deepseek_direct); старые записи
  // gigachat_direct в app_settings/env/БД перенаправляются на deepseek_direct/
  // deepseek-flash без падения. Воркеры engine/project_worker движка не поднимаются
  // (python_engine, V196.9.2). Cache-busting ?v=196.6.41 в index.html.

  // V196.6.12 (ТЗ Блок 2 п.1): ЕДИНЫЙ тумблер новогоднего оформления.
  // true  — гирлянда под шапкой, падающий снег, снежинка у бренда, бейдж
  //         «❄ С наступающим 2027 годом» на Главной и морозная кромка плиток;
  // false — весь декор исчезает полностью (в DOM не монтируется ничего,
  //         класс body.np-festive не ставится). HTML/CSS/JS править не нужно.
  // V196.6.34: это МАСТЕР-флаг сезона (есть ли сезонный декор в принципе).
  // Пользователь включает/выключает его в один клик снежинкой в шапке:
  // html[data-seasonal-decor="on|off"] + localStorage np_seasonal_decor,
  // см. mountSeasonalToggle()/setSeasonalDecor() в app.js.
  festiveTheme: true,

  // V196.1.1 (ТЗ Блок 4): фактическая версия и дата загруженного
  // releases/neyroplan-latest.apk. V196.1.4 — свежий релизный APK (196.1.4+2144)
  // опубликован вместе с этим порталом; меняется только при выпуске нового APK.
  // V196.1.5–V196.6.6 — релизы портала; beta APK собирается отдельно.
  apkVersion: "V197.0.0",
  apkDate: "26.12.2026",

  // V193.3: необязательный счётчик Яндекс.Метрики (пусто = скрипт не грузится).
  YANDEX_METRIKA_ID: "",
  siteName: "НейроПлан",
  domains: ["neyroplan.ru", "www.neyroplan.ru", "нейроплан.рф"],
  // Бэкенд-воркеры развёрнуты на VPS Hostkey: api.neyroplan.ru — сметный воркер,
  // project.neyroplan.ru — воркер ПД/РД (старые адреса Render выведены).
  // Мониторинг бэкенда для защищённого раздела /admin.
  engineHealthUrl: "https://api.neyroplan.ru/health",
  engineProvidersUrl: "https://api.neyroplan.ru/billing/providers",
  // V194.5.6-C (ТЗ §4): форма «Связаться с разработчиком» — SMTP воркера.
  supportUrl: "https://api.neyroplan.ru/api/support/contact",
  supportEmail: "neyroplan@mail.ru",
  supportTelegram: "https://t.me/neyroplan",
  // V192.0 (ТЗ §4): URL проектного воркера — используется для мгновенного
  // пробуждения контейнера (fire-and-forget ping) в момент постановки задачи.
  projectWorkerUrl: "https://project.neyroplan.ru",
  projectWorkerHealthUrl: "https://project.neyroplan.ru/health",
};
