-- Defence in depth. NOT applied automatically: review, then run with `npm run migrate` in backend/.
-- Row Level Security already blocks every anon request (verified), but Supabase's default privileges also grant the
-- anon role full table rights and give signed-in users TRUNCATE/REFERENCES/TRIGGER. The app uses none of these
-- (signed-out visitors only call Supabase Auth; signed-in users need only select/insert/update/delete under RLS).
-- This removes the unused privileges. It deletes no data and changes no policy.
revoke all on all tables in schema public from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;
revoke all on public._mindflow_migrations from authenticated;
