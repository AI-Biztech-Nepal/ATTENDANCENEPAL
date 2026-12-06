'use client';

import SessionsPage from '@/app/(admin)/kpi-data/sessions/page';
import { EntryScopeProvider } from '@/components/kpi/EntryParts';
import StaffFrame from '@/components/staff/StaffFrame';
import { DESK_SCOPE, useDeskTabs } from '@/components/desk/deskTabs';

// The same page Admin / HR type the visits on, for the front desk's own outlet and team (EntryScope).
export default function DeskVisitsPage() {
  return (
    <StaffFrame role="front_desk" tabs={useDeskTabs()}>
      <EntryScopeProvider value={DESK_SCOPE}>
        <SessionsPage />
      </EntryScopeProvider>
    </StaffFrame>
  );
}
