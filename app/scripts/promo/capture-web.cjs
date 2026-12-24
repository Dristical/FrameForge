// Electron main: loads public web pages offscreen at 1920 px wide (dark theme), waits for given
// elements, and writes a full-height PNG plus the elements' page rects as JSON.
//   electron capture-web.cjs <jobs.json>   jobs: [{ url, out, waitFor: [selector...], find: { name: selector } }]
const { app, BrowserWindow, nativeTheme } = require('electron');
const { readFileSync, writeFileSync } = require('node:fs');
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.on('window-all-closed', () => {});
const W = 1920;
app.whenReady().then(async () => {
  nativeTheme.themeSource = 'dark';
  try {
    for (const job of JSON.parse(readFileSync(process.argv.at(-1), 'utf8'))) {
      const win = new BrowserWindow({ width: W, height: 1080, show: false, useContentSize: true, enableLargerThanScreen: true, webPreferences: { offscreen: true, sandbox: true } });
      await win.loadURL(job.url);
      const wc = win.webContents;
      win.setContentSize(W, 4000); // lazy sections (e.g. release assets) load only when visible
      for (const sel of job.waitFor ?? []) {
        await wc.executeJavaScript(`new Promise((ok, no) => { const t0 = Date.now(); (function poll(){ if (document.querySelector(${JSON.stringify(sel)})) ok(); else if (Date.now() - t0 > 30000) no(new Error('timeout ' + ${JSON.stringify(sel)})); else setTimeout(poll, 200); })(); })`);
      }
      await new Promise((r) => setTimeout(r, 2500)); // images and fonts settle
      const height = Math.min(9000, await wc.executeJavaScript('document.documentElement.scrollHeight'));
      win.setContentSize(W, height);
      await new Promise((r) => setTimeout(r, 1500));
      const rects = await wc.executeJavaScript(`(${JSON.stringify(job.find ?? {})} && Object.fromEntries(Object.entries(${JSON.stringify(job.find ?? {})}).map(([k, s]) => { const e = document.querySelector(s); if (!e) return [k, null]; const r = e.getBoundingClientRect(); return [k, { x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height }]; })))`);
      const img = await wc.capturePage({ x: 0, y: 0, width: W, height });
      writeFileSync(job.out, img.toPNG());
      writeFileSync(job.out.replace(/\.png$/, '.json'), JSON.stringify({ url: job.url, width: W, height, rects }, null, 1));
      console.log('captured', job.url, height, JSON.stringify(rects));
      win.destroy();
    }
    app.exit(0);
  } catch (e) { console.error(e); app.exit(1); }
});
