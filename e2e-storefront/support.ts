import path from 'node:path';

/** v12 phase 10 (launch pack part 8): the addresses of the shop site's browser run, shared by its config and its specs */
export const SITE_PORT = Number(process.env.E2E_SITE_PORT || 3960);
export const MOCK_PORT = Number(process.env.E2E_SITE_MOCK_PORT || 3961);
export const SITE_BASE_URL = `http://127.0.0.1:${SITE_PORT}`;
export const SITE_MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;
// the placeholder photos of the sample catalog: in the repository's own ignored test-results (not a shared temp folder),
// one per mock port so two runs side by side keep their own; never a path taken from outside
export const SITE_E2E_MEDIA_DIR = path.join(import.meta.dirname, '..', 'test-results', `site-e2e-media-${MOCK_PORT}`);
