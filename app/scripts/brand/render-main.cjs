// Electron main process for scripts/build-brand.ts. Renders each job's HTML in an offscreen,
// transparent window and writes a PNG (alpha kept). Also measures text widths for SVG lockups.
//   electron render-main.cjs <jobs.json>
// jobs.json: { measure?: [{ id, html }], render?: [{ html, width, height, out }] }
// Prints one JSON line on stdout: { widths: { id: px } }.
const { app, BrowserWindow } = require('electron');
const { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { tmpdir } = require('node:os');

const tmp = mkdtempSync(join(tmpdir(), 'ff-brand-'));
let n = 0;

app.disableHardwareAcceleration(); // deterministic software raster, no GPU differences
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.on('window-all-closed', () => { /* keep running between jobs */ });

async function page(width, height, html) {
  const win = new BrowserWindow({
    width, height, show: false, transparent: true, frame: false, backgroundColor: '#00000000',
    useContentSize: true, enableLargerThanScreen: true,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, javascript: true },
  });
  win.setContentSize(width, height);
  const file = join(tmp, `${n++}.html`);
  writeFileSync(file, html);
  await win.loadFile(file);
  await win.webContents.executeJavaScript('document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))');
  return win;
}

app.whenReady().then(async () => {
  try {
    const jobs = JSON.parse(readFileSync(process.argv[process.argv.length - 1], 'utf8'));
    const widths = {};
    for (const m of jobs.measure ?? []) {
      const win = await page(2000, 400, m.html);
      widths[m.id] = await win.webContents.executeJavaScript("document.getElementById('m').getBoundingClientRect().width");
      win.destroy();
    }
    for (const r of jobs.render ?? []) {
      const win = await page(r.width, r.height, r.html);
      const img = await win.webContents.capturePage({ x: 0, y: 0, width: r.width, height: r.height });
      const size = img.getSize();
      const png = size.width === r.width ? img : img.resize({ width: r.width, height: r.height, quality: 'best' });
      mkdirSync(dirname(r.out), { recursive: true });
      writeFileSync(r.out, png.toPNG());
      win.destroy();
    }
    process.stdout.write(JSON.stringify({ widths }) + '\n');
    rmSync(tmp, { recursive: true, force: true });
    app.exit(0);
  } catch (err) {
    console.error(err);
    app.exit(1);
  }
});
