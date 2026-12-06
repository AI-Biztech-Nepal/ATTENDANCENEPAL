'use client';

import { usePageTitle } from '@/lib/pageTitle';
import OutletPage from '@/components/outlet/OutletParts';
import TeamList from '@/components/outlet/TeamList';

// The outlet manager's first page: who is at their outlet and how each person's day stands. Look only: the team comes through
// outlet_team() (no pay, ID or contact details) and a name opens that person's page.
export default function OutletTeamPage() {
  usePageTitle('Outlet');
  return (
    <OutletPage>
      <TeamList personHref={id => `/outlet/team/${id}`} />
    </OutletPage>
  );
}
