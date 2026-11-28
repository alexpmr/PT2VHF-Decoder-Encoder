/* Teste de fumaça do app no navegador (Chromium headless). */
const { chromium } = require('playwright');
const path = require('path');
// Uso: npm run build && npx vite preview --port 4173 &  depois  node scripts/e2e-smoke.cjs <pasta-temporária>
// Requer Playwright + Chromium instalados (não faz parte do CI). Usa áudio SINTÉTICO:
// arquivo WAV gerado pelo próprio app e microfone falso do Chromium. Não é teste com rádio.
const SP = process.argv[2] || require('os').tmpdir();
(async () => {
  const wav = path.join(SP, 'cq.wav');
  const browser = await chromium.launch({
    args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`],
  });
  const page = await browser.newPage({ viewport: { width: 1100, height: 1400 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('http://localhost:4173/');
  // 1) Gera WAV pelo próprio app (botão "Baixar WAV de teste")
  await page.fill('#send-text', 'CQ CQ DE PT2VHF PT2VHF K');
  await page.fill('#send-snr', '10');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-wav')]);
  await dl.saveAs(wav);
  // 2) Entrada por arquivo
  await page.setInputFiles('#file', wav);
  await page.waitForFunction(() => document.querySelector('#decoded').textContent.includes('PT2VHF PT2VHF K'), null, { timeout: 30000 });
  const fileText = await page.textContent('#decoded');
  const meters = await page.$$eval('.meters .v', (els) => els.map((e) => e.textContent));
  await page.screenshot({ path: path.join(SP, 'app-file.png'), fullPage: true });
  // 3) Log: salvar QSO e exportar ADIF
  await page.fill('input[name=call]', 'py9zzz');
  await page.fill('input[name=name]', 'João');
  await page.click('#log-form button[type=submit]');
  await page.waitForSelector('#log-body tr');
  const [adi] = await Promise.all([page.waitForEvent('download'), page.click('#btn-export')]);
  const adiPath = path.join(SP, 'log.adi');
  await adi.saveAs(adiPath);
  // 4) Microfone simulado (getUserMedia com arquivo falso do Chromium)
  await page.click('#btn-clear');
  await page.click('#btn-mic');
  await page.waitForFunction(() => /PT2VHF/.test(document.querySelector('#decoded').textContent), null, { timeout: 40000 });
  const micText = await page.textContent('#decoded');
  const status = await page.textContent('#input-status');
  // 5) Clique no waterfall sintoniza
  const box = await page.locator('#wf-overlay').boundingBox();
  await page.mouse.click(box.x + box.width * (800 - 200) / 1200, box.y + 50);
  const tone = await page.inputValue('#tone');
  await page.mouse.click(box.x + box.width * (725 - 200) / 1200, box.y + 50);
  const snapped = await page.inputValue('#tone');
  await page.screenshot({ path: path.join(SP, 'app-mic.png'), fullPage: false });
  const assert = require('assert');
  assert.strictEqual(fileText.trim(), 'CQ CQ DE PT2VHF PT2VHF K', 'texto decodificado do arquivo');
  assert.match(micText, /CQ CQ DE PT2VHF/, 'texto decodificado do microfone falso');
  assert.strictEqual(snapped, '700', 'clique a 725 Hz deve cair no pico de 700 Hz');
  assert.deepStrictEqual(errors, [], 'erros no console');
  console.log(JSON.stringify({ fileText, meters, micText: micText.slice(0, 200), status, toneAfterClick: tone, snappedFrom725: snapped, errors, adi: require('fs').readFileSync(adiPath, 'utf8') }, null, 1));
  await browser.close();
  console.log('E2E OK');
})().catch((e) => { console.error('E2E FAIL', e); process.exit(1); });
