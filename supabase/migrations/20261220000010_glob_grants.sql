-- The glob helpers from 20261220000009 were created after the blanket revoke in 20261219000002, so they kept the default
-- EXECUTE for PUBLIC. They are pure and harmless, but every other function is closed to anon; match that.
-- claim_task runs as the caller (security invoker), so signed-in users keep EXECUTE.
revoke execute on function public.glob_literal_prefix(text), public.globs_may_overlap(text[], text[]) from public, anon;
grant execute on function public.glob_literal_prefix(text), public.globs_may_overlap(text[], text[]) to authenticated, service_role;
