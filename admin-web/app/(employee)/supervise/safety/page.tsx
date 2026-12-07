'use client';

import SafetyPage from '@/app/(admin)/kpi-data/safety/page';
import { EntryScopeProvider } from '@/components/kpi/EntryParts';
import StaffFrame from '@/components/staff/StaffFrame';
import { SUPERVISE_SCOPE, useSuperviseTabs } from '@/components/supervise/superviseTabs';

// The same page Admin / HR type the safety log on, for the supervisor's own outlet and team (EntryScope).
export default function SuperviseSafetyPage() {
  return (
    <StaffFrame role="attendant_supervisor" tabs={useSuperviseTabs()}>
      <EntryScopeProvider value={SUPERVISE_SCOPE}>
        <SafetyPage />
      </EntryScopeProvider>
    </StaffFrame>
  );
}
