import { locationRegions } from "@/lib/assets/location-address";
import { employeeGeography, overviewCountry, locationStateName, type Geography } from "@/lib/dashboard/location-summary";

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
  reportingManagerName?: string;
  jobTitle?: string;
};

export type PeopleReportAllocation = {
  employeeId: string;
  assetTag: string;
  assetType?: string;
  brand?: string;
  model?: string;
  serialNumber?: string;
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
  supervisorName: string;
  jobTitle: string;
  corpState: string;
  corpCountry: string;
  assignedLaptops: string;
  deviceCount: number;
  currentDevices: PeopleReportAllocation[];
};

export type PeopleReportFilters = {
  employmentType: string;
  region: string;
  country: string;
  state: string;
  location: string;
  deviceStatus: string;
  deviceCount?: string;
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
  "Supervisor name",
  "Job title",
  "Corp state",
  "Corp country",
  "Assigned laptops",
  "Current device count",
] as const;

export const peopleReportCountry = overviewCountry;

export function reportRegion(value: string) {
  const region = value.trim();
  return Object.keys(locationRegions).find(key => key.toLowerCase() === region.toLowerCase()) || region || "Unclassified";
}

export const peopleReportState = locationStateName;

export function buildPeopleReportRows(
  employees: PeopleReportEmployee[],
  allocations: PeopleReportAllocation[],
  hierarchy: Geography[],
): PeopleReportRow[] {
  const devicesByEmployee = new Map<string, PeopleReportAllocation[]>();
  for (const allocation of allocations) {
    if (allocation.returnedAt) continue;
    const devices = devicesByEmployee.get(allocation.employeeId) || [];
    devices.push(allocation);
    devicesByEmployee.set(allocation.employeeId, devices);
  }

  return employees.map((employee) => {
    const geography = employeeGeography(employee, hierarchy);
    const country = peopleReportCountry(geography.country) || "Unclassified";
    const assignedDevices = devicesByEmployee.get(employee.id) || [];
    return {
      employeeId: employee.employeeId,
      fullName: employee.fullName,
      workEmail: employee.workEmail,
      department: employee.department,
      employmentStatus: employee.status,
      employmentType: employee.employmentType?.trim() || "Not recorded",
      region: reportRegion(geography.region),
      country,
      state: peopleReportState(country, geography.area) || "Unclassified",
      location: geography.location.trim() || "Location not recorded",
      deviceStatus: assignedDevices.length ? "Assigned" : "Not assigned",
      assignedDevices: assignedDevices.map(({ assetTag }) => assetTag).join(", "),
      supervisorName: employee.reportingManagerName?.trim() || "",
      jobTitle: employee.jobTitle?.trim() || "",
      corpState: employee.corpState?.trim() || "",
      corpCountry: employee.corpCountry?.trim() || "",
      assignedLaptops: assignedDevices.filter(({ assetType }) => assetType?.trim().toLowerCase() === "laptop").map(({ assetTag }) => assetTag).join(", "),
      deviceCount: assignedDevices.length,
      currentDevices: assignedDevices,
    };
  });
}

export function filterPeopleReport(
  rows: PeopleReportRow[],
  filters: PeopleReportFilters,
) {
  const state = filters.country ? peopleReportState(filters.country, filters.state) : filters.state;
  return rows.filter(
    (row) =>
      (!filters.employmentType || row.employmentType === filters.employmentType) &&
      (!filters.region || row.region === filters.region) &&
      (!filters.country || row.country === filters.country) &&
      (!state || row.state === state) &&
      (!filters.location || row.location === filters.location) &&
      (!filters.deviceStatus || row.deviceStatus === filters.deviceStatus) &&
      (!filters.deviceCount || String(row.deviceCount) === filters.deviceCount),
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
    row.supervisorName,
    row.jobTitle,
    row.corpState,
    row.corpCountry,
    row.assignedLaptops,
    row.deviceCount,
  ];
}

// Project the same positions from headers, widths and values. Never use request keys to read raw records.
export function reportColumns(headers: readonly string[], selected: string[]) {
  return headers.flatMap((name, index) => !selected.length || selected.includes(name) ? [index] : []);
}

export function peopleReportSheets(rows: PeopleReportRow[], selected: string[] = [], includeDevices = true) {
  const indices = reportColumns(peopleReportColumns, selected);
  const names = indices.map(index => peopleReportColumns[index]);
  const headers = (columns: readonly string[]) => columns.map((value) => ({ value, fontWeight: "bold" as const }));
  const deviceColumns = ["Name", "Employee ID", "Work email", "Asset tag", "Device type", "Brand", "Model", "Serial number"];
  return [
    {
      stickyRowsCount: 1,
      columns: names.map((header) => ({ width: Math.max(22, header.length + 4, header === "Work email" ? 34 : 0) })),
      data: [headers(names), ...rows.map(row => {
        const values = peopleReportValues(row);
        return indices.map(index => values[index]);
      })],
    },
    {
      sheet: "Current devices",
      stickyRowsCount: 1,
      columns: [28, 18, 34, 20, 18, 20, 26, 24].map((width) => ({ width })),
      data: [headers(deviceColumns), ...rows.flatMap((row) => row.currentDevices.map((device) => [
        row.fullName,
        row.employeeId,
        row.workEmail,
        device.assetTag,
        device.assetType || "",
        device.brand || "",
        device.model || "",
        device.serialNumber || "",
      ]))],
    },
  ].slice(0, includeDevices ? 2 : 1);
}
