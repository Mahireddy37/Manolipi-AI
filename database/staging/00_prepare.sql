-- STAGING ONLY. Run FIRST, before database/schema.sql, in the MindFlow-Staging SQL Editor.
-- Creates the migration-tracking table that 003_harden_grants.sql refers to (the backend's `migrate` script normally makes it).
-- Touches nothing else. Safe to run twice.
create table if not exists public._mindflow_migrations (name text primary key, applied_at timestamptz not null default now());
