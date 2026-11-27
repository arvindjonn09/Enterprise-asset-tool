import type Database from "better-sqlite3";

// Additive migration: grouped handovers. Legacy asset_handovers rows stay untouched.
export function migrateHandoverRequests(db: Database.Database) {
  db.exec(`
    create table if not exists asset_handover_requests (
      id text primary key,
      company_id text not null,
      employee_id text not null,
      delivery text not null check(delivery in ('posted','in_person')),
      location text not null default '',
      notes text not null default '',
      status text not null default 'awaiting' check(status in ('awaiting','received','problem','cancelled')),
      token_hash text,
      expires_at text,
      typed_name text,
      problem_reason text,
      responded_at text,
      created_by text not null,
      created_at text not null,
      updated_at text not null,
      version integer not null default 1,
      foreign key(employee_id) references asset_employees(id)
    );
    create unique index if not exists idx_handover_request_token
      on asset_handover_requests(token_hash) where token_hash is not null;
    create index if not exists idx_handover_requests_scope
      on asset_handover_requests(company_id, updated_at);
    create table if not exists asset_handover_items (
      request_id text not null,
      company_id text not null,
      allocation_id text not null,
      primary key(request_id, allocation_id),
      unique(company_id, allocation_id),
      foreign key(request_id) references asset_handover_requests(id),
      foreign key(allocation_id) references asset_allocations(id)
    );
    create table if not exists asset_handover_events (
      id text primary key,
      company_id text not null,
      request_id text not null,
      allocation_id text,
      action text not null,
      notes text not null default '',
      actor_user_id text,
      actor_name text not null default '',
      created_at text not null,
      foreign key(request_id) references asset_handover_requests(id)
    );
    create index if not exists idx_handover_events_request
      on asset_handover_events(company_id, request_id, created_at);
    create trigger if not exists asset_handover_events_no_update before update on asset_handover_events
      begin select raise(abort, 'Handover history is immutable'); end;
    create trigger if not exists asset_handover_events_no_delete before delete on asset_handover_events
      begin select raise(abort, 'Handover history is immutable'); end;
  `);
}
