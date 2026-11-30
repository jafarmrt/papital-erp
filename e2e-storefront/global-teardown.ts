import fs from 'node:fs';

/** The placeholder photos of the run (playwright.storefront.config.ts) go with it */
export default function teardown() {
  const dir = process.env.SITE_E2E_MEDIA_DIR;
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
}
