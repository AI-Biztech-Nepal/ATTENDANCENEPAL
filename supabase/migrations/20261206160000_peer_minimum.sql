-- Peer feedback needs at least 3 reviewers before the person it is about can see it ("KPI Task System — Workflow Design", A-02:
-- peer averages are hidden when fewer than 3 reviews exist, so no one can work out who rated them).
--
--   * my_feedback_received() holds back a peer piece unless the person has at least 3 peer pieces in the published month it falls in.
--     So no peer rating or comment reaches them, not just the average. The manager, the C-level person and training and
--     compliance are single people, so the minimum does not apply to them.
--   * my_peer_feedback_hidden() says whether anything is being held back, so the screens can say "shown once 3 peers have reviewed"
--     rather than "no feedback". (It does not say how many.)
--
-- Admin and HR read the feedback as before. The published copy of a month leaves the peer average out in the same case (the apps do that
-- when the month is published).
--
-- Run once, in the Supabase SQL editor, after 20261203120000_kpi_month_release.sql. Re-runnable. Do not run 20261203120000 or
-- 20261123140000 again after this: they bring the old function back.

-- Whether the signed-in person has at least 3 peer pieces in the published month that holds `p_day`.
create or replace function my_peers_enough(p_day date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select count(*) >= 3
  from kpi_months k
  join colleague_feedback g on g.company_id = k.company_id and g.given_on between k.period_start and k.period_end
  where k.company_id = my_company_id()
    and k.status = 'published'
    and p_day between k.period_start and k.period_end
    and g.relation = 'peer'
    and g.subject_id = (select employee_id from profiles where id = auth.uid())
$$;
revoke all on function my_peers_enough(date) from public, anon, authenticated;

-- As in 20261203120000_kpi_month_release.sql, holding back peer pieces until there are 3 in the month.
create or replace function my_feedback_received(p_from date, p_to date)
returns table (id uuid, relation text, rating smallint, comment text, given_on date)
language sql
stable
security definer
set search_path = public
as $$
  select f.id, f.relation, f.rating, f.comment, f.given_on
  from colleague_feedback f
  where f.subject_id = (select employee_id from profiles where id = auth.uid())
    and f.given_on between p_from and p_to
    and my_month_published(f.given_on)
    and (f.relation <> 'peer' or my_peers_enough(f.given_on))
  order by f.given_on desc, f.given_at desc;
$$;

-- Whether any peer piece in those days is being held back for want of 3.
create or replace function my_peer_feedback_hidden(p_from date, p_to date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from colleague_feedback f
    where f.subject_id = (select employee_id from profiles where id = auth.uid())
      and f.relation = 'peer'
      and f.given_on between p_from and p_to
      and my_month_published(f.given_on)
      and not my_peers_enough(f.given_on)
  )
$$;
revoke all on function my_peer_feedback_hidden(date, date) from public, anon;
grant execute on function my_peer_feedback_hidden(date, date) to authenticated;

notify pgrst, 'reload schema';
