// Phone-side page (Turkish): destination search and navigation, settings,
// status. Values from the app and from search results go in with
// textContent only; the static markup below has no external data in it.

import type { App, Snapshot } from './app'
import type { Destination } from './nav'
import { parseDestination, searchPlaces, type Place } from './places'
import { saveSettings, type Settings } from './settings'

const html = `
<h2>Hedef</h2>
<section id="navbox" class="card" hidden>
  <p class="navdest" data-k="navdest"></p>
  <p class="navline" data-k="navnext"></p>
  <p class="navline" data-k="naveta"></p>
  <p class="note" data-k="navmsg"></p>
  <div class="row">
    <button id="favadd" type="button">Favorilere ekle</button>
    <button id="stop" type="button">Navigasyonu bitir</button>
  </div>
</section>
<div class="row">
  <input id="q" type="search" autocomplete="off" placeholder="Taksim Meydanı" aria-label="Yer ara">
</div>
<ul id="results" class="results"></ul>
<p class="note" id="searchmsg"></p>
<div class="row">
  <input id="paste" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="41.0687, 29.0083 ya da harita linki" aria-label="Koordinat ya da link">
  <button id="go" type="button">Git</button>
</div>
<div id="favs" class="favs"></div>

<h2>Durum</h2>
<dl class="stat">
  <dt>Konum</dt><dd data-k="loc">—</dd>
  <dt>Hız</dt><dd data-k="speed">—</dd>
  <dt>Yön</dt><dd data-k="heading">—</dd>
  <dt>Yakınlık</dt><dd data-k="zoom">—</dd>
  <dt>Trafik (bugün)</dt><dd data-k="tiles">—</dd>
  <dt>Gözlük</dt><dd data-k="glasses">—</dd>
  <dt>Son hata</dt><dd data-k="error">—</dd>
</dl>

<h2>TomTom API anahtarı (trafik)</h2>
<div class="row">
  <input id="key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="TomTom anahtarı" aria-label="TomTom API anahtarı">
  <button id="show" type="button" aria-label="Anahtarı göster">Göster</button>
</div>
<div class="row">
  <button id="save" type="button">Kaydet</button>
  <button id="test" type="button">Test et</button>
</div>
<p class="note" id="keymsg">Sadece canlı trafik için. Harita, rota ve arama anahtarsız çalışır. Anahtar yalnızca bu telefonda saklanır.</p>

<h2>Harita</h2>
<div class="toggles">
  <button type="button" data-t="traffic">Canlı trafik</button>
  <button type="button" data-t="showCompass">Pusula şeridi</button>
</div>
<label>Yakınlık</label>
<div class="seg" data-seg="zoomOffset">
  <button type="button" data-v="-2">Uzak</button>
  <button type="button" data-v="-1">−1</button>
  <button type="button" data-v="0">Oto</button>
  <button type="button" data-v="1">+1</button>
  <button type="button" data-v="2">Yakın</button>
</div>
<label>Yenileme</label>
<div class="seg" data-seg="refreshMs">
  <button type="button" data-v="1000">1 sn</button>
  <button type="button" data-v="500">0,5 sn</button>
</div>
<label for="cap">Günlük trafik karosu sınırı</label>
<input id="cap" type="number" inputmode="numeric" min="100" max="100000" step="100">
<p class="note">Sınıra ulaşınca trafik yenilenmez; harita çalışmaya devam eder. TomTom'da ayda 200.000 trafik karosu ücretsiz.</p>

<h2>Test</h2>
<div class="toggles">
  <button type="button" data-t="simulate">Simüle sürüş</button>
</div>
<p class="note">Büyükdere Caddesi boyunca sahte bir sürüş (Taksim → Maslak). Güzergâh yaklaşık; harita, trafik ve navigasyonu arabaya binmeden denemek için.</p>

<h2>Gözlük kontrolleri</h2>
<ul class="help">
  <li><b>Yukarı kaydır:</b> yakınlaş</li>
  <li><b>Aşağı kaydır:</b> uzaklaş</li>
  <li><b>Dokun:</b> otomatik yakınlığa dön</li>
  <li><b>Çift dokun:</b> çıkış</li>
</ul>

<p class="credits">Harita © OpenStreetMap katkıcıları (OpenFreeMap, OpenMapTiles) · Trafik © TomTom · Rota: Valhalla (FOSSGIS) · Arama: Photon (komoot)</p>
`

export interface Ui {
  update(s: Settings): void
  snapshot(s: Snapshot): void
}

