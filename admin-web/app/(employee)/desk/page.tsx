'use client';

import { usePageTitle } from '@/lib/pageTitle';
import StaffFrame from '@/components/staff/StaffFrame';
import TeamList from '@/components/outlet/TeamList';
import { useDeskTabs } from '@/components/desk/deskTabs';

// The front desk's first page: who of their outlet's team is in today. Look only (outlet_team(): no pay, ID or contact details).
export default function DeskTeamPage() {
  usePageTitle('Front desk');
  return (
    <StaffFrame role="front_desk" tabs={useDeskTabs()}>
      <TeamList />
    </StaffFrame>
  );
}
