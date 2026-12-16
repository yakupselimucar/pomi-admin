# Pomi Moderasyon Paneli

Pomi oda sohbeti şikayetlerini incelemek ve topluluk yasaklarını yönetmek için
statik panel. GitHub Pages'te yayınlanır:
<https://admin.pomifocus.com/> (eski `yakupselimucar.github.io/pomi-admin/` adresi buraya 301 ile yönlenir)

Kurulumun tamamı (migration, admin ekleme, Telegram bildirimi, mağaza formları)
ana repoda: `pomi/docs/MODERATION.md`.

## Neler yapılır

- **Şikayetler:** aynı mesaja gelen şikayetler tek vakada. Açıklar en eskiden
  yeniye, 24 saat sayacıyla. İçerik bulanık gelir, dokununca açılır. Mesajın
  öncesi ve sonrası "Bağlam" ile görülür.
  Fotoğraflı mesajda "Fotoğrafı göster" görseli yükler (varsayılan kapalı;
  kaldırılmışsa karantinadan, 30 gün). Kurulum: `pomi/docs/CHAT_IMAGES.md` —
  CSP `connect-src`'ye Worker origin'i eklenmeli.
- **Kişi şikayetleri:** uygulamada arkadaş isteği, arkadaş listesi, sıralama,
  oda ve Bölge Savaşları listelerinden "Şikayet et" ile gelir. Aynı kişiye
  gelenler tek vakada; içerik yok, karar sinyallerle verilir (kaç kişi
  şikayet etti, kaç kişi engelledi, mesaj şikayeti geçmişi, şikayetteki ad).
  İşlemler: ihlal yok · adı sıfırla (yasaksız) · yasakla (vaka "işlem yapıldı"
  olarak kapanır). Sunucu:
  `pomi/supabase/migrations/20261126130000_user_reports_and_block_cleanup.sql`
  (önce migration push, sonra panel; push edilmeden sekme hata gösterir).
- **Salon notları:** web Pomi Salonu not panosuna gelen şikayetler (vaka = not).
  3 ayrı kişi şikayet edince not otomatik gizlenir; "ihlal yok" geri açar, "notu
  kaldır" kalıcı gizler, "yazarı yasakla" mevcut yasak akışını açar. Notlar
  `purge-salon-notes` işiyle 7 gün sonra silinir (incelenmemiş şikayeti olan not
  silinmez). Sunucu: `pomi-legal/.github/salon-tools/sunucu/salon_notes.sql` ve
  `salon_notes_admin.sql`. Sekmenin üstünde web salonunun son 7 günlük
  görüntülenme ve mağaza tıklaması toplamları görünür (`salon_web_stats.sql`).
- **İşlemler:** ihlal yok · mesajı kaldır · gönderen yasakla (24 saat / 7 gün /
  30 gün / kalıcı, gerekçe zorunlu ve kullanıcıya gösterilir) · yasağı kaldır.
- **Paylaşım ödülü:** "Pomi'yi paylaş, 1 ay PRO" başvuruları. 1 haftalık
  kampanyayı başlatma/kapatma, video linkini açıp onaylama ya da gerekçeyle
  reddetme, onaylıdan hediye PRO'yu geri alma. Kurulum:
  `pomi/docs/SHARE_REWARD.md` (önce migration push, sonra panel).
