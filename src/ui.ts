// Phone-side settings page (Turkish). Values from the app go in with
// textContent only; the static markup below has no user data in it.

import type { App, Snapshot } from './app'
import { saveSettings, type Settings } from './settings'

const html = `
<h2>Durum</h2>
<dl class="stat">
  <dt>Konum</dt><dd data-k="loc">—</dd>
  <dt>Hız</dt><dd data-k="speed">—</dd>
  <dt>Yön</dt><dd data-k="heading">—</dd>
  <dt>Yakınlık</dt><dd data-k="zoom">—</dd>
  <dt>Karo (bugün)</dt><dd data-k="tiles">—</dd>
  <dt>Gözlük</dt><dd data-k="glasses">—</dd>
  <dt>Son hata</dt><dd data-k="error">—</dd>
</dl>

<h2>Google Maps API anahtarı</h2>
<div class="row">
  <input id="key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="AIza…" aria-label="API anahtarı">
  <button id="show" type="button" aria-label="Anahtarı göster">Göster</button>
</div>
<div class="row">
  <button id="save" type="button">Kaydet</button>
  <button id="test" type="button">Test et</button>
</div>
<p class="note" id="keymsg">Anahtar sadece bu telefonda saklanır; koda ya da repoya girmez.</p>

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
<label for="cap">Günlük karo sınırı</label>
<input id="cap" type="number" inputmode="numeric" min="100" max="100000" step="100">
<p class="note">Sınıra ulaşınca harita yeni karo indirmez. Ayda 100.000 karo ücretsiz.</p>

<h2>Test</h2>
<div class="toggles">
  <button type="button" data-t="simulate">Simüle sürüş</button>
</div>
<p class="note">Büyükdere Caddesi boyunca sahte bir sürüş (Taksim → Maslak). Güzergâh yaklaşık; harita ve trafiği arabaya binmeden denemek için.</p>

<h2>Gözlük kontrolleri</h2>
<ul class="help">
  <li><b>Yukarı kaydır:</b> yakınlaş</li>
  <li><b>Aşağı kaydır:</b> uzaklaş</li>
  <li><b>Dokun:</b> otomatik yakınlığa dön</li>
  <li><b>Çift dokun:</b> çıkış</li>
</ul>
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

  const commit = (patch: Partial<Settings>) => {
    app.update(patch)
    void saveSettings(app.settings)
  }

  $<HTMLButtonElement>('#show').onclick = () => {
    key.type = key.type === 'password' ? 'text' : 'password'
  }
  $<HTMLButtonElement>('#save').onclick = () => {
    commit({ apiKey: key.value.trim() })
    keyMsg.textContent = key.value.trim() ? 'Kaydedildi.' : 'Anahtar silindi.'
  }
  $<HTMLButtonElement>('#test').onclick = async () => {
    const k = key.value.trim()
    if (!k) { keyMsg.textContent = 'Önce anahtarı gir.'; return }
    keyMsg.textContent = 'Test ediliyor…'
    const err = await app.testKey(k)
    keyMsg.textContent = err ? `Olmadı: ${err}` : 'Anahtar çalışıyor: harita ve trafik oturumları açıldı.'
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
    if (document.activeElement !== key && key.value !== s.apiKey) key.value = s.apiKey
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
  }

  const set = (k: string, v: string) => { $(`[data-k="${k}"]`).textContent = v }
  const locText: Record<Snapshot['locStatus'], string> = {
    waiting: 'bekleniyor', ok: 'alınıyor', denied: 'izin yok', unavailable: 'kullanılamıyor',
  }
  let last = 0
  const snapshot = (s: Snapshot) => {
    const now = Date.now()
    if (now - last < 400) return // the page doesn't need every tick
    last = now
    const acc = s.fix?.accuracy != null ? ` · ±${Math.round(s.fix.accuracy)} m` : ''
    const age = s.fixAgeMs != null ? ` · ${Math.round(s.fixAgeMs / 1000)} sn önce` : ''
    set('loc', `${s.feed}: ${locText[s.locStatus]}${acc}${age}`)
    const raw = s.rawSpeed != null ? ` (cihaz: ${s.rawSpeed.toFixed(1)} m/s)` : ''
    set('speed', `${s.speedKmh != null ? Math.round(s.speedKmh) + ' km/h' : '—'}${raw}`)
    set('heading', s.heading != null ? `${Math.round(s.heading)}°` : '—')
    set('zoom', s.zoom != null ? `z${s.zoom}${app.settings.zoomOffset ? ` (elle ${app.settings.zoomOffset > 0 ? '+' : ''}${app.settings.zoomOffset})` : ' (oto)'}` : '—')
    set('tiles', `${s.tilesToday} / ${s.dailyCap}`)
    set('glasses', opts.connected ? 'bağlı' : 'bağlı değil · sadece önizleme')
    set('error', s.lastError ?? '—')
  }

  update(app.settings)
  return { update, snapshot }
}
