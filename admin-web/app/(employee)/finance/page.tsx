'use client';

import RevenuePage from '@/app/(admin)/kpi-data/revenue/page';
import { EntryScopeProvider } from '@/components/kpi/EntryParts';
import StaffFrame from '@/components/staff/StaffFrame';

// The same page Admin / HR type revenue, budget and cost on, for every branch of the company. No back link: it is Finance's only page.
const AS_FINANCE = { outlet: true, home: null };

export default function FinancePage() {
  return (
    <StaffFrame role="finance" tabs={[]}>
      <EntryScopeProvider value={AS_FINANCE}>
        <RevenuePage />
      </EntryScopeProvider>
    </StaffFrame>
  );
}
