import { useSearchParams } from 'react-router-dom';
import { ProcurementDesk } from '../components/procurement/ProcurementDesk';
import { requisitionStatusFromAddress } from '../lib/procurement/procurementLists';

export default function ProcurementPage() {
  // package 8: a link into the desk brings its status filter; another filter opens the desk anew
  const [searchParams] = useSearchParams();
  const initialStatus = requisitionStatusFromAddress(searchParams);
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto">
      <ProcurementDesk key={initialStatus} initialStatus={initialStatus} />
    </div>
  );
}
