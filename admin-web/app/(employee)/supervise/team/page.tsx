'use client';

import { usePageTitle } from '@/lib/pageTitle';
import StaffFrame from '@/components/staff/StaffFrame';
import TeamList from '@/components/outlet/TeamList';
import { useSuperviseTabs } from '@/components/supervise/superviseTabs';

// Who is at the outlet and how their day stands; a name opens their tasks. Look only.
export default function SuperviseTeamPage() {
  usePageTitle('Supervisor');
  return (
    <StaffFrame role="attendant_supervisor" tabs={useSuperviseTabs()}>
      <TeamList personHref={id => `/supervise/team/${id}`} />
    </StaffFrame>
  );
}
