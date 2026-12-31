import { useHasAnyPermission } from '../../contexts/AuthContext';
import type { LostLeadProformaDecision } from '../../lib/crm/lostLeadProforma';
import { PROFORMA_CANCEL_PERMISSIONS } from '../../lib/permissions/documentPermissions';

/** v12 evaluation: the answer about the open proforma of a lost file until the seller picks one: cancel, or keep for who may not cancel */
export function useLostLeadProformaDefault(): LostLeadProformaDecision {
  return useHasAnyPermission(PROFORMA_CANCEL_PERMISSIONS) ? 'cancel' : 'keep';
}
