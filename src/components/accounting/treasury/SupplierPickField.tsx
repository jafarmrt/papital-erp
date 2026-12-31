import React from 'react';
import { SearchableSelect } from '../../SearchableSelect';
import { PICK_LIST_URLS } from '../../../lib/permissions/pickLists';
import { pickListServerSearchUrl } from '../../../lib/permissions/pickListCap';
import { isSupplierParty, supplierPartyOption } from '../../../lib/treasury/partyPickOption';
import type { Customer } from '../../../types';

export interface PickedSupplier { id: number; name: string }

/** v12 request 20: the supplier of a purchase; a party list cut at the cap also searches on the server, as in the treasury form */
export const SupplierPickField: React.FC<{
  id: string;
  parties: Customer[];
  value: PickedSupplier | null;
  onChange: (supplier: PickedSupplier | null) => void;
}> = ({ id, parties, value, onChange }) => {
  const suppliers = parties.filter(isSupplierParty);
  return (
    <SearchableSelect
      id={id}
      options={suppliers.map(supplierPartyOption)}
      serverSearchUrl={pickListServerSearchUrl(parties, `${PICK_LIST_URLS.customers}?partyType=supplier`)}
      mapResultToOption={supplierPartyOption}
      valueLabel={value?.name || undefined}
      value={value ? String(value.id) : ''}
      onChange={(picked, raw?: Customer) => {
        const found = suppliers.find(s => String(s.id) === picked) ?? (raw && String(raw.id) === picked ? raw : undefined);
        onChange(found ? { id: found.id, name: found.name } : null);
      }}
      placeholder="جست‌وجو و انتخاب تأمین‌کننده..."
      maxResults={50}
      className="w-full"
    />
  );
};
