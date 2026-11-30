// @vitest-environment node
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { alertText, monitorHarness } from './helpers/monitorHarness';

// v12 phase 10 (launch pack part 7; owner's decision 24 of V12_SITE_NEXT_START_PLAN.md): the server monitor also watches the
// shop site's own service. Before, the site only had systemd's restart, and a site that stayed down sent no alert. The real
// scripts/monitor.sh runs against a fake app, site and bot.
const ROOT = path.resolve(__dirname, '../../..');

describe('monitor_site_v12_phase10: the shop site\'s service is watched like the app', () => {
  const h = monitorHarness();

  it('sends a site that stops answering once, its recovery once, and takes only «ok» with 200 as up', async () => {
    h.fresh();
    const site = { MONITOR_SITE_URL: `${h.srv.url}/healthz` };
    expect((await h.monitor(site)).code).toBe(0);
    expect(h.srv.sent).toEqual([]);
    h.srv.site = 502;
    expect((await h.monitor(site)).code).toBe(1);
    expect(h.srv.sent).toHaveLength(1);
    expect(h.srv.sent[0]).toContain(alertText('site_down', 'HTTP 502'));
    // a failing check is not sent again before the repeat window
    expect((await h.monitor(site)).code).toBe(1);
    expect(h.srv.sent).toHaveLength(1);
    h.srv.site = 200;
    expect((await h.monitor(site)).code).toBe(0);
    expect(h.srv.sent[1]).toContain(alertText('resolved', alertText('site_ok')));
    // a 200 that is not the site's own «ok» (another program on the port, an nginx page) is not the site
    h.srv.siteBody = '<html>';
    expect((await h.monitor(site)).code).toBe(1);
    expect(h.srv.sent[2]).toContain(alertText('site_down', 'HTTP 200'));
    fs.rmSync(h.dir, { recursive: true, force: true });
  });

  it('checks nothing on a server without the site, nor with MONITOR_SITE_URL=off, and reads the address from .env', async () => {
    h.fresh();
    h.srv.site = 500;
    // no address and no unit file: the server has no site
    expect((await h.monitor()).code).toBe(0);
    expect((await h.monitor({ MONITOR_SITE_URL: 'off' })).code).toBe(0);
    expect(h.srv.sent).toEqual([]);
    fs.rmSync(h.dir, { recursive: true, force: true });
    h.fresh(`MONITOR_SITE_URL=${h.srv.url}/healthz\n`);
    h.srv.site = 500;
    expect((await h.monitor()).code).toBe(1);
    expect(h.srv.sent[0]).toContain(alertText('site_down', 'HTTP 500'));
    fs.rmSync(h.dir, { recursive: true, force: true });
  });

  it('with the site\'s unit file and no address, probes the site\'s default port', async () => {
    h.fresh();
    const unit = path.join(h.dir, 'systemd', 'papital-storefront.service');
    fs.mkdirSync(path.dirname(unit), { recursive: true });
    fs.writeFileSync(unit, '[Unit]\n');
    // the default address is the site's own default (deploy/storefront/storefront.sh, STOREFRONT_PORT 3100)
    expect(fs.readFileSync(path.join(ROOT, 'deploy/storefront/storefront.env.example'), 'utf8')).toMatch(/^STOREFRONT_PORT=3100$/m);
    expect(fs.readFileSync(path.join(ROOT, 'scripts/monitor.sh'), 'utf8')).toContain('SITE_URL="http://127.0.0.1:3100/healthz"');
    const run = await h.monitor();
    // whatever answers on that port here, the site was probed: a failure names it, a pass leaves nothing behind
    if (run.code === 1) expect(run.out).toContain('PROBLEM site (site_down)');
    else expect(fs.existsSync(path.join(h.stateDir, 'check_site'))).toBe(false);
    fs.rmSync(h.dir, { recursive: true, force: true });
  });
});
