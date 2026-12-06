-- 016: Read-path indexes and server-side player session revocation.
--
-- Schema only: one new column with a default, one constraint, eight indexes.
-- No existing row changes. Needs 001, 003 and 013.
--
-- player_credential.session_version: every player session carries the version
-- it was issued under, and is accepted only while it still matches. Sign-out
-- and a password reset or claim add one, which ends every earlier session at
-- once (copies included). Sessions issued before this migration carry no
-- version and count as version 1, the default, so nobody is signed out by it.
alter table player_credential add column if not exists session_version integer not null default 1;
alter table player_credential drop constraint if exists player_credential_session_version_positive;
alter table player_credential add constraint player_credential_session_version_positive
  check (session_version >= 1);

-- Indexes for the queries that read these tables. Plain (not concurrent)
-- builds: migrations run in one transaction. Each blocks writes to its table
-- while it builds; the tables are small.
-- Player Hub: a player's entries, newest first.
create index if not exists application_player_recent
  on application(player_id, created_at desc);
-- A player's fixtures (home or away side), by tournament.
create index if not exists fixture_home_player on fixture(home, tournament_id);
create index if not exists fixture_away_player on fixture(away, tournament_id);
-- A tournament's fixtures in schedule order.
create index if not exists fixture_tournament_order
  on fixture(tournament_id, stage, round, slot, id);
-- Public tournament list: published, not removed, newest first.
create index if not exists tournament_published_recent
  on tournament(created_at desc, id desc) where published and deleted_at is null;
-- Audit history of one record, newest first.
create index if not exists audit_event_entity_recent on audit_event(entity, id desc);
-- Idempotent organizer edits look up their request ID.
create index if not exists audit_event_request_id
  on audit_event((lower(after_value->>'request_id')));
-- Removal of expired rate-limit counters.
create index if not exists rate_limit_expires_at on rate_limit(expires_at);
