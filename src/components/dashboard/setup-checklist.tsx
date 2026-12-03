"use client";

import Link from "next/link";
import { CheckCircle2, Circle } from "lucide-react";

type SetupData = {
  referenceData: { locations: string[]; brands: string[]; models: string[]; departments: string[] };
  employees: unknown[];
  assets: unknown[];
  permissions: { canOpenAdministration?: boolean };
};

// First-run path: most records depend on Administration lists (locations, brands, models), which new users
// cannot discover from the forms alone. Shown on Overview until every step has at least one record.
export function SetupChecklist({ data }: { data: SetupData }) {
  const admin = Boolean(data.permissions.canOpenAdministration);
  const steps = [
    { done: data.referenceData.locations.length > 0, title: "Add your locations", body: "Offices and IT desks. Assets, stocktakes, handovers and returns all use them.", href: "/admin?section=lists", adminOnly: true },
    { done: data.referenceData.brands.length > 0 && data.referenceData.models.length > 0, title: "Add brands and models", body: "The hardware you buy, so assets can be registered consistently.", href: "/admin?section=lists", adminOnly: true },
    { done: data.referenceData.departments.length > 0, title: "Add departments", body: "Used to group employees and reporting managers.", href: "/admin?section=lists", adminOnly: true, optional: true },
    { done: data.employees.length > 0, title: "Add employees", body: "People who can be issued devices. Import a spreadsheet or add them one at a time.", href: "/employees", adminOnly: false },
    { done: data.assets.length > 0, title: "Register assets", body: "Add devices individually or import your existing register.", href: "/assets", adminOnly: false },
  ];
  const required = steps.filter((step) => !("optional" in step));
  const remaining = required.filter((step) => !step.done).length;
  if (!remaining) return null;
  return <section className="setup-checklist" aria-labelledby="setup-checklist-title">
    <header>
      <h2 id="setup-checklist-title">Get set up</h2>
      <p>{required.length - remaining} of {required.length} required steps done. Lists in Administration come first: the asset, employee and operations forms choose from them.</p>
    </header>
    <ol>
      {steps.map((step) => <li key={step.title} className={step.done ? "done" : ""}>
        {step.done ? <CheckCircle2 size={20} aria-hidden="true" /> : <Circle size={20} aria-hidden="true" />}
        <span><strong>{step.title}{"optional" in step && <em className="setup-optional"> (optional)</em>}</strong><small>{step.body}</small></span>
        {!step.done && (admin || !step.adminOnly
          ? <Link href={step.href}>{step.adminOnly ? "Open Administration" : "Open"}</Link>
          : <small className="setup-ask">Ask an administrator</small>)}
        <span className="visually-hidden">{step.done ? "Done" : "Not done"}</span>
      </li>)}
    </ol>
  </section>;
}
