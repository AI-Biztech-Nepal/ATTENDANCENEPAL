import React from 'react';
import { Page } from '../components/kpi/KpiUi';
import ComplaintsEntry from '../components/kpi/ComplaintsEntry';

/** Admin / HR: type in the complaints log. */
export default function ComplaintsScreen() {
  return (
    <Page>
      <ComplaintsEntry outlet={false} />
    </Page>
  );
}
