// @vitest-environment node
import fs from 'fs';
import net from 'net';
import path from 'path';
import { execFileSync } from 'child_process';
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
    // the site's own body ends without a newline; one at the end is still the site
    h.srv.siteBody = 'ok\n';
    expect((await h.monitor(site)).code).toBe(0);
    expect(h.srv.sent[3]).toContain(alertText('resolved', alertText('site_ok')));
    // a stopped site gives no answer at all: curl's own code (7, nothing listens) tells it from a bad certificate (60)
    const closed = net.createServer();
    await new Promise<void>(resolve => closed.listen(0, '127.0.0.1', resolve));
    const port = (closed.address() as net.AddressInfo).port;
    await new Promise<void>(resolve => closed.close(() => resolve()));
    expect((await h.monitor({ MONITOR_SITE_URL: `http://127.0.0.1:${port}/healthz` })).code).toBe(1);
    expect(h.srv.sent[4]).toContain(alertText('site_down', 'HTTP 000, curl 7'));
    fs.rmSync(h.dir, { recursive: true, force: true });
  });

  it('turning the check off clears an open record, so it does not come back later as a reminder or a stale recovery', async () => {
    h.fresh();
    const site = { MONITOR_SITE_URL: `${h.srv.url}/healthz` };
    h.srv.site = 503;
    expect((await h.monitor(site)).code).toBe(1);
    expect(fs.existsSync(path.join(h.stateDir, 'check_site'))).toBe(true);
    // «OFF» in any case is off, not an address
    const off = await h.monitor({ MONITOR_SITE_URL: 'OFF' });
    expect(off.code).toBe(0);
    expect(off.out).toContain('site check is off; its open record was cleared');
    expect(fs.existsSync(path.join(h.stateDir, 'check_site'))).toBe(false);
    // turned on again while the site is down: a new alert, not a «still» reminder of the old one
    expect((await h.monitor(site)).code).toBe(1);
    expect(h.srv.sent).toHaveLength(2);
    expect(h.srv.sent[1]).toContain(alertText('site_down', 'HTTP 503'));
    expect(h.srv.sent[1]).not.toContain(alertText('still', ''));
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
    // the default address and unit are the site's own (deploy/storefront/storefront.sh, STOREFRONT_PORT 3100)
    const installer = fs.readFileSync(path.join(ROOT, 'deploy/storefront/storefront.sh'), 'utf8');
    expect(installer).toMatch(/^SERVICE_NAME="papital-storefront"$/m);
    expect(installer).toContain('UNIT_FILE="/etc/systemd/system/${SERVICE_NAME}.service"');
    expect(fs.readFileSync(path.join(ROOT, 'deploy/storefront/storefront.env.example'), 'utf8')).toMatch(/^STOREFRONT_PORT=3100$/m);
    expect(fs.readFileSync(path.join(ROOT, 'scripts/monitor.sh'), 'utf8'))
      .toContain('SITE_UNIT="$(setting MONITOR_SITE_UNIT /etc/systemd/system/papital-storefront.service)"');
    // a curl in front of the real one notes every address asked, so the probe is seen whatever answers on that port here
    const bin = path.join(h.dir, 'bin');
    const asked = path.join(h.dir, 'curl-asked.txt');
    const realCurl = execFileSync('bash', ['-c', 'command -v curl'], { encoding: 'utf8' }).trim();
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'curl'), `#!/bin/bash\nprintf '%s\\n' "$*" >> '${asked}'\nexec '${realCurl}' "$@"\n`, { mode: 0o755 });
    const run = await h.monitor({ PATH: `${bin}:${process.env.PATH}` });
    expect(fs.readFileSync(asked, 'utf8')).toMatch(/ http:\/\/127\.0\.0\.1:3100\/healthz$/m);
    if (run.code === 1) expect(run.out).toContain('PROBLEM site (site_down)');
    else expect(fs.existsSync(path.join(h.stateDir, 'check_site'))).toBe(false);
    // without the unit file the same run asks nothing of the site
    fs.rmSync(unit);
    fs.writeFileSync(asked, '');
    await h.monitor({ PATH: `${bin}:${process.env.PATH}` });
    expect(fs.readFileSync(asked, 'utf8')).not.toContain('/healthz');
    fs.rmSync(h.dir, { recursive: true, force: true });
  });
});
