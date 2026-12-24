import type Database from "better-sqlite3";

export function migrateAssignmentLocations(db: Database.Database) {
  db.exec(`
    create table if not exists assignment_locations (
      company_id text not null, allocation_id text not null, location text,
      primary key(company_id, allocation_id)
    );
    create trigger if not exists capture_assignment_location after insert on asset_allocations
    begin
      insert into assignment_locations(company_id, allocation_id, location)
      select new.company_id, new.id, location from assets
      where company_id = new.company_id and id = new.asset_id;
    end;
  `);
}
