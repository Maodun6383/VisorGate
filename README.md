# Visorgate

**A game-style radar HUD for Even Realities G2 — heading-up mini map with live Google traffic, speed and compass.**
**Even Realities G2 için oyun tarzı radar HUD — yön-yukarı mini harita, canlı Google trafiği, hız ve pusula.**

[English](#english) · [Türkçe](#türkçe)

---

## English

### What it shows

| Where | What |
| --- | --- |
| Bottom right | Circular radar map, heading-up, with live traffic and a north marker |
| Top right | Speed (km/h) from GPS |
| Top centre | Compass strip (optional) |
| Top left | Clock |
| Bottom left | Status line (free drive, GPS weak, map loading…) |

The centre of the view stays empty so the road stays visible.

**Traffic on a one-colour display.** The G2 has 16 levels of green, so traffic is drawn with line style instead of colour:

- free flow → the road as it is (no mark)
- slow → dashed line, medium brightness
- jam → thick solid line, full brightness

A hollow position arrow means the GPS fix is weak or old.

### Setup

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project with billing and enable the **Map Tiles API**.
2. Create an API key and restrict it to the Map Tiles API. Set a low daily quota.
3. Open Visorgate on your phone, paste the key into **Google Maps API anahtarı**, then press **Kaydet** (save) and **Test et** (test).

The key is stored only on your phone (Even app storage). It is never part of the build or this repository.

**Cost.** Only the Map Tiles API is used. It has 100,000 free tiles per month; the radar uses roughly a few hundred tiles per hour of city driving, traffic refreshes included. Visorgate counts tiles per day and stops at the daily cap you set (default 3,000).

### Glasses controls

- Swipe up: zoom in
- Swipe down: zoom out
- Tap: back to automatic zoom (picked from speed)
- Double tap: exit

### Status

- ✅ Radar map with live traffic, speed, compass, clock
- ✅ Phone settings page, simulated drive for testing
- ⏳ Turn-by-turn card from the Google Maps app (via the Duktur Bridge companion app)

### Safety

Visorgate is built to be read at a glance: no interaction is needed while driving. Keep your eyes on the road, set it up before you drive, and follow local traffic laws.

### Development

```bash
npm install
npm run dev        # page at http://localhost:5173 (QR-scan it from Even Hub)
npm test           # unit tests (geometry, traffic classification, radar renderer, tile store)
npm run visual     # renders test scenes to test-output/ (needs `npm run dev` and Chrome)
npm run pack       # builds visorgate.ehpk
```

Every push to `main` runs the tests, deploys the page to GitHub Pages and attaches `visorgate.ehpk` to the workflow run.

---

## Türkçe

### Ekranda ne var

| Yer | Ne |
| --- | --- |
| Sağ alt | Dairesel radar harita: yön yukarıda, canlı trafik, kuzey işareti |
| Sağ üst | GPS'ten hız (km/h) |
| Üst orta | Pusula şeridi (isteğe bağlı) |
| Sol üst | Saat |
| Sol alt | Durum satırı (serbest sürüş, GPS zayıf, harita yükleniyor…) |

Görüşün ortası boş kalır; yol hep görünür.

**Tek renkte trafik.** G2'de 16 ton yeşil var; trafik renkle değil çizgi biçimiyle gösterilir:

- akıcı → yol olduğu gibi (işaret yok)
- yavaş → kesik çizgi, orta parlaklık
- sıkışık → kalın düz çizgi, tam parlak

İçi boş konum oku, GPS'in zayıf ya da eski olduğu anlamına gelir.

### Kurulum

1. [Google Cloud Console](https://console.cloud.google.com/)'da faturalandırması açık bir proje oluştur ve **Map Tiles API**'yi etkinleştir.
2. Bir API anahtarı oluştur, yalnızca Map Tiles API ile sınırla. Günlük kotayı düşük tut.
3. Telefonda Visorgate'i aç, anahtarı **Google Maps API anahtarı** alanına yapıştır, **Kaydet** ve **Test et**'e bas.

Anahtar yalnızca telefonunda (Even uygulamasının deposunda) saklanır; derlemeye ya da bu repoya hiçbir zaman girmez.

**Maliyet.** Sadece Map Tiles API kullanılır. Ayda 100.000 karo ücretsizdir; radar şehir içi sürüşte saatte kabaca birkaç yüz karo kullanır (trafik yenilemeleri dahil). Visorgate günlük karo sayısını tutar ve belirlediğin sınırda (varsayılan 3.000) durur.

### Gözlük kontrolleri

- Yukarı kaydır: yakınlaş
- Aşağı kaydır: uzaklaş
- Dokun: otomatik yakınlığa dön (hıza göre seçilir)
- Çift dokun: çıkış

### Durum

- ✅ Canlı trafikli radar harita, hız, pusula, saat
- ✅ Telefon ayarlar sayfası, test için simüle sürüş
- ⏳ Google Maps uygulamasından dönüş kartı (Duktur Bridge yardımcı uygulaması ile)

### Güvenlik

Visorgate bir bakışta okunacak şekilde tasarlandı; sürerken hiçbir etkileşim gerektirmez. Gözün yolda olsun, ayarları yola çıkmadan yap ve trafik kurallarına uy.
