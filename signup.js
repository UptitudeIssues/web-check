// Cloudflare dash signup via headless-xvfb Chromium on GitHub-hosted runner.
const { chromium } = require('playwright');
const fs = require('fs');
const EMAIL = process.env.SIGNUP_EMAIL || '';
const PASS = process.env.SIGNUP_PASS || '';
const CLAIM = process.env.CLAIM_URL || '';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
(async () => {
  const browser = await chromium.launch({ headless: false, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-blink-features=AutomationControlled', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    locale: 'en-US', timezoneId: 'America/New_York', viewport: { width: 1366, height: 900 },
  });
  const page = await ctx.newPage();
  await page.addInitScript(() => { try { Object.defineProperty(navigator, 'webdriver', { get: () => false }); } catch (e) {} });
  page.on('response', async r => {
    const u = r.url();
    if (/challenges\.cloudflare\.com\/cdn-cgi|\/api\/v4\/user\/create/.test(u)) {
      let sn = ''; try { if (/\/pat\/|\/fo\//.test(u)) sn = (await r.text()).slice(0, 50); } catch (e) {}
      log('RESP', r.status(), r.request().method(), u.slice(0, 110), sn.replace(/\s+/g, ' ').slice(0, 30));
    }
  });
  const r = await page.goto('https://dash.cloudflare.com/sign-up', { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(e => { log('gotoerr', e.message.slice(0, 80)); return null; });
  log('status', r && r.status(), 'title', await page.title().catch(() => ''));
  const em = page.locator('input[name=email]').first();
  for (let i = 0; i < 60 && !(await em.count()); i++) await page.waitForTimeout(1000);
  if (!(await em.count())) { log('no email input; body', (await page.evaluate(() => document.body.innerText.slice(0, 200)).catch(() => '')).replace(/\n+/g, ' ')); }
  else {
    await page.evaluate(() => { document.querySelectorAll('#onetrust-consent-sdk,.onetrust-pc-dark-filter').forEach(e => e.remove()); }).catch(() => {});
    await em.click({ timeout: 15000 }).catch(() => {});
    await em.fill(EMAIL, { timeout: 20000 }).catch(() => {});
    const pw = page.locator('input[name=password]').first();
    await pw.click({ timeout: 15000 }).catch(() => {});
    await pw.fill(PASS, { timeout: 20000 }).catch(() => {});
    log('filled');
    let tok = null;
    for (let attempt = 0; attempt < 6 && !tok; attempt++) {
      // scroll to the turnstile widget
      await page.evaluate(() => { const se = document.scrollingElement || document.documentElement; se.scrollTo(0, 520); }).catch(() => {});
      await page.waitForTimeout(1500);
      const fr = page.frames().filter(f => /challenges\.cloudflare\.com/.test(f.url()) && /turnstile/.test(f.url()));
      log('attempt', attempt, 'frames', fr.length);
      if (fr.length) {
        const tf = fr[fr.length - 1];
        try {
          const fe = await tf.frameElement();
          const box = await fe.boundingBox();
          log('box', JSON.stringify(box));
          if (box) {
            const x = box.x + box.width / 2, y = box.y + box.height / 2;
            await page.mouse.move(x - 20, y, { steps: 4 }); await page.waitForTimeout(200);
            await page.mouse.move(x, y, { steps: 4 }); await page.waitForTimeout(300);
            await page.mouse.click(x, y); log('CLICKED', Math.round(x), Math.round(y));
          }
        } catch (e) { log('clickerr', e.message.slice(0, 80)); }
      }
      for (let i = 0; i < 30 && !tok; i++) {
        await page.waitForTimeout(1500);
        tok = await page.evaluate(() => { try { return window.turnstile && window.turnstile.getResponse && window.turnstile.getResponse(); } catch (e) { return null; } }).catch(() => null);
        if (!tok) tok = await page.evaluate(() => { const el = document.querySelector('[name="cf-turnstile-response"]'); return el && el.value ? el.value : null; }).catch(() => null);
      }
    }
    log('TOKEN', tok ? ('len=' + tok.length + ' ' + tok.slice(0, 12)) : null);
    await page.screenshot({ path: 'signup.png' }).catch(() => {});
    if (tok) {
      fs.writeFileSync('token.txt', tok);
      const out = await page.evaluate(async ({ tok, CLAIM, EMAIL, PASS }) => {
        const boot = await (await fetch('/api/v4/system/bootstrap', { credentials: 'include' })).json();
        const st = boot?.result?.data?.data?.security_token || '';
        const body = { email: EMAIL, password: PASS, mrk_optin: true, security_token: st, referral_code: null, redirect_uri: CLAIM || 'https://dash.cloudflare.com/', method: null, channel: null, sso: null, sig: null, login_challenge: null, locale: 'en-US', legal_stamp: true, opt_ins: {}, fed_bootstrap_jwt: null, cf_challenge_response: tok };
        const r = await fetch('/api/v4/user/create', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        return { status: r.status, body: (await r.text()).slice(0, 2000) };
      }, { tok, CLAIM, EMAIL, PASS }).catch(e => ({ err: String(e).slice(0, 200) }));
      log('CREATE', JSON.stringify(out));
      await page.waitForTimeout(4000);
      log('post url', page.url());
      const cs = await ctx.cookies();
      log('COOKIES', JSON.stringify(cs.map(c => ({ d: c.domain, n: c.name, v: c.value.slice(0, 40) }))).slice(0, 1500));
      fs.writeFileSync('state.json', JSON.stringify(await ctx.storageState()));
    }
  }
  await browser.close();
})();
