import fs from 'node:fs';
import { SITE_E2E_MEDIA_DIR } from './support';

/** The placeholder photos of the run (playwright.storefront.config.ts) go with it */
export default function teardown() {
  fs.rmSync(SITE_E2E_MEDIA_DIR, { recursive: true, force: true });
}
