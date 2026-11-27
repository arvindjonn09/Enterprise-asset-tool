import 'server-only';

import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import type { getSessionUser } from '@/lib/auth/auth-store';
import { resolveWritableDbPath } from '@/lib/database/db-path';
import { migrateLocationHierarchy } from '@/core/database/migrations/location-hierarchy';

type SessionUser = NonNullable<ReturnType<typeof getSessionUser>>;

let db: Database.Database | undefined;

export function getDb() {
  if (!db) {
    db = new Database(resolveWritableDbPath());
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    db.exec(`
      create table if not exists assets (
        id text primary key,
        company_id text not null,
        name text not null,
        model text,
        type text not null default 'Device',
        detail text,
        status text not null default 'Active',
        owner text,
        location text,
        health text not null default 'Good',
        notes text,
        created_by text,
        created_at text not null,
        updated_at text not null,
        unique(company_id, name)
      );
      create table if not exists company_reference_items (
        id text primary key,
        company_id text not null,
        type text not null check(type in ('department','brand','model','location','vendor','vendor_employee')),
        name text not null,
        parent_name text,
        vendor_company text,
        vendor_gst_details text,
        vendor_location text,
        vendor_contact_number text,
        created_by text,
        created_at text not null,
        unique(company_id, type, name)
      );
    `);
    const referenceTable = db.prepare("select sql from sqlite_master where type = 'table' and name = 'company_reference_items'").get() as { sql: string };
    if (!referenceTable.sql.includes("'vendor_employee'")) {
      const existingColumns = db.prepare('pragma table_info(company_reference_items)').all() as Array<{ name: string }>;
      const oldColumn = (name: string) => existingColumns.some((column) => column.name === name) ? name : 'null';
      db.transaction(() => {
      db!.exec(`
        alter table company_reference_items rename to company_reference_items_old;
        create table company_reference_items (
          id text primary key,
          company_id text not null,
          type text not null check(type in ('department','brand','model','location','vendor','vendor_employee')),
          name text not null,
          parent_name text,
          vendor_company text,
          vendor_gst_details text,
          vendor_location text,
          vendor_contact_number text,
          created_by text,
          created_at text not null,
          unique(company_id, type, name)
        );
        insert into company_reference_items
          (id, company_id, type, name, parent_name, vendor_company, vendor_gst_details, vendor_location, vendor_contact_number, created_by, created_at)
          select id, company_id, type, name, ${oldColumn('parent_name')}, ${oldColumn('vendor_company')},
            ${oldColumn('vendor_gst_details')}, ${oldColumn('vendor_location')}, ${oldColumn('vendor_contact_number')}, created_by, created_at
          from company_reference_items_old;
        drop table company_reference_items_old;
      `);
      })();
    }
    const referenceColumns = db.prepare('pragma table_info(company_reference_items)').all() as Array<{ name: string }>;
    if (!referenceColumns.some((column) => column.name === 'parent_name')) db.exec('alter table company_reference_items add column parent_name text');
    if (!referenceColumns.some((column) => column.name === 'vendor_company')) db.exec('alter table company_reference_items add column vendor_company text');
    if (!referenceColumns.some((column) => column.name === 'vendor_gst_details')) db.exec('alter table company_reference_items add column vendor_gst_details text');
    if (!referenceColumns.some((column) => column.name === 'vendor_location')) db.exec('alter table company_reference_items add column vendor_location text');
    if (!referenceColumns.some((column) => column.name === 'vendor_contact_number')) db.exec('alter table company_reference_items add column vendor_contact_number text');
    // Rebuild the CHECK constraint without renaming the original table: preserve
    // financial foreign-key targets, reference versions, indexes and triggers.
    const currentReference = db.prepare("select sql from sqlite_master where name='company_reference_items'").get() as { sql: string };
    if (!currentReference.sql.includes("'asset_owner'")) {
      const objects = db.prepare("select sql from sqlite_master where tbl_name='company_reference_items' and type in ('index','trigger') and sql is not null").all() as Array<{ sql: string }>;
      const columns = (db.prepare('pragma table_info(company_reference_items)').all() as Array<{ name: string }>).map(c => `"${c.name}"`).join(',');
      db.pragma('foreign_keys = OFF');
      db.pragma('legacy_alter_table = ON');
      try {
        db.transaction(() => {
          db!.exec(currentReference.sql.replace(/CREATE TABLE(?: IF NOT EXISTS)?\s+["`]?company_reference_items["`]?/i, 'CREATE TABLE company_reference_items_new').replace("'vendor_employee'", "'vendor_employee','asset_owner'"));
          db!.exec(`insert into company_reference_items_new (${columns}) select ${columns} from company_reference_items;
            drop table company_reference_items;
            alter table company_reference_items_new rename to company_reference_items;`);
          objects.forEach(object => db!.exec(object.sql));
          if ((db!.pragma('foreign_key_check') as unknown[]).length) throw new Error('Reference migration would break a foreign key.');
        })();
      } finally {
        db.pragma('legacy_alter_table = OFF');
        db.pragma('foreign_keys = ON');
      }
    }
  }
  return db;
}

export function randomId(prefix: string) {
  return `${prefix}_${crypto.randomBytes(16).toString('hex')}`;
}

export function listTaxonomy(actor: SessionUser) {
  if (!actor.companyId) throw new Error('Organisation context is required.');
  migrateLocationHierarchy(getDb());
  const rows = getDb().prepare(`
    select type, name, coalesce(parent_name, '') as parentName,
      coalesce(vendor_company, '') as vendorCompany,
      coalesce(vendor_gst_details, '') as vendorGstDetails,
      coalesce(vendor_location, '') as vendorLocation,
      coalesce(vendor_contact_number, '') as vendorContactNumber
    from company_reference_items
    where company_id = ? order by type, lower(name)
  `).all(actor.companyId) as Array<{
    type: 'department' | 'brand' | 'model' | 'location' | 'vendor' | 'vendor_employee' | 'asset_owner';
    name: string;
    parentName: string;
    vendorCompany: string;
    vendorGstDetails: string;
    vendorLocation: string;
    vendorContactNumber: string;
  }>;

  const modelBrands = rows.filter((item) => item.type === 'model').reduce<Record<string, string[]>>((all, item) => {
    (all[item.parentName] ||= []).push(item.name);
    return all;
  }, {});

  return {
    locationHierarchy: getDb().prepare(`select r.name as location, coalesce(h.region,'APAC') as region,
      coalesce(h.country,'') as country, coalesce(h.area,'') as area
      from company_reference_items r left join company_location_hierarchy h
      on h.company_id=r.company_id and h.location=r.name collate nocase
      where r.company_id=? and r.type='location' order by lower(r.name)`)
      .all(actor.companyId) as Array<{location:string;region:string;country:string;area:string}>,
    assetOwners: rows.filter((item) => item.type === 'asset_owner').map((item) => item.name),
    departments: rows.filter((item) => item.type === 'department').map((item) => item.name),
    brands: rows.filter((item) => item.type === 'brand').map((item) => item.name),
    models: rows.filter((item) => item.type === 'model').map((item) => item.name),
    modelsByBrand: modelBrands,
    locations: rows.filter((item) => item.type === 'location').map((item) => item.name),
    vendors: rows.filter((item) => item.type === 'vendor').map((item) => item.name),
    vendorDetails: rows.filter((item) => item.type === 'vendor').map((item) => ({
      name: item.name,
      company: item.vendorCompany,
      gstDetails: item.vendorGstDetails,
      location: item.vendorLocation,
      contactNumber: item.vendorContactNumber,
    })),
    vendorEmployees: rows.filter((item) => item.type === 'vendor_employee').map((item) => ({
      name: item.name,
      location: item.parentName,
    })),
  };
}
