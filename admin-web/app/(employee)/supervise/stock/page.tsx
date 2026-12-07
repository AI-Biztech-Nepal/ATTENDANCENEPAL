'use client';

import StockPage from '@/app/(admin)/kpi-data/stock/page';
import { EntryScopeProvider } from '@/components/kpi/EntryParts';
import StaffFrame from '@/components/staff/StaffFrame';
import { SUPERVISE_SCOPE, useSuperviseTabs } from '@/components/supervise/superviseTabs';

// The same page Admin / HR type the stock log on, for the supervisor's own outlet and team (EntryScope).
export default function SuperviseStockPage() {
  return (
    <StaffFrame role="attendant_supervisor" tabs={useSuperviseTabs()}>
      <EntryScopeProvider value={SUPERVISE_SCOPE}>
        <StockPage />
      </EntryScopeProvider>
    </StaffFrame>
  );
}
