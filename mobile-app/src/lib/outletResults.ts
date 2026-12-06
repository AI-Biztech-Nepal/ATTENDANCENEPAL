// Ported from admin-web/lib/outletResults.ts — keep the two in step (see mobile-app/README.md, "Shared logic").
import type { Figure } from './kpiPublish';

// An outlet's results for a month come only from what the company published: the manager's own published figures (the outlet's audit,
// complaints, training: the ones their role counts for the outlet) and the team's attendance, which is the average of the
// attendance figures published for the team. Nothing is worked out from unpublished data.

export type TeamFigures = { employee_id: string; figures: Figure[] | null };

/** A person's published attendance figure (present and on time out of the working days), or null when they have none. */
export function attendanceOf(figures: Figure[] | null | undefined): number | null {
  const f = figures?.find(x => x.kpi === 'attendance');
  return f && f.value != null ? f.value : null;
}

/** The team's attendance as one card: the average of the people who have a figure (whole percent). Null when nobody has. */
export function teamAttendance(team: TeamFigures[]): Figure | null {
  const values = team.map(t => attendanceOf(t.figures)).filter((v): v is number => v != null);
  if (values.length === 0) return null;
  const average = Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);
  return {
    kpi: 'team_attendance',
    name: 'Team attendance',
    group: 'Team',
    source: '',
    value: average,
    shown: `${average}%`,
    detail: `Average of ${values.length} ${values.length === 1 ? 'person' : 'people'}, present and on time`,
    target: '',
    standing: null,
  };
}
