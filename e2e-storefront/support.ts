/** v12 phase 10 (launch pack part 8): the addresses of the shop site's browser run, shared by its config and its specs */
export const SITE_PORT = Number(process.env.E2E_SITE_PORT || 3960);
export const MOCK_PORT = Number(process.env.E2E_SITE_MOCK_PORT || 3961);
export const SITE_BASE_URL = `http://127.0.0.1:${SITE_PORT}`;
export const SITE_MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;
