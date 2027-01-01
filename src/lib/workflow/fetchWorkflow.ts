import { fetchJson } from '../../api';
import { withApprovalSpelling } from '../text/approvalSpelling';

/** An answer of the workflow API, with the one spelling of «تأیید» in the names it carries */
export const fetchWorkflow: typeof fetchJson = async (...args: Parameters<typeof fetchJson>) => withApprovalSpelling(await fetchJson(...args));
