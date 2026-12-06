'use client';

import { usePageTitle } from '@/lib/pageTitle';
import { EntryScopeProvider, FormGate } from '@/components/kpi/EntryParts';
import StaffFrame from '@/components/staff/StaffFrame';
import FeedbackForm from '@/components/desk/FeedbackForm';
import { DESK_SCOPE, useDeskTabs } from '@/components/desk/deskTabs';

// A paper customer feedback form typed in. Nothing is listed back: the forms and the guest's details are for Admin / HR.
export default function DeskFeedbackPage() {
  usePageTitle('Customer feedback');
  return (
    <StaffFrame role="front_desk" tabs={useDeskTabs()}>
      <EntryScopeProvider value={DESK_SCOPE}>
        <FormGate form="feedback">{() => <FeedbackForm />}</FormGate>
      </EntryScopeProvider>
    </StaffFrame>
  );
}
