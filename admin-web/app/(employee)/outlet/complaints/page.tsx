'use client';

import ComplaintsLogPage from '@/app/(admin)/kpi-data/complaints/page';
import { EntryScopeProvider } from '@/components/kpi/EntryParts';
import OutletPage from '@/components/outlet/OutletParts';

// The same page Admin / HR type complaints on, for the manager's own outlet and team (EntryScope).
const AS_MANAGER = { outlet: true };

export default function OutletComplaintsPage() {
  return (
    <OutletPage>
      <EntryScopeProvider value={AS_MANAGER}>
        <ComplaintsLogPage />
      </EntryScopeProvider>
    </OutletPage>
  );
}
