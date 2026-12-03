// The worker rechecks the same organisation and report permissions just before delivery.
export function eligibleInventoryRecipients(db, companyId, report) {
  const withoutFinancials = !report.columns.includes("cost") && !report.columns.includes("value");
  return db.prepare(`
    select lower(trim(email)) as email, trim(first_name || ' ' || last_name) as name
    from users
    where company_id = ? and status = 'active' and must_change_password = 0
      and (role in ('company_admin', 'lead', 'it_team') or (? and role = 'auditor'))
    order by first_name, last_name, email
  `).all(companyId, Number(withoutFinancials)).filter(row =>
    /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z0-9-]+$/i.test(row.email)
  );
}
