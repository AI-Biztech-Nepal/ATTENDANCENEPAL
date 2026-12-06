import React from 'react';
import { Page } from '../components/kpi/KpiUi';
import AuditsEntry from '../components/kpi/AuditsEntry';

/** Admin / HR: type in a paper checklist (the checklists themselves are made on the website). */
export default function AuditsScreen() {
  return (
    <Page>
      <AuditsEntry outlet={false} />
    </Page>
  );
}