- **Duyurular:** uygulamadaki sayaç ekranının yan rayından (zil) açılan
  yenilikler sayfası. Tür (yeni özellik / güncelleme / etkinlik), TR başlık +
  metin zorunlu; diğer diller **DeepL ile otomatik çevrilir** (yayınlarken ya
  da "Çevirileri önizle" ile; elle yazılan çevirilere dokunulmaz). İsteğe bağlı
  **görsel** eklenir (tarayıcıda 1200 px WebP'ye küçülür). Push gönderilmez,
  okunmamış rozeti cihazda tutulur. Kurulum ve ayrıntı:
  `pomi/docs/ANNOUNCEMENTS.md` (önce migration push + `DEEPL_API_KEY` secret'ı).
  **Kanal:** her duyuru iOS + Android, yalnız iOS ya da yalnız Android'e
  gidebilir. Mobilde değişiklik yok: sunucu (RLS) isteğin `X-Client-Info`
  başlığındaki platformu okuyup süzer. Tek kanala gitmiş duyurunun kartında
  "Android'e de gönder" / "iOS'a da gönder" düğmesi çıkar; içerik kopyalanıp
  yeni duyuru olarak yayınlanır (rozet yayın anına bağlı olduğu için eski
  duyuruyu düzenlemek rozet çıkarmaz). Sunucu:
  `pomi/supabase/migrations/20261028150000_announcement_platforms.sql`
  (önce migration push, sonra panel).
- **Yasaklılar:**
  - **Doğrudan Kullanıcı Engelleme:** Panelden ayrılmadan `+ Kullanıcı Engelle` ile anlık kullanıcı adı/e-posta/UUID arama ve doğrudan yasaklama.
  - **Granüler Yasak Kapsamı:** Oda kurma engeli, sohbet & tepki engeli, odaya katılma engeli, isim değiştirme engeli veya tam topluluk tecridi seçimi.
  - **Saldırı Müdahale Seçenekleri:** Saldırganların açtığı açık odaları derhal kapatma/silme, uygunsuz kullanıcı adını güvenli ada (`Domates#...`) sıfırlama, aktif odalardan çıkarma.
  - **Canlı Liste Filtreleme:** Yasaklılar listesinde kullanıcı adına veya gerekçeye göre anında arama.
  - Sunucu tarafı ve RPC listesi: `pomi/docs/MODERATION.md`.
- **Odak denetimi:** sıralama hilesi işaretleri (çakışan seans, günde 14 saat+,
  süre kanıtı çelişkisi). Sunucunun ürettiği "toplu geç teslim" işareti panelde
  gösterilmez; yalnızca bu yüzden işaretli kullanıcılar listeden de düşer. Sekmedeki sayı son 7 günün işaretli
  kullanıcısıdır. "Seansları incele" ile seçilen seanslar geçersiz sayılır:
  dakika sıralamadan, bitki bahçeden, coin bakiyeden düşer; seans kimliği
  engellenir (uygulama yeniden gönderemez). XP/seviye değişmez. Arka plan:
  `pomi/supabase/migrations/20260930120000_focus_session_integrity_guard.sql`.
- **Bahçe işaretleri:** saat ileri alarak seans uydurmaya çalışanların bahçesine
  düşen bombalar (30 gün / 90 gün / 1 yıl). Yanlış pozitifte "İşareti kaldır"
  (zorunlu gerekçe, işlem kaydına yazılır); işaret 1 yıl sonra kendiliğinden
  kalkar. Sunucu: `pomi/supabase/migrations/20261015120000_clock_tamper_enforcement.sql`
  (`admin_list_garden_marks`, `admin_remove_garden_mark`). Migration push
  edilmeden sekme hata gösterir.
- **Kullanıcı arama** (kullanıcı adı, tam e-posta ya da kimlik) ve **İşlem kaydı** (1 yıl).

Oda kurucuları şikayetleri görmez; bu panel tek inceleme yeridir.

## Güvenlik modeli

Repo ve sayfa herkese açık. İçlerinde gizli bir şey yok, olmamalı da:

- Supabase URL ve **publishable** anahtar zaten mobil uygulamada yayında.
  `service_role` / secret anahtar bu repoya **asla** girmez.
- **Yetki tamamen sunucuda.** Her admin fonksiyonu `assert_app_admin()` ile
  başlar. İki şart da sağlanmalı:
  1. Kullanıcı `public.app_admins` tablosunda olmalı. Bu tabloya yalnız SQL
     editöründen yazılır; istemci ne okuyabilir ne yazabilir.
  2. Oturum 2FA ile doğrulanmış olmalı (`aal2`). Şifre sızsa bile TOTP kodu
     olmadan hiçbir veri gelmez.
- Panel admin olmayan hesabın oturumunu hemen kapatır. Oturum
  `sessionStorage`'da tutulur (sekme kapanınca biter) ve 30 dakika işlem
  yapılmazsa kapanır.
- **CSP:** yalnız kendi dosyaları, sürümü sabitlenmiş supabase-js ve Supabase
  bağlantısı. Satır içi script ya da stil yok.
- **SRI:** CDN'deki dosya değişirse tarayıcı onu çalıştırmaz.
- Kullanıcı içeriği DOM'a yalnız `textContent` ile girer (`innerHTML` yok).
- Başka bir sitenin çerçevesinde açılırsa sayfa kendini boşaltır.
- `noindex` ve `robots.txt` ile arama motorlarına kapalı.
- Telegram bildiriminde içerik ve kullanıcı adı yok (KVKK). Ayrıntı yalnız bu
  panelde, girişten sonra görülür.

> İlk girişte 2FA kurulumu `aal1` oturumla yapılır (Supabase'in modeli). Bu
> yüzden admin hesabını ekler eklemez panele girip 2FA'yı **hemen** kur.
> Doğrulanmış bir faktör olduktan sonra yenisini eklemek de `aal2` ister.

## Yerelde çalıştırma

```bash
python3 -m http.server 8080
# http://localhost:8080
```

Supabase Auth → URL Configuration'da ek bir yönlendirme adresi gerekmez: panel
e-posta + şifre kullanır, bağlantıyla giriş yok.

## supabase-js sürümünü güncelleme

1. `index.html`'deki sürümü değiştir.
2. Yeni özeti hesapla ve `integrity` alanına yaz:

   ```bash
   V=2.116.0
   curl -sL "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@$V/dist/umd/supabase.js" \
     | openssl dgst -sha384 -binary | openssl base64 -A; echo
   ```

   Başına `sha384-` ekle.
3. Yerelde giriş, 2FA ve bir listeyi aç. Hepsi çalışıyorsa yayınla.

## 2FA cihazı kaybolursa

1. Supabase panosu → Authentication → Users → hesabı aç → MFA faktörünü sil.
2. Panele gir. Yeni kurulum ekranı açılır.
