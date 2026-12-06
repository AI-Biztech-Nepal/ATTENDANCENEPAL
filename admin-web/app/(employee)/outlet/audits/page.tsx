'use client';

import ChecklistPage from '@/app/(admin)/kpi-data/audits/page';
import { EntryScopeProvider } from '@/components/kpi/EntryParts';
import OutletPage from '@/components/outlet/OutletParts';

// The same page Admin / HR type checks on, for the manager's own team and outlet (EntryScope): they write checks down and correct
// them, never the checklists, and never a check about themselves (the database refuses it).
const AS_MANAGER = { outlet: true };

export default function OutletAuditsPage() {
  return (
    <OutletPage>
      <EntryScopeProvider value={AS_MANAGER}>
        <ChecklistPage />
      </EntryScopeProvider>
    </OutletPage>
  );
}
