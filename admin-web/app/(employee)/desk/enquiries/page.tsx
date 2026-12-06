'use client';

import EnquiriesPage from '@/app/(admin)/kpi-data/enquiries/page';
import { EntryScopeProvider } from '@/components/kpi/EntryParts';
import StaffFrame from '@/components/staff/StaffFrame';
import { DESK_SCOPE, useDeskTabs } from '@/components/desk/deskTabs';

// The same page Admin / HR type the enquiries on, for the front desk's own outlet and team (EntryScope).
export default function DeskEnquiriesPage() {
  return (
    <StaffFrame role="front_desk" tabs={useDeskTabs()}>
      <EntryScopeProvider value={DESK_SCOPE}>
        <EnquiriesPage />
      </EntryScopeProvider>
    </StaffFrame>
  );
}
