'use client';

import { usePageTitle } from '@/lib/pageTitle';
import StaffFrame from '@/components/staff/StaffFrame';
import SignOffList from '@/components/supervise/SignOffList';
import { useSuperviseTabs } from '@/components/supervise/superviseTabs';

// The attendant supervisor's first page: the tasks staff at their outlet have submitted for a check.
export default function SuperviseSignOffPage() {
  usePageTitle('Supervisor');
  return (
    <StaffFrame role="attendant_supervisor" tabs={useSuperviseTabs()}>
      <SignOffList />
    </StaffFrame>
  );
}
