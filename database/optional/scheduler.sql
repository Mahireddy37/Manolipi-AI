-- OPTIONAL, run by hand once (Supabase SQL editor) after the backend on Render has PUSH_WORKER_SECRET, DATABASE_URL and the
-- VAPID keys set. Not part of database/migrations, so `npm run migrate` never enables extensions or schedules jobs by itself.
--
-- What it does: every minute, Postgres itself (pg_cron, free on Supabase) asks the backend to run one notification pass
-- (pg_net HTTP POST to /api/push/tick). Nothing depends on a browser tab or a WebSocket. A sleeping Render instance is woken
-- by the request; if it is down, the next minute retries and the GitHub Actions workflow remains a 5-minute fallback.
--
-- Before running, replace the two placeholders below. The secret is stored in Supabase Vault (encrypted), not in this file.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 1. Store the endpoint and the shared secret (run once; to change them later use vault.update_secret).
select vault.create_secret('https://mindflow-ai-backend-us.onrender.com/api/push/tick', 'manolipi_push_tick_url');
select vault.create_secret('<PASTE THE SAME VALUE AS PUSH_WORKER_SECRET ON RENDER>', 'manolipi_push_worker_secret');

-- 2. The job. It reads both values from the vault at run time.
select cron.schedule('manolipi-push-tick', '* * * * *', $$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'manolipi_push_tick_url'),
    headers := jsonb_build_object('content-type', 'application/json',
                                  'x-worker-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'manolipi_push_worker_secret')),
    body    := '{}'::jsonb,
    timeout_milliseconds := 55000)
$$);

-- Check it:   select * from cron.job_run_details order by start_time desc limit 5;
--             select status_code, created from net._http_response order by created desc limit 5;
-- Stop it:    select cron.unschedule('manolipi-push-tick');
