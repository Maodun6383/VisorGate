import '@fontsource/rajdhani/latin-500.css'
import '@fontsource/rajdhani/latin-700.css'
import { OsEventTypeList, waitForEvenAppBridge, type EvenAppBridge, type EvenHubEvent } from '@evenrealities/even_hub_sdk'
import { App, type Gesture } from './app'
import { GlassesDisplay, PreviewDisplay } from './display'
import { BridgeFeed, BrowserFeed, SimFeed } from './location'
import { kv, loadSettings, loadUsage, saveUsage, useBridgeStorage } from './settings'
import { mountUi } from './ui'

const BRIDGE_TIMEOUT_MS = 2500

async function getBridge(): Promise<EvenAppBridge | null> {
  // The SDK resolves a bridge object even in a plain browser; only the Even app
  // (and the simulator) inject the WebView channel it actually talks through.
  if (!('flutter_inappwebview' in window)) return null
  return Promise.race([
    waitForEvenAppBridge().catch(() => null),
    new Promise<null>(r => setTimeout(() => r(null), BRIDGE_TIMEOUT_MS)),
  ])
}

// CLICK_EVENT is 0 and protobuf omits zero values, so a bare envelope is a tap.
const typeOf = (env?: { eventType?: OsEventTypeList }): OsEventTypeList | null =>
  env ? env.eventType ?? OsEventTypeList.CLICK_EVENT : null

function watchCompass(onHeading: (deg: number) => void): void {
  const onOrient = (e: DeviceOrientationEvent & { webkitCompassHeading?: number }) => {
    if (typeof e.webkitCompassHeading === 'number') onHeading(e.webkitCompassHeading)
    else if (e.absolute && typeof e.alpha === 'number') onHeading((360 - e.alpha) % 360)
  }
  window.addEventListener('deviceorientationabsolute', onOrient as EventListener)
  window.addEventListener('deviceorientation', onOrient as EventListener)
}

async function boot(): Promise<void> {
  const bridge = await getBridge()
  if (bridge) useBridgeStorage(bridge)
  // Fonts are bundled (no network); wait so the first frame uses them.
  await Promise.all([
    document.fonts.load('700 60px Rajdhani'),
    document.fonts.load('500 15px Rajdhani'),
  ]).catch(() => {})

  const [settings, usage] = await Promise.all([loadSettings(), loadUsage()])
  const app = new App(settings, kv(), sim => (sim ? new SimFeed() : bridge ? new BridgeFeed(bridge) : new BrowserFeed()))
  if (usage) app.store.restoreUsage(usage.day, usage.count)
  app.store.onUsage = (day, count) => saveUsage(day, count)

  app.addDisplay(new PreviewDisplay(document.getElementById('preview') as HTMLCanvasElement))
  const ui = mountUi(app, { connected: !!bridge })
  app.onSettingsChanged = s => ui.update(s)
  app.onSnapshot = s => ui.snapshot(s)
  watchCompass(deg => app.setCompass(deg))

  if (bridge) {
    const glasses = new GlassesDisplay(bridge)
    glasses.onError = msg => console.warn(msg)
    app.addDisplay(glasses)
    app.onExitRequested = () => { void bridge.shutDownPageContainer(1) }
    bridge.onEvenHubEvent((ev: EvenHubEvent) => {
      const sys = typeOf(ev.sysEvent)
      const txt = typeOf(ev.textEvent)
      const lst = typeOf(ev.listEvent)
      const any = (t: OsEventTypeList) => sys === t || txt === t || lst === t
      if (sys === OsEventTypeList.FOREGROUND_ENTER_EVENT) { glasses.refresh(); return }
      if (sys === OsEventTypeList.FOREGROUND_EXIT_EVENT || sys === OsEventTypeList.IMU_DATA_REPORT) return
      if (sys === OsEventTypeList.SYSTEM_EXIT_EVENT || sys === OsEventTypeList.ABNORMAL_EXIT_EVENT) return
      if (sys === OsEventTypeList.LONG_PRESS_RELEASE_EVENT || sys === OsEventTypeList.LONG_PRESS_EVENT) return
      // Glasses and ring gestures do the same thing here.
      let g: Gesture | null = null
      if (any(OsEventTypeList.DOUBLE_CLICK_EVENT)) g = 'double'
      else if (any(OsEventTypeList.SCROLL_TOP_EVENT)) g = 'up'
      else if (any(OsEventTypeList.SCROLL_BOTTOM_EVENT)) g = 'down'
      else if (any(OsEventTypeList.CLICK_EVENT)) g = 'tap'
      if (g) app.input(g)
    })
  }

  app.start()
}

void boot()
