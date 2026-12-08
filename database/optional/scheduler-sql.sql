-- OPTIONAL, run by hand once (Supabase SQL editor). Requires migration 007.
--
-- Runs the notification cycle inside Supabase itself, every minute, with no dependency on the Render backend or a browser tab:
--   due reminders -> occurrences, recurring reminders advanced, inbox rows for reminders / task due / overdue / events.
-- (Sending a push to a device still needs the backend: see scheduler.sql, which calls it. Both can run together; every step
-- is idempotent, so nothing is created twice.)
--
-- Needs pg_cron (free on Supabase). Check: select * from cron.job_run_details order by start_time desc limit 5;
-- Stop it: select cron.unschedule('manolipi-notification-cycle');

create extension if not exists pg_cron;

select cron.schedule('manolipi-notification-cycle', '* * * * *', $$ select public.run_notification_cycle() $$);
