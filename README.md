# Visorgate

**A game-style radar HUD and navigator for Even Realities G2 — heading-up mini map with live traffic, turn-by-turn directions, speed and compass. Free data only: OpenStreetMap + TomTom traffic.**
**Even Realities G2 için oyun tarzı radar HUD ve navigasyon — yön-yukarı mini harita, canlı trafik, adım adım yol tarifi, hız ve pusula. Sadece ücretsiz veri: OpenStreetMap + TomTom trafiği.**

[English](#english) · [Türkçe](#türkçe)

---

## English

### Screens

**Free drive** — clock (top left), compass strip (top, optional), speed (top right), circular radar map (bottom right), status line (bottom left).

**Navigation** — turn card (arrow, distance, short label; in the last 150 m the frame brightens and a bar fills), street name, congestion warning ("1,2 km sonra sıkışık"), arrival time · time left · distance. The route is a hollow tube on the radar; traffic fills it.

The centre of the view stays empty so the road stays visible.

**Traffic on a one-colour display.** The G2 has 16 levels of green, so traffic is drawn with line style instead of colour:

- free flow → the road as it is (no mark)
- slow → dashed line, medium brightness
- jam (or closed) → thick solid line, full brightness

A hollow position arrow means the GPS fix is weak or old.

### Data (all free)

| What | Service | Key |
| --- | --- | --- |
| Map | [OpenFreeMap](https://openfreemap.org) (OpenStreetMap, vector tiles) | none |
| Live traffic | [TomTom](https://developer.tomtom.com) vector flow tiles | free TomTom key |
| Route + directions | [Valhalla](https://valhalla.openstreetmap.de) on the FOSSGIS public server | none |
| Place search | [Photon](https://photon.komoot.io) (komoot) | none |

Without a TomTom key everything works except traffic. Routes are calculated without live traffic; congestion on the route ahead is flagged from TomTom data.

The public servers are run by volunteers; Visorgate keeps to their fair-use rules (about one request a second at most, a handful per trip).

### Setup

1. Create a free account at [developer.tomtom.com](https://developer.tomtom.com) (no credit card) and copy your API key.
2. Open Visorgate on your phone, paste the key into **TomTom API anahtarı**, press **Kaydet** (save) and **Test et** (test).
3. Search a place under **Hedef** (destination), or paste coordinates / a long map link, and tap it to start navigating. Favourites can be saved from the navigation box.

The key is stored only on your phone (Even app storage). It is never part of the build or this repository.

### Glasses controls

- Swipe up: zoom in · Swipe down: zoom out
- Tap: back to automatic zoom (picked from speed; one step closer near a turn)
- Double tap: exit

### Safety

Visorgate is built to be read at a glance: no interaction is needed while driving. Keep your eyes on the road, set the destination before you drive, and follow local traffic laws.

### Development

```bash
npm install
npm run dev        # page at http://localhost:5173 (QR-scan it from Even Hub)
npm test           # unit tests: tiles, rasteriser, radar, navigation, link parsing, store
npm run visual     # renders test scenes to test-output/ from a synthetic world (needs `npm run dev` and Chrome)
npm run pack       # builds visorgate.ehpk
```

Every push to `main` runs the tests, deploys the page to GitHub Pages and attaches `visorgate.ehpk` to the workflow run.

Map data © OpenStreetMap contributors (ODbL), tiles by OpenFreeMap / OpenMapTiles. Traffic © TomTom.

---

## Türkçe

### Ekranlar

**Serbest sürüş** — saat (sol üst), pusula şeridi (üst, isteğe bağlı), hız (sağ üst), dairesel radar harita (sağ alt), durum satırı (sol alt).

**Navigasyon** — dönüş kartı (ok, mesafe, kısa etiket; son 150 m'de çerçeve parlar, çubuk dolar), sokak adı, trafik uyarısı ("1,2 km sonra sıkışık"), varış saati · kalan süre · mesafe. Rota radarda içi boş bir tüp; trafik tüpün içini doldurur.

Görüşün ortası boş kalır; yol hep görünür.

**Tek renkte trafik.** G2'de 16 ton yeşil var; trafik renkle değil çizgi biçimiyle gösterilir:

- akıcı → yol olduğu gibi (işaret yok)
- yavaş → kesik çizgi, orta parlaklık
- sıkışık (ya da kapalı) → kalın düz çizgi, tam parlak

İçi boş konum oku, GPS'in zayıf ya da eski olduğu anlamına gelir.

### Veri (hepsi ücretsiz)

| Ne | Servis | Anahtar |
| --- | --- | --- |
| Harita | OpenFreeMap (OpenStreetMap, vektör karolar) | yok |
| Canlı trafik | TomTom vektör akış karoları | ücretsiz TomTom anahtarı |
| Rota + yol tarifi | Valhalla, FOSSGIS'in herkese açık sunucusu | yok |
| Mekân arama | Photon (komoot) | yok |

TomTom anahtarı olmadan trafik dışında her şey çalışır. Rotalar canlı trafik hesaba katılmadan çıkarılır; rotanın ilerisindeki sıkışıklık TomTom verisinden uyarı olarak gösterilir.

Herkese açık sunucular gönüllülerce işletiliyor; Visorgate kullanım kurallarına uyar (en fazla saniyede bir istek civarı, yolculuk başına birkaç istek).

### Kurulum

1. [developer.tomtom.com](https://developer.tomtom.com)'da ücretsiz hesap aç (kart gerekmez) ve API anahtarını kopyala.
2. Telefonda Visorgate'i aç, anahtarı **TomTom API anahtarı** alanına yapıştır, **Kaydet** ve **Test et**'e bas.
3. **Hedef** bölümünde yer ara ya da koordinat / uzun harita linki yapıştır; dokununca navigasyon başlar. Favoriler navigasyon kutusundan kaydedilir.

Anahtar yalnızca telefonunda (Even uygulamasının deposunda) saklanır; derlemeye ya da bu repoya hiçbir zaman girmez.

### Gözlük kontrolleri

- Yukarı kaydır: yakınlaş · Aşağı kaydır: uzaklaş
- Dokun: otomatik yakınlığa dön (hıza göre; dönüşe yaklaşırken bir kademe yakın)
- Çift dokun: çıkış

### Güvenlik

Visorgate bir bakışta okunacak şekilde tasarlandı; sürerken hiçbir etkileşim gerektirmez. Gözün yolda olsun, hedefi yola çıkmadan seç ve trafik kurallarına uy.

Harita verisi © OpenStreetMap katkıcıları (ODbL), karolar OpenFreeMap / OpenMapTiles. Trafik © TomTom.
