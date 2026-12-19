// Pomi moderasyon paneli — bağımlılık yalnız supabase-js (index.html, SRI'lı).
//
// Güvenlik modeli: bu dosya da publishable anahtar da herkese açık; YETKİ
// TAMAMEN SUNUCUDA. Her admin RPC'si `assert_app_admin()` ile başlar
// (app_admins tablosunda olmak + 2FA ile doğrulanmış aal2 oturum). Buradaki
// kontroller yalnız doğru ekranı göstermek için; atlatılsa bile veri gelmez.
//
// Kullanıcı içeriği DOM'a yalnız textContent ile girer (innerHTML yok).
'use strict';

(() => {
  // Başka bir sitenin çerçevesinde açılmasın (tıklama tuzağı). GitHub Pages
  // başlık gönderemediği, meta CSP de frame-ancestors'ı desteklemediği için.
  if (window.top !== window.self) {
    document.documentElement.replaceChildren();
    return;
  }

  const SUPABASE_URL = 'https://ndkewpwpojjhqbeqtzth.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_zpkHOczlxtbGDsfnxtlncg_qr7Cic8F';
  const STORAGE_KEY = 'pomi-admin-auth';
  const NOTICE_KEY = 'pomi-admin-notice';
  const IDLE_LIMIT_MS = 30 * 60 * 1000;
  const IDLE_NOTICE = '30 dakika işlem yapılmadığı için oturum kapatıldı.';
  // Mağaza beklentisi: şikayete 24 saat içinde işlem.
  const SLA_HOURS = 24;
  const SLA_WARN_HOURS = 12;
  const SLA_DANGER_HOURS = 20;
  const BASE_TITLE = 'Pomi Moderasyon';

  const app = document.getElementById('app');
  const sessionBox = document.getElementById('session');
  const toastBox = document.getElementById('toast');
  const dialog = document.getElementById('dialog');

  const REASONS = {
    spam: 'Spam / reklam',
    abuse: 'Taciz / zorbalık',
    inappropriate: 'Uygunsuz içerik',
    other: 'Diğer',
  };
  const REMOVED = {
    author: 'gönderen sildi',
    owner: 'oda kurucusu kaldırdı',
    reports: '3 şikayetle otomatik gizlendi',
    admin: 'admin kaldırdı',
  };
  const RESOLUTIONS = {
    dismissed: 'İhlal yok',
    removed: 'Mesaj kaldırıldı',
    banned: 'Gönderen yasaklandı',
  };
  // Kişi şikayetleri (`user_reports`, migration 20261126130000).
  const USER_REPORT_REASONS = {
    inappropriate_name: 'Uygunsuz kullanıcı adı',
    harassment: 'Taciz / istenmeyen temas',
    spam: 'Spam / reklam',
    other: 'Diğer',
  };
  const USER_REPORT_SOURCES = {
    friend_request: 'Arkadaşlık isteği',
    friend: 'Arkadaş listesi',
    leaderboard: 'Sıralama',
    room: 'Oda',
    region: 'Bölge Savaşları',
    season: 'Sezon',
  };
  const SALON_RESOLUTIONS = { dismissed: 'İhlal yok', removed: 'Not kaldırıldı' };
  const USER_RESOLUTIONS = {
    dismissed: 'İhlal yok',
    name_reset: 'Ad sıfırlandı',
    actioned: 'İşlem yapıldı',
  };
  const ACTIONS = {
    share_approve: 'Paylaşım ödülü onaylandı',
    share_reject: 'Paylaşım ödülü reddedildi',
    share_revoke: 'Hediye PRO geri alındı',
    share_campaign_start: 'Paylaşım kampanyası başlatıldı',
    share_campaign_end: 'Paylaşım kampanyası bitirildi',
    user_reports_dismiss: 'Kişi şikayeti kapatıldı: ihlal yok',
    user_reports_reset_name: 'Kişi şikayeti: ad sıfırlandı',
    user_reports_actioned: 'Kişi şikayeti kapatıldı: işlem yapıldı',
    salon_note_dismiss: 'Salon notu şikayeti kapatıldı: ihlal yok',
    salon_note_remove: 'Salon notu kaldırıldı',
    reports_dismiss: 'Şikayet kapatıldı: ihlal yok',
    reports_remove: 'Mesaj kaldırıldı',
    ban: 'Yasaklandı',
    unban: 'Yasak kaldırıldı',
    announcement_create: 'Duyuru yayınlandı',
    announcement_update: 'Duyuru düzenlendi',
    announcement_delete: 'Duyuru silindi',
    focus_revoke: 'Odak seansları geçersiz sayıldı',
    garden_mark_remove: 'Bahçe işareti kaldırıldı',
    season_reward_revoke: 'Sezon ödülü geri alındı',
    season_compensation: 'Sezon telafisi verildi',
  };
  // Sunucu ikizi `announcements_kind_check`; renkler uygulamadaki etiketlerle aynı.
  const ANNOUNCEMENT_KINDS = [
    ['feature', 'Yeni özellik', 'chip-warn'],
    ['update', 'Güncelleme', 'chip-done'],
    ['event', 'Etkinlik', ''],
    ['important', 'Önemli', 'chip-danger'],
    ['fix', 'Hata Düzeltmesi', 'chip-soft'],
  ];
  // Duyuru kanalı. Değer sunucudaki `platforms` dizisine çevrilir; sunucu ikizi
  // `announcements_platforms_check`. Mobil tarafta ayrı bir ayar yok: RLS, istekteki
  // `X-Client-Info` başlığından platformu okuyup süzer.
  const ANNOUNCEMENT_CHANNELS = [
    ['all', 'iOS + Android', ['ios', 'android']],
    ['ios', 'Yalnız iOS', ['ios']],
    ['android', 'Yalnız Android', ['android']],
  ];
  // "…'a/'e da gönder" düğmesi için yönelme hâli.
  const PLATFORM_DATIVE = { ios: "iOS'a", android: "Android'e" };
  // Türkçe (yazar dili) sınırı; sunucu ikizi `announcements_title_tr_check` / `body_tr_check`.
  const ANNOUNCEMENT_TITLE_MAX = 80;
  const ANNOUNCEMENT_BODY_MAX = 600;
  // Çeviriler Türkçeden uzun çıkabilir; sunucu ikizi `admin_save_announcement`.
  const TRANSLATED_TITLE_MAX = 120;
  const TRANSLATED_BODY_MAX = 1000;
  // Duyuru görseli. Sunucu ikizi: `announcement-images` bucket'ı (512 KB, webp/jpeg) ve
  // `announcements_image_check` (kenar ≤ 4096 px). Kaynak dosya ne olursa olsun yüklenen
  // dosya en uzun kenarı 1200 px, ≤ 500 KB'dir.
  const ANNOUNCEMENT_IMAGE_BUCKET = 'announcement-images';
  const ANNOUNCEMENT_IMAGE_MAX_EDGE = 1200;
  const ANNOUNCEMENT_IMAGE_MAX_BYTES = 500 * 1024;
  const ANNOUNCEMENT_IMAGE_SOURCE_MAX_BYTES = 20 * 1024 * 1024;
  const ANNOUNCEMENT_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  // DeepL ile otomatik çevrilen diller = uygulamanın dilleri (TR kaynak). Sunucu ikizi:
  // `supabase/functions/translate-announcement/deepl.ts` → TARGETS. Anahtarlar
  // `translations` anahtarlarıdır (uygulama `languageCode`'unu okur).
  const AUTO_TRANSLATE_LANGUAGES = ['en', 'pt', 'de', 'it', 'es', 'fr', 'id', 'ar', 'sq'];
  // Edge Function hata anahtarı → kullanıcı metni. Hepsinde çıkış yolu: çeviriyi kapatıp yayınla.
  const TRANSLATE_ERRORS = {
    admin_required: 'Çeviri için admin ve 2FA\'lı oturum gerekli. Sayfayı yenileyip tekrar gir.',
    translator_unavailable: 'Çeviri servisi kurulu değil (DEEPL_API_KEY tanımlı değil). '
      + 'Çeviriyi kapatıp yayınlayabilirsin.',
    quota_exceeded: 'DeepL aylık karakter hakkı doldu. Çeviriyi kapatıp yayınlayabilirsin.',
    translation_failed: 'Çeviri şu an yapılamadı. Biraz sonra tekrar dene ya da çeviriyi kapatıp yayınla.',
    invalid_input: 'Çevrilecek Türkçe başlık ve metin geçersiz.',
  };
  const TRANSLATE_FAILURES = {
    quota_exceeded: 'kota doldu',
    rate_limited: 'istek sınırı',
    too_long: 'çeviri çok uzun',
    timeout: 'zaman aşımı',
    provider_error: 'servis hatası',
  };
  // Duyuru dilleri. `tr` her zaman zorunludur; diğerleri düzenleme diyaloğunda seçerek eklenir.
  const ANNOUNCEMENT_LANGUAGES = [
    ['tr', 'Türkçe'], ['en', 'İngilizce'], ['de', 'Almanca'], ['fr', 'Fransızca'],
    ['es', 'İspanyolca'], ['it', 'İtalyanca'], ['pt', 'Portekizce'], ['ru', 'Rusça'],
    ['ar', 'Arapça'], ['fa', 'Farsça'], ['ur', 'Urduca'], ['hi', 'Hintçe'],
    ['zh', 'Çince'], ['ja', 'Japonca'], ['ko', 'Korece'], ['nl', 'Felemenkçe'],
    ['pl', 'Lehçe'], ['sv', 'İsveççe'], ['el', 'Yunanca'], ['az', 'Azerbaycan Türkçesi'],
    ['uk', 'Ukraynaca'], ['ro', 'Rumence'], ['cs', 'Çekçe'], ['hu', 'Macarca'],
    ['th', 'Tayca'], ['vi', 'Vietnamca'], ['id', 'Endonezce'], ['ms', 'Malayca'],
    ['he', 'İbranice'], ['bg', 'Bulgarca'], ['sq', 'Arnavutça'],
  ];
  const BAN_DURATIONS = [
    ['24', '24 saat'],
    ['168', '7 gün'],
    ['720', '30 gün'],
    ['permanent', 'Kalıcı'],
  ];
  const BAN_SCOPES = [
    { id: 'room_create', label: 'Oda Kurma Engeli', desc: 'Yeni oda açamaz (saldırı ve troll odaları önler)', icon: '🚫' },
    { id: 'chat', label: 'Sohbet & Tepki Engeli', desc: 'Odalarda mesaj yazamaz ve tepki veremez', icon: '💬' },
    { id: 'room_join', label: 'Odaya Katılma Engeli', desc: 'Odalara üye olamaz ve giremez', icon: '🚪' },
    { id: 'name_change', label: 'İsim Değiştirme Engeli', desc: 'Profilindeki adını değiştiremez', icon: '✏️' },
  ];
  const BAN_REASON_PRESETS = [
    'Uygunsuz oda adı veya oda açarak rahatsızlık verme.',
    'Uygunsuz, taciz veya nefret içeren kullanıcı adı.',
    'Oda sohbetinde küfür, taciz veya troll davranış.',
    'Spam, reklam veya koordineli saldırı.',
    'Topluluk kurallarının ağır ihlali.',
  ];

  // Sunucu hata anahtarı / Supabase Auth mesajı → kullanıcı metni.
  const ERRORS = [
    ['share_invalid_days', 'Geçersiz gün sayısı.'],
    ['share_not_pending', 'Bu başvuru zaten sonuçlandırılmış. Listeyi yenile.'],
    ['share_not_approved', 'Bu başvuru onaylı değil.'],
    ['invalid login credentials', 'E-posta ya da şifre hatalı.'],
    ['email not confirmed', 'E-posta adresi doğrulanmamış.'],
    ['invalid totp code', 'Kod hatalı ya da süresi geçti. Uygulamadaki güncel kodu gir.'],
    ['rate limit', 'Çok fazla deneme. Biraz bekleyip tekrar dene.'],
    ['too many', 'Çok fazla deneme. Biraz bekleyip tekrar dene.'],
    ['admin_required', 'Bu hesabın admin yetkisi yok.'],
    ['mfa_required', 'İki adımlı doğrulama gerekli.'],
    ['cannot_ban_admin', 'Bir admin yasaklanamaz.'],
    ['invalid_duration', 'Süre 1 saat ile 366 gün arasında olmalı.'],
    ['reason_required', 'Gerekçe zorunlu.'],
    ['user_not_found', 'Kullanıcı bulunamadı (hesap silinmiş olabilir).'],
    ['query_too_short', 'En az 2 karakter yaz.'],
    ['no_reports', 'İşlem yapılacak şikayet yok.'],
    ['mixed_targets', 'Seçilen şikayetler farklı kişilere ait; listeyi yenileyip tekrar dene.'],
    ['invalid_kind', 'Duyuru türü seç.'],
    ['tr_required', 'Türkçe başlık ve metin zorunlu.'],
    ['translation_incomplete', 'Eklediğin her dil için başlık ve metnin ikisini de doldur, ya da o dili kaldır.'],
    ['translation_too_long', 'Türkçe başlık en fazla 80, metin en fazla 600 karakter olabilir; '
      + 'çeviriler en fazla 120 ve 1000.'],
    ['invalid_image', 'Görsel geçersiz. JPEG, PNG ya da WebP seç.'],
    ['bucket not found', 'Görsel deposu kurulu değil. Önce migration\'ı push et (docs/ANNOUNCEMENTS.md).'],
    ['row-level security', 'Yetki yok: admin ve 2FA\'lı oturum gerekli.'],
    ['mime type', 'Görsel türü desteklenmiyor (JPEG, PNG ya da WebP).'],
    ['maximum allowed size', 'Görsel çok büyük.'],
    ['invalid_platforms', 'Kanal seç: iOS, Android ya da ikisi.'],
    ['announcement_not_found', 'Duyuru bulunamadı (silinmiş olabilir).'],
    ['room_create_banned', 'Bu kullanıcının oda kurma yetkisi askıya alınmış.'],
    ['name_change_banned', 'Bu kullanıcının isim değiştirme yetkisi askıya alınmış.'],
    ['room_join_banned', 'Bu kullanıcının odalara katılma yetkisi askıya alınmış.'],
    ['no_sessions', 'Geçersiz sayılacak seans seçilmedi (ya da seçilenler zaten silinmiş).'],
    ['failed to fetch', 'Bağlantı kurulamadı. İnternetini kontrol et.'],
    ['networkerror', 'Bağlantı kurulamadı. İnternetini kontrol et.'],
  ];

  /** Kullanıcıya olduğu gibi gösterilecek doğrulama hatası. */
  class UserError extends Error {}

  if (!window.supabase || typeof window.supabase.createClient !== 'function') {
    app.replaceChildren(
      h('p', { class: 'form-error', text: 'Supabase kitaplığı yüklenemedi. Sayfayı yenile.' }),
    );
    return;
  }

  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: {
      // Sekme kapanınca oturum biter: paylaşılan bir bilgisayarda yenileme
      // jetonu localStorage'da kalmasın.
      storage: window.sessionStorage,
      storageKey: STORAGE_KEY,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });

  const state = {
    email: '',
    tab: 'reports',
    reportStatus: 'open',
    peopleStatus: 'open',
    salonStatus: 'open',
    revealed: new Set(),
    reportsLoadedAt: 0,
    userQuery: '',
    focusDays: 7,
    markDays: 30,
  };
  let shellMounted = false;
  // Sekme değişince eski isteğin sonucu yeni görünümü ezmesin.
  let viewToken = 0;

  // ─── DOM yardımcıları ─────────────────────────────────────────────────────

  /**
   * Eleman üretir. Metin yalnız `text` ya da çocuk dizesi olarak girer
   * (textContent / Text düğümü) — kullanıcı içeriği asla HTML yorumlanmaz.
   */
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(props ?? {})) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'class') el.className = value;
      else if (key === 'text') el.textContent = value;
      else if (key.startsWith('on') && typeof value === 'function') {
        el.addEventListener(key.slice(2), value);
      } else if (value === true) el.setAttribute(key, '');
      else el.setAttribute(key, String(value));
    }
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      el.append(child instanceof Node ? child : String(child));
    }
    return el;
  }

  function button(label, onClick, tone = 'ghost', extra = {}) {
    return h('button', { type: 'button', class: `btn btn-${tone}`, text: label, onclick: onClick, ...extra });
  }

  function setBusy(btn, busy, busyText = 'İşleniyor…') {
    if (busy) {
      btn.dataset.label = btn.textContent;
      btn.textContent = busyText;
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
    } else {
      btn.textContent = btn.dataset.label ?? btn.textContent;
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
    }
  }

  function showError(el, message) {
    el.textContent = message ?? '';
    el.hidden = !message;
  }

  function errorText(err) {
    if (err instanceof UserError) return err.message;
    const raw = String(err?.message ?? err ?? '');
    const lower = raw.toLowerCase();
    const hit = ERRORS.find(([key]) => lower.includes(key));
    return hit ? hit[1] : `Beklenmeyen hata: ${raw.slice(0, 160) || 'bilinmiyor'}`;
  }

  let toastTimer = 0;
  function toast(message, tone = 'ok') {
    toastBox.textContent = message;
    toastBox.dataset.tone = tone;
    toastBox.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastBox.hidden = true; }, tone === 'error' ? 7000 : 3500);
  }

  function emptyState(text) {
    return h('p', { class: 'empty', text });
  }

  function errorState(err, retry) {
    return h('div', { class: 'card error-card', role: 'alert' },
      h('p', { text: errorText(err) }),
      button('Tekrar dene', retry));
  }

  async function copyText(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${label} kopyalandı`);
    } catch {
      toast('Kopyalanamadı', 'error');
    }
  }

  // ─── Zaman ────────────────────────────────────────────────────────────────

  const fullDate = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeStyle: 'short' });
  const shortTime = new Intl.DateTimeFormat('tr-TR', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  });

  function toDate(iso) {
    const d = iso ? new Date(iso) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
  }

  function formatDate(iso) {
    const d = toDate(iso);
    return d ? fullDate.format(d) : '—';
  }

  function formatShort(iso) {
    const d = toDate(iso);
    return d ? shortTime.format(d) : '—';
  }

  function formatSpan(ms) {
    const minutes = Math.max(0, Math.round(ms / 60000));
    if (minutes < 60) return `${minutes} dk`;
    const hours = Math.floor(minutes / 60);
    if (hours < 48) return minutes % 60 ? `${hours} sa ${minutes % 60} dk` : `${hours} sa`;
    return `${Math.floor(hours / 24)} gün`;
  }

  function ago(iso) {
    const d = toDate(iso);
    if (!d) return '';
    const ms = Date.now() - d.getTime();
    return ms < 60000 ? 'az önce' : `${formatSpan(ms)} önce`;
  }

  function durationLabel(hours) {
    if (hours === null || hours === undefined) return 'Kalıcı';
    return hours % 24 === 0 ? `${hours / 24} gün` : `${hours} saat`;
  }

  // ─── Oturum ───────────────────────────────────────────────────────────────

  function setNotice(text) {
    try { sessionStorage.setItem(NOTICE_KEY, text); } catch { /* gizli mod */ }
  }

  function takeNotice() {
    try {
      const text = sessionStorage.getItem(NOTICE_KEY);
      sessionStorage.removeItem(NOTICE_KEY);
      return text;
    } catch {
      return null;
    }
  }

  let lastActivity = Date.now();
  let idleTimer = 0;
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
    window.addEventListener(type, () => { lastActivity = Date.now(); }, { passive: true });
  }

  function startIdleWatch() {
    stopIdleWatch();
    lastActivity = Date.now();
    idleTimer = setInterval(() => {
      if (Date.now() - lastActivity >= IDLE_LIMIT_MS) signOut(IDLE_NOTICE);
    }, 30000);
  }

  function stopIdleWatch() {
    clearInterval(idleTimer);
    idleTimer = 0;
  }

  async function signOut(notice) {
    stopIdleWatch();
    if (notice) setNotice(notice);
    const { error } = await sb.auth.signOut();
    if (error) {
      // Ağ yoksa istemci oturumu silmez; bu cihazda yine de bitir.
      try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* gizli mod */ }
      location.reload();
    }
    // Başarılıysa SIGNED_OUT olayı giriş ekranını çizer.
  }

  sb.auth.onAuthStateChange((event) => {
    // Geri çağırım içinde başka auth çağrısı beklemek kilitlenir; sıraya al.
    if (event === 'SIGNED_OUT') setTimeout(renderLogin, 0);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !shellMounted) return;
    if (Date.now() - lastActivity >= IDLE_LIMIT_MS) {
      signOut(IDLE_NOTICE);
      return;
    }
    if (state.tab === 'reports' && !dialog.open && Date.now() - state.reportsLoadedAt > 60000) {
      loadReports();
    }
  });

  /** RPC çağrısı; yetki kaybında (admin çıkarıldı, 2FA düştü) girişe döner. */
  async function rpc(fn, args) {
    const { data, error } = await sb.rpc(fn, args);
    if (error) {
      const message = String(error.message ?? '');
      if (message.includes('admin_required') || message.includes('mfa_required')) {
        setTimeout(boot, 0);
      }
      throw error;
    }
    return data ?? [];
  }

  // ─── Akış: oturum → admin mi → 2FA → panel ────────────────────────────────

  let booting = null;
  function boot() {
    booting ??= runBoot()
      .catch((err) => renderFatal(err))
      .finally(() => { booting = null; });
    return booting;
  }

  async function runBoot() {
    renderLoading();
    const { data: sessionData } = await sb.auth.getSession();
    const session = sessionData?.session;
    if (!session) {
      renderLogin();
      return;
    }
    state.email = session.user?.email ?? '';

    const { data: rows, error } = await sb.rpc('admin_whoami');
    if (error) throw error;
    const who = Array.isArray(rows) ? rows[0] : rows;
    if (!who?.is_admin) {
      await signOut('Bu hesabın admin yetkisi yok. Yetki yalnız Supabase SQL editöründen verilir.');
      return;
    }

    const { data: aal, error: aalError } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aalError) throw aalError;
    if (aal?.currentLevel !== 'aal2') {
      await renderMfa();
      return;
    }
    renderShell();
  }

  function setPage(...nodes) {
    shellMounted = false;
    viewToken++;
    app.replaceChildren(...nodes);
  }

  function renderSessionBar(signedIn) {
    if (!signedIn) {
      sessionBox.replaceChildren();
      return;
    }
    sessionBox.replaceChildren(
      h('span', { class: 'session-email', text: state.email }),
      button('Çıkış', () => signOut(), 'ghost', { class: 'btn btn-ghost btn-small' }),
    );
  }

  function renderLoading(text = 'Yükleniyor…') {
    setPage(h('p', { class: 'muted center', text }));
  }

  function renderFatal(err) {
    renderSessionBar(Boolean(state.email));
    setPage(h('section', { class: 'narrow' }, errorState(err, boot)));
  }

  function renderLogin() {
    stopIdleWatch();
    if (dialog.open) dialog.close();
    state.email = '';
    renderSessionBar(false);
    document.title = BASE_TITLE;
    const notice = takeNotice();

    const email = h('input', {
      id: 'email', type: 'email', autocomplete: 'username', inputmode: 'email', required: true,
    });
    const password = h('input', {
      id: 'password', type: 'password', autocomplete: 'current-password', required: true,
    });
    const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
    const submit = h('button', { type: 'submit', class: 'btn btn-primary btn-block', text: 'Giriş yap' });

    const form = h('form', { class: 'card stack' },
      h('div', { class: 'field' }, h('label', { for: 'email', text: 'E-posta' }), email),
      h('div', { class: 'field' }, h('label', { for: 'password', text: 'Şifre' }), password),
      error,
      submit);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      showError(error, null);
      setBusy(submit, true, 'Giriş yapılıyor…');
      const { error: authError } = await sb.auth.signInWithPassword({
        email: email.value.trim(),
        password: password.value,
      });
      password.value = '';
      if (authError) {
        setBusy(submit, false);
        showError(error, errorText(authError));
        password.focus();
        return;
      }
      boot();
    });

    setPage(h('section', { class: 'narrow' },
      h('h1', { text: 'Moderasyon paneli' }),
      notice ? h('p', { class: 'notice', role: 'status', text: notice }) : null,
      form,
      h('p', {
        class: 'muted small',
        text: 'Yalnız yetkili hesaplar. Girişten sonra iki adımlı doğrulama zorunludur; '
          + 'oturum sekme kapanınca ya da 30 dakika işlem yapılmayınca biter.',
      })));
    email.focus();
  }

  async function renderMfa() {
    renderSessionBar(true);
    renderLoading('İki adımlı doğrulama hazırlanıyor…');
    const { data, error } = await sb.auth.mfa.listFactors();
    if (error) throw error;
    const totp = (data?.all ?? []).filter((f) => f.factor_type === 'totp');
    const verified = totp.find((f) => f.status === 'verified');
    if (verified) {
      renderChallenge(verified);
      return;
    }

    // Yarım kalmış kurulumlar (QR gösterildi ama kod girilmedi) temizlenir;
    // yoksa yeni kayıt reddedilebilir ve eski gizli anahtar ortada kalır.
    for (const factor of totp) {
      await sb.auth.mfa.unenroll({ factorId: factor.id });
    }
    const { data: enrolled, error: enrollError } = await sb.auth.mfa.enroll({
      factorType: 'totp',
      friendlyName: `pomi-admin-${Date.now().toString(36)}`,
      issuer: 'Pomi Admin',
    });
    if (enrollError) throw enrollError;
    renderEnroll(enrolled);
  }

  function codeForm(submitText, onCode) {
    const input = h('input', {
      id: 'otp', class: 'otp', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code',
      maxlength: '6', required: true, 'aria-describedby': 'otp-help',
    });
    const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
    const submit = h('button', { type: 'submit', class: 'btn btn-primary btn-block', text: submitText });
    const form = h('form', { class: 'stack' },
      h('div', { class: 'field' },
        h('label', { for: 'otp', text: 'Doğrulama kodu' }),
        input,
        h('p', { id: 'otp-help', class: 'help', text: 'Doğrulayıcı uygulamasındaki 6 haneli kod.' })),
      error,
      submit);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const code = input.value.replace(/\D/g, '');
      if (code.length !== 6) {
        showError(error, '6 haneli kodu gir.');
        input.focus();
        return;
      }
      showError(error, null);
      setBusy(submit, true, 'Doğrulanıyor…');
      try {
        await onCode(code);
      } catch (err) {
        setBusy(submit, false);
        showError(error, errorText(err));
        input.select();
      }
    });
    return { form, input };
  }

  async function verifyAndEnter(factorId, code) {
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId, code });
    if (error) throw error;
    await boot();
  }

  function renderChallenge(factor) {
    const { form, input } = codeForm('Doğrula', (code) => verifyAndEnter(factor.id, code));
    setPage(h('section', { class: 'narrow' },
      h('h1', { text: 'İki adımlı doğrulama' }),
      h('div', { class: 'card stack' }, form),
      h('p', {
        class: 'muted small',
        text: 'Telefonuna erişimin yoksa: Supabase panosu → Authentication → Users → hesabın → '
          + 'MFA faktörünü sil. Sonraki girişte yeni kurulum açılır.',
      })));
    input.focus();
  }

  function renderEnroll(enrolled) {
    const raw = enrolled?.totp?.qr_code ?? '';
    // supabase-js çıplak SVG'nin başına kodlamadan `data:...;utf-8,` ekliyor;
    // SVG'deki `#` ya da `"` adresi bozabilir → yeniden kodla.
    const svg = raw.replace(/^data:image\/svg\+xml;(charset=)?utf-8,/, '');
    const qrSrc = svg.startsWith('<')
      ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
      : raw;
    const secret = enrolled?.totp?.secret ?? '';
    const { form, input } = codeForm('Kurulumu tamamla', (code) => verifyAndEnter(enrolled.id, code));

    setPage(h('section', { class: 'narrow' },
      h('h1', { text: 'İki adımlı doğrulamayı kur' }),
      h('p', {
        class: 'muted',
        text: 'Admin işlemleri yalnız 2FA ile doğrulanmış oturuma açık. Bir kez kurman yeterli.',
      }),
      h('div', { class: 'card stack' },
        h('ol', { class: 'steps' },
          h('li', { text: 'Google Authenticator, 1Password, Authy gibi bir doğrulayıcı uygulamasıyla QR kodu tara.' }),
          h('li', { text: 'Tarayamıyorsan anahtarı elle gir.' }),
          h('li', { text: 'Uygulamanın gösterdiği 6 haneli kodu aşağıya yaz.' })),
        h('img', {
          class: 'qr', src: qrSrc, width: '200', height: '200',
          alt: 'Doğrulayıcı uygulaması için QR kodu',
        }),
        h('div', { class: 'secret' },
          h('code', { text: secret.replace(/(.{4})/g, '$1 ').trim() }),
          button('Anahtarı kopyala', () => copyText(secret, 'Anahtar'), 'ghost', { class: 'btn btn-ghost btn-small' })),
        form),
      h('p', {
        class: 'muted small',
        text: 'Anahtarı kimseyle paylaşma; ekran görüntüsünü saklama.',
      })));
    input.focus();
  }

  // ─── Panel iskeleti ───────────────────────────────────────────────────────

  const TABS = [
    ['reports', 'Şikayetler'],
    ['people', 'Kişi şikayetleri'],
    ['salon', 'Salon notları'],
    ['announcements', 'Duyurular'],
    ['share', 'Paylaşım ödülü'],
    ['rooms', 'Odalar'],
    ['bans', 'Yasaklılar'],
    ['focus', 'Odak denetimi'],
    ['marks', 'Bahçe işaretleri'],
    ['updates', 'Güncelleme kapısı'],
    ['users', 'Kullanıcılar'],
    ['countries', 'Ülkeler'],
    ['log', 'İşlem kaydı'],
  ];
  const VIEWS = {
    reports: () => loadReports(),
    people: () => loadPeople(),
    salon: () => loadSalon(),
    announcements: () => loadAnnouncements(),
    share: () => loadShare(),
    rooms: () => loadRooms(),
    bans: () => loadBans(),
    focus: () => loadFocus(),
    marks: () => loadMarks(),
    updates: () => loadUpdateGate(),
    users: () => renderUsers(),
    countries: () => loadCountries(),
    log: () => loadLog(),
  };

  function renderShell() {
    renderSessionBar(true);
    const nav = h('nav', { class: 'tabs', 'aria-label': 'Bölümler' },
      TABS.map(([id, label]) => h('a', { href: `#${id}`, class: 'tab', id: `tab-${id}` },
        label,
        id === 'reports' ? h('span', { class: 'count', id: 'open-count', hidden: true }) : null,
        id === 'people' ? h('span', { class: 'count', id: 'people-count', hidden: true }) : null,
        id === 'salon' ? h('span', { class: 'count', id: 'salon-count', hidden: true }) : null,
        id === 'share' ? h('span', { class: 'count', id: 'share-count', hidden: true }) : null,
        id === 'focus' ? h('span', { class: 'count', id: 'focus-count', hidden: true }) : null)));
    setPage(nav, h('div', { id: 'view', class: 'view' }));
    shellMounted = true;
    startIdleWatch();
    route();
    if (!(state.tab === 'reports' && state.reportStatus === 'open')) refreshOpenCount();
    if (!(state.tab === 'people' && state.peopleStatus === 'open')) refreshPeopleCount();
    if (!(state.tab === 'salon' && state.salonStatus === 'open')) refreshSalonCount();
    if (state.tab !== 'focus') refreshFocusCount();
    if (state.tab !== 'share') refreshShareCount();
  }

  window.addEventListener('hashchange', () => {
    if (shellMounted) route();
  });

  function route() {
    const hash = location.hash.slice(1);
    state.tab = VIEWS[hash] ? hash : 'reports';
    for (const [id] of TABS) {
      document.getElementById(`tab-${id}`)?.setAttribute('aria-current', id === state.tab ? 'page' : 'false');
    }
    VIEWS[state.tab]();
  }

  function view() {
    return document.getElementById('view');
  }

  // Sekme başlığındaki sayı iki şikayet türünün toplamı: 24 saat kuralı
  // ikisine de işliyor, biri gözden kaçmasın.
  const openCounts = { messages: 0, people: 0, salon: 0 };

  function updateTitle() {
    const total = openCounts.messages + openCounts.people + openCounts.salon;
    document.title = total ? `(${total}) ${BASE_TITLE}` : BASE_TITLE;
  }

  function setOpenCount(count) {
    openCounts.messages = count;
    const badge = document.getElementById('open-count');
    if (badge) {
      badge.textContent = String(count);
      badge.setAttribute('aria-label', `${count} açık vaka`);
      badge.hidden = count === 0;
    }
    updateTitle();
  }

  function setPeopleCount(count) {
    openCounts.people = count;
    const badge = document.getElementById('people-count');
    if (badge) {
      badge.textContent = String(count);
      badge.setAttribute('aria-label', `${count} açık kişi şikayeti`);
      badge.hidden = count === 0;
    }
    updateTitle();
  }

  function setSalonCount(count) {
    openCounts.salon = count;
    const badge = document.getElementById('salon-count');
    if (badge) {
      badge.textContent = String(count);
      badge.setAttribute('aria-label', `${count} açık salon notu şikayeti`);
      badge.hidden = count === 0;
    }
    updateTitle();
  }

  async function refreshSalonCount() {
    try {
      const rows = await rpc('admin_list_salon_note_reports', { p_status: 'open', p_limit: 500 });
      setSalonCount(rows.length);
    } catch {
      // Sayaç kritik değil; sekme kendi hatasını gösterir.
    }
  }

  async function refreshPeopleCount() {
    try {
      const rows = await rpc('admin_list_user_reports', { p_status: 'open', p_limit: 500 });
      setPeopleCount(rows.length);
    } catch {
      // Sayaç kritik değil; sekme kendi hatasını gösterir (migration
      // push edilmeden fonksiyon yoktur).
    }
  }

  async function refreshOpenCount() {
    try {
      const rows = await rpc('admin_list_reports', { p_status: 'open', p_limit: 500 });
      setOpenCount(rows.length);
    } catch {
      // Sayaç kritik değil; liste kendi hatasını gösterir.
    }
  }

  /** Bir işlemden sonra: görünümü yenile, açık vaka sayacını güncelle. */
  function afterMutation() {
    route();
    if (!(state.tab === 'reports' && state.reportStatus === 'open')) refreshOpenCount();
    if (!(state.tab === 'people' && state.peopleStatus === 'open')) refreshPeopleCount();
    if (!(state.tab === 'salon' && state.salonStatus === 'open')) refreshSalonCount();
  }

  function viewHeader(title, ...tools) {
    return h('div', { class: 'toolbar' }, h('h1', { text: title }), h('span', { class: 'spacer' }), tools);
  }

  // ─── Şikayetler ───────────────────────────────────────────────────────────

  async function loadReports() {
    const token = ++viewToken;
    const statuses = [['open', 'Açık'], ['resolved', 'Çözülen'], ['all', 'Tümü']];
    const segmented = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Durum' },
      statuses.map(([id, label]) => h('button', {
        type: 'button',
        class: 'seg',
        'aria-pressed': String(state.reportStatus === id),
        text: label,
        onclick: () => {
          if (state.reportStatus === id) return;
          state.reportStatus = id;
          loadReports();
        },
      })));
    const list = h('div', { class: 'list', 'aria-busy': 'true' }, h('p', { class: 'muted', text: 'Yükleniyor…' }));
    view().replaceChildren(
      viewHeader('Şikayetler', segmented, button('Yenile', () => loadReports())),
      h('p', {
        class: 'muted small',
        text: 'Aynı mesaja gelen şikayetler tek vakada toplanır. Açıklar en eskiden yeniye; '
          + 'mağaza kuralı gereği 24 saat içinde işlem yap.',
      }),
      list);

    let rows;
    try {
      rows = await rpc('admin_list_reports', { p_status: state.reportStatus, p_limit: 200 });
    } catch (err) {
      if (token === viewToken) list.replaceChildren(errorState(err, () => loadReports()));
      return;
    }
    if (token !== viewToken) return;
    const images = await loadCaseImages(rows);
    if (token !== viewToken) return;
    state.reportsLoadedAt = Date.now();
    if (state.reportStatus === 'open') setOpenCount(rows.length);
    list.removeAttribute('aria-busy');
    list.replaceChildren(...(rows.length
      ? rows.map((row) => caseCard(row, images.get(row.message_id)))
      : [emptyState(state.reportStatus === 'open' ? 'Açık şikayet yok. 🎉' : 'Kayıt yok.')]));
  }

  /**
   * Fotoğraflı vakalar: mesaj kimliği → 10 dakikalık imzalı adres. Tek RPC.
   * Fotoğraf özelliği kurulmamışsa (fonksiyon yok) boş döner, liste yine açılır.
   */
  async function loadCaseImages(rows) {
    const ids = [...new Set(rows.map((row) => row.message_id).filter(Boolean))];
    if (!ids.length) return new Map();
    try {
      const images = await rpc('admin_room_chat_image_urls', { p_message_ids: ids });
      return new Map(images.map((image) => [image.message_id, image]));
    } catch (err) {
      console.warn('fotoğraflar okunamadı', err);
      return new Map();
    }
  }

  /**
   * Şikayet edilen fotoğraf. Varsayılan kapalı (metin gibi): panelde gezinirken
   * istemeden görülmesin. Görsel başka origin'de (Cloudflare Worker) ve yalnız
   * bu panelin origin'ine CORS açık; `<img src>` yerine fetch → blob, çünkü
   * Worker başka sitelerin gömmesini engelliyor (CORP same-origin).
   */
  function photoBlock(image) {
    const note = image.quarantined
      ? 'Kaldırıldı · yalnız moderasyon görür (30 gün)'
      : 'Yayında · 7 gün sonra silinir';
    const status = h('span', { class: 'muted small', text: note });
    const holder = h('div', { class: 'content-photo' });
    const reveal = button('Fotoğrafı göster', async () => {
      setBusy(reveal, true, 'Yükleniyor…');
      try {
        const res = await fetch(image.url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const url = URL.createObjectURL(await res.blob());
        holder.replaceChildren(h('img', { src: url, alt: 'Şikayet edilen fotoğraf' }));
        reveal.remove();
      } catch (err) {
        setBusy(reveal, false);
        status.textContent = 'Fotoğraf yüklenemedi — bağlantının süresi dolmuş olabilir, listeyi yenile.';
        console.warn('fotoğraf', err);
      }
    });
    return h('div', { class: 'content-photo-wrap' }, holder, h('div', { class: 'row' }, reveal, status));
  }

  function slaChip(firstIso) {
    const age = Date.now() - (toDate(firstIso)?.getTime() ?? Date.now());
    const ageHours = age / 3600000;
    const left = SLA_HOURS * 3600000 - age;
    const tone = ageHours >= SLA_DANGER_HOURS ? 'danger' : ageHours >= SLA_WARN_HOURS ? 'warn' : 'ok';
    return h('span', {
      class: `chip chip-${tone}`,
      title: 'Mağaza kuralı: şikayetlere 24 saat içinde işlem',
      text: left > 0 ? `${formatSpan(left)} kaldı` : '24 saat aşıldı',
    });
  }

  function metaItem(label, ...value) {
    return h('div', { class: 'meta-item' }, h('dt', { text: label }), h('dd', null, value));
  }

  function banBadge(banned, until) {
    if (!banned) return null;
    return h('span', {
      class: 'chip chip-danger chip-small',
      text: until ? `Yasaklı · ${formatShort(until)}'e dek` : 'Kalıcı yasaklı',
    });
  }

  /**
   * Vakayı kimin açtığı. Tek kişiden gelen seri şikayet ile gerçek bir
   * kalabalık tepkisi farklı şeylerdir; moderatör bunu kartta görmeli.
   */
  function reporterValue(row) {
    const names = (row.reporter_names ?? []).filter(Boolean);
    const people = row.reporter_count ?? names.length;
    if (!names.length) return [h('span', { class: 'muted', text: 'Bilinmiyor' })];
    const shown = names.slice(0, 3).join(', ');
    const rest = names.length > 3 ? ` +${names.length - 3}` : '';
    return [
      h('strong', { text: shown + rest }),
      people === 1 && row.report_count > 1
        ? h('span', { class: 'chip chip-warn chip-small', text: 'tek kişiden' })
        : null,
    ];
  }

  function contentBlock(row, image) {
    const key = row.case_key;
    // Açıklamasız fotoğrafta uygulama gövdeye yalnız '📷' yazar.
    const hasText = typeof row.body_snapshot === 'string' && row.body_snapshot.length > 0
      && !(image && row.body_snapshot === '📷');
    const body = h('p', {
      class: 'content-body',
      text: hasText ? row.body_snapshot : image ? 'Açıklamasız fotoğraf.' : 'İçerik kaydı yok.',
    });
    const wrap = h('div', { class: 'content' }, body);
    if (image) wrap.append(photoBlock(image));
    if (!hasText) return wrap;

    // İçerik varsayılan bulanık: panelde gezinirken istemeden okunmasın.
    const toggle = h('button', { type: 'button', class: 'btn btn-ghost btn-small content-toggle' });
    const apply = (shown) => {
      wrap.classList.toggle('is-revealed', shown);
      body.setAttribute('aria-hidden', String(!shown));
      toggle.setAttribute('aria-expanded', String(shown));
      toggle.textContent = shown ? 'Gizle' : 'İçeriği göster';
    };
    toggle.addEventListener('click', () => {
      const shown = !state.revealed.has(key);
      if (shown) state.revealed.add(key);
      else state.revealed.delete(key);
      apply(shown);
    });
    apply(state.revealed.has(key));
    wrap.append(toggle);
    return wrap;
  }

  function messageStatus(row) {
    if (!row.message_id) return 'Mesaj 30 günlük saklama süresi dolduğu için silinmiş.';
    if (row.message_removed_at) {
      return `Mesaj yayında değil: ${REMOVED[row.message_removed_reason] ?? 'kaldırıldı'} `
        + `(${formatShort(row.message_removed_at)}).`;
    }
    return 'Mesaj şu an yayında.';
  }

  function caseCard(row, image) {
    const open = row.open_count > 0;
    const live = Boolean(row.message_id) && !row.message_removed_at;

    const head = h('div', { class: 'chips' },
      open
        ? slaChip(row.first_reported_at)
        : h('span', { class: 'chip chip-done', text: RESOLUTIONS[row.resolution] ?? 'Çözüldü' }),
      h('span', { class: 'chip', text: `${row.report_count} şikayet` }),
      (row.reasons ?? []).map((reason) => h('span', { class: 'chip chip-soft', text: REASONS[reason] ?? reason })));

    const meta = h('dl', { class: 'meta' },
      metaItem('Gönderen',
        h('strong', { text: row.sender_name ?? 'Silinmiş hesap' }),
        row.sender_id ? ` · toplam ${row.sender_report_total} şikayet ` : '',
        banBadge(row.sender_banned, row.sender_banned_until)),
      metaItem('Şikayet eden', ...reporterValue(row)),
      metaItem('Oda', row.room_name ?? 'Silinmiş oda'),
      metaItem('İlk şikayet', `${formatDate(row.first_reported_at)} · ${ago(row.first_reported_at)}`),
      row.report_count > 1 ? metaItem('Son şikayet', formatDate(row.last_reported_at)) : null,
      !open && row.reviewed_at ? metaItem('İncelendi', formatDate(row.reviewed_at)) : null,
      row.admin_note ? metaItem('Not', row.admin_note) : null);

    const actions = h('div', { class: 'actions' });
    if (row.message_id) actions.append(button('Bağlam', () => showContext(row)));
    if (open) actions.append(button('İhlal yok', () => resolveDialog(row, 'dismiss')));
    if (live) {
      actions.append(button('Mesajı kaldır', () => resolveDialog(row, 'remove'), 'warn'));
    } else if (open) {
      actions.append(button('İhlal var, kapat', () => resolveDialog(row, 'remove'), 'warn'));
    }
    if (row.sender_id) {
      actions.append(row.sender_banned
        ? button('Yasağı kaldır', () => unbanDialog(row.sender_id, row.sender_name))
        : button('Yasakla', () => banDialog({
          userId: row.sender_id,
          name: row.sender_name,
          reportIds: open ? row.report_ids : null,
          messageLive: live,
        }), 'danger'));
    }

    return h('article', { class: `card case${open ? ' is-open' : ''}` },
      head,
      contentBlock(row, image),
      h('p', { class: 'muted small', text: messageStatus(row) }),
      meta,
      actions);
  }

  async function showContext(row) {
    const list = h('ol', { class: 'context', 'aria-busy': 'true' },
      h('li', { class: 'muted', text: 'Yükleniyor…' }));
    openInfoDialog('Mesaj bağlamı', [
      h('p', {
        class: 'muted small',
        text: `${row.room_name ?? 'Oda'} · şikayet edilen mesaj vurgulu. Öncesi ve sonrasındaki mesajlar.`,
      }),
      list,
    ]);

    try {
      const rows = await rpc('admin_message_context', { p_message_id: row.message_id, p_radius: 8 });
      if (!list.isConnected) return;
      list.removeAttribute('aria-busy');
      if (!rows.length) {
        list.replaceChildren(h('li', { class: 'muted', text: 'Mesaj artık yok (30 gün dolmuş olabilir).' }));
        return;
      }
      list.replaceChildren(...rows.map((m) => h('li', { class: `ctx${m.is_target ? ' is-target' : ''}` },
        h('div', { class: 'ctx-meta' },
          h('strong', { text: m.sender_name ?? 'Pomi' }),
          h('time', { datetime: m.created_at, text: formatShort(m.created_at) }),
          m.is_target ? h('span', { class: 'chip chip-warn chip-small', text: 'Şikayet edilen' }) : null,
          !m.is_target && m.report_count
            ? h('span', { class: 'chip chip-small', text: `${m.report_count} şikayet` })
            : null),
        h('p', {
          class: m.is_removed ? 'ctx-body is-removed' : 'ctx-body',
          text: m.is_removed
            ? `(${REMOVED[m.removed_reason] ?? 'kaldırıldı'}${m.is_target ? ' — içerik vaka kartında' : ''})`
            : (m.body ?? ''),
        }))));
      list.querySelector('.is-target')?.scrollIntoView({ block: 'center' });
    } catch (err) {
      if (list.isConnected) list.replaceChildren(h('li', { class: 'form-error', text: errorText(err) }));
    }
  }

  function resolveDialog(row, action) {
    const note = textArea('resolve-note', 'Not (isteğe bağlı)', {
      help: 'Yalnız panelde ve işlem kaydında görünür; kullanıcıya gösterilmez.',
    });
    const dismiss = action === 'dismiss';
    const live = Boolean(row.message_id) && !row.message_removed_at;
    const intro = dismiss
      ? (row.message_removed_at
        ? 'Vaka kapatılır. Otomatik gizlenen mesaj yeniden görünür OLMAZ.'
        : 'Vaka kapatılır, mesaj yayında kalır.')
      : (live
        ? 'Mesaj tüm üyelerden kaldırılır ve açık şikayetler kapatılır. Gönderen yasaklanmaz.'
        : 'Vaka "ihlal var" olarak kapatılır. Mesaj zaten yayında değil.');

    openDialog({
      title: dismiss ? 'İhlal yok' : (live ? 'Mesajı kaldır' : 'İhlal var, kapat'),
      intro,
      fields: [note.wrap],
      confirmText: dismiss ? 'Kapat' : (live ? 'Kaldır' : 'Kapat'),
      tone: dismiss ? 'primary' : 'warn',
      onConfirm: async () => {
        await rpc('admin_resolve_reports', {
          p_report_ids: row.report_ids,
          p_action: action,
          p_note: note.input.value.trim() || null,
        });
        toast(dismiss ? 'Vaka kapatıldı' : (live ? 'Mesaj kaldırıldı' : 'Vaka kapatıldı'));
        afterMutation();
      },
    });
  }

  // ─── Kişi şikayetleri ─────────────────────────────────────────────────────

  /**
   * Uygulamada arkadaş isteği, arkadaş listesi, sıralama, oda ve Bölge
   * Savaşları listelerinden "Şikayet et" ile gelen kişi şikayetleri. Vaka =
   * şikayet edilen kişi; geçmiş (kapanmış) şikayetler de sayılır ki tekrar
   * eden davranış görünsün. Sunucu: `admin_list_user_reports`,
   * `admin_resolve_user_reports` (migration 20261126130000).
   *
   * Mesaj şikayetinden farkı: ortada içerik yok — görülen tek şey ad ve
   * davranış sinyalleri (kaç kişi şikayet etti, kaç kişi engelledi, mesaj
   * şikayeti geçmişi). Şikayetçi kartta görünür, kişiye asla söylenmez.
   */
  async function loadPeople() {
    const token = ++viewToken;
    const statuses = [['open', 'Açık'], ['resolved', 'Çözülen'], ['all', 'Tümü']];
    const segmented = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Durum' },
      statuses.map(([id, label]) => h('button', {
        type: 'button',
        class: 'seg',
        'aria-pressed': String(state.peopleStatus === id),
        text: label,
        onclick: () => {
          if (state.peopleStatus === id) return;
          state.peopleStatus = id;
          loadPeople();
        },
      })));
    const list = h('div', { class: 'list', 'aria-busy': 'true' }, h('p', { class: 'muted', text: 'Yükleniyor…' }));
    view().replaceChildren(
      viewHeader('Kişi şikayetleri', segmented, button('Yenile', () => loadPeople())),
      h('p', {
        class: 'muted small',
        text: 'Aynı kişiye gelen şikayetler tek vakada toplanır. Açıklar en eskiden yeniye; '
          + 'mağaza kuralı gereği 24 saat içinde işlem yap.',
      }),
      list);

    let rows;
    try {
      rows = await rpc('admin_list_user_reports', { p_status: state.peopleStatus, p_limit: 200 });
    } catch (err) {
      if (token === viewToken) list.replaceChildren(errorState(err, () => loadPeople()));
      return;
    }
    if (token !== viewToken) return;
    if (state.peopleStatus === 'open') setPeopleCount(rows.length);
    list.removeAttribute('aria-busy');
    list.replaceChildren(...(rows.length
      ? rows.map((row) => personCard(row))
      : [emptyState(state.peopleStatus === 'open' ? 'Açık kişi şikayeti yok. 🎉' : 'Kayıt yok.')]));
  }

  /** Şikayet anındaki adlar, şu anki addan farklıysa (ad değiştirilmiş). */
  function earlierNames(row) {
    const current = row.reported_name ?? '';
    return (row.username_snapshots ?? []).filter((name) => name && name !== current);
  }

  function personCard(row) {
    const open = row.open_count > 0;
    const exists = Boolean(row.reported_id);
    const openIds = row.open_report_ids ?? [];

    const head = h('div', { class: 'chips' },
      open
        ? slaChip(row.first_open_at ?? row.first_reported_at)
        : h('span', { class: 'chip chip-done', text: USER_RESOLUTIONS[row.resolution] ?? 'Çözüldü' }),
      h('span', {
        class: 'chip',
        text: open && row.report_count > row.open_count
          ? `${row.open_count} açık · ${row.report_count} toplam`
          : `${row.report_count} şikayet`,
      }),
      (row.reasons ?? []).map((reason) => h('span', {
        class: reason === 'harassment' ? 'chip chip-warn' : 'chip chip-soft',
        text: USER_REPORT_REASONS[reason] ?? reason,
      })));

    const previous = earlierNames(row);
    const meta = h('dl', { class: 'meta' },
      metaItem('Kişi',
        h('strong', { text: exists ? row.reported_name : 'Silinmiş hesap' }),
        ' ',
        banBadge(row.reported_banned, row.reported_banned_until)),
      previous.length ? metaItem('Şikayetteki ad', previous.join(', ')) : null,
      metaItem('Şikayet eden', ...reporterValue(row)),
      metaItem('Nereden', (row.sources ?? []).map((src) => USER_REPORT_SOURCES[src] ?? src).join(', ')),
      exists
        ? metaItem('Sinyaller',
          `${row.blocked_by_count} kişi engellemiş · ${row.message_report_total} mesaj şikayeti`)
        : null,
      metaItem('İlk şikayet', `${formatDate(row.first_reported_at)} · ${ago(row.first_reported_at)}`),
      row.report_count > 1 ? metaItem('Son şikayet', formatDate(row.last_reported_at)) : null,
      !open && row.reviewed_at ? metaItem('İncelendi', formatDate(row.reviewed_at)) : null,
      row.admin_note ? metaItem('Not', row.admin_note) : null);

    const actions = h('div', { class: 'actions' });
    if (exists) {
      actions.append(button('Kimliği kopyala', () => copyText(row.reported_id, 'Kullanıcı kimliği')));
    }
    if (open) {
      actions.append(button('İhlal yok', () => resolvePersonDialog(row, 'dismiss')));
      if (exists) {
        actions.append(button('Adı sıfırla', () => resolvePersonDialog(row, 'reset_name'), 'warn'));
      } else {
        actions.append(button('İhlal var, kapat', () => resolvePersonDialog(row, 'actioned'), 'warn'));
      }
    }
    if (exists) {
      actions.append(row.reported_banned
        ? button('Yasağı kaldır', () => unbanDialog(row.reported_id, row.reported_name))
        : button('Yasakla', () => banDialog({
          userId: row.reported_id,
          name: row.reported_name,
          userReportIds: open ? openIds : null,
          suggestResetName: (row.reasons ?? []).includes('inappropriate_name'),
        }), 'danger'));
    }

    return h('article', { class: `card case${open ? ' is-open' : ''}` }, head, meta, actions);
  }

  function resolvePersonDialog(row, action) {
    const note = textArea('person-resolve-note', 'Not (isteğe bağlı)', {
      help: 'Yalnız panelde ve işlem kaydında görünür; kullanıcıya gösterilmez.',
    });
    const copy = {
      dismiss: {
        title: 'İhlal yok',
        intro: 'Açık şikayetler kapatılır. Kişiye hiçbir şey olmaz; engelleyenlerin engeli sürer.',
        confirm: 'Kapat',
        tone: 'primary',
        done: 'Vaka kapatıldı',
      },
      reset_name: {
        title: `${row.reported_name ?? 'Kişinin'} adı sıfırlansın mı?`,
        intro: 'Kullanıcı adı güvenli bir ada (Domates#…) çevrilir ve açık şikayetler kapatılır. '
          + 'Yasak verilmez; kişi yeni bir ad seçebilir (o da küfür filtresinden geçer). '
          + 'Adını tekrar kötüye kullanırsa "Yasakla" → İsim Değiştirme Engeli.',
        confirm: 'Adı sıfırla',
        tone: 'warn',
        done: 'Ad sıfırlandı',
      },
      actioned: {
        title: 'İhlal var, kapat',
        intro: 'Vaka "işlem yapıldı" olarak kapatılır. Hesap silinmiş olduğu için başka işlem yok.',
        confirm: 'Kapat',
        tone: 'warn',
        done: 'Vaka kapatıldı',
      },
    }[action];

    openDialog({
      title: copy.title,
      intro: copy.intro,
      fields: [note.wrap],
      confirmText: copy.confirm,
      tone: copy.tone,
      onConfirm: async () => {
        await rpc('admin_resolve_user_reports', {
          p_report_ids: row.open_report_ids ?? [],
          p_action: action,
          p_note: note.input.value.trim() || null,
        });
        toast(copy.done);
        afterMutation();
      },
    });
  }

  // ─── Salon notları ────────────────────────────────────────────────────────

  /**
   * Web Pomi Salonu not panosundaki şikayetler (vaka = not). 3 ayrı kişi
   * şikayet edince not otomatik gizlenir; burada "ihlal yok" notu geri açar,
   * "notu kaldır" kalıcı gizler. Yazarı yasaklamak mevcut yasak akışıyla yapılır.
   * Sunucu: `admin_list_salon_note_reports`, `admin_resolve_salon_note_reports`
   * (pomi-legal/.github/salon-tools/sunucu/salon_notes_admin.sql). Eski notları
   * `purge-salon-notes` işi siler (7 gün; şikayeti incelenmemiş not silinmez).
   */
  async function loadSalon() {
    const token = ++viewToken;
    const statuses = [['open', 'Açık'], ['resolved', 'Çözülen'], ['all', 'Tümü']];
    const segmented = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Durum' },
      statuses.map(([id, label]) => h('button', {
        type: 'button',
        class: 'seg',
        'aria-pressed': String(state.salonStatus === id),
        text: label,
        onclick: () => {
          if (state.salonStatus === id) return;
          state.salonStatus = id;
          loadSalon();
        },
      })));
    const list = h('div', { class: 'list', 'aria-busy': 'true' }, h('p', { class: 'muted', text: 'Yükleniyor…' }));
    const usage = h('p', { class: 'muted small' });
    view().replaceChildren(
      viewHeader('Salon notları', segmented, button('Yenile', () => loadSalon())),
      h('p', {
        class: 'muted small',
        text: 'Web salonundaki not panosuna gelen şikayetler. 3 ayrı kişi şikayet ederse not otomatik gizlenir; '
          + '"İhlal yok" notu geri açar. Notlar 7 gün sonra kendiliğinden silinir.',
      }),
      usage,
      list);
    showSalonUsage(usage);

    let rows;
    try {
      rows = await rpc('admin_list_salon_note_reports', { p_status: state.salonStatus, p_limit: 200 });
    } catch (err) {
      if (token === viewToken) list.replaceChildren(errorState(err, () => loadSalon()));
      return;
    }
    if (token !== viewToken) return;
    if (state.salonStatus === 'open') setSalonCount(rows.length);
    list.removeAttribute('aria-busy');
    list.replaceChildren(...(rows.length
      ? rows.map((row) => salonCard(row))
      : [emptyState(state.salonStatus === 'open' ? 'Açık salon notu şikayeti yok. 🎉' : 'Kayıt yok.')]));
  }

  /** Web salonunun son 7 günlük toplamları (kimliksiz sayaç, `salon_web_stats`). */
  async function showSalonUsage(target) {
    const labels = [['view', 'görüntülenme'], ['ios', 'App Store tıklaması'], ['android', 'Play tıklaması'],
      ['timer', 'sayaç başlatma'], ['login_google', 'Google girişi'], ['login_email', 'e-posta girişi']];
    try {
      const rows = await rpc('admin_salon_web_stats', { p_days: 7 });
      const totals = Object.fromEntries(rows.map((r) => [r.event, r.total]));
      target.textContent = `Son 7 gün: ${labels.map(([id, label]) => `${totals[id] ?? 0} ${label}`).join(' · ')}`;
    } catch {
      // Ölçüm kritik değil; şikayet listesi onsuz da çalışır.
    }
  }

  function salonCard(row) {
    const open = row.open_count > 0;
    const head = h('div', { class: 'chips' },
      open
        ? slaChip(row.first_open_at)
        : h('span', { class: 'chip chip-done', text: SALON_RESOLUTIONS[row.resolution] ?? 'Çözüldü' }),
      h('span', { class: 'chip', text: `${row.report_count} şikayet` }),
      row.auto_hidden ? h('span', { class: 'chip chip-warn', text: 'Otomatik gizlendi' }) : null,
      row.note_hidden && !row.auto_hidden ? h('span', { class: 'chip chip-soft', text: 'Gizli' }) : null);

    const meta = h('dl', { class: 'meta' },
      metaItem('Not', h('strong', { text: row.body })),
      metaItem('Yazar', row.author_name ?? 'Silinmiş hesap', ' ', banBadge(row.author_banned, null)),
      metaItem('Şikayet eden', (row.reporter_names ?? []).filter(Boolean).join(', ') || '—'),
      (row.reasons ?? []).length ? metaItem('Gerekçe', row.reasons.join(' · ')) : null,
      metaItem('Not tarihi', formatDate(row.note_created_at)),
      metaItem('Son şikayet', `${formatDate(row.last_reported_at)} · ${ago(row.last_reported_at)}`),
      !open && row.reviewed_at ? metaItem('İncelendi', formatDate(row.reviewed_at)) : null);

    const actions = h('div', { class: 'actions' });
    if (open) {
      actions.append(
        button('İhlal yok', () => resolveSalonDialog(row, 'dismiss')),
        button('Notu kaldır', () => resolveSalonDialog(row, 'remove'), 'warn'));
    }
    if (row.author_id) {
      actions.append(row.author_banned
        ? button('Yasağı kaldır', () => unbanDialog(row.author_id, row.author_name))
        : button('Yazarı yasakla', () => banDialog({ userId: row.author_id, name: row.author_name }), 'danger'));
    }
    return h('article', { class: `card case${open ? ' is-open' : ''}` }, head, meta, actions);
  }

  function resolveSalonDialog(row, action) {
    const note = textArea('salon-resolve-note', 'Not (isteğe bağlı)', {
      help: 'Yalnız panelde ve işlem kaydında görünür; kullanıcıya gösterilmez.',
    });
    const copy = {
      dismiss: {
        title: 'İhlal yok',
        intro: 'Şikayetler kapatılır. Otomatik gizlenen not panoya geri döner; yazarın kendi sildiği not dönmez.',
        confirm: 'Kapat',
        tone: 'primary',
        done: 'Şikayet kapatıldı',
      },
      remove: {
        title: 'Not kaldırılsın mı?',
        intro: 'Not panodan kalıcı olarak gizlenir ve şikayetler kapatılır. Yazara bir şey olmaz; '
          + 'gerekirse ardından "Yazarı yasakla" ile yasak verebilirsin.',
        confirm: 'Notu kaldır',
        tone: 'warn',
        done: 'Not kaldırıldı',
      },
    }[action];

    openDialog({
      title: copy.title,
      intro: copy.intro,
      fields: [note.wrap],
      confirmText: copy.confirm,
      tone: copy.tone,
      onConfirm: async () => {
        await rpc('admin_resolve_salon_note_reports', {
          p_report_ids: row.open_report_ids ?? [],
          p_action: action,
          p_note: note.input.value.trim() || null,
        });
        toast(copy.done);
        afterMutation();
      },
    });
  }

  // ─── Odalar ───────────────────────────────────────────────────────────────

  /**
   * Tüm odalar, yeniden eskiye. GİZLİ odalar da listelenir: uygunsuz
   * adlandırma gizli odada da oluyor ve kimse şikayet etmeden görülmüyordu.
   * Sunucu tarafı `admin_list_rooms` (SECURITY DEFINER + assert_app_admin).
   *
   * Mesaj içeriği DÖNMEZ; sohbeti okumak şikayet akışına ait. Buradaki amaç
   * oda adını ve ölçeğini taramak, gerekirse sahibini tek tıkla yasaklamak.
   */
  async function loadRooms() {
    const filterInput = h('input', {
      type: 'search',
      class: 'bans-filter',
      autocomplete: 'off',
      placeholder: 'Oda adı, sahip adı ya da oda kimliği…',
    });
    const list = h('div', { class: 'list', 'aria-busy': 'true' },
      h('p', { class: 'muted', text: 'Yükleniyor…' }));

    view().replaceChildren(
      viewHeader('Odalar', button('Yenile', () => loadRooms())),
      h('div', { class: 'search-filter-wrap' }, filterInput),
      list,
    );

    // Sunucu taraması (500'e kadar) — kutu boşsa tüm liste gelir.
    let debounceTimer = 0;
    filterInput.addEventListener('input', () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => fetchRooms(filterInput.value.trim()), 250);
    });

    async function fetchRooms(query) {
      const myToken = ++viewToken;
      list.setAttribute('aria-busy', 'true');
      let rows;
      try {
        rows = await rpc('admin_list_rooms', { p_query: query || null, p_limit: 500 });
      } catch (err) {
        if (myToken === viewToken) list.replaceChildren(errorState(err, () => fetchRooms(query)));
        return;
      }
      if (myToken !== viewToken) return;
      list.removeAttribute('aria-busy');
      if (!rows.length) {
        list.replaceChildren(emptyState(query ? 'Eşleşen oda yok.' : 'Hiç oda yok.'));
        return;
      }
      list.replaceChildren(...rows.map(roomCard));
    }

    function roomCard(row) {
      const full = row.member_count >= row.max_members;
      return h('article', { class: 'card' },
        h('div', { class: 'chips' },
          h('strong', { class: 'name', text: `${row.emoji ?? '🌱'} ${row.name}` }),
          row.is_public
            ? h('span', { class: 'chip chip-small', text: '🌍 Herkese açık' })
            : h('span', { class: 'chip chip-soft chip-small', text: '🔒 Gizli' }),
          h('span', {
            class: full ? 'chip chip-warn chip-small' : 'chip chip-small',
            text: `${row.member_count}/${row.max_members} kişi`,
          }),
          // `banBadge` bitiş tarihi ister; bu listede yok. Yasağın süresini
          // Yasaklılar sekmesi gösterir, burada yalnız işaret yeter.
          row.owner_banned
            ? h('span', { class: 'chip chip-danger chip-small', text: 'Kurucu yasaklı' })
            : null),
        h('dl', { class: 'meta' },
          metaItem('Kurucu', row.owner_username ?? '(hesap silinmiş)'),
          metaItem('Kuruldu', formatDate(row.created_at)),
          metaItem('Mesaj', String(row.message_count)),
          metaItem('Son mesaj', row.last_message_at ? formatDate(row.last_message_at) : '—'),
          row.invite_code ? metaItem('Davet kodu', row.invite_code) : null),
        h('div', { class: 'actions' },
          button('Oda kimliğini kopyala', () => copyText(row.room_id, 'Oda kimliği')),
          row.owner_id
            ? button('Kurucuyu yasakla', () => banDialog({
                userId: row.owner_id,
                name: row.owner_username,
              }), 'danger')
            : null));
    }

    await fetchRooms('');
  }

  // ─── Yasak ────────────────────────────────────────────────────────────────

  /** Geniş yasak diyaloğunda başlıklı bir blok. */
  function banSection(title, help, ...content) {
    return h('section', { class: 'ban-section' },
      h('h3', { class: 'ban-section-title', text: title }),
      help ? h('p', { class: 'help', text: help }) : null,
      content);
  }

  function banDialog({
    userId = null,
    name = null,
    reportIds = null,
    messageLive = false,
    userReportIds = null,
    suggestResetName = false,
  } = {}) {
    let targetUserId = userId;
    let targetName = name;
    let selectedUserEl = null;
    let searchWrapEl = null;

    // 1) Kullanıcı Arama & Seçim Alanı
    const searchSection = h('div', { class: 'stack' });

    function updateSelectionView() {
      if (targetUserId) {
        if (searchWrapEl) searchWrapEl.hidden = true;
        selectedUserEl.hidden = false;
        // `replaceChildren` null'ı "null" metnine çevirir; h() gibi elemez.
        // Kartın sağ üstünde görünen "null" yazısı bundandı.
        const children = [
          h('div', { class: 'user-select-info' },
            h('div', { class: 'user-select-title' },
              h('span', { text: `👤 @${targetName ?? 'Kullanıcı'}` }),
              h('span', { class: 'chip chip-small chip-done', text: 'Hedef Kullanıcı' })),
            h('span', { class: 'muted small', text: `Kimlik: ${targetUserId}` })),
        ];
        if (!userId) {
          children.push(button('Değiştir', () => {
            targetUserId = null;
            targetName = null;
            updateSelectionView();
          }, 'ghost', { class: 'btn btn-ghost btn-small' }));
        }
        selectedUserEl.replaceChildren(...children);
      } else {
        selectedUserEl.hidden = true;
        if (searchWrapEl) {
          searchWrapEl.hidden = false;
          searchWrapEl.querySelector('input')?.focus();
        }
      }
    }

    selectedUserEl = h('div', { class: 'user-select-card', hidden: true });

    if (!targetUserId) {
      const searchInput = h('input', {
        id: 'ban-user-query',
        type: 'search',
        autocomplete: 'off',
        placeholder: 'Kullanıcı adı, tam e-posta ya da UUID kimlik…',
      });
      const dropdown = h('div', { class: 'user-search-dropdown', hidden: true });
      searchWrapEl = h('div', { class: 'field' },
        h('label', { for: 'ban-user-query', text: 'Yasaklanacak kullanıcıyı bul' }),
        h('div', { class: 'user-search-wrap' }, searchInput, dropdown),
        h('p', { class: 'help', text: 'Kullanıcı adı yazıldıkça sonuçlar listelenir veya doğrudan UUID kimliği girilebilir.' }));

      let debounceTimer = 0;
      searchInput.addEventListener('input', () => {
        clearTimeout(debounceTimer);
        const query = searchInput.value.trim();
        if (query.length < 2) {
          dropdown.hidden = true;
          dropdown.replaceChildren();
          return;
        }

        debounceTimer = setTimeout(async () => {
          try {
            const rows = await rpc('admin_find_users', { p_query: query });
            if (!rows.length) {
              dropdown.hidden = false;
              dropdown.replaceChildren(
                h('div', { class: 'user-candidate', text: 'Eşleşen kullanıcı bulunamadı.' })
              );
              return;
            }
            dropdown.hidden = false;
            dropdown.replaceChildren(...rows.map((row) => {
              return h('button', {
                type: 'button',
                class: 'user-candidate',
                onclick: () => {
                  targetUserId = row.user_id;
                  targetName = row.username;
                  dropdown.hidden = true;
                  dropdown.replaceChildren();
                  searchInput.value = '';
                  updateSelectionView();
                },
              },
              h('div', { class: 'user-candidate-info' },
                h('strong', { class: 'user-candidate-name', text: row.username }),
                h('span', { class: 'chip chip-small', text: `${row.report_total} şikayet` })),
              banBadge(row.banned, row.banned_until));
            }));
          } catch (err) {
            dropdown.hidden = false;
            dropdown.replaceChildren(
              h('div', { class: 'user-candidate', text: `Arama hatası: ${errorText(err)}` })
            );
          }
        }, 250);
      });

      searchSection.append(searchWrapEl, selectedUserEl);
    } else {
      searchSection.append(selectedUserEl);
    }
    updateSelectionView();

    // 2) Kapsam Seçimi (Neye Engel Atılacağı)
    const masterCheck = h('input', { type: 'checkbox', id: 'scope-master' });
    masterCheck.checked = true;

    const scopeBoxes = {};
    const scopeGrid = h('div', { class: 'scope-grid' });

    BAN_SCOPES.forEach((scope) => {
      const box = h('input', { type: 'checkbox', id: `scope-${scope.id}` });
      box.checked = true;
      scopeBoxes[scope.id] = box;

      box.addEventListener('change', () => {
        const allChecked = BAN_SCOPES.every((s) => scopeBoxes[s.id].checked);
        masterCheck.checked = allChecked;
      });

      const label = h('label', { class: 'scope-box', for: `scope-${scope.id}` },
        box,
        h('div', { class: 'scope-box-text' },
          h('span', { class: 'scope-box-title', text: `${scope.icon} ${scope.label}` }),
          h('span', { class: 'scope-box-desc', text: scope.desc })));
      scopeGrid.append(label);
    });

    masterCheck.addEventListener('change', () => {
      const isChecked = masterCheck.checked;
      BAN_SCOPES.forEach((s) => {
        scopeBoxes[s.id].checked = isChecked;
      });
    });

    const scopeContainer = h('div', { class: 'scope-container' },
      h('label', { class: 'scope-master', for: 'scope-master' },
        masterCheck,
        h('span', { text: 'Tüm topluluk özellikleri — tam engel' }),
        h('span', { class: 'chip chip-small', text: 'önerilen' })),
      scopeGrid);

    // 3) Saldırı & Hızlı Temizlik Önlemleri
    const resetNameBox = h('input', { type: 'checkbox', id: 'ban-reset-name' });
    const closeRoomsBox = h('input', { type: 'checkbox', id: 'ban-close-rooms' });
    const kickRoomsBox = h('input', { type: 'checkbox', id: 'ban-kick-rooms' });
    // Kişi "uygunsuz ad" diye şikayet edildiyse ad sıfırlama önerilir (tek
    // istisna; diğer temizlikler varsayılan kapalı kalır, gerekçe aşağıda).
    resetNameBox.checked = suggestResetName;

    // Üçü de varsayılan olarak KAPALI. Oda silmek geri alınamaz ve odadaki
    // diğer herkesi de vurur — en kalabalık odada 48 kişi var. Tek bir
    // kötü mesaj yüzünden yasaklanan birinin meşru odası buharlaşmamalı.
    // Saldırı senaryosu için üçünü birden açan bir ön ayar aşağıda.

    // Tek tık: kalıcı tam yasak + tüm temizlik. "Epstein Adası" vakası gibi
    // dakikaların önemli olduğu anlarda kutuları tek tek aramamak için.
    const raidPreset = h('button', {
      type: 'button',
      class: 'btn btn-danger btn-small',
      text: '🚨 Saldırı ön ayarı',
      title: 'Kalıcı tam yasak + odalarını sil + adını sıfırla + odalardan çıkar',
      onclick: () => {
        masterCheck.checked = true;
        BAN_SCOPES.forEach((sc) => { scopeBoxes[sc.id].checked = true; });
        closeRoomsBox.checked = true;
        resetNameBox.checked = true;
        kickRoomsBox.checked = true;
        duration.select('permanent');
        if (!reason.input.value.trim()) {
          reason.input.value = BAN_REASON_PRESETS[3];
        }
      },
    });

    const countermeasuresCard = h('div', { class: 'countermeasure-card' },
      h('div', { class: 'countermeasure-header' },
        h('span', { text: 'Acil temizlik' }),
        raidPreset),
      h('p', { class: 'help', text: 'Geri alınamaz; yalnız işaretlediklerin uygulanır. Oda silmek odadaki herkesi etkiler.' }),
      h('div', { class: 'countermeasure-options' },
        h('label', { class: 'countermeasure-option', for: 'ban-close-rooms' },
          closeRoomsBox,
          h('span', { text: 'Kullanıcının açtığı tüm odaları sil (içindeki herkes ve mesajlar dahil)' })),
        h('label', { class: 'countermeasure-option', for: 'ban-reset-name' },
          resetNameBox,
          h('span', { text: 'Kullanıcı adını güvenli ada sıfırla (Domates#... yap)' })),
        h('label', { class: 'countermeasure-option', for: 'ban-kick-rooms' },
          kickRoomsBox,
          h('span', { text: 'Kullanıcıyı üye olduğu tüm odalardan çıkar' }))));

    // 4) Süre & Gerekçe
    const duration = radioGroup('ban-duration', 'Süre', BAN_DURATIONS, '24', { hiddenLegend: true });
    const reason = textArea('ban-reason', 'Gerekçe', {
      required: true,
      hiddenLabel: true,
    });
    const presets = h('div', { class: 'presets', role: 'group', 'aria-label': 'Hazır gerekçeler' },
      BAN_REASON_PRESETS.map((text) => h('button', {
        type: 'button',
        class: 'chip chip-button',
        text,
        onclick: () => {
          reason.input.value = text;
          reason.input.focus();
        },
      })));
    const permanentHint = h('p', {
      class: 'help warn-text',
      text: 'Kalıcı yasakta kullanıcı üye olduğu tüm odalardan da çıkarılır.',
      hidden: true,
    });
    duration.el.addEventListener('change', () => {
      permanentHint.hidden = duration.value() !== 'permanent';
    });

    // Geniş diyalogda her şey tek ekranda: solda "kime ve neye", sağda
    // "ne kadar, neden ve hangi temizlik". Kaydırmadan karar verilebilsin.
    const layout = h('div', { class: 'ban-layout' },
      h('div', { class: 'ban-col' },
        banSection('Yasak kapsamı', 'Hangi topluluk özellikleri kapansın?', scopeContainer),
        countermeasuresCard),
      h('div', { class: 'ban-col' },
        banSection('Süre', null, duration.el, permanentHint),
        banSection('Gerekçe', 'Kullanıcı uygulamada bu metni görür.', reason.wrap, presets)));

    let removeBox = null;
    const fields = [searchSection, layout];
    if (reportIds && messageLive) {
      removeBox = h('input', { type: 'checkbox', id: 'ban-remove' });
      removeBox.checked = true;
      fields.push(h('label', { class: 'check', for: 'ban-remove' },
        removeBox, h('span', { text: 'Şikayet edilen mesajı da kaldır' })));
    }

    openDialog({
      title: targetName ? `${targetName} yasaklansın mı?` : 'Kullanıcıyı Yasakla',
      fields,
      confirmText: 'Yasakla',
      tone: 'danger',
      size: 'wide',
      onConfirm: async () => {
        if (!targetUserId) {
          throw new UserError('Önce yasaklanacak bir kullanıcı seç.');
        }
        const text = reason.input.value.trim();
        if (!text) {
          reason.input.focus();
          throw new UserError('Gerekçe zorunlu — kullanıcıya gösterilir.');
        }

        const selectedScopes = [];
        if (masterCheck.checked) {
          selectedScopes.push('all');
        } else {
          for (const s of BAN_SCOPES) {
            if (scopeBoxes[s.id]?.checked) selectedScopes.push(s.id);
          }
        }
        if (!selectedScopes.length) {
          throw new UserError('En az bir yasak kapsamı seçmelisin.');
        }

        const choice = duration.value() ?? '24';
        const hours = choice === 'permanent' ? null : Number(choice);

        // Eski imzaya düşen bir fallback BİLEREK yok. Eski `admin_ban_user`
        // kapsam tanımıyor, yani "yalnız sohbeti kapat" isteği sessizce TAM
        // yasağa dönüşürdü — hatalı tarafı ağır olan bir sessiz yükseltme.
        // Panel ve migration birlikte yayına gidiyor; RPC yoksa hata görünsün.
        await rpc('admin_ban_user', {
          p_user_id: targetUserId,
          p_hours: hours,
          p_reason: text,
          p_report_ids: reportIds ?? null,
          p_scopes: selectedScopes,
          p_reset_username: resetNameBox.checked,
          p_close_rooms: closeRoomsBox.checked,
          p_kick_rooms: kickRoomsBox.checked,
        });

        if (removeBox?.checked) {
          try {
            await rpc('admin_resolve_reports', { p_report_ids: reportIds, p_action: 'remove', p_note: null });
          } catch (err) {
            toast(`Yasaklandı, ama mesaj kaldırılamadı: ${errorText(err)}`, 'error');
            afterMutation();
            return;
          }
        }
        // Kişi şikayeti vakası: yasak verildi, açık şikayetleri "işlem
        // yapıldı" olarak kapat. Yasak zaten yazıldı; bu adım düşerse vaka
        // açık kalır ve "İhlal yok"/yeniden yasakla ile kapatılabilir.
        if (userReportIds?.length) {
          try {
            await rpc('admin_resolve_user_reports', {
              p_report_ids: userReportIds,
              p_action: 'actioned',
              p_note: `Yasak: ${text}`,
            });
          } catch (err) {
            toast(`Yasaklandı, ama vaka kapatılamadı: ${errorText(err)}`, 'error');
            afterMutation();
            return;
          }
        }
        toast(`${targetName ?? 'Kullanıcı'} yasaklandı (${durationLabel(hours)})`);
        afterMutation();
      },
    });
  }

  function unbanDialog(userId, name) {
    openDialog({
      title: `${name ?? 'Kullanıcı'} için yasak kaldırılsın mı?`,
      intro: 'Topluluk özellikleri hemen açılır. Kalıcı yasakta çıkarıldığı odalara kendisi yeniden katılabilir.',
      confirmText: 'Yasağı kaldır',
      tone: 'primary',
      onConfirm: async () => {
        await rpc('admin_unban_user', { p_user_id: userId });
        toast('Yasak kaldırıldı');
        afterMutation();
      },
    });
  }

  async function loadBans() {
    const token = ++viewToken;
    const filterInput = h('input', {
      type: 'search',
      class: 'bans-filter',
      placeholder: 'Yasaklılar listesinde ara (kullanıcı adı veya gerekçe)…',
      autocomplete: 'off',
    });
    const filterWrap = h('div', { class: 'search-filter-wrap' }, filterInput);

    const list = h('div', { class: 'list', 'aria-busy': 'true' }, h('p', { class: 'muted', text: 'Yükleniyor…' }));
    view().replaceChildren(
      viewHeader(
        'Yasaklılar',
        button('+ Kullanıcı Engelle', () => banDialog({}), 'danger'),
        button('Yenile', () => loadBans())
      ),
      filterWrap,
      list
    );

    let rows;
    try {
      rows = await rpc('admin_list_bans');
    } catch (err) {
      if (token === viewToken) list.replaceChildren(errorState(err, () => loadBans()));
      return;
    }
    if (token !== viewToken) return;
    list.removeAttribute('aria-busy');
    if (!rows.length) {
      filterWrap.hidden = true;
      list.replaceChildren(emptyState('Yasaklı kullanıcı yok.'));
      return;
    }

    function renderFiltered() {
      const q = filterInput.value.trim().toLowerCase();
      const filtered = q
        ? rows.filter((r) =>
            (r.username ?? '').toLowerCase().includes(q) ||
            (r.ban_reason ?? '').toLowerCase().includes(q) ||
            (r.user_id ?? '').toLowerCase().includes(q))
        : rows;

      if (!filtered.length) {
        list.replaceChildren(emptyState('Aramaya uygun yasaklı kullanıcı bulunamadı.'));
        return;
      }

      list.replaceChildren(...filtered.map((row) => {
        const scopes = row.ban_scopes ?? ['all'];
        const isAll = scopes.includes('all');

        const scopeChips = isAll
          ? null
          : h('div', { class: 'scope-badge-group' },
              scopes.map((s) => {
                const def = BAN_SCOPES.find((x) => x.id === s);
                return h('span', { class: 'chip chip-soft chip-small', text: `${def?.icon ?? '🔒'} ${def?.label ?? s}` });
              }));

        return h('article', { class: 'card' },
          h('div', { class: 'chips' },
            h('strong', { class: 'name', text: row.username }),
            row.permanent
              ? h('span', { class: 'chip chip-danger', text: 'Kalıcı' })
              : h('span', {
                  class: 'chip chip-warn',
                  text: `${formatShort(row.banned_until)}'e dek · ${formatSpan(toDate(row.banned_until).getTime() - Date.now())} kaldı`,
                })),
          scopeChips,
          h('dl', { class: 'meta' },
            metaItem('Gerekçe', row.ban_reason ?? '—'),
            metaItem('Yasaklandı', formatDate(row.banned_at)),
            metaItem('Toplam şikayet', String(row.report_total))),
          h('div', { class: 'actions' },
            button('Kimliği kopyala', () => copyText(row.user_id, 'Kullanıcı kimliği')),
            button('Yasağı kaldır', () => unbanDialog(row.user_id, row.username), 'primary')));
      }));
    }

    filterInput.addEventListener('input', renderFiltered);
    renderFiltered();
  }

  // ─── Kullanıcılar ─────────────────────────────────────────────────────────

  function renderUsers() {
    ++viewToken;
    const input = h('input', {
      id: 'user-query', type: 'search', autocomplete: 'off', spellcheck: 'false', minlength: '2',
      placeholder: 'Kullanıcı adı, tam e-posta ya da kimlik', 'aria-describedby': 'user-query-help',
    });
    input.value = state.userQuery;
    const submit = h('button', { type: 'submit', class: 'btn btn-primary', text: 'Ara' });
    const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
    const results = h('div', { class: 'list' });
    const form = h('form', { class: 'card stack' },
      h('label', { for: 'user-query', text: 'Kullanıcı ara' }),
      h('div', { class: 'search-row' }, input, submit),
      h('p', {
        id: 'user-query-help',
        class: 'help',
        text: 'Şikayet dışı bildirimler (destek e-postası vb.) için. E-posta yalnız tam eşleşmeyle '
          + 'aranır ve sonuçlarda gösterilmez.',
      }),
      error);

    const search = async () => {
      const query = input.value.trim();
      state.userQuery = query;
      if (query.length < 2) {
        showError(error, 'En az 2 karakter yaz.');
        results.replaceChildren();
        return;
      }
      const token = ++viewToken;
      showError(error, null);
      setBusy(submit, true, 'Aranıyor…');
      results.setAttribute('aria-busy', 'true');
      try {
        const rows = await rpc('admin_find_users', { p_query: query });
        if (token !== viewToken) return;
        results.replaceChildren(...(rows.length ? rows.map(userCard) : [emptyState('Eşleşen kullanıcı yok.')]));
      } catch (err) {
        if (token === viewToken) showError(error, errorText(err));
      } finally {
        if (submit.isConnected) setBusy(submit, false);
        results.removeAttribute('aria-busy');
      }
    };
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      search();
    });

    view().replaceChildren(viewHeader('Kullanıcılar'), form, results);
    if (state.userQuery.length >= 2) search();
    else input.focus();
  }

  function userCard(row) {
    return h('article', { class: 'card' },
      h('div', { class: 'chips' },
        h('strong', { class: 'name', text: row.username }),
        h('span', { class: 'chip', text: `${row.report_total} şikayet` }),
        banBadge(row.banned, row.banned_until)),
      h('div', { class: 'actions' },
        button('Kimliği kopyala', () => copyText(row.user_id, 'Kullanıcı kimliği')),
        row.banned
          ? button('Yasağı kaldır', () => unbanDialog(row.user_id, row.username), 'primary')
          : button('Yasakla', () => banDialog({ userId: row.user_id, name: row.username }), 'danger')));
  }

  // ─── Odak denetimi ────────────────────────────────────────────────────────

  /**
   * Sıralama hilesi işaretleri. Sunucu (`admin_focus_flags`) üç işaret üretir;
   * guard saat ileri alma ve paralel cihazı zaten kapıda durdurur, burada
   * kalan: reddedilen denemeler, guard öncesi çakışmalar ve günlük tavan.
   *
   * Sunucu hâlâ `burst` (toplu geç teslim) işareti üretebilir, ama saat
   * kanıtı geldikten sonra bu işaret çevrimdışı kuyruğu hileden ayıramadığı
   * için yalnızca gürültü: panelde gösterilmez (bkz. `withoutBurst`).
   */
  const FOCUS_FLAGS = {
    overlap: ['Çakışan seans', 'chip-danger',
      'Aynı anda iki seans: iki cihazda paralel sayaç ya da saati ileri alma.'],
    day_cap: ['Günde 14 sa+', 'chip-warn', 'Tek günde 14 saatten fazla odak.'],
    clock_mismatch: ['Süre kanıtı çelişiyor', 'chip-danger',
      'Cihazın değiştirilemeyen saatine göre seans beyan edilen dakikadan kısa sürdü.'],
    clock_unproven: ['Kanıtsız seans', 'chip-soft',
      'Seans sırasında ya da teslimden önce cihaz yeniden başlamış; zaman kanıtlanamadı. Tek başına hile değildir.'],
  };

  /** Seans başına saat kanıtı (`focus_sessions.clock_proof`). Boş = eski sürüm. */
  const CLOCK_PROOF = {
    mismatch: ['Süre çelişiyor', 'chip-danger'],
    unverified: ['Kanıtsız', 'chip-warn'],
    unanchored: ['Zamanı kanıtsız', 'chip-soft'],
  };
  const FOCUS_DAYS = [[7, '7 gün'], [14, '14 gün'], [30, '30 gün']];

  function minutesLabel(total) {
    const hours = Math.floor(total / 60);
    const minutes = total % 60;
    if (!hours) return `${minutes} dk`;
    return minutes ? `${hours} sa ${minutes} dk` : `${hours} sa`;
  }

  /**
   * Sunucudan gelen `burst` işaretini düşürür; yalnızca bu yüzden işaretlenmiş
   * kullanıcıları listeden çıkarır. Sunucu RPC'sini değiştirmeden paneli
   * temizlemenin tek yolu bu — sayaç ve liste aynı süzgeçten geçmeli ki
   * rozetteki sayı ekrandakiyle tutsun.
   */
  function withoutBurst(rows) {
    return rows.filter((row) => {
      const reasons = row.reasons ?? [];
      if (!reasons.includes('burst')) return true;
      row.reasons = reasons.filter((flag) => flag !== 'burst');
      return row.reasons.length > 0;
    });
  }

  function setFocusCount(count) {
    const badge = document.getElementById('focus-count');
    if (!badge) return;
    badge.textContent = String(count);
    badge.setAttribute('aria-label', `${count} işaretli kullanıcı`);
    badge.hidden = count === 0;
  }

  async function refreshFocusCount() {
    try {
      const rows = withoutBurst(await rpc('admin_focus_flags', { p_days: 7 }));
      setFocusCount(rows.length);
    } catch {
      // Sayaç kritik değil; sekme kendi hatasını gösterir.
    }
  }

  async function loadFocus() {
    const token = ++viewToken;
    const segmented = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Dönem' },
      FOCUS_DAYS.map(([days, label]) => h('button', {
        type: 'button',
        class: 'seg',
        'aria-pressed': String(state.focusDays === days),
        text: label,
        onclick: () => {
          if (state.focusDays === days) return;
          state.focusDays = days;
          loadFocus();
        },
      })));
    const list = h('div', { class: 'list', 'aria-busy': 'true' }, h('p', { class: 'muted', text: 'Yükleniyor…' }));
    view().replaceChildren(
      viewHeader('Odak denetimi', segmented, button('Yenile', () => loadFocus())),
      h('p', {
        class: 'muted small',
        text: 'Sıralamayı bozabilecek odak kayıtları. Sunucu saat ileri alma ve paralel cihaz hilesini '
          + 'kapıda durdurur; yeni sürümler seans zamanını cihazın değiştirilemeyen saatiyle kanıtlar. '
          + 'Burada reddedilen denemeler, eski çakışmalar ve kanıtsız seanslar görünür. '
          + 'Geçersiz sayılan seansın dakikası, bitkisi ve coin\'i geri alınır.',
      }),
      list);

    let rows;
    try {
      rows = withoutBurst(await rpc('admin_focus_flags', { p_days: state.focusDays }));
    } catch (err) {
      if (token === viewToken) list.replaceChildren(errorState(err, () => loadFocus()));
      return;
    }
    if (token !== viewToken) return;
    if (state.focusDays === 7) setFocusCount(rows.length);
    list.removeAttribute('aria-busy');
    list.replaceChildren(...(rows.length
      ? rows.map(focusCard)
      : [emptyState('İşaretli kullanıcı yok.')]));
  }

  function focusCard(row) {
    const flags = row.reasons ?? [];
    return h('article', { class: 'card' },
      h('div', { class: 'chips' },
        h('strong', { class: 'name', text: row.username }),
        flags.map((flag) => {
          const [label, tone, title] = FOCUS_FLAGS[flag] ?? [flag, '', ''];
          return h('span', { class: `chip chip-small ${tone}`.trim(), text: label, title });
        }),
        row.revoked_total > 0
          ? h('span', { class: 'chip chip-small chip-soft', text: `${row.revoked_total} seans geri alınmış` })
          : null),
      h('dl', { class: 'meta' },
        metaItem('Dönemde odak', minutesLabel(row.period_minutes)),
        row.overlap_count > 0
          ? metaItem('Çakışan', `${row.overlap_count} seans · ${minutesLabel(row.overlap_minutes)}`)
          : null,
        row.rejected_count > 0
          ? metaItem('Kapıda reddedilen', `${row.rejected_count} deneme · ${minutesLabel(row.rejected_minutes)}`)
          : null,
        row.mismatch_count > 0 ? metaItem('Süre kanıtı çelişen', `${row.mismatch_count} seans`) : null,
        row.unproven_count > 0 ? metaItem('Kanıtsız', `${row.unproven_count} seans`) : null,
        metaItem('En yoğun gün', minutesLabel(row.max_day_minutes)),
        metaItem('Cihaz', String(row.device_count)),
        row.last_received_at ? metaItem('Son teslim', formatDate(row.last_received_at)) : null),
      h('div', { class: 'actions' },
        button('Seansları incele', (event) => focusReviewDialog(row, event.currentTarget), 'primary'),
        button('Kimliği kopyala', () => copyText(row.user_id, 'Kullanıcı kimliği')),
        button('Yasakla', () => banDialog({ userId: row.user_id, name: row.username }), 'danger')));
  }

  /**
   * Seans listesi + seçip geçersiz sayma. Çakışanlar önceden SEÇİLİ GELMEZ:
   * bir çakışmanın iki tarafından hangisinin sahte olduğuna admin karar verir
   * ("Çakışanları seç" ikisini birden seçer, biri bırakılmalı).
   */
  async function focusReviewDialog(row, trigger) {
    setBusy(trigger, true, 'Yükleniyor…');
    let sessions;
    try {
      sessions = await rpc('admin_user_focus_sessions', {
        p_user_id: row.user_id,
        p_days: Math.max(state.focusDays, 14),
      });
    } catch (err) {
      toast(errorText(err), 'error');
      return;
    } finally {
      if (trigger.isConnected) setBusy(trigger, false);
    }

    const STATUS = {
      overlap: ['Kapıda reddedildi', 'chip-danger'],
      admin_revoked: ['Geri alındı', 'chip-soft'],
      superseded: ['Başka cihazda devralındı', 'chip-soft'],
    };
    const boxes = [];
    const items = sessions.map((s) => {
      const active = s.status === 'active';
      const lag = s.lag_minutes ?? 0;
      const box = active
        ? h('input', { type: 'checkbox', id: `fs-${s.session_id}`, value: s.session_id })
        : null;
      if (box) boxes.push({ box, overlaps: s.overlaps });
      const [statusLabel, statusTone] = STATUS[s.status] ?? [null, ''];
      const [proofLabel, proofTone] = CLOCK_PROOF[s.clock_proof] ?? [null, ''];
      // Kanıtlı seansta sunucu bitişi kendi saatiyle yazar; istemcinin beyanı
      // bundan ne kadar saptıysa kullanıcının saati o kadar kaymıştı.
      const skew = s.client_skew_minutes ?? 0;
      return h('li', { class: 'session-row' },
        h(active ? 'label' : 'div', { class: 'check', for: active ? `fs-${s.session_id}` : null },
          box,
          h('span', { text: `${formatShort(s.completed_at)} · ${minutesLabel(s.minutes)}` })),
        h('span', { class: 'chips' },
          s.overlaps ? h('span', { class: 'chip chip-small chip-danger', text: 'Çakışıyor' }) : null,
          active && lag > 180
            ? h('span', { class: 'chip chip-small chip-warn', text: `${minutesLabel(lag)} geç geldi` })
            : null,
          active && lag < -3
            ? h('span', { class: 'chip chip-small chip-warn', text: 'Gelecek tarihli' })
            : null,
          proofLabel ? h('span', { class: `chip chip-small ${proofTone}`, text: proofLabel }) : null,
          active && s.clock_proof === 'verified' && Math.abs(skew) > 10
            ? h('span', {
              class: 'chip chip-small chip-warn',
              text: `Cihaz saati ${minutesLabel(Math.abs(skew))} ${skew > 0 ? 'ileri' : 'geri'}`,
              title: 'İstemcinin beyan ettiği bitiş ile kanıtlanan gerçek bitiş arasındaki fark.',
            })
            : null,
          statusLabel ? h('span', { class: `chip chip-small ${statusTone}`, text: statusLabel }) : null));
    });

    const reason = textArea('focus-reason', 'Gerekçe', {
      required: true,
      maxLength: 300,
      help: 'İşlem kaydında görünür; kullanıcıya gösterilmez.',
    });
    const selectOverlaps = button('Çakışanları seç', () => {
      for (const { box, overlaps } of boxes) box.checked = overlaps;
    }, 'ghost', { class: 'btn btn-ghost btn-small' });

    openDialog({
      title: `${row.username} · odak seansları`,
      intro: 'Seçilen seansların dakikası sıralamadan, bitkisi bahçeden, kazandırdığı coin bakiyeden düşülür. '
        + 'Seansın kimliği engellenir; uygulama yeniden göndermeye çalışsa da geri gelmez. XP/seviye değişmez.',
      size: 'wide',
      fields: [
        boxes.some((b) => b.overlaps) ? selectOverlaps : null,
        items.length
          ? h('ol', { class: 'session-list' }, items)
          : emptyState('Bu dönemde seans yok.'),
        reason.wrap,
      ],
      confirmText: 'Seçilenleri geçersiz say',
      tone: 'danger',
      onConfirm: async () => {
        const ids = boxes.filter(({ box }) => box.checked).map(({ box }) => box.value);
        if (!ids.length) throw new UserError('Önce en az bir seans seç.');
        const text = reason.input.value.trim();
        if (!text) throw new UserError('Gerekçe zorunlu.');
        const [result] = await rpc('admin_revoke_focus_sessions', {
          p_user_id: row.user_id,
          p_session_ids: ids,
          p_reason: text,
        });
        toast(`${result?.sessions ?? ids.length} seans geçersiz sayıldı · `
          + `${minutesLabel(result?.minutes ?? 0)} · ${result?.coins ?? 0} coin`);
        afterMutation();
      },
    });
  }

  // ─── Bahçe işaretleri (bomba) ─────────────────────────────────────────────

  const MARK_DAYS = [[30, '30 gün'], [90, '90 gün'], [365, '1 yıl']];
  // Sunucu ikizi `garden_tamper_marks_source_check`.
  const MARK_SOURCES = {
    client_clock: ['İstemci bildirdi', 'chip-danger',
      'Seans sırasında saat ileri alındı ve sunucu saatiyle doğrulandı.'],
    server_too_fast: ['Sunucu: çok hızlı', 'chip-danger',
      'Sunucu defterine göre seans süresi dolmadan bitirildi (eski sürüm ya da değiştirilmiş istemci).'],
  };

  async function loadMarks() {
    const token = ++viewToken;
    const segmented = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Dönem' },
      MARK_DAYS.map(([days, label]) => h('button', {
        type: 'button',
        class: 'seg',
        'aria-pressed': String(state.markDays === days),
        text: label,
        onclick: () => {
          if (state.markDays === days) return;
          state.markDays = days;
          loadMarks();
        },
      })));
    const list = h('div', { class: 'list', 'aria-busy': 'true' }, h('p', { class: 'muted', text: 'Yükleniyor…' }));
    view().replaceChildren(
      viewHeader('Bahçe işaretleri', segmented, button('Yenile', () => loadMarks())),
      h('p', {
        class: 'muted small',
        text: 'Saat ileri alarak seans uydurmaya çalışanların bahçesine düşen bombalar. İşaret 1 yıl sonra '
          + 'kendiliğinden kalkar. Yanlış pozitif olduğunu düşünüyorsan kaldır: bahçeden hemen çıkar, '
          + 'seans yine geçersiz kalır. Gerekçe işlem kaydına yazılır.',
      }),
      list);

    let rows;
    try {
      rows = await rpc('admin_list_garden_marks', { p_days: state.markDays });
    } catch (err) {
      if (token === viewToken) list.replaceChildren(errorState(err, () => loadMarks()));
      return;
    }
    if (token !== viewToken) return;
    list.removeAttribute('aria-busy');
    list.replaceChildren(...(rows.length
      ? rows.map(markCard)
      : [emptyState('Bu dönemde işaret yok.')]));
  }

  function markCard(row) {
    const [sourceLabel, sourceTone, sourceHint] = MARK_SOURCES[row.source]
      ?? [row.source, 'chip-soft', ''];
    const removed = Boolean(row.removed_at);
    const expired = !removed && new Date(row.expires_at) <= new Date();
    return h('article', { class: 'card' },
      h('div', { class: 'chips' },
        h('strong', { class: 'name', text: row.username ?? 'Silinmiş hesap' }),
        h('span', { class: `chip chip-small ${sourceTone}`, text: sourceLabel, title: sourceHint }),
        removed ? h('span', { class: 'chip chip-small chip-done', text: 'Kaldırıldı' }) : null,
        expired ? h('span', { class: 'chip chip-small chip-soft', text: 'Süresi doldu' }) : null),
      h('p', { class: 'muted small' },
        `Düştü: ${formatDate(row.created_at)} · Kalkış: ${formatDate(row.expires_at)}`),
      removed || expired
        ? null
        : h('div', { class: 'actions' },
          button('İşareti kaldır', () => removeMarkDialog(row), 'ghost',
            { class: 'btn btn-ghost btn-small' })));
  }

  function removeMarkDialog(row) {
    const reason = textArea('mark-reason', 'Gerekçe', {
      required: true,
      maxLength: 300,
      help: 'İşlem kaydında görünür; kullanıcıya gösterilmez.',
    });
    openDialog({
      title: `${row.username ?? 'Kullanıcı'} · bahçe işareti`,
      intro: 'Bomba kullanıcının ve ziyaretçilerin bahçesinden hemen kalkar. Geçersiz sayılan seans '
        + '(dakika, bitki, coin) geri gelmez.',
      fields: [reason.wrap],
      confirmText: 'İşareti kaldır',
      tone: 'danger',
      onConfirm: async () => {
        const text = reason.input.value.trim();
        if (!text) throw new UserError('Gerekçe zorunlu.');
        await rpc('admin_remove_garden_mark', { p_mark_id: row.id, p_reason: text });
        toast('Bahçe işareti kaldırıldı');
        afterMutation();
      },
    });
  }

  // ─── Güncelleme kapısı ────────────────────────────────────────────────────

  const UPDATE_GATE_KINDS = {
    user_report: ['Kullanıcı bildirdi', 'chip-warn',
      'Kullanıcı güncelleme ekranında “Sorun bildir”e bastı. Mağaza açılıp hata gösteriyor olabilir '
      + '(ülke dışı mağaza, kademeli yayın…).'],
    store_open_failed: ['Mağaza açılamadı', 'chip-soft',
      'Uygulama mağaza sayfasını hiç açamadı (mağaza uygulaması yok ya da engelli).'],
  };

  const UPDATE_GATE_REASONS = {
    no_update_button: 'Mağazada “Güncelle” düğmesi yok',
    store_error: 'Mağaza hata veriyor',
    updated_still_here: 'Güncelledim ama ekran hâlâ çıkıyor',
    store_not_opening: 'Mağaza açılmıyor',
    other: 'Başka bir şey',
  };

  // Uygulamayı yükleyen mağazanın paket adı → okunur ad.
  const INSTALLER_STORES = {
    'com.android.vending': 'Google Play',
    'com.google.android.feedback': 'Google Play',
    'com.huawei.appmarket': 'Huawei AppGallery',
    'com.sec.android.app.samsungapps': 'Samsung Galaxy Store',
    'com.xiaomi.mipicks': 'Xiaomi GetApps',
    'com.apple': 'App Store',
    'com.apple.testflight': 'TestFlight',
    'com.apple.simulator': 'Simülatör',
    none: 'Mağaza dışı (APK / Xcode)',
  };
  const PLAY_INSTALLERS = new Set(['com.android.vending', 'com.google.android.feedback']);
  // Flutter'ın minSdk'si ve iOS dağıtım hedefi (pomi/android, ios/Runner).
  const MIN_ANDROID_SDK = 24;
  const MIN_IOS_MAJOR = 15;

  /**
   * Tanıdan muhtemel nedeni çıkarır: [başlık, ton, ne yapılmalı].
   * Sıra önemlidir: kesin işaretler (APK, eski cihaz) belirsizlerden önce.
   */
  function diagnoseUpdateGate(row) {
    const d = row.diagnostics ?? {};
    const store = d.installer_store;
    const isAndroid = row.platform === 'android';
    if (d.physical === false) {
      return ['Emülatör / simülatör', 'chip-soft', 'Gerçek cihaz değil; büyük olasılıkla test.'];
    }
    if (isAndroid && d.sdk_int && d.sdk_int < MIN_ANDROID_SDK) {
      return ['Cihaz yeni sürümü desteklemiyor', 'chip-danger',
        `Android SDK ${d.sdk_int} < ${MIN_ANDROID_SDK}. Play güncellemeyi göstermez; min_build bu cihaz için aşılamaz.`];
    }
    const iosMajor = !isAndroid ? parseInt(String(d.os_version ?? '').replace(/^iOS\s*/, ''), 10) : NaN;
    if (!isAndroid && iosMajor && iosMajor < MIN_IOS_MAJOR) {
      return ['Cihaz yeni sürümü desteklemiyor', 'chip-danger', `iOS ${iosMajor} < ${MIN_IOS_MAJOR}.`];
    }
    if (store === 'none') {
      return ['Mağaza dışından yüklenmiş', 'chip-danger',
        isAndroid
          ? 'APK ile kurulmuş: Play bu kurulumu güncelleyemez ("Güncelle" çıkmaz). Uygulamayı silip Play\'den kurmalı (giriş yaparsa veriler gelir).'
          : 'Xcode/kurumsal kurulum: App Store güncelleyemez.'];
    }
    if (store === 'com.apple.testflight') {
      return ['TestFlight kurulumu', 'chip-warn',
        'App Store bu kurulumu güncellemez; TestFlight\'tan güncel build ya da App Store\'dan yeniden kurulum.'];
    }
    if (isAndroid && store && !PLAY_INSTALLERS.has(store)) {
      return [`${INSTALLER_STORES[store] ?? store} kurulumu`, 'chip-danger',
        'Play dışı bir mağazadan kurulmuş; o mağazada yeni sürüm yoksa güncellenemez. Silip Play\'den kurmalı.'];
    }
    if (d.store_result === 'failed') {
      return ['Mağaza uygulaması açılamadı', 'chip-danger',
        `Cihazda mağaza yok, devre dışı ya da engelli. Hata: ${d.store_error ?? '—'}`];
    }
    if (row.reason === 'updated_still_here') {
      return ['Güncelleme kurulmamış', 'chip-warn',
        'Rapor hâlâ eski build\'den geldi: indirme bitmemiş/askıda ya da ikinci bir kopya (iş profili, ikinci kullanıcı) açılıyor.'];
    }
    if (row.reason === 'no_update_button') {
      return ['Mağaza güncellemeyi göstermiyor', 'chip-warn',
        isAndroid
          ? 'Play önbelleği ya da kademeli yayın. Play Console\'da yayın %100 mü bak; kullanıcı Play Store önbelleğini temizlemeli.'
          : 'App Store önbelleği ya da sürüm bu ülkede henüz yok. Hesap ülkesini ve yayın durumunu kontrol et.'];
    }
    if (row.reason === 'store_error') {
      return ['Mağaza hata veriyor', 'chip-warn',
        isAndroid
          ? 'Play hesabı/ülke kısıtı ya da cihaz uyumsuzluğu (Play Console → Cihaz kataloğu). Nota bak.'
          : 'Büyük olasılıkla mağaza hesabının ülkesinde uygulama/sürüm yok. Nota bak.'];
    }
    if (row.reason === 'store_not_opening') {
      return ['Mağaza açılmıyor', 'chip-warn', 'Mağaza uygulaması açılıp hemen kapanıyor olabilir; nota bak.'];
    }
    return ['Belirsiz', 'chip-soft', 'Tanı kesin bir işaret vermiyor; nota ve mağazada kalma süresine bak.'];
  }

  async function loadUpdateGate() {
    const token = ++viewToken;
    const details = h('div', { class: 'list', 'aria-busy': 'true' }, h('p', { class: 'muted', text: 'Yükleniyor…' }));
    const list = h('div', { class: 'list', 'aria-busy': 'true' }, h('p', { class: 'muted', text: 'Yükleniyor…' }));
    view().replaceChildren(
      viewHeader('Güncelleme kapısı', button('Yenile', () => loadUpdateGate())),
      h('p', {
        class: 'muted small',
        text: 'Zorunlu güncelleme ekranını geçemeyen kullanıcılar (son 14 gün). Yeni sürümler raporla birlikte '
          + 'nedeni ve cihaz tanısını gönderir; “Muhtemel neden” bu tanıdan çıkarılır. Düzeltme genellikle '
          + 'kullanıcıya yol göstermek, app_config.min_build_number’ı düşürmek ya da mağaza yayınını düzeltmektir.',
      }),
      h('h3', { class: 'ban-section-title', text: 'Tanılı raporlar' }),
      details,
      h('h3', { class: 'ban-section-title', text: 'Günlük sayaç (tüm sürümler)' }),
      list);

    const [detailRes, aggRes, resolutionRes] = await Promise.allSettled([
      rpc('admin_list_update_gate_report_details', { p_days: 14 }),
      rpc('admin_list_update_gate_reports', { p_days: 14 }),
      rpc('admin_update_gate_resolutions', { p_days: 14 }),
    ]);
    if (token !== viewToken) return;

    details.removeAttribute('aria-busy');
    if (detailRes.status === 'fulfilled') {
      // Durum alınamazsa (RPC henüz yoksa) kartlar etiketsiz gösterilir.
      const resolutions = new Map(resolutionRes.status === 'fulfilled'
        ? resolutionRes.value.map((item) => [item.report_id, item])
        : []);
      details.replaceChildren(...(detailRes.value.length
        ? detailRes.value.map((row) => updateGateDetailCard(row, resolutions.get(row.id)))
        : [emptyState('Son 14 günde tanılı rapor yok.')]));
    } else {
      details.replaceChildren(errorState(detailRes.reason, () => loadUpdateGate()));
    }

    list.removeAttribute('aria-busy');
    if (aggRes.status === 'fulfilled') {
      list.replaceChildren(...(aggRes.value.length
        ? aggRes.value.map(updateGateCard)
        : [emptyState('Son 14 günde bildirim yok.')]));
    } else {
      list.replaceChildren(errorState(aggRes.reason, () => loadUpdateGate()));
    }
  }

  function updateGateStatusChip(resolution) {
    if (!resolution) return null;
    if (resolution.updated_version) {
      return h('span', {
        class: 'chip chip-small chip-ok',
        text: `Güncelledi · ${resolution.updated_version.split('+')[0]}`,
        title: `Güncel sürümde ilk görülme: ${formatDate(resolution.updated_at)}`,
      });
    }
    return h('span', {
      class: 'chip chip-small chip-danger',
      text: 'Güncelleme görülmedi',
      title: 'Rapordan sonra güncel sürümden olay gelmedi. Kullanıcı henüz açmamış ya da analitiği kapalı olabilir.',
    });
  }

  function updateGateDetailCard(row, resolution) {
    const d = row.diagnostics ?? {};
    const [kindLabel, kindTone] = UPDATE_GATE_KINDS[row.kind] ?? [row.kind, 'chip-soft'];
    const [causeLabel, causeTone, causeHint] = diagnoseUpdateGate(row);
    const store = d.installer_store ? (INSTALLER_STORES[d.installer_store] ?? d.installer_store) : '—';
    const storeVisit = [
      d.store_result ? { opened: 'mağaza açıldı', web: 'yalnız web açıldı', failed: 'açılamadı' }[d.store_result] ?? d.store_result : 'hiç denenmedi',
      d.store_away_seconds != null ? `${d.store_away_seconds} sn kaldı` : null,
      d.store_taps ? `${d.store_taps} deneme` : null,
    ].filter(Boolean).join(' · ');
    return h('article', { class: 'card' },
      h('div', { class: 'chips' },
        h('strong', {
          class: 'name',
          text: `${row.platform === 'ios' ? 'iOS' : 'Android'} · build ${row.build_number}`
            + (row.min_build != null ? ` → ${row.min_build}` : ''),
        }),
        h('span', { class: `chip chip-small ${kindTone}`, text: kindLabel }),
        row.country ? h('span', { class: 'chip chip-small chip-soft', text: row.country }) : null,
        row.install_report_count > 1
          ? h('span', { class: 'chip chip-small chip-soft', text: `aynı cihazdan ${row.install_report_count} rapor` })
          : null,
        updateGateStatusChip(resolution)),
      h('p', null,
        h('span', { class: `chip ${causeTone}`, text: `Muhtemel neden: ${causeLabel}` })),
      h('p', { class: 'muted small', text: causeHint }),
      h('dl', { class: 'meta' },
        metaItem('Kullanıcının seçtiği', row.reason ? (UPDATE_GATE_REASONS[row.reason] ?? row.reason) : '— (otomatik)'),
        metaItem('Yükleyen mağaza', store),
        metaItem('Cihaz', [d.device, d.os_version].filter(Boolean).join(' · ') || '—'),
        metaItem('Mağaza ziyareti', storeVisit),
        metaItem('Ekranda', d.screen_seconds == null ? '—' : d.screen_seconds < 90 ? `${d.screen_seconds} sn` : formatSpan(d.screen_seconds * 1000)),
        metaItem('Dil · saat dilimi', [d.locale, d.time_zone].filter(Boolean).join(' · ') || '—'),
        metaItem('Kullanıcı', row.username ?? (row.user_id ? row.user_id : 'oturum yok')),
        metaItem('Zaman', formatDate(row.created_at))),
      row.note ? h('p', { class: 'small', text: `Not: “${row.note}”` }) : null,
      d.store_error ? h('p', { class: 'muted small', text: `Mağaza hatası: ${d.store_error}` }) : null,
      d.app_error || d.device_error
        ? h('p', { class: 'muted small', text: `Tanı hatası: ${d.app_error ?? ''} ${d.device_error ?? ''}` })
        : null);
  }

  function updateGateCard(row) {
    const [kindLabel, kindTone, kindHint] = UPDATE_GATE_KINDS[row.kind] ?? [row.kind, 'chip-soft', ''];
    return h('article', { class: 'card' },
      h('div', { class: 'chips' },
        h('strong', { class: 'name', text: `${row.platform === 'ios' ? 'iOS' : 'Android'} · build ${row.build_number}` }),
        h('span', { class: `chip chip-small ${kindTone}`, text: kindLabel, title: kindHint }),
        row.country ? h('span', { class: 'chip chip-small chip-soft', text: row.country }) : null,
        h('span', { class: 'chip chip-small chip-soft', text: `${row.report_count} kez` })),
      h('p', { class: 'muted small' },
        `Gün: ${row.day} · İlk: ${formatDate(row.first_seen_at)} · Son: ${formatDate(row.last_seen_at)}`),
      row.last_detail ? h('p', { class: 'muted small', text: `Ayrıntı: ${row.last_detail}` }) : null);
  }

  // ─── Ülkeler ──────────────────────────────────────────────────────────────

  const countryNames = new Intl.DisplayNames(['tr'], { type: 'region' });
  const countryName = (code) => {
    try { return countryNames.of(code) ?? code; } catch { return code; }
  };
  const countText = (n) => Number(n).toLocaleString('tr-TR');
  // Renk kademesi: 1–9, 10–99, 100–999, 1000+.
  const countLevel = (n) => Math.min(4, String(Math.max(1, Number(n))).length);

  async function loadCountries() {
    const token = ++viewToken;
    const body = h('div', { class: 'stack', 'aria-busy': 'true' }, h('p', { class: 'muted', text: 'Yükleniyor…' }));
    view().replaceChildren(
      viewHeader('Ülkeler', button('Yenile', () => loadCountries())),
      h('p', {
        class: 'muted small',
        text: 'Kayıtlı hesaplar, profildeki ülkeye göre. Ülke belirlenmemiş hesaplar varsayılan olarak Türkiye '
          + 'sayılır; bu yüzden şehir seçmiş olanlar (ülkesi kesin) ayrıca gösterilir.',
      }),
      body);

    let rows;
    try {
      rows = await rpc('admin_country_counts');
    } catch (err) {
      if (token === viewToken) body.replaceChildren(errorState(err, () => loadCountries()));
      return;
    }
    if (token !== viewToken) return;
    body.removeAttribute('aria-busy');

    const total = rows.reduce((sum, row) => sum + Number(row.total), 0);
    const table = h('table', { class: 'country-table' },
      h('thead', null, h('tr', null,
        ['Ülke', 'Kullanıcı', 'Pay', 'Şehir seçmiş'].map((text) => h('th', { scope: 'col', text })))),
      h('tbody', null, rows.map((row) => h('tr', null,
        h('th', { scope: 'row', text: countryName(row.country_code) }),
        h('td', { text: countText(row.total) }),
        h('td', { text: total ? `%${(Number(row.total) * 100 / total).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}` : '—' }),
        h('td', { text: countText(row.with_city) })))));
    const map = worldMap(rows);
    body.replaceChildren(
      h('p', null, h('strong', { text: `${countText(total)} hesap · ${rows.length} ülke` })),
      ...(map ? [map] : []),
      h('div', { class: 'card' }, rows.length ? table : emptyState('Kayıt yok.')));
  }

  /** world-map.js yüklüyse ({ viewBox, countries: { TR: { d, x, y } } }) harita çizer. */
  function worldMap(rows) {
    const world = window.POMI_WORLD;
    if (!world) return null;
    const byCode = new Map(rows.map((row) => [row.country_code, Number(row.total)]));
    const svg = (tag, attrs, text) => {
      const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
      if (text !== undefined) el.textContent = text;
      return el;
    };
    const root = svg('svg', { viewBox: world.viewBox, class: 'world-map', role: 'img', 'aria-label': 'Ülkelere göre kullanıcı haritası; sayılar aşağıdaki tabloda' });
    const labels = [];
    for (const [code, shape] of Object.entries(world.countries)) {
      const n = byCode.get(code);
      const path = svg('path', { d: shape.d, class: n ? `land level-${countLevel(n)}` : 'land' });
      path.append(svg('title', {}, `${countryName(code)}: ${countText(n ?? 0)}`));
      root.append(path);
      if (n) labels.push(svg('text', { x: shape.x, y: shape.y, class: 'map-label' }, countText(n)));
    }
    root.append(...labels);
    return h('div', { class: 'card' }, root);
  }

  // ─── İşlem kaydı ──────────────────────────────────────────────────────────

  function actionDetails(row) {
    const details = row.details ?? {};
    if (row.action.startsWith('announcement_')) {
      if (!details.title) return '';
      // Kanal bilgisi migration öncesi kayıtlarda yok; o zaman yazılmaz.
      return details.platforms
        ? `“${details.title}” · ${channelLabel(details.platforms)}`
        : `“${details.title}”`;
    }
    if (row.action === 'ban') {
      let scopesDesc = '';
      if (details.scopes?.length && !details.scopes.includes('all')) {
        const names = details.scopes.map((s) => BAN_SCOPES.find((x) => x.id === s)?.label ?? s).join(', ');
        scopesDesc = `[${names}] `;
      }
      const resetNote = details.reset_username ? ' · İsim sıfırlandı' : '';
      const closeNote = details.close_rooms ? ' · Odalar kapatıldı' : '';
      return `${scopesDesc}${durationLabel(details.hours ?? null)} · ${details.reason ?? ''}${resetNote}${closeNote}`;
    }
    if (row.action.startsWith('share_')) {
      return [details.video_url, details.reason, details.days ? `${details.days} gün` : null]
        .filter(Boolean).join(' · ');
    }
    if (row.action === 'garden_mark_remove') {
      return details.reason ? `Gerekçe: ${details.reason}` : '';
    }
    if (row.action === 'focus_revoke') {
      return `${details.sessions ?? 0} seans · ${minutesLabel(details.minutes ?? 0)} · `
        + `${details.coins ?? 0} coin geri alındı · ${details.reason ?? ''}`;
    }
    if (row.action === 'season_reward_revoke' || row.action === 'season_compensation') {
      return `${details.season ?? ''} · ${details.coins ?? 0} coin · ${details.reason ?? ''}`;
    }
    return details.note ? `Not: ${details.note}` : '';
  }

  async function loadLog() {
    const token = ++viewToken;
    const list = h('ol', { class: 'log', 'aria-busy': 'true' }, h('li', { class: 'muted', text: 'Yükleniyor…' }));
    view().replaceChildren(
      viewHeader('İşlem kaydı', button('Yenile', () => loadLog())),
      h('p', { class: 'muted small', text: 'Son 200 admin işlemi. Kayıtlar 1 yıl saklanır.' }),
      list);

    let rows;
    try {
      rows = await rpc('admin_recent_actions', { p_limit: 200 });
    } catch (err) {
      if (token === viewToken) list.replaceChildren(h('li', null, errorState(err, () => loadLog())));
      return;
    }
    if (token !== viewToken) return;
    list.removeAttribute('aria-busy');
    if (!rows.length) {
      list.replaceChildren(h('li', null, emptyState('Henüz işlem yok.')));
      return;
    }
    list.replaceChildren(...rows.map((row) => {
      const details = actionDetails(row);
      return h('li', { class: 'log-row' },
        h('time', { datetime: row.created_at, text: formatShort(row.created_at) }),
        h('div', { class: 'log-main' },
          h('strong', { text: ACTIONS[row.action] ?? row.action }),
          row.target_name ? ` · ${row.target_name}` : '',
          details ? h('p', { class: 'muted small', text: details }) : null),
        h('span', { class: 'muted small', text: row.admin_name }));
    }));
  }

  // ─── Paylaşım ödülü ───────────────────────────────────────────────────────

  const SHARE_STATUS = {
    pending: ['Bekliyor', 'chip chip-warn'],
    approved: ['Onaylandı', 'chip chip-ok'],
    rejected: ['Reddedildi', 'chip chip-done'],
    revoked: ['Geri alındı', 'chip chip-danger'],
  };
  const PLATFORMS = { tiktok: 'TikTok', instagram: 'Instagram', youtube: 'YouTube' };
  // Hazır gerekçeler kullanıcıya uygulamada aynen gösterilir.
  const SHARE_REASONS = [
    'Açıklamada “Pomi” adı yok.',
    'Açıklamada kodun görünmüyor.',
    'Açıklamada #işbirliği etiketi yok.',
    'Hesap herkese açık değil ya da video açılmıyor.',
    'Takipçi sayısı 200’ün altında.',
    'Hesap gerçek bir kullanıcı hesabı gibi görünmüyor.',
    'Story ya da Pomi ile ilgisiz içerik kabul edilmiyor.',
  ];

  function setShareCount(count) {
    const badge = document.getElementById('share-count');
    if (!badge) return;
    badge.textContent = String(count);
    badge.setAttribute('aria-label', `${count} bekleyen başvuru`);
    badge.hidden = count === 0;
  }

  async function refreshShareCount() {
    try {
      const rows = await rpc('admin_list_share_submissions', { p_status: 'pending', p_limit: 500 });
      setShareCount(rows.length);
    } catch {
      // Sayaç kritik değil (göç push edilmeden fonksiyon yoktur).
    }
  }

  async function loadShare() {
    const token = ++viewToken;
    const status = state.shareStatus ?? 'pending';
    const filters = [['pending', 'Bekleyen'], ['approved', 'Onaylı'], ['all', 'Tümü']];
    const segmented = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Durum' },
      filters.map(([id, label]) => h('button', {
        type: 'button',
        class: 'seg',
        'aria-pressed': String(status === id),
        text: label,
        onclick: () => { state.shareStatus = id; loadShare(); },
      })));
    const campaignBox = h('div', { class: 'card' }, h('p', { class: 'muted', text: 'Yükleniyor…' }));
    const list = h('div', { class: 'list', 'aria-busy': 'true' }, h('p', { class: 'muted', text: 'Yükleniyor…' }));
    view().replaceChildren(
      viewHeader('Paylaşım ödülü', segmented, button('Yenile', () => loadShare())),
      campaignBox,
      list);

    let campaign;
    let rows;
    try {
      [[campaign], rows] = await Promise.all([
        rpc('admin_share_campaign'),
        rpc('admin_list_share_submissions', { p_status: status, p_limit: 200 }),
      ]);
    } catch (err) {
      if (token === viewToken) {
        campaignBox.replaceChildren();
        list.replaceChildren(errorState(err, () => loadShare()));
      }
      return;
    }
    if (token !== viewToken) return;
    setShareCount(Number(campaign?.pending ?? 0));
    state.shareRewardDays = campaign?.reward_days ?? 30;

    const running = campaign && new Date(campaign.ends_at) > new Date();
    campaignBox.replaceChildren(
      h('p', {
        text: running
          ? `Kampanya açık · son başvuru ${formatDate(campaign.ends_at)}`
          : campaign
            ? `Kampanya kapalı (bitiş ${formatDate(campaign.ends_at)})`
            : 'Henüz kampanya açılmadı.',
      }),
      h('p', {
        class: 'muted small',
        text: `Yalnız Android · ülke: hepsi · ödül ${state.shareRewardDays} gün · en az 200 takipçi. `
          + 'Android sürümü Play’de yayınlanınca bitişi bugünden 1 hafta sonraya al. Duyurusunu '
          + 'yalnız Android kanalına gönder.',
      }),
      h('div', { class: 'actions' },
        running
          ? [
            button('Bitişi bugünden 1 hafta sonraya al', () => shareCampaignDialog(true, true), 'primary'),
            button('Başvuruları kapat', () => shareCampaignDialog(false), 'warn'),
          ]
          : [
            button('Kampanyayı başlat (30 gün PRO)', () => shareCampaignDialog(true), 'primary'),
            button('Kampanyayı başlat (14 gün PRO)', () => shareCampaignDialog(true, false, 14)),
          ]));

    list.removeAttribute('aria-busy');
    list.replaceChildren(...(rows.length
      ? rows.map((row) => shareCard(row))
      : [emptyState(status === 'pending' ? 'Bekleyen başvuru yok. 🎉' : 'Kayıt yok.')]));
  }

  function shareCard(row) {
    const [label, tone] = SHARE_STATUS[row.status] ?? [row.status, 'chip'];
    // Sunucu yalnız bilinen https adreslerini kabul ediyor; yine de şema denetlenir.
    const link = String(row.video_url).startsWith('https://')
      ? h('a', { href: row.video_url, target: '_blank', rel: 'noopener noreferrer', text: row.video_url })
      : row.video_url;
    const meta = h('dl', { class: 'meta' },
      metaItem('Video', link),
      metaItem('Hesap', `${PLATFORMS[row.platform] ?? row.platform} · @${row.handle} · beyan ${row.followers} takipçi`),
      metaItem('Açıklamada olmalı', h('strong', { text: `Pomi · ${row.code} · #işbirliği` })),
      metaItem('Kullanıcı', `${row.username ?? '—'} · ${row.email ?? '—'}`),
      metaItem('Gönderim', `${formatDate(row.submitted_at)} · ${row.attempts}. deneme`),
      row.granted_until ? metaItem('PRO bitişi', formatDate(row.granted_until)) : null,
      row.reject_reason ? metaItem('Gerekçe', row.reject_reason) : null);

    const actions = h('div', { class: 'actions' });
    if (row.status === 'pending') {
      actions.append(
        button('Onayla, PRO aç', () => shareReviewDialog(row, 'approve'), 'primary'),
        button('Reddet', () => shareReviewDialog(row, 'reject'), 'warn'));
    } else if (row.status === 'approved') {
      actions.append(button('PRO’yu geri al', () => shareReviewDialog(row, 'revoke'), 'danger'));
    }
    return h('article', { class: 'card case' },
      h('div', { class: 'chips' }, h('span', { class: tone, text: label })), meta, actions);
  }

  function shareReviewDialog(row, action) {
    const needsReason = action !== 'approve';
    const reason = textArea('share-reason', 'Gerekçe (kullanıcıya gösterilir)', { required: needsReason, maxLength: 300 });
    const presets = h('div', { class: 'presets' }, SHARE_REASONS.map((text) => h('button', {
      type: 'button', class: 'chip chip-button', text, onclick: () => { reason.input.value = text; },
    })));
    const copy = {
      approve: {
        title: 'Başvuru onaylansın mı?',
        intro: 'Kontrol et: hesap herkese açık ve gerçek, en az 200 takipçi, story değil, '
          + `açıklamada Pomi, ${row.code} ve #işbirliği var. Onaylayınca ${state.shareRewardDays ?? 30} gün PRO açılır.`,
        confirm: 'Onayla',
        tone: 'primary',
        done: 'PRO açıldı',
      },
      reject: { title: 'Başvuru reddedilsin mi?', intro: 'Kullanıcı düzeltip tekrar gönderebilir (toplam 3 hak).', confirm: 'Reddet', tone: 'warn', done: 'Reddedildi' },
      revoke: { title: 'Hediye PRO geri alınsın mı?', intro: 'Video kaldırıldıysa ya da kural ihlali varsa. Gerçek aboneliği etkilenmez.', confirm: 'Geri al', tone: 'danger', done: 'PRO geri alındı' },
    }[action];

    openDialog({
      title: copy.title,
      intro: copy.intro,
      fields: needsReason ? [presets, reason.wrap] : [],
      confirmText: copy.confirm,
      tone: copy.tone,
      onConfirm: async () => {
        const text = reason.input.value.trim();
        if (needsReason && !text) throw new UserError('Gerekçe yaz.');
        await rpc('admin_review_share_submission', {
          p_id: row.id,
          p_action: action,
          p_reason: needsReason ? text : null,
        });
        toast(copy.done);
        loadShare();
      },
    });
  }

  function shareCampaignDialog(start, running = false, rewardDays = state.shareRewardDays ?? 30) {
    // Süren kampanyada ödül süresi korunur; yenisinde düğmedeki değer kullanılır.
    const days = !running && rewardDays !== 14 ? 30 : rewardDays;
    openDialog({
      title: !start
        ? 'Başvurular kapatılsın mı?'
        : running ? 'Bitiş bugünden 1 hafta sonraya alınsın mı?' : `${days} gün PRO ödüllü kampanya başlasın mı?`,
      intro: start
        ? 'Uygun kullanıcılar Ayarlar’da kampanya kartını görür. Başvuru 7 gün sonra, gece yarısı kapanır.'
        : 'Yeni başvuru alınmaz; bekleyenleri yine inceleyebilirsin.',
      fields: [],
      confirmText: !start ? 'Kapat' : running ? 'Uzat' : 'Başlat',
      tone: start ? 'primary' : 'warn',
      onConfirm: async () => {
        await rpc(start ? 'admin_start_share_campaign' : 'admin_end_share_campaign',
          start ? { p_days: 7, p_reward_days: days } : {});
        toast(start ? 'Kampanya güncellendi' : 'Başvurular kapatıldı');
        loadShare();
      },
    });
  }

  // ─── Duyurular ────────────────────────────────────────────────────────────

  function kindChip(kind) {
    const [, label, tone] = ANNOUNCEMENT_KINDS.find(([id]) => id === kind) ?? [kind, kind, ''];
    return h('span', { class: `chip ${tone}`.trim(), text: label });
  }

  async function loadAnnouncements() {
    const token = ++viewToken;
    const list = h('div', { class: 'list', 'aria-busy': 'true' }, h('p', { class: 'muted', text: 'Yükleniyor…' }));
    view().replaceChildren(
      viewHeader('Duyurular',
        button('Yenile', () => loadAnnouncements()),
        button('Yeni duyuru', () => announcementDialog(null), 'primary')),
      h('p', {
        class: 'muted small',
        text: 'Uygulamada sayaç ekranındaki raydan, zil ikonuyla açılır. Okunmamış olanlar rozetle '
          + 'görünür. Push bildirimi gönderilmez. Her duyuru iOS, Android ya da ikisine birden gider; '
          + 'tek kanala gitmiş olanı kartından diğer kanala da gönderebilirsin.',
      }),
      list);

    let rows;
    try {
      rows = await rpc('admin_list_announcements', { p_limit: 200 });
    } catch (err) {
      if (token === viewToken) list.replaceChildren(errorState(err, () => loadAnnouncements()));
      return;
    }
    if (token !== viewToken) return;
    list.removeAttribute('aria-busy');
    list.replaceChildren(...(rows.length ? rows.map(announcementCard) : [emptyState('Henüz duyuru yok.')]));
  }

  /**
   * Sunucudaki `platforms` dizisi → kanal kimliği. Dizi hiç yoksa (migration
   * henüz push edilmemiş) duyuru her iki platformda görünüyor demektir.
   */
  function channelId(platforms) {
    const set = new Set(platforms ?? ANNOUNCEMENT_CHANNELS[0][2]);
    const match = ANNOUNCEMENT_CHANNELS.find(([, , list]) => (
      list.length === set.size && list.every((platform) => set.has(platform))));
    return match?.[0] ?? 'all';
  }

  function channelLabel(platforms) {
    return ANNOUNCEMENT_CHANNELS.find(([id]) => id === channelId(platforms))?.[1] ?? '';
  }

  /** Duyurunun ulaşmadığı kanal; ikisine de ulaşıyorsa `null`. */
  function missingChannel(platforms) {
    const current = channelId(platforms);
    if (current === 'all') return null;
    return current === 'ios' ? 'android' : 'ios';
  }

  function announcementCard(row) {
    const scheduled = (toDate(row.published_at)?.getTime() ?? 0) > Date.now();
    const translations = row.translations ?? {};
    const tr = translations.tr ?? {};
    const others = Object.entries(translations).filter(([lang]) => lang !== 'tr');
    const resendTo = missingChannel(row.platforms);
    return h('article', { class: 'card announcement-card' },
      h('div', { class: 'announcement-header' },
        h('div', { class: 'chips' },
          kindChip(row.kind),
          h('span', {
            class: `chip chip-small${resendTo ? ' chip-soft' : ''}`,
            text: channelLabel(row.platforms),
          }),
          scheduled
            ? h('span', { class: 'chip chip-soft', text: `Zamanlandı · ${formatShort(row.published_at)}` })
            : h('span', { class: 'chip chip-ok', text: 'Yayında' }),
          others.length
            ? h('span', { class: 'chip chip-small', text: `+${others.length} dil` })
            : h('span', { class: 'chip chip-small', text: 'Yalnız TR' }),
          row.image_path ? h('span', { class: 'chip chip-small', text: 'Görselli' }) : null),
        h('div', { class: 'announcement-author', title: 'Duyuruyu oluşturan yönetici' },
          h('span', { class: 'author-icon', 'aria-hidden': 'true', text: '✍️' }),
          h('span', { class: 'author-label', text: 'Yazan:' }),
          h('strong', { class: 'author-name', text: row.author_name ?? '—' }))),
      // Boyutlar verildiği için görsel inmeden yer ayrılır (liste zıplamaz). Başlık hemen
      // altında olduğundan görsel süs sayılır: alt boş.
      row.image_path
        ? h('img', {
          class: 'announcement-image',
          src: announcementImageUrl(row.image_path),
          alt: '',
          width: row.image_width,
          height: row.image_height,
          loading: 'lazy',
          decoding: 'async',
        })
        : null,
      h('strong', { class: 'name announcement-title', text: tr.title ?? '' }),
      h('p', { class: 'announcement-body', text: tr.body ?? '' }),
      others.length
        ? h('details', null,
          h('summary', { text: 'Diğer diller' }),
          others.map(([lang, value]) => h('div', { class: 'stack' },
            h('strong', { text: `${langLabel(lang)}${value.machine ? ' (DeepL)' : ''}: ${value.title}` }),
            h('p', { class: 'announcement-body', text: value.body ?? '' }))))
        : null,
      h('dl', { class: 'meta' },
        metaItem('Duyuru saati', formatDate(row.published_at)),
        row.updated_at && row.updated_at !== row.created_at
          ? metaItem('Son düzenleme', formatDate(row.updated_at))
          : null),
      h('div', { class: 'actions' },
        // Tek kanala gitmiş duyuru için kısayol: içerik kopyalanıp eksik kanala
        // YENİ duyuru olarak yayınlanır (bkz. `announcementDialog` copy kipi).
        resendTo
          ? button(`${PLATFORM_DATIVE[resendTo]} da gönder`, () => announcementDialog(row, { copy: true }), 'primary')
          : null,
        button('Düzenle', () => announcementDialog(row)),
        button('Sil', () => deleteAnnouncementDialog(row), 'danger')));
  }

  // ─── Duyuru görseli ───────────────────────────────────────────────────────

  /** Görselin herkese açık adresi (bucket herkese açık; duyurular zaten herkese açık içerik). */
  function announcementImageUrl(path) {
    return `${SUPABASE_URL}/storage/v1/object/public/${ANNOUNCEMENT_IMAGE_BUCKET}/${encodeURIComponent(path)}`;
  }

  function canvasToBlob(canvas, type, quality) {
    return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  }

  /**
   * Seçilen dosyayı yüklemeye hazırlar: en uzun kenarı 1200 px'e indirir ve WebP olarak
   * yeniden kodlar. Yeniden kodlama EXIF'i (konum dahil) atar, yönü piksellere işler;
   * telefon fotoğrafı 4 MB yerine ≈ 100-250 KB olur. Tarayıcı WebP kodlayamıyorsa (eski
   * Safari) JPEG'e düşer. Çıktı `announcement-images` bucket sınırının (512 KB) altındadır.
   */
  async function prepareAnnouncementImage(file) {
    if (!ANNOUNCEMENT_IMAGE_TYPES.includes(file.type)) {
      throw new UserError('Yalnız JPEG, PNG ya da WebP yüklenebilir (hareketli GIF desteklenmez).');
    }
    if (file.size > ANNOUNCEMENT_IMAGE_SOURCE_MAX_BYTES) {
      throw new UserError('Dosya çok büyük (en fazla 20 MB).');
    }
    let bitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      throw new UserError('Görsel okunamadı. Dosya bozuk olabilir; başka bir görsel dene.');
    }
    try {
      const fit = Math.min(1, ANNOUNCEMENT_IMAGE_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
      // Önce tam boyut, gerekirse küçülterek: sade bir görsel ilk denemede sığar.
      for (const shrink of [1, 0.75, 0.5]) {
        const width = Math.max(1, Math.round(bitmap.width * fit * shrink));
        const height = Math.max(1, Math.round(bitmap.height * fit * shrink));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
        for (const quality of [0.85, 0.72, 0.58]) {
          let blob = await canvasToBlob(canvas, 'image/webp', quality);
          if (blob?.type !== 'image/webp') {
            // JPEG şeffaflık taşımaz: şeffaf PNG siyaha dönmesin diye beyaz zemine basılır.
            const flat = document.createElement('canvas');
            flat.width = width;
            flat.height = height;
            const ctx = flat.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, width, height);
            ctx.drawImage(canvas, 0, 0);
            blob = await canvasToBlob(flat, 'image/jpeg', quality);
          }
          if (blob && blob.size <= ANNOUNCEMENT_IMAGE_MAX_BYTES) {
            return { blob, width, height, type: blob.type, ext: blob.type === 'image/webp' ? 'webp' : 'jpg' };
          }
        }
      }
    } finally {
      bitmap.close?.();
    }
    throw new UserError('Görsel 500 KB altına indirilemedi. Daha sade bir görsel dene.');
  }

  /**
   * Hazırlanan görseli yükler ve nesne adını döner. Ad rastgele UUID'dir ve bir daha
   * yazılmaz (`upsert: false`): dosya değişmez, bu yüzden CDN'de yıllık önbellek güvenli.
   */
  async function uploadAnnouncementImage(prepared) {
    const path = `${crypto.randomUUID()}.${prepared.ext}`;
    const { error } = await sb.storage.from(ANNOUNCEMENT_IMAGE_BUCKET).upload(path, prepared.blob, {
      contentType: prepared.type,
      cacheControl: '31536000',
      upsert: false,
    });
    if (error) throw error;
    return path;
  }

  /**
   * Hiçbir duyurunun kullanmadığı görselleri siler. Önce sunucuya sorulur: "…'a da gönder"
   * kopyası aynı dosyayı paylaşır, birini silmek diğerinin görselini koparmamalı.
   * En iyi çabayla çalışır — başarısız olursa kalan dosya zararsızdır (küçük, herkese açık
   * içerik), kullanıcıya hata gösterilmez.
   */
  async function removeUnusedAnnouncementImages(paths) {
    const candidates = [...new Set(paths.filter(Boolean))];
    if (!candidates.length) return;
    try {
      const unused = await rpc('admin_unreferenced_announcement_images', { p_paths: candidates });
      if (unused.length) await sb.storage.from(ANNOUNCEMENT_IMAGE_BUCKET).remove(unused);
    } catch (err) {
      console.warn('announcement image cleanup skipped', err);
    }
  }

  // ─── Duyuru çevirisi (DeepL) ──────────────────────────────────────────────

  /**
   * Türkçe başlık + metni Edge Function üzerinden DeepL'e çevirtir. Anahtar tarayıcıya
   * inmez; fonksiyon çağıranın admin + 2FA olduğunu kendisi doğrular.
   * Dönüş: `{ translations: { pt: {title, body}, … }, failed: { sq: 'timeout', … } }`.
   * Kısmi başarı hata değildir; hiçbiri çevrilemezse `UserError` atar.
   */
  async function translateAnnouncement({ title, body, targets }) {
    const { data, error } = await sb.functions.invoke('translate-announcement', {
      body: { title, body, targets },
    });
    if (error) {
      // 4xx/5xx: gövdede `{ error: 'kod' }` var. Ağ/CORS hatasında `context` yanıt değildir.
      let code = '';
      if (error.context instanceof Response) {
        code = (await error.context.json().catch(() => ({})))?.error ?? '';
      }
      throw new UserError(TRANSLATE_ERRORS[code]
        ?? 'Çeviri servisine ulaşılamadı. Bağlantını kontrol et ya da çeviriyi kapatıp yayınla.');
    }
    return { translations: data?.translations ?? {}, failed: data?.failed ?? {} };
  }

  /** "Almanca, Fransızca çevrildi. … Çevrilemeyen: Arnavutça (zaman aşımı)." */
  function translationSummary(translated, failed) {
    const parts = [translated.length
      ? `${translated.map(langLabel).join(', ')} çevrildi. Aşağıdan kontrol edip düzenleyebilirsin.`
      : 'Çevrilecek eksik dil yok.'];
    const failures = Object.entries(failed);
    if (failures.length) {
      parts.push(`Çevrilemeyen: ${failures
        .map(([lang, why]) => `${langLabel(lang)} (${TRANSLATE_FAILURES[why] ?? why})`)
        .join(', ')}. Bu kullanıcılar İngilizce görür.`);
    }
    return parts.join(' ');
  }

  function langLabel(code) {
    return ANNOUNCEMENT_LANGUAGES.find(([id]) => id === code)?.[1] ?? code;
  }

  function textInput(id, label, { maxLength, required = false, help = null, value = '' } = {}) {
    const input = h('input', {
      id, type: 'text', maxlength: String(maxLength), required, autocomplete: 'off',
      'aria-describedby': help ? `${id}-help` : null,
    });
    input.value = value;
    const wrap = h('div', { class: 'field' },
      h('label', { for: id, text: label }),
      input,
      help ? h('p', { id: `${id}-help`, class: 'help', text: help }) : null);
    return { wrap, input };
  }

  /**
   * Bir dil için başlık+metin alanlarını oluşturur; TR hariç kaldırma düğmesi taşır.
   *
   * `machine`: metin DeepL çevirisi ve elle düzeltilmedi. `source`: çevirinin dayandığı
   * Türkçe `{title, body}`. İkisi birlikte "bayat mı" kararını verir: Türkçe değişince yalnız
   * makine çevirileri yenilenir, elle düzeltilenlere dokunulmaz. Alanlara elle yazılınca
   * `machine` düşer.
   */
  function languageBlock(lang, { title = '', body = '', machine = false, source = null } = {}, onRemove) {
    const isTr = lang === 'tr';
    const titleField = textInput(`ann-title-${lang}`, `Başlık (${langLabel(lang)})`, {
      maxLength: isTr ? ANNOUNCEMENT_TITLE_MAX : TRANSLATED_TITLE_MAX, required: isTr, value: title,
    });
    const bodyField = textArea(`ann-body-${lang}`, `Metin (${langLabel(lang)})`, {
      required: isTr, maxLength: isTr ? ANNOUNCEMENT_BODY_MAX : TRANSLATED_BODY_MAX,
    });
    bodyField.input.value = body;

    const badge = h('span', { class: 'chip chip-small chip-soft', text: 'DeepL çevirisi' });
    const block = { lang, titleField, bodyField, machine, source };
    const syncBadge = () => { badge.hidden = !block.machine; };
    syncBadge();
    block.isBlank = () => !titleField.input.value.trim() && !bodyField.input.value.trim();
    /** Programatik yazma `input` olayı üretmez; makine işareti burada bilinçli konur. */
    block.setMachineText = (pair, from) => {
      titleField.input.value = pair.title;
      bodyField.input.value = pair.body;
      block.machine = true;
      block.source = from;
      syncBadge();
    };
    const markManual = () => { block.machine = false; syncBadge(); };
    titleField.input.addEventListener('input', markManual);
    bodyField.input.addEventListener('input', markManual);

    block.wrap = h('div', { class: 'stack lang-block' },
      isTr
        ? null
        : h('div', { class: 'actions' },
          h('span', { class: 'muted small', text: langLabel(lang) }),
          badge,
          button('Bu dili kaldır', () => onRemove(), 'ghost')),
      titleField.wrap, bodyField.wrap);
    return block;
  }

  /**
   * Diyalogdaki görsel alanı. `image` paylaşılan durumdur (diyalog kaydederken okur):
   * `existing` kayıtlı görsel, `pending` seçilmiş ama henüz yüklenmemiş (yükleme yayınlarken
   * olur — vazgeçilen diyalog yetim dosya bırakmasın), `removed` kayıtlı görselin kaldırılması.
   */
  function imageField(image) {
    const input = h('input', {
      id: 'ann-image', type: 'file', accept: ANNOUNCEMENT_IMAGE_TYPES.join(','),
      'aria-describedby': 'ann-image-help ann-image-info',
    });
    const preview = h('img', { class: 'image-preview', alt: 'Seçilen görselin önizlemesi', hidden: true });
    const info = h('p', { id: 'ann-image-info', class: 'help', role: 'status' });
    const error = h('p', { class: 'form-error', role: 'alert', hidden: true });

    function discardPending() {
      if (!image.pending) return;
      URL.revokeObjectURL(image.pending.previewUrl);
      image.pending = null;
    }

    const removeButton = button('Görseli kaldır', () => {
      discardPending();
      image.removed = true;
      input.value = '';
      info.textContent = '';
      showError(error, null);
      render();
    });

    function render() {
      let src = null;
      if (image.pending) src = image.pending.previewUrl;
      else if (image.existing && !image.removed) src = announcementImageUrl(image.existing.path);
      preview.hidden = !src;
      if (src) preview.src = src;
      else preview.removeAttribute('src');
      removeButton.hidden = !src;
    }

    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      showError(error, null);
      info.textContent = 'Görsel hazırlanıyor…';
      input.disabled = true;
      try {
        const prepared = await prepareAnnouncementImage(file);
        discardPending();
        image.pending = { ...prepared, previewUrl: URL.createObjectURL(prepared.blob) };
        image.removed = false;
        info.textContent = `${prepared.width}×${prepared.height} px · ${Math.round(prepared.blob.size / 1024)} KB · `
          + `${prepared.ext.toUpperCase()}. Yayınlayınca yüklenir.`;
      } catch (err) {
        input.value = '';
        info.textContent = '';
        showError(error, errorText(err));
      } finally {
        input.disabled = false;
        render();
      }
    });

    render();
    return {
      el: h('div', { class: 'field image-field' },
        h('label', { for: 'ann-image', text: 'Görsel (isteğe bağlı)' }),
        preview,
        h('div', { class: 'actions' }, input, removeButton),
        h('p', {
          id: 'ann-image-help',
          class: 'help',
          text: 'JPEG, PNG ya da WebP. En uzun kenar 1200 px\'e küçültülür ve WebP olarak yüklenir '
            + '(konum bilgisi silinir). Önerilen oran 16:9; uygulamada 1:1 ile 2,4:1 arasında '
            + 'gösterilir, fazlası kırpılır. Tüm dillerde aynı görsel çıkar.',
        }),
        info, error),
      dispose: discardPending,
    };
  }

  /**
   * Yeni duyuru / düzenleme / kopya. `copy`: `row`un içeriğiyle YENİ duyuru açar
   * (başka kanala gönderme). Düzenleme yayın saatini korur, bu yüzden uygulamada
   * rozet çıkarmaz; kanala yeniden ulaşmak için kopya yeni yayın anı alır.
   */
  function announcementDialog(row, { copy = false } = {}) {
    const editing = Boolean(row) && !copy;
    const kind = radioGroup('ann-kind', 'Tür',
      ANNOUNCEMENT_KINDS.map(([id, label]) => [id, label]), row?.kind ?? 'feature');
    const channel = radioGroup('ann-channel', 'Kanal',
      ANNOUNCEMENT_CHANNELS.map(([id, label]) => [id, label]),
      copy ? (missingChannel(row.platforms) ?? 'all') : channelId(row?.platforms));
    const channelHelp = h('p', {
      class: 'help',
      text: editing
        ? 'Kanalı değiştirmek duyuruyu o platformda gösterir ya da gizler; yayın saati eski kaldığı için '
          + 'yeni kanalda rozet çıkmaz. Rozetle ulaştırmak için kartındaki “… da gönder” düğmesini kullan.'
        : 'Duyuru yalnız seçilen platformdaki kullanıcılara görünür.',
    });

    const image = {
      existing: row?.image_path
        ? { path: row.image_path, width: row.image_width, height: row.image_height }
        : null,
      pending: null,
      removed: false,
    };
    const imageUi = imageField(image);
    // Seçilmiş ama yayınlanmamış görselin önizleme adresi diyalog kapanınca bırakılır.
    dialog.addEventListener('close', imageUi.dispose, { once: true });

    const initialTranslations = row?.translations ?? { tr: { title: '', body: '' } };
    const initialTr = initialTranslations.tr ?? {};
    const blocks = new Map();
    const trWrap = h('div', { class: 'stack' });
    const otherWrap = h('div', { class: 'stack' });

    const addLangSelect = h('select', { id: 'ann-add-lang' });
    const addLangField = h('div', { class: 'field' },
      h('label', { for: 'ann-add-lang', text: 'Dil ekle' }),
      h('div', { class: 'actions' },
        addLangSelect,
        button('Ekle', () => {
          const lang = addLangSelect.value;
          if (!lang || blocks.has(lang)) return;
          addBlock(lang, {});
          refreshLangOptions();
        })));

    function refreshLangOptions() {
      const available = ANNOUNCEMENT_LANGUAGES.filter(([id]) => !blocks.has(id));
      addLangSelect.replaceChildren(
        ...available.map(([id, label]) => h('option', { value: id, text: label })));
      addLangField.hidden = available.length === 0;
    }

    function addBlock(lang, value) {
      const block = languageBlock(lang, value, () => {
        blocks.delete(lang);
        block.wrap.remove();
        refreshLangOptions();
      });
      blocks.set(lang, block);
      (lang === 'tr' ? trWrap : otherWrap).append(block.wrap);
      return block;
    }

    addBlock('tr', initialTr);
    Object.entries(initialTranslations)
      .filter(([lang]) => lang !== 'tr')
      .forEach(([lang, value]) => addBlock(lang, {
        ...value,
        // Kayıtlı makine çevirisi, kayıtlı Türkçeye dayanır: Türkçe değişmedikçe bayat sayılmaz.
        source: value.machine ? { title: initialTr.title ?? '', body: initialTr.body ?? '' } : null,
      }));
    refreshLangOptions();

    // ── Otomatik çeviri ─────────────────────────────────────────────────────

    const autoBox = h('input', { type: 'checkbox', id: 'ann-auto-translate' });
    autoBox.checked = true;
    const autoInfo = h('p', { class: 'help', role: 'status' });
    const autoError = h('p', { class: 'form-error', role: 'alert', hidden: true });
    const previewButton = button('Çevirileri önizle', () => previewTranslations());
    const translateField = h('div', { class: 'field' },
      h('label', { class: 'check', for: 'ann-auto-translate' },
        autoBox, h('span', { text: 'Eksik dilleri DeepL ile otomatik çevir' })),
      h('p', {
        class: 'help',
        text: `Türkçe metinden ${AUTO_TRANSLATE_LANGUAGES.map(langLabel).join(', ')} dillerine çevrilir; `
          + 'her kullanıcı kendi dilinde görür. Elle yazdığın ya da düzelttiğin çevirilere dokunulmaz. '
          + 'Yayınlarken eksikler kendiliğinden çevrilir; önce görmek istersen önizle.',
      }),
      h('div', { class: 'actions' }, previewButton),
      autoInfo, autoError);

    const currentTr = () => {
      const block = blocks.get('tr');
      return { title: block.titleField.input.value.trim(), body: block.bodyField.input.value.trim() };
    };

    /** Çevrilecek diller: eksik/boş olanlar + Türkçesi değişmiş makine çevirileri. */
    function translationTargets(tr) {
      return AUTO_TRANSLATE_LANGUAGES.filter((lang) => {
        const block = blocks.get(lang);
        if (!block || block.isBlank()) return true;
        if (!block.machine) return false;
        return block.source?.title !== tr.title || block.source?.body !== tr.body;
      });
    }

    /** Eksikleri çevirir ve alanlara yazar. Hata atarsa hiçbir alan değişmez. */
    async function translateMissing() {
      const tr = currentTr();
      if (!tr.title || !tr.body) throw new UserError('Önce Türkçe başlık ve metni yaz.');
      const targets = translationTargets(tr);
      if (!targets.length) return { translated: [], failed: {} };
      const { translations, failed } = await translateAnnouncement({ ...tr, targets });
      const translated = [];
      for (const [lang, pair] of Object.entries(translations)) {
        if (!AUTO_TRANSLATE_LANGUAGES.includes(lang)) continue;
        (blocks.get(lang) ?? addBlock(lang, {})).setMachineText(pair, tr);
        translated.push(lang);
      }
      refreshLangOptions();
      return { translated, failed };
    }

    async function previewTranslations() {
      showError(autoError, null);
      autoInfo.textContent = '';
      setBusy(previewButton, true, 'Çevriliyor…');
      try {
        const { translated, failed } = await translateMissing();
        autoInfo.textContent = translationSummary(translated, failed);
      } catch (err) {
        showError(autoError, errorText(err));
      } finally {
        setBusy(previewButton, false);
      }
    }

    let title = 'Yeni duyuru';
    let intro = 'Yayın saati kaydettiğin an otomatik atanır.';
    if (editing) {
      title = 'Duyuruyu düzenle';
      intro = 'Yayın saati değişmez; ilk yayınlandığı an korunur.';
    } else if (copy) {
      title = `${PLATFORM_DATIVE[missingChannel(row.platforms)] ?? 'Diğer kanala'} gönder`;
      intro = `Bu duyurunun kopyası yeni bir duyuru olarak yayınlanır; ${channelLabel(row.platforms)} `
        + 'kanalındaki asıl duyuru değişmez. Göndermeden önce metni düzenleyebilirsin.';
    }

    openDialog({
      title,
      intro,
      fields: [
        kind.el,
        h('div', { class: 'stack' }, channel.el, channelHelp),
        trWrap,
        imageUi.el,
        translateField,
        otherWrap,
        addLangField,
      ],
      confirmText: editing ? 'Kaydet' : 'Yayınla',
      onConfirm: async () => {
        const tr = currentTr();
        if (!tr.title || !tr.body) throw new UserError('Türkçe başlık ve metin zorunlu.');

        // 1) Çeviri önce: başarısızlıkta hiçbir şey yüklenmez/yayınlanmaz, diyalog açık kalır
        //    ve çeviriyi kapatıp yayınlama yolu hata metninde söylenir.
        let failed = {};
        if (autoBox.checked) ({ failed } = await translateMissing());

        const translations = {};
        for (const { lang, titleField, bodyField, machine } of blocks.values()) {
          const langTitle = titleField.input.value.trim();
          const langBody = bodyField.input.value.trim();
          if (!langTitle && !langBody) continue;
          if (!langTitle || !langBody) {
            throw new UserError(`${langLabel(lang)} için başlık ve metnin ikisini de doldur, ya da o dili kaldır.`);
          }
          translations[lang] = lang !== 'tr' && machine
            ? { title: langTitle, body: langBody, machine: true }
            : { title: langTitle, body: langBody };
        }
        if (!translations.tr) throw new UserError('Türkçe başlık ve metin zorunlu.');

        // 2) Görsel: yalnız yeni seçildiyse yüklenir.
        let uploaded = null;
        if (image.pending) {
          uploaded = {
            path: await uploadAnnouncementImage(image.pending),
            width: image.pending.width,
            height: image.pending.height,
          };
        }

        // `p_image`: null = dokunma, {remove} = kaldır, {path…} = ayarla. Yeni duyuruda ve
        // kopyada "dokunma" görselsiz demektir; kayıtlı görsel açıkça taşınır.
        let imageArg = null;
        if (uploaded) imageArg = uploaded;
        else if (image.removed) imageArg = editing ? { remove: true } : null;
        else if (!editing && image.existing) imageArg = image.existing;

        try {
          await rpc('admin_save_announcement', {
            p_id: editing ? row.id : null,
            p_kind: kind.value(),
            p_translations: translations,
            p_platforms: ANNOUNCEMENT_CHANNELS.find(([id]) => id === channel.value())?.[2]
              ?? ANNOUNCEMENT_CHANNELS[0][2],
            p_image: imageArg,
          });
        } catch (err) {
          // Kayıt düştü: yüklenen dosya kimseye bağlanmadı, temizle.
          if (uploaded) await removeUnusedAnnouncementImages([uploaded.path]);
          throw err;
        }
        // Düzenlemede eski görsel değiştiyse/kaldırıldıysa ve başka duyuru kullanmıyorsa sil.
        if (editing && image.existing && (uploaded || image.removed)) {
          await removeUnusedAnnouncementImages([image.existing.path]);
        }

        const skipped = Object.keys(failed);
        toast(`${editing ? 'Duyuru kaydedildi' : 'Duyuru yayınlandı'}${skipped.length
          ? ` · çevrilemeyen: ${skipped.map(langLabel).join(', ')} (İngilizce gösterilir)`
          : ''}`);
        afterMutation();
      },
    });
    // Metin alanı yerine başlıkta başla.
    blocks.get('tr').titleField.input.focus();
  }

  function deleteAnnouncementDialog(row) {
    openDialog({
      title: 'Duyuru silinsin mi?',
      intro: `“${row.translations?.tr?.title ?? ''}” tüm kullanıcılardan kaldırılır. Bu işlem geri alınamaz.`,
      confirmText: 'Sil',
      tone: 'danger',
      onConfirm: async () => {
        await rpc('admin_delete_announcement', { p_id: row.id });
        // Görsel başka bir duyuruyla (kopya) paylaşılıyorsa silinmez.
        await removeUnusedAnnouncementImages([row.image_path]);
        toast('Duyuru silindi');
        afterMutation();
      },
    });
  }

  // ─── Diyaloglar ───────────────────────────────────────────────────────────

  dialog.addEventListener('close', () => dialog.replaceChildren());

  function textArea(id, label, { required = false, help = null, maxLength = 500, hiddenLabel = false } = {}) {
    const input = h('textarea', {
      id, rows: '3', maxlength: String(maxLength), required,
      'aria-describedby': help ? `${id}-help` : null,
    });
    const wrap = h('div', { class: 'field' },
      h('label', { for: id, text: label, class: hiddenLabel ? 'visually-hidden' : null }),
      input,
      help ? h('p', { id: `${id}-help`, class: 'help', text: help }) : null);
    return { wrap, input };
  }

  function radioGroup(name, legend, options, selected, { hiddenLegend = false } = {}) {
    const inputs = options.map(([value]) => {
      const input = h('input', { type: 'radio', name, value, id: `${name}-${value}` });
      input.checked = value === selected;
      return input;
    });
    const el = h('fieldset', { class: 'radios' },
      h('legend', { text: legend, class: hiddenLegend ? 'visually-hidden' : null }),
      options.map(([value, label], i) => h('label', { class: 'radio', for: `${name}-${value}` },
        inputs[i], h('span', { text: label }))));
    return {
      el,
      value: () => inputs.find((input) => input.checked)?.value,
      // Ön ayar butonları seçimi programatik değiştirebilsin diye.
      select: (value) => {
        const match = inputs.find((input) => input.value === String(value));
        if (match) match.checked = true;
      },
    };
  }

  /**
   * Onaylı işlem diyaloğu. `onConfirm` hata atarsa diyalog açık kalır ve hata
   * içinde gösterilir; başarılıysa kapanır. İşlem sürerken kapatılamaz.
   */
  function openDialog({ title, intro = null, fields = [], confirmText, tone = 'primary', size = 'default', onConfirm }) {
    const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
    const cancel = h('button', { type: 'button', class: 'btn btn-ghost', text: 'Vazgeç' });
    const confirm = h('button', { type: 'submit', class: `btn btn-${tone}`, text: confirmText });
    // Başlık ve onay satırı sabit, yalnız gövde kayar: uzun formlarda
    // (yasaklama) "Yasakla" düğmesi ekranın altına kaçmasın.
    const form = h('form', { class: 'dialog-form' },
      h('h2', { id: 'dialog-title', text: title }),
      h('div', { class: 'dialog-body' },
        intro ? h('p', { class: 'muted', text: intro }) : null,
        fields,
        error),
      h('div', { class: 'dialog-actions' }, cancel, confirm));

    let busy = false;
    cancel.addEventListener('click', () => {
      if (!busy) dialog.close();
    });
    dialog.oncancel = (event) => {
      if (busy) event.preventDefault();
    };
    dialog.onclick = null;
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy) return;
      busy = true;
      cancel.disabled = true;
      setBusy(confirm, true);
      showError(error, null);
      try {
        await onConfirm();
        busy = false;
        dialog.close();
      } catch (err) {
        busy = false;
        cancel.disabled = false;
        setBusy(confirm, false);
        showError(error, errorText(err));
      }
    });

    dialog.className = size === 'wide' ? 'dialog-wide' : '';
    dialog.replaceChildren(form);
    dialog.showModal();
    // Yıkıcı işlemlerde varsayılan odak "Vazgeç"te kalır; metin alanı varsa oraya.
    // Dokunmatikte odaklanmıyoruz: klavye anında açılıp diyaloğun üst yarısını
    // (hedef kullanıcı ve kapsam seçimi) ekran dışına itiyordu.
    if (!window.matchMedia?.('(pointer: coarse)').matches) {
      form.querySelector('textarea')?.focus();
    }
  }

  function openInfoDialog(title, content) {
    const close = h('button', { type: 'button', class: 'btn btn-primary', text: 'Kapat' });
    close.addEventListener('click', () => dialog.close());
    dialog.oncancel = null;
    // Arka plana tıklayınca kapanır (form diyaloğunda yazılan metin kaybolmasın diye yalnız burada).
    dialog.onclick = (event) => {
      if (event.target === dialog) dialog.close();
    };
    dialog.className = '';
    dialog.replaceChildren(h('div', { class: 'dialog-form' },
      h('h2', { id: 'dialog-title', text: title }),
      h('div', { class: 'dialog-body' }, content),
      h('div', { class: 'dialog-actions' }, close)));
    dialog.showModal();
  }

  boot();
})();
