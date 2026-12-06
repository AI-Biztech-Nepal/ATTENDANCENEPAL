-- Who gave a piece of colleague feedback is visible to the company Admin only ("KPI Task System — Workflow Design", D-05: reviewer
-- identity visible to the Super Admin only, every view logged, never shown to the reviewed employee). It was also shown to HR and to
-- the person the feedback is about (20261125120000_feedback_names.sql). Now:
--
--   * colleague_feedback_givers() hands names to the Admin of the company and to no one else; HR and the employee get the feedback
--     without a name, shown as its kind ("From a peer"). Every call that shows the Admin names is written to the privacy log, as before.
--   * the two columns that say who gave it can no longer be read from the table by anyone signed in, the Admin included: the names
--     leave the database through the function above, where the view is logged. (Before, HR and the Admin could read them with the
--     table's own read rule.) The functions that give and take back feedback are not affected.
--
-- The feedback itself (rating, comment, kind, day) is read as before.
--
-- Run once, in the Supabase SQL editor, after 20261201220000_private_view_log.sql. Re-runnable. Do not run 20261125120000_feedback_names.sql
-- or 20261201220000_private_view_log.sql again after this: they bring the names back for HR and the employee.

create or replace function colleague_feedback_givers(p_ids uuid[])
returns table (id uuid, giver_name text)
language plpgsql
volatile
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  named uuid[];
  subjects uuid[];
begin
  if not is_admin() then
    return;
  end if;
  return query
    select f.id, coalesce(e.name, nullif(btrim(p.full_name), ''))
    from colleague_feedback f
    left join employees e on e.id = f.reviewer_employee
    left join profiles p on p.id = f.reviewer_user
    where f.id = any(p_ids) and f.company_id = my_company_id();

  -- Only the pieces that came with a name were a reviewer name shown.
  select coalesce(array_agg(f.id), '{}'), coalesce(array_agg(distinct f.subject_id), '{}')
  into named, subjects
  from colleague_feedback f
  left join employees e on e.id = f.reviewer_employee
  left join profiles p on p.id = f.reviewer_user
  where f.id = any(p_ids)
    and coalesce(e.name, nullif(btrim(p.full_name), '')) is not null
    and f.company_id = my_company_id();
  perform write_private_view('reviewer_names', 'colleague_feedback', subjects, named, coalesce(array_length(named, 1), 0));
end;
$$;

revoke all on function colleague_feedback_givers(uuid[]) from public, anon;
grant execute on function colleague_feedback_givers(uuid[]) to authenticated;

-- The table: everything but who gave it. (RLS still decides which rows: Admin / HR of the company.)
revoke select on colleague_feedback from anon, authenticated;
grant select (id, company_id, subject_id, relation, rating, comment, given_on, given_month, given_at) on colleague_feedback to authenticated;

notify pgrst, 'reload schema';
