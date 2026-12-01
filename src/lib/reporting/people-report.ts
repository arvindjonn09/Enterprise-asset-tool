import { locationCountry } from "@/lib/assets/location-address";
import { employeeGeography, type Geography } from "@/lib/dashboard/location-summary";

export const peopleReportEmploymentTypes = ["Full-time", "Contractor"] as const;

export type PeopleReportEmployee = {
  id: string;
  employeeId: string;
  fullName: string;
  workEmail: string;
  department: string;
  employmentType?: string;
  status: string;
  location: string;
  corpCountry?: string;
  corpState?: string;
};

export type PeopleReportAllocation = {
  employeeId: string;
  assetTag: string;
  returnedAt: string;
};

export type PeopleReportRow = {
  employeeId: string;
  fullName: string;
  workEmail: string;
  department: string;
  employmentStatus: string;
  employmentType: string;
  region: string;
  country: string;
  state: string;
  location: string;
  deviceStatus: "Assigned" | "Not assigned";
  assignedDevices: string;
};

export type PeopleReportFilters = {
  employmentType: string;
  region: string;
  country: string;
  state: string;
  location: string;
  deviceStatus: string;
};

export const peopleReportColumns = [
  "Name",
  "Employee ID",
  "Work email",
  "Department",
  "Employment status",
  "Region",
  "Country",
  "State",
  "Location",
  "Device status",
  "Assigned devices",
  "Employment type",
] as const;

export function peopleReportCountry(value: string) {
  return locationCountry(value)?.name || value;
}

export function buildPeopleReportRows(
  employees: PeopleReportEmployee[],
  allocations: PeopleReportAllocation[],
  hierarchy: Geography[],
): PeopleReportRow[] {
  const devicesByEmployee = new Map<string, string[]>();
  for (const allocation of allocations) {
    if (allocation.returnedAt) continue;
    const devices = devicesByEmployee.get(allocation.employeeId) || [];
    devices.push(allocation.assetTag);
    devicesByEmployee.set(allocation.employeeId, devices);
  }

  return employees.map((employee) => {
    const geography = employeeGeography(employee, hierarchy);
    const assignedDevices = devicesByEmployee.get(employee.id) || [];
    return {
      employeeId: employee.employeeId,
      fullName: employee.fullName,
      workEmail: employee.workEmail,
      department: employee.department,
      employmentStatus: employee.status,
      employmentType: employee.employmentType?.trim() || "Not recorded",
      region: geography.region,
      country: peopleReportCountry(geography.country) || "Unclassified",
      state: geography.area || "Unclassified",
      location: geography.location || "Location not recorded",
      deviceStatus: assignedDevices.length ? "Assigned" : "Not assigned",
      assignedDevices: assignedDevices.join(", "),
    };
  });
}

export function filterPeopleReport(
  rows: PeopleReportRow[],
  filters: PeopleReportFilters,
) {
  return rows.filter(
    (row) =>
      (!filters.employmentType || row.employmentType === filters.employmentType) &&
      (!filters.region || row.region === filters.region) &&
      (!filters.country || row.country === filters.country) &&
      (!filters.state || row.state === filters.state) &&
      (!filters.location || row.location === filters.location) &&
      (!filters.deviceStatus || row.deviceStatus === filters.deviceStatus),
  );
}

export function peopleReportValues(row: PeopleReportRow) {
  return [
    row.fullName,
    row.employeeId,
    row.workEmail,
    row.department,
    row.employmentStatus,
    row.region,
    row.country,
    row.state,
    row.location,
    row.deviceStatus,
    row.assignedDevices,
    row.employmentType,
  ];
}