export function mountUi(app: App, opts: { connected: boolean }): Ui {
  const root = document.getElementById('settings')!
  root.innerHTML = html
  const $ = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T
  const key = $<HTMLInputElement>('#key')
  const keyMsg = $<HTMLParagraphElement>('#keymsg')
  const cap = $<HTMLInputElement>('#cap')
  const q = $<HTMLInputElement>('#q')
  const results = $<HTMLUListElement>('#results')
  const searchMsg = $<HTMLParagraphElement>('#searchmsg')
  const paste = $<HTMLInputElement>('#paste')
  const favs = $<HTMLDivElement>('#favs')
  const navbox = $<HTMLElement>('#navbox')

  const commit = (patch: Partial<Settings>) => {
    app.update(patch)
    void saveSettings(app.settings)
  }

  const go = (d: Destination) => {
    results.replaceChildren()
    searchMsg.textContent = ''
    q.value = ''
    void app.navigate(d)
  }

  // ── search ───────────────────────────────────────────────────────────
  let timer = 0
  let lastQuery = ''
  let lastCall = 0
  const runSearch = async () => {
    const text = q.value.trim()
    if (text.length < 3 || text === lastQuery) return
    // Photon's public server: keep to about one request a second.
    const wait = 1000 - (Date.now() - lastCall)
    if (wait > 0) { timer = window.setTimeout(runSearch, wait); return }
    lastQuery = text
    lastCall = Date.now()
    searchMsg.textContent = 'Aranıyor…'
    try {
      const list = await searchPlaces(text, app.position)
      if (q.value.trim() !== text) return
      results.replaceChildren(...list.map(placeItem))
      searchMsg.textContent = list.length ? '' : 'Sonuç yok. Koordinat ya da link yapıştırmayı dene.'
    } catch (e) {
      searchMsg.textContent = `Arama yapılamadı: ${(e as Error).message}`
    }
  }
  q.oninput = () => {
    clearTimeout(timer)
    lastQuery = q.value.trim() === lastQuery ? lastQuery : ''
    timer = window.setTimeout(runSearch, 450)
  }
  const placeItem = (p: Place) => {
    const li = document.createElement('li')
    const b = document.createElement('button')
    b.type = 'button'
    const name = document.createElement('span')
    name.className = 'pname'
    name.textContent = p.name
    const detail = document.createElement('span')
    detail.className = 'pdetail'
    detail.textContent = p.detail
    b.append(name, detail)
    b.onclick = () => go({ name: p.name, lat: p.lat, lon: p.lon })
    li.append(b)
    return li
  }

  // ── paste a coordinate or link ──────────────────────────────────────
  $<HTMLButtonElement>('#go').onclick = () => {
    const r = parseDestination(paste.value)
    if (r.ok) { paste.value = ''; go(r.dest); return }
    searchMsg.textContent = r.reason === 'short-link'
      ? 'Kısa linkler (maps.app.goo.gl) buradan açılamıyor. Linki tarayıcıda açıp adres çubuğundaki uzun linki ya da koordinatı yapıştır.'
      : 'Bu metinde koordinat bulamadım. Örnek: 41.0687, 29.0083'
  }

  // ── favourites ──────────────────────────────────────────────────────
  const renderFavs = (s: Settings) => {
    favs.replaceChildren(...s.favorites.map((f, i) => {
      const wrap = document.createElement('div')
      wrap.className = 'fav'
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = f.name
      b.onclick = () => go(f)
      const del = document.createElement('button')
      del.type = 'button'
      del.className = 'del'
      del.textContent = '×'
      del.setAttribute('aria-label', `${f.name} favorisini sil`)
      del.onclick = () => commit({ favorites: s.favorites.filter((_, j) => j !== i) })
      wrap.append(b, del)
      return wrap
    }))
  }
  $<HTMLButtonElement>('#favadd').onclick = () => {
    const d = app.nav.dest
    if (!d) return
    if (app.settings.favorites.some(f => Math.abs(f.lat - d.lat) < 1e-5 && Math.abs(f.lon - d.lon) < 1e-5)) return
    commit({ favorites: [...app.settings.favorites, { name: d.name, lat: d.lat, lon: d.lon }] })
  }
  $<HTMLButtonElement>('#stop').onclick = () => app.stopNav()

  // ── key and settings ────────────────────────────────────────────────
  $<HTMLButtonElement>('#show').onclick = () => {
    key.type = key.type === 'password' ? 'text' : 'password'
  }
  $<HTMLButtonElement>('#save').onclick = () => {
    commit({ tomtomKey: key.value.trim() })
    keyMsg.textContent = key.value.trim() ? 'Kaydedildi.' : 'Anahtar silindi; trafik kapalı.'
  }
  $<HTMLButtonElement>('#test').onclick = async () => {
    const k = key.value.trim()
    if (!k) { keyMsg.textContent = 'Önce anahtarı gir.'; return }
    keyMsg.textContent = 'Test ediliyor…'
    const err = await app.testKey(k)
    keyMsg.textContent = err ? `Olmadı: ${err}` : 'Anahtar çalışıyor: TomTom trafik verisi alındı.'
  }
  root.querySelectorAll<HTMLButtonElement>('[data-t]').forEach(b => {
    b.onclick = () => {
      const k = b.dataset.t as 'traffic' | 'showCompass' | 'simulate'
      commit({ [k]: !app.settings[k] })
    }
  })
  root.querySelectorAll<HTMLElement>('[data-seg]').forEach(seg => {
    seg.querySelectorAll<HTMLButtonElement>('button').forEach(b => {
      b.onclick = () => commit({ [seg.dataset.seg!]: Number(b.dataset.v) } as Partial<Settings>)
    })
  })
  cap.onchange = () => commit({ dailyCap: Math.max(100, Math.min(100_000, Math.round(Number(cap.value) || 3000))) })

  const update = (s: Settings) => {
    if (document.activeElement !== key && key.value !== s.tomtomKey) key.value = s.tomtomKey
    if (document.activeElement !== cap) cap.value = String(s.dailyCap)
    root.querySelectorAll<HTMLButtonElement>('[data-t]').forEach(b => {
      const on = !!s[b.dataset.t as keyof Settings]
      b.classList.toggle('on', on)
      b.setAttribute('aria-pressed', String(on))
    })
    root.querySelectorAll<HTMLElement>('[data-seg]').forEach(seg => {
      const v = String(s[seg.dataset.seg as keyof Settings])
      seg.querySelectorAll<HTMLButtonElement>('button').forEach(b => {
        const on = b.dataset.v === v
        b.classList.toggle('on', on)
        b.setAttribute('aria-pressed', String(on))
      })
    })
    renderFavs(s)
  }

  const set = (k: string, v: string) => { $(`[data-k="${k}"]`).textContent = v }
  const locText: Record<Snapshot['locStatus'], string> = {
    waiting: 'bekleniyor', ok: 'alınıyor', denied: 'izin yok', unavailable: 'kullanılamıyor',
  }
  const phaseText: Record<Snapshot['nav']['phase'], string> = {
    idle: '', routing: 'Rota hesaplanıyor…', active: '', arrived: 'Vardınız.', error: '',
  }
  let last = 0
  let lastPhase = ''
  const snapshot = (s: Snapshot) => {
    const now = Date.now()
    const phaseChanged = s.nav.phase !== lastPhase
    if (!phaseChanged && now - last < 400) return // the page doesn't need every tick
    last = now
    lastPhase = s.nav.phase
    // Navigation box.
    navbox.hidden = s.nav.phase === 'idle' || !s.nav.dest
    if (!navbox.hidden) {
      set('navdest', s.nav.dest?.name ?? '')
      set('navnext', s.nav.next ?? phaseText[s.nav.phase])
      set('naveta', s.nav.eta ? `Varış ${s.nav.eta}` : '')
      set('navmsg', s.nav.message ?? '')
    }
    const acc = s.fix?.accuracy != null ? ` · ±${Math.round(s.fix.accuracy)} m` : ''
    const age = s.fixAgeMs != null ? ` · ${Math.round(s.fixAgeMs / 1000)} sn önce` : ''
    set('loc', `${s.feed}: ${locText[s.locStatus]}${acc}${age}`)
    const raw = s.rawSpeed != null ? ` (cihaz: ${s.rawSpeed.toFixed(1)} m/s)` : ''
    set('speed', `${s.speedKmh != null ? Math.round(s.speedKmh) + ' km/h' : '—'}${raw}`)
    set('heading', s.heading != null ? `${Math.round(s.heading)}°` : '—')
    set('zoom', s.zoom != null ? `z${s.zoom}${app.settings.zoomOffset ? ` (elle ${app.settings.zoomOffset > 0 ? '+' : ''}${app.settings.zoomOffset})` : ' (oto)'}` : '—')
    set('tiles', app.settings.tomtomKey ? `${s.trafficToday} / ${s.dailyCap}` : 'kapalı (anahtar yok)')
    set('glasses', opts.connected ? 'bağlı' : 'bağlı değil · sadece önizleme')
    set('error', s.mapError ?? s.trafficError ?? '—')
  }

  update(app.settings)
  return { update, snapshot }
}
