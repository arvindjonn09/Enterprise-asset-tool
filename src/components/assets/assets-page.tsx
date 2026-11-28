"use client";

import "./assets-page.css";
import { AssetFiltersBar, filterAssetRows, type AssetFilters } from "./asset-filters";
import { assetImportColumns, importAssetTypes, type ImportAssetType, type ImportColumn } from "@/lib/assets/import-templates";
import { ReportingManagerPicker } from "./reporting-manager-picker";
import { BulkAllocationDialog } from "./bulk-allocation-dialog";
import { AccessibleDialog } from "../shared/accessible-dialog";
import { AssetAge, AssetWarnings, DiskEditor } from "./asset-register-fields";
import { compareLifecycleEvents } from "@/lib/assets/lifecycle-order.mjs";
import { assetPlaces, assetUsesPlace, conditionChoices, hardwareLabel, isDesktopRegister, storageLabel, type AssetWarning, type StorageDisk } from "@/lib/assets/desktop-register";

import {
  FormEvent,
  ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { clearInvalidOnInput, validateWholeForm } from "@/components/shared/form-validation";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRightLeft,
  Building2,
  ChevronRight,
  Download,
  FileClock,
  Filter,
  Keyboard,
  Laptop,
  Monitor,
  PackageCheck,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  ShoppingCart,
  Truck,
  Undo2,
  Upload,
  UserMinus,
  UserRound,
  Users,
  Wrench,
  X,
} from "lucide-react";
import { AppSidebarNav } from "@/components/navigation/app-sidebar-nav";
import { SidebarProfile } from "@/components/profile/sidebar-profile";
import { AppMobileNav } from "@/components/navigation/app-mobile-nav";
import { ProductBrand } from "@/components/shared/product-brand";
import { ExecutiveHome } from "@/components/dashboard/executive-home";
import { SetupChecklist } from "@/components/dashboard/setup-checklist";
import type { OverviewMode } from "@/lib/dashboard/user-priorities";
import { getWarrantyStatus } from "@/components/dashboard/warranty-summary";
import {
  assetTypes,
  modelsForBrand,
} from "@/lib/assets/asset-specs";
import { ReportBuilder } from "./report-builder";
import { SummaryReportBuilder } from "./summary-report-builder";

export type View =
  | "overview"
  | "employees"
  | "assets"
  | "allocations"
  | "dispatch"
  | "activity"
  | "reports";
type Row = Record<string, string> & { id: string };
type Asset = Row & {
  location: string;
  assetOwner: string;
  place: string;
  storageDisks: StorageDisk[];
  storageKnown: boolean;
  warnings: AssetWarning[];
  reviewWarnings: AssetWarning[];
  yearsOld: string;
  assetTag: string;
  assetType: string;
  status: string;
  condition: string;
  brand: string;
  model: string;
  processor: string;
  ram: string;
  ssd: string;
  warrantyEndDate: string;
  vendor: string;
  poNumber: string;
  purchaseDate: string;
  purchasePriceMinor: string;
  purchaseCurrency: string;
  invoiceNumber: string;
  costCentreCode: string;
  warrantyStartDate: string;
  warrantyCostMinor: string;
  expectedLifecycleMonths: string;
  expectedReplacementDate: string;
  replacementCostMinor: string;
  residualValueMinor: string;
  estimatedCurrentValueMinor: string;
  createdAt: string;
};
type Employee = Row & {
  employeeId: string;
  firstName: string;
  lastName: string;
  fullName: string;
  status: string;
  workEmail: string;
  location: string;
  department: string;
  reportingManagerId: string;
};
type ReportingManager = {
  id: string;
  department: string;
  location: string;
  fullName: string;
  email: string;
};
type Courier = Row & { name: string; location: string; trackingUrlTemplate: string; version: string };
type DispatchDevice = { allocationId: string; assetId: string; assetTag: string; assetType: string; brand: string; model: string; processor: string; ram: string; ssd: string };
type Dispatch = Row & {
  employeeId: string; employeeNumber: string; employeeName: string; status: string;
  sourceLocation: string; shippingAddress: string; reportingManagerId: string;
  reportingManagerName: string; reportingManagerEmail: string; dispatchTeamEmail: string;
  requestedAt: string; requestNotificationStatus: string; requestNotificationError: string;
  courierId: string; courierName: string; trackingId: string; trackingUrl: string;
  dispatchedAt: string; notificationStatus: string; notificationError: string;
  version: string; devices: DispatchDevice[];
};
type Allocation = Row & {
  employeeId: string;
  employeeName: string;
  assetId: string;
  assetTag: string;
  assignedAt: string;
  returnedAt: string;
};
type OffboardingRecovery = {
  allocationId: string;
  employeeId: string;
  assetId: string;
  assetTag: string;
  assetType: string;
  recovered: number;
  remarks: string;
  updatedAt: string;
};
type Activity = Row & {
  action: string;
  assetTag: string;
  assetType: string;
  employeeName: string;
  actorName: string;
  occurredAt: string;
  location: string;
  result: string;
  notes: string;
};
type Decommission = Row & {
  assetId: string;
  decommissionedAt: string;
  reason: string;
  details: string;
  outcome: string;
  recipientEmployeeId: string;
  recipientName: string;
  actorName: string;
  disposalMethod: string;
  disposalValueMinor: string;
  disposalCurrency: string;
};
type RepairHistoryEvent = {
  id: string;
  repairId: string;
  assetId: string;
  title: string;
  vendor: string;
  costMinor: number;
  currency: string;
  previousStatus: string;
  nextStatus: string;
  notes: string;
  createdAt: string;
  actorName: string;
};
type Data = {
  assets: Asset[];
  employees: Employee[];
  reportingManagers: ReportingManager[];
  couriers: Courier[];
  dispatches: Dispatch[];
  allocations: Allocation[];
  offboardingRecoveries: OffboardingRecovery[];
  decommissions: Decommission[];
  repairHistory: RepairHistoryEvent[];
  activityLog: Activity[];
  auditLog: Row[];
  metrics: Record<string, number>;
  referenceData: {
    departments: string[];
    brands: string[];
    models: string[];
    assetOwners: string[];
    modelsByBrand: Record<string, string[]>;
    locations: string[];
    locationHierarchy?: Array<{location:string;region:string;country:string;area:string}>;
    vendors: string[];
    vendorEmployees: Array<{ name: string; location: string }>;
  };
  permissions: {
    canManageRecords: boolean;
    canAllocate: boolean;
    canDecommission: boolean;
    canExport: boolean;
    canAudit: boolean;
    canViewFinancials: boolean;
    canManageFinancials: boolean;
    canViewCostOptimisation: boolean;
    canOpenAdministration?: boolean;
    roleLabel: string;
  };
};
type AssetDefaults = { barcode: string; serialNumber: string; location: string };
type AssignmentDefaults = { employeeId: string; location: string; assetId: string };

const blank: Data = {
  assets: [],
  employees: [],
  reportingManagers: [],
  couriers: [],
  dispatches: [],
  allocations: [],
  offboardingRecoveries: [],
  decommissions: [],
  repairHistory: [],
  activityLog: [],
  auditLog: [],
  metrics: {},
  referenceData: {
    departments: [],
    brands: [],
    models: [],
    assetOwners: [],
    modelsByBrand: {},
    locations: [],
    vendors: [],
    vendorEmployees: [],
  },
  permissions: {
    canManageRecords: false,
    canAllocate: false,
    canDecommission: false,
    canExport: false,
    canAudit: false,
    canViewFinancials: false,
    canManageFinancials: false,
    canViewCostOptimisation: false,
    roleLabel: "Viewer",
  },
};
const countryCodes = [
  ["Australia", "+61"],
  ["New Zealand", "+64"],
  ["India", "+91"],
  ["United Kingdom", "+44"],
  ["United States / Canada", "+1"],
  ["Singapore", "+65"],
  ["United Arab Emirates", "+971"],
  ["Malaysia", "+60"],
  ["Indonesia", "+62"],
  ["Philippines", "+63"],
  ["China", "+86"],
  ["Hong Kong", "+852"],
  ["Japan", "+81"],
  ["South Korea", "+82"],
  ["South Africa", "+27"],
  ["Germany", "+49"],
  ["France", "+33"],
  ["Ireland", "+353"],
  ["Netherlands", "+31"],
  ["Spain", "+34"],
] as const;
const pages: Array<{ id: View; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "employees", label: "Employees" },
  { id: "assets", label: "Assets" },
  { id: "allocations", label: "Assignments & returns" },
  { id: "activity", label: "Activity log" },
  { id: "reports", label: "Reports" },
];

export function AssetsPage({
  workspaceName = "Your organisation",
  isAdmin = false,
  canViewFinancials = false,
  assetId,
  initialView = "overview",
  overviewMode = "asset",
}: {
  workspaceName?: string;
  isAdmin?: boolean;
  canViewFinancials?: boolean;
  assetId?: string;
  initialView?: View;
  overviewMode?: OverviewMode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const topSearch = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<View>(initialView);
  const [data, setData] = useState<Data>(blank);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState<string | null>(null);
  const [bulkAllocationOpen, setBulkAllocationOpen] = useState(false);
  const [assetDefaults, setAssetDefaults] = useState<AssetDefaults>({
    barcode: "",
    serialNumber: "",
    location: "",
  });
  const [assignmentDefaults, setAssignmentDefaults] = useState<AssignmentDefaults>({ employeeId: "", location: "", assetId: "" });

  async function load() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/assets", { cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(result.error || "Unable to load Asset Management.");
      setData(result);
    } catch (nextError) {
      setError(
        nextError instanceof Error
          ? nextError.message
          : "Unable to load Asset Management.",
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("view") as View | null;
    const viewTimer = window.setTimeout(() => {
      if (pages.some((page) => page.id === requested)) setView(requested!);
      if (params.get("dialog") === "asset") {
        setAssetDefaults({
          barcode: params.get("barcode") || "",
          serialNumber: params.get("serial") || "",
          location: params.get("location") || "",
        });
        setDialog("asset");
        params.delete("dialog");
        params.delete("barcode");
        params.delete("serial");
        params.delete("location");
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}?${params}`,
        );
      }
      if (params.get("dialog") === "assign") {
        setAssignmentDefaults({ employeeId: params.get("employeeId") || "", location: params.get("location") || "", assetId: params.get("assetId") || "" });
        setDialog("assign");
      }
      void load();
    });
    return () => window.clearTimeout(viewTimer);
  }, []);

  function openAssignment(assetId?: string) {
    const asset = data.assets.find((item) => item.id === assetId);
    setAssignmentDefaults({ employeeId: "", location: asset?.location || "", assetId: asset?.id || "" });
    setDialog("assign");
  }

  function openDialog(value: string) {
    if (value === "assign") openAssignment();
    else setDialog(value);
  }

  function openAssetDialog(value: string) {
    if (value === "assign") openAssignment(assetId);
    else setDialog(value);
  }
  useEffect(() => {
    if (pathname !== "/scan") return;
    const receiveScan = (event: Event) => {
      const detail = (event as CustomEvent<{ code?: string; serial?: string }>).detail || {};
      setQuery(detail.code || detail.serial || "");
      window.setTimeout(() => topSearch.current?.focus());
    };
    window.addEventListener("asset-native-scan", receiveScan);
    if (navigator.userAgent.includes("AssetHaloAndroid/")) window.location.href = "assetmanagement://scan";
    else window.setTimeout(() => topSearch.current?.focus());
    return () => window.removeEventListener("asset-native-scan", receiveScan);
  }, [pathname]);
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        topSearch.current?.focus();
      }
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  function go(next: View) {
    if (assetId) {
      router.push(`/assets?view=${next}`);
      return;
    }
    setView(next);
    setQuery("");
    router.replace(`${pathname}?view=${next}`, { scroll: false });
  }

  async function save(action: string, body: Record<string, unknown>) {
    setNotice("Saving…");
    const response = await fetch("/api/assets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...body }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = result.error || "Unable to save.";
      setNotice(message);
      return message;
    }
    setDialog(null);
    setAssetDefaults({ barcode: "", serialNumber: "", location: "" });
    const linkNote = result.result?.handoverEmailSent === false ? " The handover confirmation link was not emailed; see Handovers." : "";
    setNotice((
      action === "createDispatchRequest" || action === "updateDispatchRequest"
        ? result.result?.emailSent
          ? "Dispatch request saved and emailed to the dispatch team and reporting manager."
          : "Dispatch request saved, but its email could not be sent. Use Resend request email."
        : action === "completeDispatch"
          ? result.result?.emailSent
            ? "Dispatch completed and shipment details emailed."
            : "Dispatch completed, but its shipment email could not be sent. Use Resend shipment email."
          : action === "resendDispatchRequest" || action === "resendDispatch"
            ? result.result?.emailSent
              ? "Email sent successfully."
              : "Email could not be sent. Check SMTP settings and retry."
      : action === "return"
        ? body.resultingStatus === "Available"
          ? "Device returned to inventory and is instock for reassignment."
          : `Device returned with status: ${body.resultingStatus}.`
        : action === "offboardEmployee"
          ? result.result?.managerNotified
            ? "Offboarding started and the reporting manager was emailed."
            : "Offboarding started, but the reporting manager email could not be sent."
          : action === "saveOffboardingRecovery"
            ? "Device recovery checklist saved."
            : "Saved successfully.") + linkNote,
    );
    await load();
    return "";
  }

  async function imported(count: number) {
    setDialog(null);
    setNotice(
      `${count} ${count === 1 ? "record" : "records"} imported successfully.`,
    );
    await load();
  }

  const filteredAssets = useMemo(
    () => filter(data.assets, query),
    [data.assets, query],
  );
  const filteredEmployees = useMemo(
    () => filter(data.employees.filter(employee => !Number(employee.onboardingPending)), query),
    [data.employees, query],
  );
  const filteredAllocations = useMemo(
    () => filter(data.allocations, query),
    [data.allocations, query],
  );
  const filteredActivity = useMemo(
    () => filter(data.activityLog, query),
    [data.activityLog, query],
  );

  return (
    <main className="app-shell asset-shell">
      <aside className="sidebar">
        <ProductBrand />
        <AppSidebarNav isAdmin={isAdmin} canViewFinancials={canViewFinancials} />
        <SidebarProfile />
      </aside>
      <section className="content-area asset-content">
        <header className="topbar">
          <div className="workspace-switcher">
            <Building2 size={18} />
            {workspaceName}
          </div>
          <label className="search-box">
            <Search size={20} />
            <input
              ref={topSearch}
              aria-label="Search current view"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search current view…"
            />
            <kbd>Ctrl + K</kbd>
          </label>
          <div className="top-actions">
            <span className="role-indicator">{data.permissions.roleLabel}</span>
            <ThemeToggle />
          </div>
        </header>
        {notice && (
          <div className="notice" role="status">
            {notice}
            <button onClick={() => setNotice("")} aria-label="Dismiss">
              <X size={16} />
            </button>
          </div>
        )}
        {assetId ? (
          loading ? (
            <State
              title="Loading asset lifecycle"
              body="Retrieving the complete history…"
            />
          ) : error ? (
            <State
              title="Something went wrong"
              body={error}
              action={
                <button onClick={() => void load()}>
                  <RefreshCw size={16} />
                  Retry
                </button>
              }
            />
          ) : (
            <AssetLifecycleDetails
              assetId={assetId}
              data={data}
              open={openAssetDialog}
            />
          )
        ) : (
          <>
            {view !== "overview" && <section className="module-head">
              <div>
                <small>{data.permissions.roleLabel}</small>
                <h1>{{ overview: "Overview", assets: "Asset register", employees: "Employees", allocations: "Assignments & returns", dispatch: "Dispatch", activity: "Activity log", reports: "Reports" }[view]}</h1>
                <p>{{
                  overview: "Your organisation at a glance.",
                  assets: "Every device you own: where it is, who has it, and its condition, warranty and value.",
                  employees: "People who can be issued equipment, with their manager, location and current devices.",
                  allocations: "Issue devices to people and record their return.",
                  dispatch: "Ship devices to remote employees and track each shipment until it is delivered.",
                  activity: "Who changed what, and when: assignments, returns and record changes.",
                  reports: "Build, filter and export reports on your assets and people.",
                }[view]}</p>
              </div>
              <div className="actions">
                <button
                  disabled={!data.permissions.canAllocate}
                  onClick={() => setDialog("return")}
                >
                  <ArrowDownToLine size={17} />
                  Return asset
                </button>
                <button
                  className="primary"
                  disabled={!data.permissions.canAllocate}
                  onClick={() => openAssignment()}
                >
                  <ArrowRightLeft size={17} />
                  Assign asset
                </button>
              </div>
            </section>}
            {/* Dispatch is its own module in the sidebar; the asset-register tabs would only lead out of it. */}
            {view !== "overview" && view !== "dispatch" && <nav className="module-tabs" aria-label="Asset Management pages">
              {pages.map((page) => (
                <button
                  className={view === page.id ? "active" : ""}
                  aria-current={view === page.id ? "page" : undefined}
                  onClick={() => go(page.id)}
                  key={page.id}
                >
                  {page.label}
                </button>
              ))}
            </nav>}
            {loading ? (
              <State
                title="Loading Asset Management"
                body="Retrieving organisation records…"
              />
            ) : error ? (
              <State
                title={
                  error.includes("Permission")
                    ? "Access denied"
                    : "Something went wrong"
                }
                body={error}
                action={
                  <button onClick={() => void load()}>
                    <RefreshCw size={16} />
                    Retry
                  </button>
                }
              />
            ) : (
              <Content
                view={view}
                overviewMode={overviewMode}
                data={data}
                query={query}
                setQuery={setQuery}
                assets={filteredAssets}
                employees={filteredEmployees}
                allocations={filteredAllocations}
                activity={filteredActivity}
                open={openDialog}
                openBulkAllocation={() => setBulkAllocationOpen(true)}
                save={save}
                isAdmin={isAdmin}
              />
            )}
          </>
        )}

      </section>
      {dialog && (
        <Dialog
          key={dialog}
          kind={dialog}
          data={data}
          close={() => {
            setDialog(null);
            setAssetDefaults({ barcode: "", serialNumber: "", location: "" });
          }}
          save={save}
          imported={imported}
          assetDefaults={assetDefaults}
          assignmentDefaults={assignmentDefaults}
        />
      )}
      {bulkAllocationOpen && <BulkAllocationDialog
        close={() => setBulkAllocationOpen(false)}
        saved={async (count, emailed) => {
          setBulkAllocationOpen(false);
          setNotice(`${count} ${count === 1 ? "assignment" : "assignments"} saved.${emailed ? " Handover confirmations were emailed." : " Check Handovers for confirmation delivery."}`);
          await load();
        }}
      />}
      <AppMobileNav isAdmin={isAdmin} canViewFinancials={canViewFinancials} />
    </main>
  );
}

function Content({
  view,
  overviewMode,
  data,
  query,
  setQuery,
  assets,
  employees,
  allocations,
  activity,
  open,
  openBulkAllocation,
  save,
  isAdmin,
}: {
  view: View;
  overviewMode: OverviewMode;
  data: Data;
  query: string;
  setQuery: (value: string) => void;
  assets: Asset[];
  employees: Employee[];
  allocations: Allocation[];
  activity: Activity[];
  open: (value: string) => void;
  openBulkAllocation: () => void;
  save: (action: string, body: Record<string, unknown>) => Promise<string>;
  isAdmin: boolean;
}) {
  const showPlace = assets.some(asset => assetUsesPlace(asset.assetType));
  const currentEmployees = new Map(data.allocations.filter(item => !item.returnedAt).map(item => [item.assetId, item.employeeName]));
  if (view === "overview")
    return <><SetupChecklist data={data} /><ExecutiveHome data={data} open={open} isAdmin={isAdmin} mode={overviewMode} /></>;
  if (view === "employees")
    return (
      <List
        title="Employees"
        subtitle="People who can receive organisation assets."
        query={query}
        setQuery={setQuery}
        total={data.employees.filter(employee => !Number(employee.onboardingPending)).length}
        rows={employees}
        columns={[
          "Employee",
          "Type",
          "Department",
          "Location",
          "Status",
          "Actions",
        ]}
        actions={
          <>
            <button
              disabled={!data.permissions.canManageRecords}
              onClick={() => open("import-employees")}
            >
              <Upload size={16} />
              Bulk import
            </button>
            <button
              className="primary"
              disabled={!data.permissions.canManageRecords}
              onClick={() => open("employee")}
            >
              <Plus size={16} />
              Add employee
            </button>
            <button
              className="offboard-action"
              disabled={!data.permissions.canAllocate}
              onClick={() => open("offboard")}
            >
              <UserMinus size={16} />
              Offboard employee
            </button>
          </>
        }
        add={
          data.permissions.canManageRecords ? (
            <button className="primary" onClick={() => open("employee")}>
              Add the first employee
            </button>
          ) : undefined
        }
        cells={(row) => {
          const employee = row as Employee;
          return [
            <button
              className="row-link"
              key="employee"
              onClick={() => open(`employee-details:${employee.id}`)}
            >
              <strong>{employee.fullName}</strong>
              <small>
                {employee.employeeId} · {employee.workEmail || "No email"}
              </small>
            </button>,
            employee.employmentType,
            employee.department || "—",
            employee.location || "—",
            <Pill key="status" value={employee.status} />,
            data.permissions.canManageRecords ? (
              <span className="table-actions" key="actions">
                <button
                  className="table-action"
                  onClick={() => open(`edit-employee:${employee.id}`)}
                >
                  Edit
                </button>
                {data.permissions.canAllocate &&
                employee.status === "Offboarding" ? (
                  <button
                    className="table-action offboard-action"
                    onClick={() => open(`offboard:${employee.id}`)}
                  >
                    <PackageCheck size={14} />
                    Recovery
                  </button>
                ) : (
                  data.permissions.canAllocate &&
                  employee.status !== "Inactive" && (
                    <button
                      className="table-action offboard-action"
                      onClick={() => open(`offboard:${employee.id}`)}
                    >
                      <UserMinus size={14} />
                      Offboard
                    </button>
                  )
                )}
              </span>
            ) : (
              "—"
            ),
          ];
        }}
      />
    );
  if (view === "assets")
    return (
      <List
        title="Assets"
        subtitle="The organisation asset register and lifecycle state."
        query={query}
        setQuery={setQuery}
        total={data.assets.length}
        filterOptions={data.assets}
        rows={assets}
        columns={[
          "Asset Tag",
          "Type",
          "Brand & Model",
          "Status",
          "Condition",
          "Location",
          "Employee",
          ...(showPlace ? ["Place"] : []),
          "Storage",
          "Years old",
          "Actions",
        ]}
        actions={
          <>
            <button
              disabled={!data.permissions.canManageRecords}
              onClick={() => open("import-assets")}
            >
              <Upload size={16} />
              Bulk import
            </button>
            <button
              className="primary"
              disabled={!data.permissions.canManageRecords}
              onClick={() => open("asset")}
            >
              <Plus size={16} />
              Add asset
            </button>
          </>
        }
        add={
          data.permissions.canManageRecords ? (
            <button className="primary" onClick={() => open("asset")}>
              Add the first asset
            </button>
          ) : undefined
        }
        cells={(row) => {
          const asset = row as Asset;
          return [
            <Link className="row-link" key="asset" href={`/assets/${asset.id}`}>
              <strong>{asset.assetTag} <AssetWarnings warnings={asset.warnings} /></strong>
              <small>{asset.serialNumber || "No serial number"}</small>
            </Link>,
            asset.assetType,
            hardwareLabel(asset.brand,asset.model) || "—",
            <Pill key="status" value={asset.status} />,
            asset.condition || "Unknown",
            asset.location || "—",
            currentEmployees.get(asset.id) || "Unassigned",
            ...(showPlace ? [assetUsesPlace(asset.assetType) ? asset.place || "Unknown" : ""] : []),
            storageLabel(asset.storageDisks,asset.storageKnown) || "Unknown",
            <AssetAge key="age" start={asset.warrantyStartDate} initial={asset.yearsOld}/>,
            data.permissions.canManageRecords ? (
              <button
                className="table-action"
                key="edit"
                onClick={() => open(`edit-asset:${asset.id}`)}
              >
                Edit
              </button>
            ) : (
              "—"
            ),
          ];
        }}
      />
    );
  if (view === "allocations")
    return (
      <List
        title="Assignments & returns"
        subtitle="Assignment, return and handover history."
        query={query}
        setQuery={setQuery}
        total={data.allocations.length}
        rows={allocations}
        columns={[
          "Employee",
          "Asset",
          "Assigned",
          "Expected Return",
          "Returned",
          "Result",
        ]}
        actions={
          <>
            <button disabled={!data.permissions.canAllocate} onClick={openBulkAllocation}>
              <Upload size={16} />
              Bulk assign
            </button>
            <button
              onClick={() =>
                document.getElementById("allocation-table")?.scrollIntoView()
              }
            >
              <FileClock size={16} />
              Handover History
            </button>
            <button
              disabled={!data.permissions.canAllocate}
              onClick={() => open("return")}
            >
              <ArrowDownToLine size={16} />
              Return asset
            </button>
            <button
              className="primary"
              disabled={!data.permissions.canAllocate}
              onClick={() => open("assign")}
            >
              <ArrowRightLeft size={16} />
              Assign asset
            </button>
          </>
        }
        add={
          data.permissions.canAllocate ? (
            <button className="primary" onClick={() => open("assign")}>
              Assign the first asset
            </button>
          ) : undefined
        }
        id="allocation-table"
        cells={(row) => {
          const item = row as Allocation;
          return [
            <strong key="employee">
              {item.employeeName}
              <small>{item.employeeNumber}</small>
            </strong>,
            item.assetTag,
            item.assignedAt,
            item.expectedReturnAt || "—",
            item.returnedAt || <Pill key="active" value="Active" />,
            <span key="result">
              {item.resultingStatus || "Assigned"}
              {(item.returnNotes || item.handoverNotes) && (
                <small>{item.returnNotes || item.handoverNotes}</small>
              )}
            </span>,
          ];
        }}
      />
    );
  if (view === "dispatch")
    return <DispatchPage data={data} save={save} />;
  if (view === "activity")
    return (
      <List
        title="Device activity log"
        subtitle={data.permissions.canAudit
          ? "Recent assignments, returns and recorded changes in this organisation."
          : "Recent assignments and returns. Full asset change history requires audit access."}
        query={query}
        setQuery={setQuery}
        total={data.activityLog.length}
        rows={activity}
        columns={[
          "Action",
          "Asset / Record",
          "Employee",
          "Performed By",
          "When",
          "Site / Result",
        ]}
        actions={<span className="activity-limit">Latest 200 events</span>}
        cells={(row) => {
          const item = row as Activity;
          return [
            <Pill key="action" value={item.action} />,
            <strong key="asset">
              {item.assetTag}
              <small>{item.assetType}</small>
            </strong>,
            item.employeeName,
            item.actorName,
            formatTimestamp(item.occurredAt),
            <span key="result">
              {item.location || "—"}
              <small>{item.result}</small>
              {item.notes && (
                <small className="log-notes">Notes: {item.notes}</small>
              )}
            </span>,
          ];
        }}
      />
    );
  return <Reports data={data} query={query} setQuery={setQuery} />;
}

function DispatchPage({ data, save }: { data: Data; save: (action: string, body: Record<string, unknown>) => Promise<string> }) {
  const [editing, setEditing] = useState<Dispatch | null>(null);
  const [completing, setCompleting] = useState<Dispatch | null>(null);
  const [actionError, setActionError] = useState("");
  async function resend(action: "resendDispatchRequest" | "resendDispatch", id: string) {
    setActionError(await save(action, { id }));
  }
  return (
    <section className="page dispatch-page">
      <Heading title="Dispatch" subtitle="Request device shipments, notify the dispatch team, and record tracking details." />
      {data.permissions.canAllocate && <DispatchRequestForm data={data} save={save} />}
      {actionError && <div className="public-error" role="alert">{actionError}</div>}
      <section className="card">
        <div className="card-head"><h2>Dispatch register</h2><span>{data.dispatches.length} requests</span></div>
        <div className="dispatch-list">
          {data.dispatches.map((dispatch) => (
            <article key={dispatch.id} className="dispatch-card">
              <header>
                <div><strong>{dispatch.employeeName}</strong><small>{dispatch.employeeNumber} · {dispatch.sourceLocation}</small></div>
                <Pill value={dispatch.status} />
              </header>
              <dl>
                <div><dt>Destination</dt><dd>{dispatch.shippingAddress}</dd></div>
                <div><dt>Reporting manager</dt><dd>{dispatch.reportingManagerName}<small>{dispatch.reportingManagerEmail}</small></dd></div>
                <div><dt>Dispatch team</dt><dd>{dispatch.dispatchTeamEmail}</dd></div>
                <div><dt>Requested</dt><dd>{formatTimestamp(dispatch.requestedAt || dispatch.createdAt)}</dd></div>
                {dispatch.status === "dispatched" && <>
                  <div><dt>Courier</dt><dd>{dispatch.courierName}</dd></div>
                  <div><dt>Tracking</dt><dd><a href={dispatch.trackingUrl} target="_blank" rel="noreferrer">{dispatch.trackingId}</a></dd></div>
                </>}
              </dl>
              <div className="dispatch-devices">{dispatch.devices.map((device) => <span key={device.assetId}><strong>{device.assetTag}</strong> {device.assetType} · {[device.brand, device.model].filter(Boolean).join(" ")}</span>)}</div>
              <p className={dispatch.requestNotificationStatus === "failed" ? "dispatch-email failed" : "dispatch-email"}>
                Request email: {dispatch.requestNotificationStatus}{dispatch.requestNotificationError ? ` — ${dispatch.requestNotificationError}` : ""}
              </p>
              {dispatch.status === "dispatched" && <p className={dispatch.notificationStatus === "failed" ? "dispatch-email failed" : "dispatch-email"}>Shipment email: {dispatch.notificationStatus}{dispatch.notificationError ? ` — ${dispatch.notificationError}` : ""}</p>}
              {data.permissions.canAllocate && <div className="dispatch-actions">
                {dispatch.status === "pending" ? <>
                  <button onClick={() => setEditing(dispatch)}>Edit</button>
                  <button onClick={() => void resend("resendDispatchRequest", dispatch.id)}><Send size={15} />Resend request email</button>
                  <button className="primary" onClick={() => setCompleting(dispatch)}><Truck size={15} />Mark dispatched</button>
                </> : <>
                  <button onClick={() => void resend("resendDispatch", dispatch.id)}><Send size={15} />Resend shipment email</button>
                  <Link className="button-link" href={`/dispatch/${dispatch.id}/print`}>Packing slip</Link>
                </>}
              </div>}
            </article>
          ))}
          {!data.dispatches.length && <Empty title="No dispatch requests" body="Create a request to allocate devices and notify the dispatch team." />}
        </div>
      </section>
      {editing && <AccessibleDialog labelledBy="edit-dispatch-title" close={() => setEditing(null)}>
        <div className="dialog-head"><h2 id="edit-dispatch-title">Edit dispatch request</h2><button aria-label="Close" onClick={() => setEditing(null)}><X /></button></div>
        <DispatchRequestForm key={editing.id} data={data} dispatch={editing} save={save} close={() => setEditing(null)} />
      </AccessibleDialog>}
      {completing && <CompleteDispatchForm dispatch={completing} data={data} save={save} close={() => setCompleting(null)} />}
    </section>
  );
}

function DispatchRequestForm({ data, dispatch, save, close }: { data: Data; dispatch?: Dispatch; save: (action: string, body: Record<string, unknown>) => Promise<string>; close?: () => void }) {
  const initialEmployee = dispatch ? data.employees.find((employee) => employee.id === dispatch.employeeId) : undefined;
  const [employeeId, setEmployeeId] = useState(dispatch?.employeeId || "");
  const [employeeQuery, setEmployeeQuery] = useState(initialEmployee ? `${initialEmployee.fullName} · ${initialEmployee.employeeId}` : "");
  const [sourceLocation, setSourceLocation] = useState(dispatch?.sourceLocation || "");
  const [deviceSearch, setDeviceSearch] = useState("");
  const [deviceQuery, setDeviceQuery] = useState("");
  const [assetIds, setAssetIds] = useState<string[]>(dispatch?.devices.map((device) => device.assetId) || []);
  const [shippingAddress, setShippingAddress] = useState(dispatch?.shippingAddress || "");
  const [managerId, setManagerId] = useState(dispatch?.reportingManagerId || initialEmployee?.reportingManagerId || "");
  const [dispatchTeamEmail, setDispatchTeamEmail] = useState(dispatch?.dispatchTeamEmail || "");
  const [error, setError] = useState("");
  const activeEmployees = data.employees.filter((employee) => employee.status === "Active");
  const matches = employeeId ? [] : activeEmployees.filter((employee) => `${employee.fullName} ${employee.employeeId}`.toLowerCase().includes(employeeQuery.toLowerCase())).slice(0, 10);
  const currentAssetIds = new Set(dispatch?.devices.map((device) => device.assetId) || []);
  const candidates = data.assets.filter((asset) => asset.location.toLowerCase() === sourceLocation.toLowerCase() && (asset.status === "Available" || currentAssetIds.has(asset.id)));
  const normalizedDeviceQuery = deviceQuery.toLowerCase();
  const matchingCandidates = normalizedDeviceQuery
    ? candidates.filter((asset) => [asset.assetTag, asset.assetType, asset.brand, asset.model, asset.serialNumber, asset.barcode, asset.processor, asset.ram, asset.ssd]
      .some((value) => value.toLowerCase().includes(normalizedDeviceQuery)))
    : candidates;
  const missingForSave = new Intl.ListFormat("en", { type: "conjunction" }).format([!employeeId && "choose an employee from the search results", !sourceLocation && "select a source location", !assetIds.length && (sourceLocation && !candidates.length ? "pick a location that has instock devices" : "select at least one device")].filter((item): item is string => Boolean(item)));
  function chooseEmployee(employee: Employee) {
    setEmployeeId(employee.id); setEmployeeQuery(`${employee.fullName} · ${employee.employeeId}`); setManagerId(employee.reportingManagerId || "");
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!assetIds.length) return setError("Select at least one instock device.");
    const action = dispatch ? "updateDispatchRequest" : "createDispatchRequest";
    const managerValues = Object.fromEntries(new FormData(event.currentTarget));
    const nextError = await save(action, { ...managerValues, id: dispatch?.id, expectedVersion: dispatch ? Number(dispatch.version) : undefined, employeeId, sourceLocation, assetIds, shippingAddress, dispatchTeamEmail });
    setError(nextError);
    if (!nextError) { close?.(); if (!dispatch) { setEmployeeId(""); setEmployeeQuery(""); setSourceLocation(""); setDeviceSearch(""); setDeviceQuery(""); setAssetIds([]); setShippingAddress(""); setManagerId(""); setDispatchTeamEmail(""); } }
  }
  return <form className="dispatch-request-form" onSubmit={submit}>
    {!dispatch && <div className="employee-lookup"><label htmlFor="dispatch-employee-search">Employee</label><input id="dispatch-employee-search" value={employeeQuery} onChange={(event) => { setEmployeeQuery(event.target.value); setEmployeeId(""); }} placeholder="Search by employee name or ID" required />
      {!employeeId && employeeQuery && <div className="dispatch-options">{matches.map((employee) => <button type="button" key={employee.id} onClick={() => chooseEmployee(employee)}><strong>{employee.fullName}</strong><span>{employee.employeeId}</span></button>)}{!matches.length && <small>No active employees match.</small>}</div>}
    </div>}
    {dispatch && <p className="form-note">{dispatch.employeeName} ({dispatch.employeeNumber}) · {dispatch.sourceLocation}</p>}
    <Field label="Source inventory location"><select value={sourceLocation} disabled={Boolean(dispatch)} required onChange={(event) => { setSourceLocation(event.target.value); setDeviceSearch(""); setDeviceQuery(""); setAssetIds([]); }}><option value="">Select location</option>{data.referenceData.locations.map((location) => <option key={location}>{location}</option>)}</select></Field>
    <fieldset className="dispatch-device-picker"><legend>Instock devices</legend>
      {sourceLocation && candidates.length > 0 && <div className="employee-lookup dispatch-device-search"><label htmlFor="dispatch-device-search">Search devices</label><div><input id="dispatch-device-search" value={deviceSearch} onChange={(event) => setDeviceSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); setDeviceQuery(deviceSearch.trim()); } }} placeholder="Asset tag, serial, barcode, type or model" /><button type="button" onClick={() => setDeviceQuery(deviceSearch.trim())}><Search size={16} />Search</button></div></div>}
      {sourceLocation ? matchingCandidates.map((asset) => <label key={asset.id}><input type="checkbox" checked={assetIds.includes(asset.id)} onChange={(event) => setAssetIds(event.target.checked ? [...assetIds, asset.id] : assetIds.filter((id) => id !== asset.id))} /><span><strong>{asset.assetTag}</strong>{asset.assetType} · {[asset.brand, asset.model].filter(Boolean).join(" ") || "No model"}<small>{[asset.processor, asset.ram, asset.ssd].filter(Boolean).join(" · ")}</small></span></label>) : <small>Select a location to see instock devices.</small>}
      {sourceLocation && !candidates.length && <small>No devices are instock at this location.</small>}
      {sourceLocation && candidates.length > 0 && !matchingCandidates.length && <small>No instock devices match “{deviceQuery}”.</small>}
    </fieldset>
    <Field label="Shipping address"><textarea required maxLength={1000} value={shippingAddress} onChange={(event) => setShippingAddress(event.target.value)} /></Field>
    <Field label="Reporting manager"><ReportingManagerPicker key={`${employeeId}:${managerId}`} managers={data.reportingManagers.filter(manager => manager.email)} people={data.employees} selfId={employeeId} initialId={managerId} canAdd={data.permissions.canAllocate} context="dispatch" /></Field>
    <Field label="Dispatch team email"><input type="email" required value={dispatchTeamEmail} onChange={(event) => setDispatchTeamEmail(event.target.value)} placeholder="dispatch@example.com" /></Field>
    {error && <div className="public-error" role="alert">{error}</div>}
    <div className="dialog-actions">{close && <button type="button" onClick={close}>Cancel</button>}<button className="primary" disabled={Boolean(missingForSave)} aria-describedby={missingForSave ? "dispatch-save-blocked" : undefined}>{dispatch ? "Save changes & email" : "Save dispatch request"}</button></div>
    {missingForSave && <p id="dispatch-save-blocked" className="action-hint">To save, {missingForSave}.</p>}
  </form>;
}

function CompleteDispatchForm({ dispatch, data, save, close }: { dispatch: Dispatch; data: Data; save: (action: string, body: Record<string, unknown>) => Promise<string>; close: () => void }) {
  const [error, setError] = useState("");
  const couriers = data.couriers.filter((courier) => courier.location.toLowerCase() === dispatch.sourceLocation.toLowerCase());
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const body = Object.fromEntries(new FormData(event.currentTarget));
    const nextError = await save("completeDispatch", { ...body, id: dispatch.id, expectedVersion: Number(dispatch.version) }); setError(nextError); if (!nextError) close();
  }
  return <AccessibleDialog labelledBy="complete-dispatch-title" close={close}><div className="dialog-head"><h2 id="complete-dispatch-title">Mark dispatch complete</h2><button aria-label="Close" onClick={close}><X /></button></div><form className="dispatch-request-form" onSubmit={submit}>
    <p className="form-note">{dispatch.employeeName} · {dispatch.devices.length} device{dispatch.devices.length === 1 ? "" : "s"} from {dispatch.sourceLocation}</p>
    <Field label="Courier"><select name="courierId" required defaultValue=""><option value="">Select courier</option>{couriers.map((courier) => <option value={courier.id} key={courier.id}>{courier.name}</option>)}</select></Field>
    <Field label="Tracking ID"><input name="trackingId" required maxLength={200} /></Field>
    <Field label="Dispatch date"><input name="dispatchedAt" type="date" required defaultValue={today()} /></Field>
    {!couriers.length && <div className="public-error">Add a courier for {dispatch.sourceLocation} in Administration before completing this dispatch.</div>}{error && <div className="public-error" role="alert">{error}</div>}
    <div className="dialog-actions"><button type="button" onClick={close}>Cancel</button><button className="primary" disabled={!couriers.length}>Mark dispatched & email</button></div>
  </form></AccessibleDialog>;
}

function Reports({
  data,
  query,
  setQuery,
}: {
  data: Data;
  query: string;
  setQuery: (value: string) => void;
}) {
  const reportMeta = [
    { icon: Laptop, label: "Complete asset register", detail: `${data.assets.length} records`, chip: "Open register" },
    { icon: Users, label: "Current employee asset holdings", detail: `${data.allocations.filter((item) => !item.returnedAt).length} active`, chip: "Filtered view" },
    { icon: ArrowRightLeft, label: "Assignment and return history", detail: `${data.allocations.length} events`, chip: "Open history" },
    { icon: ShieldCheck, label: "Warranty expiry report", detail: `${data.metrics.expiringWarranties || 0} due soon`, chip: "Check coverage" },
    { icon: Wrench, label: "Lost, stolen and repair assets", detail: `${data.metrics.needsAttention || 0} records`, chip: "Review items" },
    {
      icon: FileClock,
      label: "User activity and audit report",
      detail: data.permissions.canAudit
        ? `${data.auditLog.length} recent events`
        : "Auditor access required",
      chip: "Audit log",
    },
  ];

  const reports = reportMeta.filter((row) =>
    `${row.label} ${row.detail}`.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <section className="page">
      <Heading
        title="Reports"
        subtitle="Organisation-scoped operational and audit reporting."
        actions={data.permissions.canExport ? (
          <a className="button" href="/api/assets?format=all-xlsx">
            <Download size={16} />
            Download all data
          </a>
        ) : undefined}
      />
      <ReportBuilder
        assets={data.assets}
        employees={data.employees}
        allocations={data.allocations}
        locationHierarchy={data.referenceData.locationHierarchy || []}
        canExport={data.permissions.canExport}
      />
      <SummaryReportBuilder
        assets={data.assets}
        locationHierarchy={data.referenceData.locationHierarchy || []}
        canExport={data.permissions.canExport}
      />
      <SearchBar
        query={query}
        setQuery={setQuery}
        placeholder="Find a report…"
      />
      <div className="reports-grid">
        {reports.map(({ icon: Icon, label, detail, chip }) => (
          <button
            type="button"
            className="report-card"
            key={label}
            onClick={() => setQuery(label)}
          >
            <span className="report-icon" aria-hidden="true">
              <Icon size={19} />
            </span>
            <div className="report-copy">
              <h2>{label}</h2>
              <p>{detail}</p>
            </div>
            <span className="report-chip">
              {chip}
              <ChevronRight size={15} aria-hidden="true" />
            </span>
          </button>
        ))}
      </div>
      {!reports.length && (
        <Empty
          title="No reports match your search"
          body="Clear the search to see all reports."
        />
      )}
      {data.permissions.canAudit && (
        <section className="audit-box">
          <div className="audit-head">
            <h3>Recent audit history</h3>
            <span className="audit-tag">Immutable</span>
          </div>
          {data.auditLog.length ? (
            <div
              className="audit-list"
              role="table"
              aria-label="Recent audit history"
            >
              <div className="audit-row audit-head-row" role="row">
                <span role="columnheader">Action</span>
                <span role="columnheader">Actor</span>
                <span role="columnheader">When</span>
                <span role="columnheader">Status</span>
              </div>
              {data.auditLog.slice(0, 12).map((item) => (
                <div className="audit-row" role="row" key={item.id}>
                  <span className="audit-action" role="cell">
                    {humanise(item.action)}
                  </span>
                  <span role="cell">{item.actorName}</span>
                  <time role="cell" dateTime={item.createdAt}>
                    {new Date(item.createdAt).toLocaleString("en-AU")}
                  </time>
                  <span className="audit-status" role="cell">
                    Verified
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <Empty
              title="No audit events yet"
              body="Material actions will appear here."
            />
          )}
        </section>
      )}
    </section>
  );
}

function List({
  title,
  subtitle,
  query,
  setQuery,
  actions,
  rows,
  total,
  columns,
  cells,
  add,
  id,
  filterOptions,
}: {
  title: string;
  subtitle: string;
  query: string;
  setQuery: (value: string) => void;
  actions: ReactNode;
  rows: Row[];
  total: number;
  columns: string[];
  cells: (row: Row) => ReactNode[];
  add?: ReactNode;
  id?: string;
  filterOptions?: Row[];
}) {
  const [page, setPage] = useState(1);
  const [assetFilters, setAssetFilters] = useState<AssetFilters>({});
  if (filterOptions) rows = filterAssetRows(rows, assetFilters);
  const pageSize = 25;
  const noResults = total > 0 && !rows.length;
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, pages);
  const visibleRows = rows.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );
  const updateQuery = (value: string) => {
    setQuery(value);
    setPage(1);
  };
  return (
    <section className="page">
      <Heading title={title} subtitle={subtitle} actions={actions} />
      {filterOptions ? <AssetFiltersBar rows={filterOptions} filters={assetFilters} onChange={value => { setAssetFilters(value); setPage(1); }} query={query} setQuery={updateQuery} /> : <SearchBar
        query={query}
        setQuery={updateQuery}
        placeholder={`Search ${title.toLowerCase()}…`}
      />}
      {rows.length ? (
        <>
          <div className="data-table" id={id}>
            <table>
              <thead>
                <tr>
                  {columns.map((column) => (
                    <th key={column}>{column}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr key={row.id}>
                    {cells(row).map((cell, index) => (
                      <td key={columns[index]} data-label={columns[index]}>
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <nav className="pagination" aria-label={`${title} pages`}>
              <span>
                {(currentPage - 1) * pageSize + 1}–
                {Math.min(currentPage * pageSize, rows.length)} of {rows.length}
              </span>
              <button
                disabled={currentPage === 1}
                onClick={() => setPage(currentPage - 1)}
              >
                Previous
              </button>
              <strong>
                Page {currentPage} of {pages}
              </strong>
              <button
                disabled={currentPage === pages}
                onClick={() => setPage(currentPage + 1)}
              >
                Next
              </button>
            </nav>
          )}
        </>
      ) : (
        <Empty
          title={
            noResults ? "No results found" : `No ${title.toLowerCase()} yet`
          }
          body={
            noResults
              ? "Try a different search or clear the filter."
              : "Start by adding the first organisation record."
          }
          action={
            noResults ? (
              <button onClick={() => { updateQuery(""); setAssetFilters({}); }}>Clear search and filters</button>
            ) : (
              add
            )
          }
        />
      )}
    </section>
  );
}

function recoveryDevicesFor(
  data: Data,
  employeeId: string,
): OffboardingRecovery[] {
  const saved = data.offboardingRecoveries.filter(
    (item) => item.employeeId === employeeId,
  );
  return saved.length
    ? saved
    : data.allocations
        .filter((item) => item.employeeId === employeeId && !item.returnedAt)
        .map((item) => ({
          allocationId: item.id,
          employeeId: item.employeeId,
          assetId: item.assetId,
          assetTag: item.assetTag,
          assetType:
            data.assets.find((asset) => asset.id === item.assetId)?.assetType ||
            "Asset",
          recovered: -1,
          remarks: "",
          updatedAt: "",
        }));
}

function Dialog({
  kind,
  data,
  close,
  save,
  imported,
  assetDefaults,
  assignmentDefaults,
}: {
  kind: string;
  data: Data;
  close: () => void;
  save: (action: string, body: Record<string, unknown>) => Promise<string>;
  imported: (count: number) => Promise<void>;
  assetDefaults: AssetDefaults;
  assignmentDefaults: AssignmentDefaults;
}) {
  const editAsset = kind.startsWith("edit-asset:")
    ? data.assets.find((item) => item.id === kind.slice("edit-asset:".length))
    : undefined;
  const editEmployee = kind.startsWith("edit-employee:")
    ? data.employees.find(
        (item) => item.id === kind.slice("edit-employee:".length),
      )
    : undefined;
  const offboardDialog = kind === "offboard" || kind.startsWith("offboard:");
  const presetOffboardId = kind.startsWith("offboard:")
    ? kind.slice("offboard:".length)
    : "";
  const [selectedOffboardId, setSelectedOffboardId] =
    useState(presetOffboardId);
  const [offboardSearch, setOffboardSearch] = useState("");
  const [offboardQuery, setOffboardQuery] = useState("");
  const offboardTarget = offboardDialog
    ? data.employees.find((item) => item.id === selectedOffboardId)
    : undefined;
  const directoryManager = offboardTarget
    ? data.reportingManagers.find(
        (item) => item.id === offboardTarget.reportingManagerId,
      )
    : undefined;
  const legacyManager = offboardTarget
    ? data.employees.find(
        (item) => item.id === offboardTarget.managerEmployeeId,
      )
    : undefined;
  const offboardManager = directoryManager
    ? { fullName: directoryManager.fullName, email: directoryManager.email }
    : legacyManager
      ? { fullName: legacyManager.fullName, email: legacyManager.workEmail }
      : undefined;
  const recoveryReview = offboardTarget?.status === "Offboarding";
  const recoveryDevices = offboardTarget
    ? recoveryDevicesFor(data, offboardTarget.id)
    : [];
  const decommissionTarget = kind.startsWith("decommission:")
    ? data.assets.find((item) => item.id === kind.slice("decommission:".length))
    : undefined;
  const returnDialog = kind === "return" || kind.startsWith("return:");
  const presetAllocationId = kind.startsWith("return:")
    ? kind.slice("return:".length)
    : "";
  const formKind = editAsset
    ? "asset"
    : editEmployee
      ? "employee"
      : offboardDialog
        ? "offboardEmployee"
        : decommissionTarget
          ? "decommission"
          : returnDialog
            ? "return"
            : kind;
  const [selectedBrand, setSelectedBrand] = useState(editAsset?.brand || "");
  const [selectedAssetType, setSelectedAssetType] = useState(
    editAsset?.assetType || "",
  );

  const [storageDisks, setStorageDisks] = useState<StorageDisk[]>(editAsset?.storageDisks || []);
  const [storageKnown, setStorageKnown] = useState(editAsset?.storageKnown || false);
  const [selectedOutcome, setSelectedOutcome] = useState("Recycled");
  const [selectedEmploymentType, setSelectedEmploymentType] = useState(
    editEmployee?.employmentType || "Full-time",
  );
  const [vendorEmployeeQuery, setVendorEmployeeQuery] = useState("");

  const [assignmentEmployeeQuery, setAssignmentEmployeeQuery] = useState("");
  const [assignmentAssetQuery, setAssignmentAssetQuery] = useState(() => data.assets.find((item) => item.id === assignmentDefaults.assetId)?.assetTag || assignmentDefaults.location);
  const [selectedAssignmentAssetId, setSelectedAssignmentAssetId] = useState(assignmentDefaults.assetId);
  const [recipientMode, setRecipientMode] = useState<"employee" | "other">(
    "employee",
  );
  const [recoveryState, setRecoveryState] = useState<
    Record<string, { recovered: boolean | null; remarks: string }>
  >(() =>
    Object.fromEntries(
      recoveryDevices.map((item) => [
        item.allocationId,
        {
          recovered: item.recovered === -1 ? null : Boolean(item.recovered),
          remarks: item.remarks,
        },
      ]),
    ),
  );
  const [formError, setFormError] = useState("");
  const matchingEmployees = offboardQuery
    ? data.employees
        .filter(
          (item) =>
            !["Offboarding", "Inactive"].includes(item.status) &&
            `${item.employeeId} ${item.fullName}`
              .toLowerCase()
              .includes(offboardQuery.toLowerCase()),
        )
        .slice(0, 20)
    : [];
  const assignableEmployees = data.employees.filter(
    (item) =>
      item.status === "Active" &&
      `${item.fullName} ${item.employeeId} ${item.department} ${item.workEmail}`
        .toLowerCase()
        .includes(assignmentEmployeeQuery.trim().toLowerCase()),
  );
  const assignableAssets = data.assets.filter(
    (item) =>
      item.status === "Available" &&
      (!assignmentDefaults.location || item.location.toLowerCase() === assignmentDefaults.location.toLowerCase()) &&
      `${item.assetTag} ${item.assetType} ${item.brand} ${item.model} ${item.serialNumber} ${item.barcode} ${item.location}`
        .toLowerCase()
        .includes(assignmentAssetQuery.trim().toLowerCase()),
  );
  const matchingVendorEmployees = data.referenceData.vendorEmployees.filter(
    (item) =>
      `${item.name} ${item.location}`
        .toLowerCase()
        .includes(vendorEmployeeQuery.trim().toLowerCase()),
  );

  function selectOffboardEmployee(employeeId: string) {
    const employee = data.employees.find((item) => item.id === employeeId);
    setSelectedOffboardId(employeeId);
    setOffboardSearch(
      employee ? `${employee.employeeId} · ${employee.fullName}` : "",
    );
    setOffboardQuery("");
    setFormError("");
    setRecoveryState(
      Object.fromEntries(
        recoveryDevicesFor(data, employeeId).map((item) => [
          item.allocationId,
          {
            recovered: item.recovered === -1 ? null : Boolean(item.recovered),
            remarks: item.remarks,
          },
        ]),
      ),
    );
  }
  if (kind.startsWith("employee-details:")) {
    const employee = data.employees.find(
      (item) => item.id === kind.slice("employee-details:".length),
    );
    return employee ? (
      <EmployeeDetails employee={employee} data={data} close={close} />
    ) : null;
  }
  if (kind.startsWith("import-"))
    return <Import kind={kind} close={close} imported={imported} />;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const incomplete = validateWholeForm(event.currentTarget);
    if (incomplete) { setFormError(incomplete); return; }
    const body: Record<string, unknown> = Object.fromEntries(
      new FormData(event.currentTarget),
    );
    if (editAsset || editEmployee) { body.id = (editAsset || editEmployee)!.id; body.expectedVersion = Number((editAsset || editEmployee)!.version); }
    if (formKind === "asset") {
      body.storageDisks = storageDisks;
      body.storageKnown = storageKnown;
      body.confirmedWarningFields = new FormData(event.currentTarget).getAll("confirmedWarningFields");
    }
    if (offboardTarget) body.employeeId = offboardTarget.id;
    if (offboardTarget)
      body.recoveries = recoveryDevices.map((item) => ({
        allocationId: item.allocationId,
        ...recoveryState[item.allocationId],
      }));
    if (decommissionTarget) body.assetId = decommissionTarget.id;
    if (formKind === "employee") {
      const phone = String(body.phone || "").trim();
      body.phone = phone ? `${body.phoneCountryCode} ${phone}` : "";
      delete body.phoneCountryCode;
    }
    setFormError(
      await save(
        formKind === "employee"
          ? "saveEmployee"
          : formKind === "asset"
            ? "saveAsset"
            : recoveryReview
              ? "saveOffboardingRecovery"
              : formKind,
        body,
      ),
    );
  }
  const models = modelsForBrand(data.referenceData.modelsByBrand, selectedBrand);
  const phoneCode =
    countryCodes
      .map(([, code]) => code)
      .find((code) => editEmployee?.phone?.startsWith(code)) || "+61";
  const phone = editEmployee?.phone?.startsWith(phoneCode)
    ? editEmployee.phone.slice(phoneCode.length).trim()
    : editEmployee?.phone || "";
  const title = editAsset
    ? "Edit asset"
    : editEmployee
      ? "Edit employee"
      : formKind === "asset"
        ? "Add asset"
        : formKind === "employee"
          ? "Add employee"
          : formKind === "assign"
            ? "Assign asset"
            : formKind === "offboardEmployee"
              ? recoveryReview
                ? "Device recovery"
                : "Start employee offboarding"
              : formKind === "decommission"
                ? "Decommission asset"
                : "Return asset";
  const titleId = `${formKind}-dialog-title`;
  return (
    <AccessibleDialog labelledBy={titleId} close={close}>
      <div className="dialog-head">
        <h2 id={titleId}>{title}</h2>
        <button aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      {formError && (
        <p className="error" role="alert" ref={(element) => element?.scrollIntoView({ block: "nearest" })}>
          {formError}
        </p>
      )}
      <form noValidate onSubmit={submit} onInput={clearInvalidOnInput} onChange={clearInvalidOnInput}>
        {formKind === "offboardEmployee" && !presetOffboardId && (
          <div className="employee-lookup">
            <label htmlFor="offboard-employee-search">
              Search by employee name or ID
            </label>
            <div>
              <input
                id="offboard-employee-search"
                value={offboardSearch}
                onChange={(event) => {
                  setOffboardSearch(event.target.value);
                  setSelectedOffboardId("");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    setOffboardQuery(offboardSearch.trim());
                  }
                }}
                placeholder="Enter a name or employee ID"
              />
              <button
                type="button"
                onClick={() => setOffboardQuery(offboardSearch.trim())}
              >
                <Search size={16} />
                Search
              </button>
            </div>
            {offboardQuery && (
              <section
                className="employee-search-results"
                aria-label="Employee search results"
              >
                {matchingEmployees.length ? (
                  matchingEmployees.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      onClick={() => selectOffboardEmployee(item.id)}
                    >
                      <strong>{item.fullName}</strong>
                      <span>
                        {item.employeeId} · {item.department || "No department"}
                      </span>
                    </button>
                  ))
                ) : (
                  <p>No active employees match “{offboardQuery}”.</p>
                )}
              </section>
            )}
          </div>
        )}
        {formKind === "asset" && (
          <>
            <h3 className="form-section">Device</h3>
            <Field label="Asset type" required>
              <select
                name="assetType"
                value={selectedAssetType}
                onChange={(event) => setSelectedAssetType(event.target.value)}
              >
                <option value="" disabled>
                  Select asset type
                </option>
                {editAsset?.assetType && !assetTypes.some(value => value === editAsset.assetType) && <option value={editAsset.assetType}>{editAsset.assetType}</option>}
                {assetTypes.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </Field>
            <Field label="Brand" hint={!data.referenceData.brands.length && <AdminSetupHint data={data} list="brands" />}>
              {data.referenceData.brands.length ? (
                <select
                  name="brand"
                  value={selectedBrand}
                  onChange={(event) => setSelectedBrand(event.target.value)}
                >
                  <option value="">Select brand</option>
                  {editAsset?.brand && !data.referenceData.brands.includes(editAsset.brand) && <option value={editAsset.brand}>{editAsset.brand}</option>}
                  {data.referenceData.brands.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              ) : (
                <input
                  name="brand"
                  defaultValue={editAsset?.brand}
                  placeholder="Add brands in Administration"
                />
              )}
            </Field>
            <Field label="Model">
              <ReferenceInput
                key={selectedBrand}
                name="model"
                values={models}
                defaultValue={
                  selectedBrand === editAsset?.brand
                    ? editAsset.model
                    : ""
                }
                placeholder={
                  selectedBrand
                    ? "Add models for this brand in Administration"
                    : "Select a brand first"
                }
              />
            </Field>
            <Field label="Manufacturer serial number" required={!editAsset} hint={!editAsset && "A serial number or a barcode is required."}>
              <input
                name="serialNumber"
                className="uppercase"
                defaultValue={String(editAsset?.serialNumber || assetDefaults.serialNumber)}
              />
            </Field>
            <Field label="Barcode">
              <input
                name="barcode"
                className="uppercase"
                defaultValue={String(editAsset?.barcode || assetDefaults.barcode)}
              />
            </Field>
            <Field label="Location" required={!editAsset} hint={!data.referenceData.locations.length && <AdminSetupHint data={data} list="locations" />}>
              <ReferenceInput
                name="location"
                values={data.referenceData.locations}
                defaultValue={String(editAsset?.location || assetDefaults.location)}
                placeholder="Add locations in Administration"
              />
            </Field>
            <Field label="Status">
              {editAsset &&
              ["Assigned", "Decommissioned", "Disposed"].includes(
                editAsset.status,
              ) ? (
                <input name="status" value={editAsset.status} readOnly />
              ) : (
                <select
                  name="status"
                  defaultValue={editAsset?.status || "Available"}
                >
                  {["Available", "Reserved", "In Repair", "Lost", "Stolen"].map(
                    (value) => (
                      <option key={value} value={value}>{value === "Available" ? "Instock" : value}</option>
                    ),
                  )}
                </select>
              )}
            </Field>
            <Field label="Condition">
              <select
                name="condition"
                defaultValue={editAsset?.condition || ""}
              >
                <option value="">
                  Unknown — needs review
                </option>
                {conditionChoices.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </Field>
            <Field label="Ownership">
              <select
                name="ownershipType"
                defaultValue={String(
                  editAsset?.ownershipType || "Company Owned",
                )}
              >
                {["Company Owned", "Leased", "Rented", "Employee Owned"].map(
                  (value) => (
                    <option key={value}>{value}</option>
                  ),
                )}
              </select>
            </Field>
            <Field label="Description">
              <input
                name="description"
                defaultValue={String(editAsset?.description || "")}
              />
            </Field>
            <Field label="Asset owner"><select name="assetOwner" defaultValue={editAsset?.assetOwner || ""}><option value="">NA (not recorded)</option>{editAsset?.assetOwner && !data.referenceData.assetOwners.includes(editAsset.assetOwner) && <option>{editAsset.assetOwner}</option>}{data.referenceData.assetOwners.map(value=><option key={value}>{value}</option>)}</select></Field>
            {assetUsesPlace(selectedAssetType) && <Field label="Place"><select name="place" defaultValue={editAsset?.place || ""}><option value="">Unknown — needs review</option>{assetPlaces.map(value=><option key={value}>{value}</option>)}</select></Field>}
            {editAsset?.warnings?.length ? <div className="asset-review-notes"><strong>Needs review</strong>{editAsset.warnings.map((warning,index)=><p key={index}>{warning.message}{["ram","sourceConflict"].includes(warning.field) && <label><input type="checkbox" name="confirmedWarningFields" value={warning.field}/>I have confirmed this information</label>}</p>)}</div> : null}
            <Field label="Notes">
              <textarea name="notes" defaultValue={String(editAsset?.notes || "")} />
            </Field>
            {data.permissions.canManageFinancials && <>
            <h3 className="form-section">Procurement and lifecycle finance</h3>
            <p className="form-note">
              All procurement, warranty and lifecycle finance details are optional.
              Add them now or update them later when available.
            </p>
            <Field label="Approved vendor">
              <select
                name="vendor"
                defaultValue={editAsset?.vendor || ""}
              >
                <option value="">
                  {data.referenceData.vendors.length
                    ? "No vendor selected (optional)"
                    : "No vendors added (optional)"}
                </option>
                {editAsset?.vendor &&
                  !data.referenceData.vendors.includes(editAsset.vendor) && (
                    <option>{editAsset.vendor}</option>
                  )}
                {data.referenceData.vendors.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </Field>
            <Field label="PO number">
              <input
                name="poNumber"
                defaultValue={editAsset?.poNumber || ""}
              />
            </Field>
            <Field label="Invoice number">
              <input name="invoiceNumber" defaultValue={editAsset?.invoiceNumber || ""} />
            </Field>
            <Field label="Cost centre">
              <input name="costCentreCode" defaultValue={editAsset?.costCentreCode || ""} maxLength={80} />
            </Field>
            <Field label="Invoice date">
              <input
                name="purchaseDate"
                type="date"
                defaultValue={editAsset?.purchaseDate || ""}
              />
            </Field>
            <Field label="Purchase price">
              <div className="money-field">
                <select
                  name="purchaseCurrency"
                  defaultValue={editAsset?.purchaseCurrency || "AUD"}
                  aria-label="Purchase currency"
                >
                  {["AUD", "NZD", "USD", "INR", "GBP", "EUR", "SGD", "AED"].map(
                    (value) => (
                      <option key={value}>{value}</option>
                    ),
                  )}
                </select>
                <input
                  name="purchasePrice"
                  type="number"
                  min="0"
                  step="0.01"
                  defaultValue={
                    editAsset?.purchasePriceMinor
                      ? (Number(editAsset.purchasePriceMinor) / 100).toFixed(2)
                      : ""
                  }
                />
              </div>
            </Field>
            <Field label="Warranty start date">
              <input name="warrantyStartDate" type="date" defaultValue={editAsset?.warrantyStartDate || ""} />
            </Field>
            <Field label="Warranty end date">
              <input
                name="warrantyEndDate"
                type="date"
                defaultValue={editAsset?.warrantyEndDate || ""}
              />
            </Field>
            <Field label="Warranty / support cost">
              <input name="warrantyCost" type="number" min="0" step="0.01" defaultValue={editAsset?.warrantyCostMinor ? (Number(editAsset.warrantyCostMinor) / 100).toFixed(2) : ""} />
            </Field>
            <Field label="Expected lifecycle (months)">
              <input name="expectedLifecycleMonths" type="number" min="1" max="600" step="1" defaultValue={editAsset?.expectedLifecycleMonths || ""} />
            </Field>
            <Field label="Expected replacement date">
              <input name="expectedReplacementDate" type="date" defaultValue={editAsset?.expectedReplacementDate || ""} />
            </Field>
            <Field label="Estimated replacement cost">
              <input name="replacementCost" type="number" min="0" step="0.01" defaultValue={editAsset?.replacementCostMinor ? (Number(editAsset.replacementCostMinor) / 100).toFixed(2) : ""} />
            </Field>
            <Field label="Estimated residual value">
              <input name="residualValue" type="number" min="0" step="0.01" defaultValue={editAsset?.residualValueMinor ? (Number(editAsset.residualValueMinor) / 100).toFixed(2) : ""} />
            </Field>
            <Field label="Estimated current value">
              <input name="estimatedCurrentValue" type="number" min="0" step="0.01" defaultValue={editAsset?.estimatedCurrentValueMinor ? (Number(editAsset.estimatedCurrentValueMinor) / 100).toFixed(2) : ""} />
            </Field>
            </>}
          </>
        )}
        {formKind === "employee" && (
          <>
            <Field label="Employee ID / HR ticket" hint={!editEmployee && "Leave blank to generate one (EMP-00001)."}>
              <input
                name="ticketNumber"
                required={Boolean(editEmployee)}
                defaultValue={editEmployee?.employeeId}
              />
            </Field>
            <Field label="Job title" required>
              <input
                name="jobTitle"
                required
                defaultValue={editEmployee?.jobTitle}
              />
            </Field>
            <Field label="First name" required>
              <input
                name="firstName"
                required
                defaultValue={editEmployee?.firstName}
              />
            </Field>
            <Field label="Last name" required>
              <input
                name="lastName"
                required
                defaultValue={editEmployee?.lastName}
              />
            </Field>
            <Field label="Employment type">
              <select
                name="employmentType"
                required
                value={selectedEmploymentType}
                onChange={(event) => setSelectedEmploymentType(event.target.value)}
              >
                {[
                  "Full-time",
                  "Contractor",
                  "Temporary employee",
                  "Vendor employee",
                ].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </Field>
            <Field label="Vendor employee">
              <div className="assignment-employee-picker">
                <input
                  type="search"
                  value={vendorEmployeeQuery}
                  onChange={(event) => setVendorEmployeeQuery(event.target.value)}
                  placeholder="Search by vendor employee or location"
                  aria-label="Search vendor employees"
                />
                <select
                  name="vendorEmployee"
                  required={selectedEmploymentType === "Contractor"}
                  defaultValue={editEmployee?.vendorEmployee || ""}
                >
                  <option value="">
                    {selectedEmploymentType === "Contractor"
                      ? "Select vendor employee"
                      : "No vendor employee"}
                  </option>
                  {matchingVendorEmployees.map((item) => (
                    <option value={item.name} key={item.name}>
                      {item.name} · {item.location}
                    </option>
                  ))}
                </select>
              </div>
            </Field>
            <Field label="Reporting manager" required>
              <ReportingManagerPicker managers={data.reportingManagers} people={data.employees} selfId={editEmployee?.id} initialId={editEmployee?.reportingManagerId} canAdd={data.permissions.canAllocate} />
            </Field>
            <Field label="Work email">
              <input
                name="workEmail"
                type="email"
                defaultValue={editEmployee?.workEmail}
              />
            </Field>
            <Field label="Contact number">
              <div className="phone-field">
                <select
                  name="phoneCountryCode"
                  defaultValue={phoneCode}
                  aria-label="Country code"
                >
                  {countryCodes.map(([country, code]) => (
                    <option value={code} key={country}>
                      {country} ({code})
                    </option>
                  ))}
                </select>
                <input
                  name="phone"
                  type="tel"
                  inputMode="tel"
                  placeholder="412 345 678"
                  defaultValue={phone}
                />
              </div>
            </Field>
            <Field label="Department">
              <ReferenceInput
                name="department"
                values={data.referenceData.departments}
                defaultValue={editEmployee?.department}
                placeholder="Add departments in Administration"
              />
            </Field>
            <Field label="Location">
              <ReferenceInput
                name="location"
                values={data.referenceData.locations}
                defaultValue={editEmployee?.location}
                placeholder="Add locations in Administration"
              />
            </Field>
            <Field label="Start date">
              <input
                name="startDate"
                type="date"
                defaultValue={editEmployee?.startDate}
              />
            </Field>
            <Field label="End date">
              <input
                name="endDate"
                type="date"
                defaultValue={editEmployee?.endDate}
              />
            </Field>
            <Field label="Status">
              <select
                name="status"
                defaultValue={editEmployee?.status || "Active"}
              >
                {["Active", "On Leave", "Offboarding", "Inactive"].map(
                  (value) => (
                    <option key={value}>{value}</option>
                  ),
                )}
              </select>
            </Field>
            <Field label="Notes">
              <textarea name="notes" defaultValue={editEmployee?.notes} />
            </Field>
          </>
        )}
        {formKind === "offboardEmployee" && offboardTarget && (
          <>
            <p className="decommission-warning">
              <strong>{offboardTarget.fullName}</strong>{" "}
              {recoveryReview
                ? "device recovery checklist."
                : "will be marked as Offboarding and will no longer be eligible for new asset assignments."}
            </p>
            <Field label="Employee ID">
              <input
                name="employeeNumber"
                required
                readOnly
                value={offboardTarget.employeeId}
              />
            </Field>
            <Field label="Employee">
              <input readOnly value={offboardTarget.fullName} />
            </Field>
            <Field label="Reporting manager">
              <input
                readOnly
                value={offboardManager?.fullName || "Not assigned"}
              />
            </Field>
            <Field label="Manager email">
              <input
                type="email"
                readOnly
                value={offboardManager?.email || "Not available"}
              />
            </Field>
            {!recoveryReview &&
              (!offboardManager || !offboardManager.email) && (
                <p className="form-note error">
                  Edit the employee and assign a reporting manager with a work
                  email before starting offboarding.
                </p>
              )}
            <Field label="Date of exit">
              <input
                name="endDate"
                type="date"
                required
                readOnly={recoveryReview}
                min={offboardTarget.startDate || undefined}
                defaultValue={offboardTarget.endDate || ""}
              />
            </Field>
            <Field label="Offboarding notes">
              <textarea
                name="offboardingNotes"
                maxLength={2000}
                readOnly={recoveryReview}
                defaultValue={offboardTarget.offboardingNotes || ""}
                placeholder="Add handover details, collection arrangements, or other notes."
              />
            </Field>
            <div className="offboarding-checklist">
              <strong>Devices</strong>
              {recoveryDevices.length ? (
                <div className="recovery-devices">
                  {recoveryDevices.map((item) => {
                    const recovery = recoveryState[item.allocationId] || {
                      recovered: null,
                      remarks: "",
                    };
                    return (
                      <article key={item.allocationId}>
                        <div className="recovery-device">
                          <span>
                            <strong>{item.assetTag}</strong>
                            <small>{item.assetType}</small>
                          </span>
                          <div
                            className="recovery-toggle"
                            aria-label={`Recovery status for ${item.assetTag}`}
                          >
                            <button
                              type="button"
                              aria-pressed={recovery.recovered === true}
                              className={
                                recovery.recovered === true
                                  ? "yes active"
                                  : "yes"
                              }
                              onClick={() =>
                                setRecoveryState((current) => ({
                                  ...current,
                                  [item.allocationId]: {
                                    ...recovery,
                                    recovered: true,
                                  },
                                }))
                              }
                            >
                              Yes
                            </button>
                            <button
                              type="button"
                              aria-pressed={recovery.recovered === false}
                              className={
                                recovery.recovered === false
                                  ? "no active"
                                  : "no"
                              }
                              onClick={() =>
                                setRecoveryState((current) => ({
                                  ...current,
                                  [item.allocationId]: {
                                    ...recovery,
                                    recovered: false,
                                  },
                                }))
                              }
                            >
                              No
                            </button>
                          </div>
                        </div>
                        {recovery.recovered === false && (
                          <textarea
                            aria-label={`Why ${item.assetTag} was not recovered`}
                            required
                            maxLength={1000}
                            value={recovery.remarks}
                            onChange={(event) =>
                              setRecoveryState((current) => ({
                                ...current,
                                [item.allocationId]: {
                                  recovered: false,
                                  remarks: event.target.value,
                                },
                              }))
                            }
                            placeholder="Why was this device not recovered?"
                          />
                        )}
                      </article>
                    );
                  })}
                </div>
              ) : (
                <p>No devices were assigned when offboarding started.</p>
              )}
            </div>
          </>
        )}
        {kind === "assign" && (
          <>
            <Field label="Employee">
              <div className="assignment-employee-picker">
                <input
                  type="search"
                  value={assignmentEmployeeQuery}
                  onChange={(event) =>
                    setAssignmentEmployeeQuery(event.target.value)
                  }
                  placeholder="Search by name, ID, department or email"
                  aria-label="Search active employees"
                />
                <select name="employeeId" required defaultValue={assignmentDefaults.employeeId}>
                  <option value="" disabled>
                    {assignableEmployees.length
                      ? "Select active employee"
                      : "No active employees match your search"}
                  </option>
                  {assignableEmployees.map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.fullName} ({item.employeeId})
                    </option>
                  ))}
                </select>
              </div>
            </Field>
            <Field label="Asset">
              <div className="assignment-employee-picker">
                <input
                  type="search"
                  value={assignmentAssetQuery}
                  onChange={(event) => { setAssignmentAssetQuery(event.target.value); setSelectedAssignmentAssetId(""); }}
                  placeholder="Search by tag, type, brand, model or serial"
                  aria-label="Search instock assets"
                />
                <select name="assetId" required value={assignableAssets.some((item) => item.id === selectedAssignmentAssetId) ? selectedAssignmentAssetId : ""} onChange={(event) => setSelectedAssignmentAssetId(event.target.value)}>
                  <option value="" disabled>
                    {assignableAssets.length
                      ? "Select instock asset"
                      : "No instock assets match your search"}
                  </option>
                  {assignableAssets.map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.assetTag} · {item.assetType}
                    </option>
                  ))}
                </select>
              </div>
            </Field>
            <Field label="Assignment date">
              <input name="assignedAt" type="date" defaultValue={today()} />
            </Field>
            <Field label="Expected return date">
              <input name="expectedReturnAt" type="date" />
            </Field>
            <Field label="Condition">
              <select name="conditionAtAssignment">
                {conditionChoices.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </Field>
            <Field label="Accessories issued">
              <input name="accessoriesIssued" />
            </Field>
            <Field label="Handover notes">
              <textarea name="handoverNotes" />
            </Field>
          </>
        )}
        {returnDialog && (
          <>
            <p className="form-note">
              Return the device before starting a separate decommission
              workflow.
            </p>
            <Field label="Active allocation">
              <select name="allocationId" required defaultValue={presetAllocationId}>
                <option value="" disabled>
                  Select assigned asset
                </option>
                {data.allocations
                  .filter((item) => !item.returnedAt)
                  .map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.assetTag} · {item.employeeName}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Return date">
              <input name="returnedAt" type="date" defaultValue={today()} />
            </Field>
            <Field label="Condition at return">
              <select name="conditionAtReturn">
                {conditionChoices.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </Field>
            <Field label="After return">
              <select name="resultingStatus" defaultValue="Available">
                <option value="Available">Keep in inventory — Instock</option>
                <option value="In Repair">Send for repair</option>
                <option value="Lost">Mark as lost</option>
              </select>
            </Field>
            <Field label="Returned to location">
              <ReferenceInput
                name="returnedLocation"
                values={data.referenceData.locations}
                placeholder="Add locations in Administration"
              />
            </Field>
            <Field label="Return notes">
              <textarea
                name="returnNotes"
                placeholder="Record missing accessories or damage."
              />
            </Field>
          </>
        )}
        {formKind === "decommission" && decommissionTarget && (
          <>
            <p className="decommission-warning">
              <strong>{decommissionTarget.assetTag}</strong> will become
              unavailable and cannot be assigned again.
            </p>
            <Field label="Decommission date">
              <input
                name="decommissionedAt"
                type="date"
                required
                defaultValue={today()}
              />
            </Field>
            <Field label="Reason">
              <select name="reason" required defaultValue="">
                <option value="" disabled>
                  Select reason
                </option>
                {[
                  "Hardware failure",
                  "Uneconomical repair",
                  "Damaged beyond repair",
                  "Obsolete / end of life",
                  "Lost",
                  "Stolen",
                  "Other",
                ].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </Field>
            <Field label="Issue details">
              <textarea
                name="details"
                required
                placeholder="Describe the issue and why the asset is being decommissioned."
              />
            </Field>
            <Field label="Final outcome">
              <select
                name="outcome"
                value={selectedOutcome}
                onChange={(event) => setSelectedOutcome(event.target.value)}
              >
                {[
                  "Recycled",
                  "Disposed / scrapped",
                  "Parts / salvage",
                  "Charity / goodwill",
                  "Employee transfer",
                  "Other",
                ].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </Field>
            {data.permissions.canManageFinancials && <>
              <Field label="Disposal method"><input name="disposalMethod" defaultValue={selectedOutcome} /></Field>
              <Field label="Disposal value"><div className="money-field"><select name="disposalCurrency" defaultValue="AUD"><option>AUD</option><option>NZD</option><option>USD</option></select><input name="disposalValue" type="number" min="0" step="0.01" /></div></Field>
            </>}
            {["Charity / goodwill", "Employee transfer"].includes(
              selectedOutcome,
            ) && (
              <>
                <div className="recipient-toggle">
                  <button
                    type="button"
                    className={recipientMode === "employee" ? "active" : ""}
                    onClick={() => setRecipientMode("employee")}
                  >
                    Existing employee
                  </button>
                  <button
                    type="button"
                    className={recipientMode === "other" ? "active" : ""}
                    onClick={() => setRecipientMode("other")}
                  >
                    Other recipient
                  </button>
                </div>
                {recipientMode === "employee" ? (
                  <Field label="Recipient">
                    <select name="recipientEmployeeId" required defaultValue="">
                      <option value="" disabled>
                        Select employee
                      </option>
                      {data.employees.map((item) => (
                        <option value={item.id} key={item.id}>
                          {item.fullName} · {item.employeeId}
                        </option>
                      ))}
                    </select>
                  </Field>
                ) : (
                  <Field label="Recipient name">
                    <input name="recipientName" required />
                  </Field>
                )}
              </>
            )}
            <p className="decommission-ready">No active assignment</p>
          </>
        )}
        {formKind === "asset" && (
          <>
            <h3 className="form-section">Hardware specifications</h3>
            <p className="form-note">
              Hardware specifications are optional. Record known values now or add them later.
            </p>
            <Field label="Processor">
              <input
                name="processor"
                defaultValue={editAsset?.processor || ""}
                placeholder="e.g. Intel Core i7-1365U"
              />
            </Field>
            <Field label="RAM">
              <input
                name="ram"
                defaultValue={editAsset?.ram || ""}
                placeholder="e.g. 16 GB"
              />
            </Field>
            <DiskEditor disks={storageDisks} known={storageKnown} change={(disks,known)=>{setStorageDisks(disks);setStorageKnown(known);}} />
          </>
        )}
        <div className="dialog-actions">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button
            disabled={
              formKind === "offboardEmployee" &&
              (!offboardTarget ||
                (!recoveryReview &&
                  (!offboardManager || !offboardManager.email)))
            }
            className={
              formKind === "decommission" || formKind === "offboardEmployee"
                ? "danger-action"
                : "primary"
            }
          >
            {editAsset || editEmployee
              ? "Save changes"
              : formKind === "decommission"
                ? "Confirm decommission"
                : formKind === "offboardEmployee"
                  ? recoveryReview
                    ? "Save recovery"
                    : "Start Offboarding & Email Manager"
                  : "Confirm"}
          </button>
        </div>
      </form>
    </AccessibleDialog>
  );
}

function EmployeeDetails({
  employee,
  data,
  close,
}: {
  employee: Employee;
  data: Data;
  close: () => void;
}) {
  const history = data.allocations.filter(
    (item) => item.employeeId === employee.id,
  );
  const current = history.filter((item) => !item.returnedAt);
  const previous = history.filter((item) => item.returnedAt);
  const recovery = data.offboardingRecoveries.filter(
    (item) => item.employeeId === employee.id,
  );
  const outstandingRecovery = recovery.filter((item) => !item.recovered).length;
  const device = (allocation: Allocation) =>
    data.assets.find((item) => item.id === allocation.assetId);
  const rows = (items: Allocation[], previousDevice = false) =>
    items.length ? (
      <div className="device-history">
        {items.map((allocation) => {
          const asset = device(allocation);
          return (
            <article key={allocation.id}>
              <div>
                <strong>{allocation.assetTag}</strong>
                <small>
                  {asset
                    ? `${asset.assetType} · ${asset.brand} ${asset.model}`
                    : "Device record unavailable"}
                </small>
              </div>
              <dl>
                <div>
                  <dt>Collected</dt>
                  <dd>{formatDate(allocation.assignedAt)}</dd>
                </div>
                <div>
                  <dt>Warranty until</dt>
                  <dd>{formatDate(asset?.warrantyEndDate)}</dd>
                </div>
                {previousDevice && (
                  <div>
                    <dt>Returned</dt>
                    <dd>{formatDate(allocation.returnedAt)}</dd>
                  </div>
                )}
                <div>
                  <dt>Condition</dt>
                  <dd>
                    {previousDevice
                      ? allocation.conditionAtReturn ||
                        allocation.resultingStatus ||
                        "—"
                      : allocation.conditionAtAssignment ||
                        asset?.condition ||
                        "—"}
                  </dd>
                </div>
                {(previousDevice
                  ? allocation.returnNotes
                  : allocation.handoverNotes) && (
                  <div className="history-notes">
                    <dt>Notes</dt>
                    <dd>
                      {previousDevice
                        ? allocation.returnNotes
                        : allocation.handoverNotes}
                    </dd>
                  </div>
                )}
              </dl>
            </article>
          );
        })}
      </div>
    ) : (
      <p className="detail-empty">
        No {previousDevice ? "previous devices" : "devices currently assigned"}.
      </p>
    );
  return (
    <AccessibleDialog
      labelledBy="employee-detail-title"
      close={close}
      className="dialog employee-details"
    >
      <div className="dialog-head">
        <div>
          <small>Employee profile</small>
          <h2 id="employee-detail-title">{employee.fullName}</h2>
        </div>
        <button aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      <div className="employee-profile">
        <div>
          <span>Ticket number</span>
          <strong>{employee.employeeId}</strong>
        </div>
        <div>
          <span>Location</span>
          <strong>{employee.location || "—"}</strong>
        </div>
        <div>
          <span>Department</span>
          <strong>{employee.department || "—"}</strong>
        </div>
        <div>
          <span>Employment</span>
          <strong>{employee.employmentType || "—"}</strong>
        </div>
        <div>
          <span>Vendor employee</span>
          <strong>{employee.vendorEmployee || "—"}</strong>
        </div>
        <div>
          <span>Reporting manager</span>
          <strong>{employee.reportingManagerName || "—"}</strong>
        </div>
        <div>
          <span>Email</span>
          <strong>{employee.workEmail || "—"}</strong>
        </div>
        <div>
          <span>Job title</span>
          <strong>{employee.jobTitle || "—"}</strong>
        </div>
        {([["Company code", employee.companyCode], ["Work location code", employee.workLocationCode], ["Corp state", employee.corpState], ["Corp country", employee.corpCountry]] as const).map(([label, value]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{value || "—"}</strong>
          </div>
        ))}
        <div>
          <span>Started</span>
          <strong>{formatDate(employee.startDate)}</strong>
        </div>
        <div>
          <span>Status</span>
          <Pill value={employee.status} />
        </div>
      </div>
      {employee.status === "Offboarding" && (
        <section className="offboarding-status">
          <div>
            <strong>Asset recovery</strong>
            <span>Last working day: {formatDate(employee.endDate)}</span>
            {employee.offboardingNotes && <p>{employee.offboardingNotes}</p>}
          </div>
          <Pill
            value={
              recovery.length && outstandingRecovery
                ? `${outstandingRecovery} outstanding`
                : "Complete"
            }
          />
        </section>
      )}
      <section className="device-section">
        <h3>
          Current devices <span>{current.length}</span>
        </h3>
        {rows(current)}
      </section>
      <section className="device-section">
        <h3>
          Previous devices <span>{previous.length}</span>
        </h3>
        {rows(previous, true)}
      </section>
    </AccessibleDialog>
  );
}

function AssetLifecycleDetails({
  assetId,
  data,
  open,
}: {
  assetId: string;
  data: Data;
  open: (value: string) => void;
}) {
  const asset = data.assets.find((item) => item.id === assetId);
  if (!asset)
    return (
      <State
        title="Asset not found"
        body="This asset does not exist in your organisation."
        action={
          <Link className="button" href="/assets?view=assets">
            <ArrowLeft size={16} />
            Back to assets
          </Link>
        }
      />
    );
  const allocations = data.allocations.filter(
    (item) => item.assetId === asset.id,
  );
  const current = allocations.find((item) => !item.returnedAt);
  const decommission = data.decommissions.find(
    (item) => item.assetId === asset.id,
  );
  const terminal = ["Decommissioned", "Disposed"].includes(asset.status);
  const events: Array<{
    id: string;
    date: string;
    kind: "procured" | "assigned" | "returned" | "repair" | "decommissioned";
    title: string;
    detail: string;
    note: string;
  }> = [];
  if (asset.purchaseDate)
    events.push({
      id: "procured",
      date: asset.purchaseDate,
      kind: "procured",
      title: "Procured",
      detail: asset.vendor,
      note: asset.poNumber,
    });
  else
    events.push({
      id: "created",
      date: asset.createdAt,
      kind: "procured",
      title: "Asset record created",
      detail: "Legacy procurement information not recorded",
      note: "",
    });
  allocations.forEach((allocation) => {
    events.push({
      id: `${allocation.id}:assigned`,
      date: allocation.assignedAt,
      kind: "assigned",
      title: `Assigned to ${allocation.employeeName}`,
      detail: allocation.employeeNumber,
      note: [
        `Condition: ${allocation.conditionAtAssignment}`,
        allocation.handoverNotes && `Notes: ${allocation.handoverNotes}`,
      ]
        .filter(Boolean)
        .join(" · "),
    });
    if (allocation.returnedAt)
      events.push({
        id: `${allocation.id}:returned`,
        date: allocation.returnedAt,
        kind: "returned",
        title: "Returned",
        detail: allocation.employeeName,
        note: [
          `Condition: ${allocation.conditionAtReturn || allocation.resultingStatus}`,
          allocation.returnNotes && `Notes: ${allocation.returnNotes}`,
        ]
          .filter(Boolean)
          .join(" · "),
      });
  });
  data.repairHistory
    .filter((item) => item.assetId === asset.id)
    .forEach((event, index, rows) => {
      // Vendor and cost live on the repair, not its events, so show them once on the latest event.
      const latest = !rows.slice(index + 1).some((row) => row.repairId === event.repairId);
      events.push({
        id: event.id,
        date: event.createdAt,
        kind: "repair",
        title: !event.previousStatus
          ? "Repair opened"
          : `${event.previousStatus === event.nextStatus ? "Repair updated" : "Repair status"}: ${event.nextStatus.replaceAll("_", " ")}`,
        detail: [event.title, event.actorName].filter(Boolean).join(" · "),
        note: [
          event.notes && `Notes: ${event.notes}`,
          latest && event.vendor && `Vendor: ${event.vendor}`,
          latest && event.costMinor > 0 && `Cost: ${formatMoney(String(event.costMinor), event.currency)}`,
        ]
          .filter(Boolean)
          .join(" · "),
      });
    });
  if (decommission)
    events.push({
      id: decommission.id,
      date: decommission.decommissionedAt,
      kind: "decommissioned",
      title: "Decommissioned",
      detail: decommission.reason,
      note: [
        decommission.outcome,
        decommission.details && `Notes: ${decommission.details}`,
      ]
        .filter(Boolean)
        .join(" · "),
    });
  events.sort(compareLifecycleEvents);
  const eventIcon = (kind: (typeof events)[number]["kind"]) =>
    kind === "procured" ? (
      <ShoppingCart />
    ) : kind === "assigned" ? (
      <UserRound />
    ) : kind === "returned" ? (
      <Undo2 />
    ) : (
      <Wrench />
    );
  return (
    <section className="asset-lifecycle-page">
      <Link className="asset-back" href="/assets?view=assets">
        <ArrowLeft size={17} />
        Assets
      </Link>
      <header className="asset-detail-head">
        <div>
          <h1>{asset.assetTag}</h1>
          <p>
            {hardwareLabel(asset.brand,asset.model)} · {asset.serialNumber}
          </p>
        </div>
        <Pill value={asset.status} />
        <div className="actions">
          {data.permissions.canManageRecords && (
            <button onClick={() => open(`edit-asset:${asset.id}`)}>
              Edit asset
            </button>
          )}
          {current && data.permissions.canAllocate ? (
            <button onClick={() => open(`return:${current.id}`)}>
              <ArrowDownToLine size={16} />
              Return asset
            </button>
          ) : (
            !terminal && (
              <button
                className="primary"
                disabled={
                  !data.permissions.canAllocate || asset.status !== "Available"
                }
                onClick={() => open("assign")}
              >
                <ArrowRightLeft size={16} />
                Assign asset
              </button>
            )
          )}
          {data.permissions.canDecommission && !terminal && (
            <button
              className="danger-action"
              disabled={Boolean(current)}
              title={current ? "Return the active assignment first" : undefined}
              onClick={() => open(`decommission:${asset.id}`)}
            >
              Decommission
            </button>
          )}
        </div>
      </header>
      <div className="asset-summary">
        <article>
          <span>Current status</span>
          <Pill value={asset.status} />
        </article>
        <article>
          <span>Location</span>
          <strong>{String(asset.location || "Not recorded")}</strong>
        </article>
        <article>
          <span>Purchase price</span>
          <strong>
            {asset.vendor
              ? formatMoney(asset.purchasePriceMinor, asset.purchaseCurrency)
              : "Not recorded"}
          </strong>
        </article>
        <article className={`asset-warranty asset-warranty--${getWarrantyStatus(asset.warrantyEndDate)}`}>
          <span>Warranty until</span>
          <strong>
            {asset.warrantyEndDate
              ? formatDate(asset.warrantyEndDate)
              : "Not recorded"}
          </strong>
        </article>
      </div>
      <div className="asset-summary">
        <article>
          <span>Processor</span>
          <strong>{asset.processor || "Not recorded"}</strong>
        </article>
        <article>
          <span>RAM</span>
          <strong>{asset.ram || "Not recorded"}</strong>
        </article>
        <article>
          <span>Storage</span>
          <strong>{storageLabel(asset.storageDisks,asset.storageKnown) || "Unknown"}</strong>
        </article>
        <article><span>Asset owner</span><strong>{asset.assetOwner || "NA"}</strong></article>
        {assetUsesPlace(asset.assetType) && <article><span>Place</span><strong>{asset.place || "Unknown"}</strong></article>}
        <article><span>Years old</span><strong><AssetAge start={asset.warrantyStartDate} initial={asset.yearsOld}/></strong></article>
        <article><span>Invoice date</span><strong>{formatDate(asset.purchaseDate)}</strong></article>
        <article><span>Warranty start date</span><strong>{formatDate(asset.warrantyStartDate)}</strong></article>
      </div>
      {asset.warnings?.length ? <section className="asset-review-notes" aria-label="Asset data warnings"><strong><AssetWarnings warnings={asset.warnings}/> Needs review</strong>{asset.warnings.map((warning,index)=><p key={index}>{warning.message}</p>)}</section> : null}
      {current && (
        <section className="current-custodian">
          <UserRound size={22} />
          <div>
            <span>Currently assigned to</span>
            <strong>
              {current.employeeName} · {current.employeeNumber}
            </strong>
            <small>
              Assigned {formatDate(current.assignedAt)}
              {current.expectedReturnAt
                ? ` · Expected return ${formatDate(String(current.expectedReturnAt))}`
                : ""}
            </small>
          </div>
        </section>
      )}
      <div className="lifecycle-layout">
        <section className="lifecycle-card">
          <h2>Lifecycle history</h2>
          <div className="timeline">
            {events.map((event) => (
              <article className={event.kind} key={event.id}>
                <span className="timeline-icon">{eventIcon(event.kind)}</span>
                <div>
                  <strong>{event.title}</strong>
                  <time>
                    {formatLifecycleDate(event.date)}
                    {event.detail ? ` · ${event.detail}` : ""}
                  </time>
                  {event.note && <small>{event.note}</small>}
                </div>
              </article>
            ))}
          </div>
        </section>
        <aside className="lifecycle-aside">
          <section className="lifecycle-card">
            <h2>Device</h2>
            <dl>
              <Detail label="Type" value={asset.assetType} />
              <Detail
                label="Brand & model"
                value={hardwareLabel(asset.brand,asset.model)}
              />
              <Detail
                label="Serial number"
                value={String(asset.serialNumber || "Not recorded")}
              />
              <Detail label="Condition" value={asset.condition || "Unknown"} />
              <Detail
                label="Ownership"
                value={String(asset.ownershipType || "Not recorded")}
              />
              <Detail label="Notes" value={asset.notes} />
              {data.permissions.canViewFinancials && <>
                <Detail label="Invoice" value={asset.invoiceNumber || "Not recorded"} />
                <Detail label="Cost centre" value={asset.costCentreCode || "Not recorded"} />
                <Detail label="Purchase price" value={formatMoney(asset.purchasePriceMinor, asset.purchaseCurrency)} />
                <Detail label="Warranty cost" value={formatMoney(asset.warrantyCostMinor, asset.purchaseCurrency)} />
                <Detail label="Expected replacement" value={formatDate(asset.expectedReplacementDate)} />
                <Detail label="Replacement estimate" value={formatMoney(asset.replacementCostMinor, asset.purchaseCurrency)} />
                <Detail label="Estimated current value" value={formatMoney(asset.estimatedCurrentValueMinor, asset.purchaseCurrency)} />
              </>}
            </dl>
          </section>
          <section className="lifecycle-card">
            <h2>Procurement</h2>
            {asset.vendor ? (
              <dl>
                <Detail label="Vendor" value={asset.vendor} />
                <Detail label="PO number" value={asset.poNumber} />
                <Detail
                  label="Invoice date"
                  value={formatDate(asset.purchaseDate)}
                />
                <Detail
                  label="Price"
                  value={formatMoney(
                    asset.purchasePriceMinor,
                    asset.purchaseCurrency,
                  )}
                />
                <Detail
                  label="Warranty until"
                  value={formatDate(asset.warrantyEndDate)}
                />
              </dl>
            ) : (
              <p className="detail-empty">
                Legacy asset — procurement information has not been recorded.
              </p>
            )}
          </section>
          {terminal && (
            <section className="lifecycle-card">
              <h2>Decommission details</h2>
              {decommission ? (
                <dl>
                  <Detail
                    label="Date"
                    value={formatDate(decommission.decommissionedAt)}
                  />
                  <Detail label="Reason" value={decommission.reason} />
                  <Detail label="Issue details" value={decommission.details} />
                  <Detail label="Final outcome" value={decommission.outcome} />
                  {data.permissions.canViewFinancials && <>
                    <Detail label="Disposal method" value={decommission.disposalMethod || decommission.outcome} />
                    <Detail label="Disposal value" value={formatMoney(decommission.disposalValueMinor, decommission.disposalCurrency)} />
                  </>}
                  {decommission.recipientName && (
                    <Detail
                      label="Recipient"
                      value={decommission.recipientName}
                    />
                  )}
                  <Detail label="Recorded by" value={decommission.actorName} />
                </dl>
              ) : (
                <p className="detail-empty">
                  Legacy terminal asset — decommission information was not
                  recorded.
                </p>
              )}
            </section>
          )}
        </aside>
      </div>
    </section>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value || "Not recorded"}</dd>
    </div>
  );
}


type ImportPreview = {
  references?: Array<{type:string;name:string;action:string}>;
  mappings?: Record<string,string>;
  summary?: {total:number;instock:number;reserved:number;decommissioned:number;servers:number};
  results: Array<{
    row: number;
    identifier: string;
    action: "Create" | "Update" | "Skipped" | "Error";
    message: string;
    warnings?: AssetWarning[];
    changes?: Array<{ field: string; before: string; after: string }>;
    asset?: {assetTag:string;assetType:string;brand:string;model:string;status:string;assetOwner:string;place:string;ssd:string;purchaseDate:string;warrantyStartDate:string;warrantyEndDate:string};
  }>;
  create: number;
  update: number;
  skipped: number;
  errors: number;
  imported: number;
  notInFile?: Array<{ name: string; email: string; location: string }>;
};

// HR export columns. Email identifies each person; Work Location must match an Administration location.
const employeeImportColumns: ImportColumn[] = [
  { header: "Employee Name", key: "employeeName", required: true, example: "Alex Morgan" },
  { header: "Email", key: "email", required: true, example: "alex.morgan@example.com" },
  { header: "Employee Status", key: "employeeStatus", allowed: "Active (or blank); Leave → On Leave; Terminated/Inactive/Withdrawn → Inactive (existing staff go through offboarding)", example: "Active" },
  { header: "Employee Class", key: "employeeClass", allowed: "Contract/Contingent → Contractor; Temp → Temporary employee; otherwise Full-time", example: "Regular Full Time" },
  { header: "Job Title", key: "jobTitle", example: "Software Engineer" },
  { header: "Company Code", key: "companyCode", example: "Free text" },
  { header: "Supervisor Name", key: "supervisorName", allowed: "Linked when exactly one employee has this name", example: "Sam Lee" },
  { header: "Work Location Code", key: "workLocationCode", example: "Free text" },
  { header: "Work Location", key: "workLocation", required: true, requiredNote: "Column required; a blank or unknown value is flagged ⚠ and the employee is still added", allowed: "A location from Administration", example: "Canberra" },
  { header: "Corp State", key: "corpState", example: "ACT" },
  { header: "Corp Country", key: "corpCountry", example: "Australia" },
];

function Import({
  kind,
  close,
  imported,
}: {
  kind: string;
  close: () => void;
  imported: (count: number) => Promise<void>;
}) {
  const employees = kind === "import-employees";
  const [selectedType, setSelectedType] = useState<ImportAssetType | null>(null);
  const columns = employees ? employeeImportColumns : assetImportColumns;
  const maxRows = employees ? 2000 : 1000;
  const sheetName = employees ? "Employees" : "Assets";
  const [rows, setRows] = useState<Array<Record<string, string>>>([]);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [desktopTable, setDesktopTable] = useState<unknown[][] | null>(null);
  const desktopTableRef = useRef<unknown[][] | null>(null);
  const [fileName, setFileName] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  function chooseType(type: ImportAssetType) {
    setSelectedType(type);
    setRows([]);
    setPreview(null);
    setError("");
    setFileName("");
    setDesktopTable(null);
    desktopTableRef.current = null;
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function downloadTemplate() {
    setError("");
    try {
      const { default: writeXlsxFile } = await import(
        "write-excel-file/browser"
      );
      const heading = (value: string) => ({
        value,
        fontWeight: "bold" as const,
        backgroundColor: "#EDE9FE",
      });
      const instructions = [
        [heading(`${sheetName} bulk import`)],
        [
          "Enter data on the Data sheet without changing the column headings. Required fields are marked below.",
        ],
        [
          employees
            ? "Paste the HR export with these headings. Email identifies existing employees; Work Location must match a location in Administration."
            : "Manufacturer serial numbers identify devices. Existing assets are never overwritten by an import.",
        ],
        [],
        ["Field", "Required", "Allowed values / format", "Example"].map(
          heading,
        ),
        ...columns.map((column) => [
          column.header,
          column.requiredNote || (column.required ? "Yes" : "No"),
          column.allowed || "Free text",
          column.example,
        ]),
      ];
      const data = [columns.map((column) => heading(column.header))];
      await writeXlsxFile([
        {
          data: instructions,
          sheet: "Instructions",
          columns: [{ width: 32 }, { width: 40 }, { width: 65 }, { width: 28 }],
          stickyRowsCount: 1,
        },
        {
          data,
          sheet: sheetName,
          columns: columns.map((column) => ({
            width: Math.max(16, Math.min(32, column.header.length + 4)),
          })),
          stickyRowsCount: 1,
        },
      ]).toFile(`${employees ? "employee" : "asset"}-import-template.xlsx`);
    } catch {
      setError("Unable to create the Excel template.");
    }
  }

  async function read(file?: File) {
    setError("");
    setRows([]);
    setPreview(null);
    setDesktopTable(null);
    desktopTableRef.current = null;
    setFileName(file?.name || "");
    if (!file) return;
    if (!employees && !selectedType) return;
    if (file.size > 10 * 1024 * 1024) {
      setError("Choose a spreadsheet smaller than 10 MB.");
      return;
    }
    setBusy(true);
    try {
      let table: unknown[][];
      if (file.name.toLowerCase().endsWith(".csv"))
        table = csvRows(await file.text());
      else if (file.name.toLowerCase().endsWith(".xlsx")) {
        const { readSheet } = await import("read-excel-file/browser");
        try {
          table = await readSheet(file, sheetName);
        } catch {
          table = await readSheet(file, 1);
        }
      } else throw new Error("Upload an Excel (.xlsx) or CSV (.csv) file.");
      if (table.length < 2)
        throw new Error("The spreadsheet has no data rows.");
      if (!employees && isDesktopRegister(table[0].map(v=>String(v ?? "")))) {
        if (selectedType !== "Desktop") throw new Error("This is a desktop register. Select Desktop before choosing this file.");
        const serialised = table.map(row=>row.map(value=>value instanceof Date ? value.toISOString().slice(0,10) : value));
        desktopTableRef.current = serialised;
        setDesktopTable(serialised);
        await validate([],true);
        return;
      }
      const headers = table[0].map((value) =>
        normaliseHeader(String(value ?? "")),
      );
      // A renamed heading would otherwise read as blank and skip every row; reject the file instead.
      const missingColumns = employees ? columns.filter((column) => column.required && !headers.includes(normaliseHeader(column.header))).map((column) => column.header) : [];
      if (missingColumns.length)
        throw new Error(`The file is missing these columns: ${missingColumns.join(", ")}. Use the headings from the employee template.`);
      // Preview row numbers come from the parsed file, independently of S.NO.
      const importColumns = columns.filter((column) => column.key !== "rowNumber" &&
        (column.key !== "place" || !selectedType || assetUsesPlace(selectedType)));
      const rowNumberHeader = !employees && normaliseHeader("S.NO");
      const mapped = table
        .map((row, index) => ({ row, sheetRow: String(index + 1) }))
        .slice(1)
        .filter(({ row }) =>
          row.some((value, index) => headers[index] !== rowNumberHeader && String(value ?? "").trim()),
        )
        .map(({ row, sheetRow }) =>
          Object.fromEntries([["__row", sheetRow], ...
            importColumns.map((column) => {
              const aliases: Record<string,string[]> = {purchaseDate:["Purchase Date","Purchasing Date"],ssd:["SSD","Storage"],storageDisks:["Storage Disks"],storageKnown:["Storage Known"]};
              const index = headers.findIndex(h=>[column.header,...(aliases[column.key] || [])].some(alias=>h === normaliseHeader(alias)));
              const value = index < 0 ? "" : row[index];
              return [
                column.key,
                value instanceof Date
                  ? value.toISOString().slice(0, 10)
                  : String(value ?? "").trim(),
              ];
            })],
          ),
        );
      if (!employees && selectedType) {
        for (const row of mapped) {
          if (row.assetType && row.assetType.toLowerCase() !== selectedType.toLowerCase())
            throw new Error(`This file contains ${row.assetType} assets. Choose the matching device button or use a file containing only ${selectedType} assets.`);
          row.assetType = selectedType;
          for (const key of ["purchaseDate", "warrantyStartDate", "warrantyEndDate"]) {
            if (/^(na|n\/a)$/i.test(row[key])) row[key] = "";
          }
        }
      }
      if (!mapped.length) throw new Error("The spreadsheet has no data rows.");
      if (mapped.length > maxRows) throw new Error(`Import up to ${maxRows.toLocaleString()} ${employees ? "employee" : "asset"} rows at a time.`);
      setRows(mapped);
      await validate(mapped);
    } catch (nextError) {
      setError(
        nextError instanceof Error
          ? nextError.message
          : "Unable to read the spreadsheet.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function validate(nextRows = rows, dryRun = true) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: desktopTableRef.current ? "desktopImport" : "bulkImport",
          table: desktopTableRef.current,
          kind: employees ? "employees" : "assets",
          assetType: employees ? undefined : selectedType,
          rows: nextRows,
          dryRun,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(result.error || "Unable to validate the spreadsheet.");
      setPreview(result.result);
      if (!dryRun) await imported(result.result.imported);
    } catch (nextError) {
      setError(
        nextError instanceof Error
          ? nextError.message
          : "Unable to import the spreadsheet.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <AccessibleDialog
      labelledBy="import-dialog-title"
      close={close}
      className="dialog import-dialog"
    >
      <div className="dialog-head">
        <h2 id="import-dialog-title">Bulk import {sheetName}</h2>
        <button aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      <div className="import">
        <p>
          {employees ? "Download the employee template or choose a completed file to review before importing." : "Choose a device type, then download its Excel template or upload a completed file."}
        </p>
        {!employees && <div className="import-device-types" role="group" aria-label="Device type">
          {importAssetTypes.map(type => {
            const Icon = type === "Laptop" ? Laptop : type === "Keyboard" ? Keyboard : Monitor;
            return <button key={type} type="button" aria-pressed={selectedType === type} disabled={busy} onClick={() => chooseType(type)}><Icon size={22}/><span>{type}</span></button>;
          })}
        </div>}
        {(employees || selectedType) && <section className="import-device-files" aria-label={employees ? "Employee import files" : `${selectedType} import files`}>
        {!employees && <h3>{selectedType} import</h3>}
        <div className="import-steps">
          {employees ? <button onClick={() => void downloadTemplate()}>
            <Download size={16} />
            Download Excel template
          </button> : <a href={`/templates/${selectedType?.toLowerCase()}-import-template.xlsx`} download>
            <Download size={16} />Download Excel template
          </a>}
          <button type="button" disabled={busy} onClick={() => fileInputRef.current?.click()}>
            <Upload size={16} />
            <span>{busy ? "Reading…" : "Choose completed file"}</span>
          </button>
            <input
              ref={fileInputRef}
              hidden
              aria-label={employees ? "Completed employee file" : `Completed ${selectedType} file`}
              disabled={busy}
              type="file"
              accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              onChange={(event) => void read(event.target.files?.[0])}
            />
        </div>
        {fileName && <p className="import-file-name">Selected file: <strong>{fileName}</strong></p>}
        <small>
          {employees
            ? "Required: Employee Name and Email (rows without them are skipped). A missing or unknown Work Location is flagged ⚠, but the employee is still added."
            : "Provide Brand, Model, Location, Status and a serial number or barcode. Asset Type can default to your selection. S.NO is optional. Leave Place blank for Laptop and Dock."}{" "}
          Maximum {employees ? "2,000" : "1,000"} rows.
        </small>
        {!employees && selectedType === "Desktop" && <small className="import-file-hint">The existing desktop register, including its PowerEdge servers, is also supported.</small>}
        </section>}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {preview && (
          <>
            {desktopTable && preview.summary && <p>{preview.summary.total} devices: {preview.summary.instock} Instock, {preview.summary.reserved} Reserved pending assignment, {preview.summary.decommissioned} Decommissioned; {preview.summary.servers} Servers.</p>}
            {preview.mappings && <details open><summary>Field mappings</summary><dl>{Object.entries(preview.mappings).map(([source,target])=><div key={source}><dt>{source}</dt><dd>{target}</dd></div>)}</dl></details>}
            {preview.references && <details><summary>Administration entries to add ({preview.references.length})</summary>{preview.references.map((reference,index)=><p key={index}>{reference.type}: {reference.name}</p>)}</details>}
            <div className="import-summary">
              <span>
                <strong>{preview.create}</strong>Create
              </span>
              <span>
                <strong>{preview.update}</strong>Update
              </span>
              <span>
                <strong>{preview.skipped}</strong>Skipped
              </span>
              <span className={preview.errors ? "has-errors" : ""}>
                <strong>{preview.errors}</strong>Errors
              </span>
            </div>
            <div className="import-preview">
              <table>
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>Identifier</th>
                    <th>Action</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {/* Employee previews list every row so all changes can be reviewed before confirming. */}
                  {preview.results.slice(0, employees ? 2000 : 100).map((result) => (
                    <tr key={result.row}>
                      <td>{result.row}</td>
                      <td>{result.identifier}</td>
                      <td>
                        <Pill value={result.action} />
                      </td>
                      <td>{result.message}<AssetWarnings warnings={result.warnings}/>{result.asset && <small>{result.asset.model} · {result.asset.assetOwner || "NA"}{assetUsesPlace(result.asset.assetType) ? ` · ${result.asset.place || "Place unknown"}` : ""} · {result.asset.ssd || "Storage unknown"}<br/>Invoice: {result.asset.purchaseDate || "Unknown"} · Warranty: {result.asset.warrantyStartDate || "Unknown"} — {result.asset.warrantyEndDate || "Unknown"}</small>}{result.warnings?.map((warning,index)=><small key={index}>⚠ {warning.message}</small>)}{result.changes?.length ? <ul className="import-changes">{result.changes.map((change) => <li key={change.field}><strong>{change.field}:</strong> {change.before} <span aria-hidden="true">→</span><span className="import-sr-only"> changes to </span> {change.after}</li>)}</ul> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {preview.notInFile?.length ? <details className="import-not-in-file"><summary>Not in this file ({preview.notInFile.length}): review for offboarding. Nothing is changed for these people.</summary><ul>{preview.notInFile.map((person, index) => <li key={`${index}:${person.email}`}>{person.name} · {person.email || "no email"} · {person.location}</li>)}</ul></details> : null}
            {!employees && preview.results.length > 100 && (
              <small>
                Showing the first 100 of {preview.results.length} rows.
              </small>
            )}
          </>
        )}
        <div className="dialog-actions">
          <button onClick={close}>Cancel</button>
          {(employees || selectedType) && <button
            className="primary"
            disabled={
              busy ||
              !preview ||
              preview.errors > 0 ||
              preview.create + preview.update === 0
            }
            onClick={() => void validate(rows, false)}
          >
            {busy
              ? "Working…"
              : `Confirm Import${preview ? ` (${preview.create + preview.update})` : ""}`}
          </button>}
        </div>
      </div>
    </AccessibleDialog>
  );
}

function Heading({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle: string;
  actions?: ReactNode;
}) {
  return (
    <div className="heading">
      <div>
        <h2>{title}</h2>
        <p>{subtitle}</p>
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}
function SearchBar({
  query,
  setQuery,
  placeholder,
}: {
  query: string;
  setQuery: (value: string) => void;
  placeholder: string;
}) {
  return (
    <label className="filter">
      <Search size={18} />
      <input
        aria-label={placeholder.replace(/…$/, "")}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={placeholder}
      />
      <Filter size={17} />
    </label>
  );
}
function Pill({ value }: { value: string }) {
  return (
    <span className={`pill ${value.toLowerCase().replaceAll(" ", "-")}`}>
      {value === "Available" ? "Instock" : value}
    </span>
  );
}
// Dependent lists (brands, locations) come from Administration; say where, and link there when this user can open it.
function AdminSetupHint({ data, list }: { data: Data; list: string }) {
  return data.permissions.canOpenAdministration
    ? <>No {list} yet. <Link href="/admin?section=lists">Add {list} in Administration</Link></>
    : <>No {list} yet. Ask an organisation administrator to add them.</>;
}

function Field({ label, children, required = false, hint }: { label: string; children: ReactNode; required?: boolean; hint?: ReactNode }) {
  return (
    <label className="field">
      <span>{label}{required && <b className="field-required" aria-hidden="true"> *</b>}</span>
      {children}
      {hint && <small className="field-hint">{hint}</small>}
    </label>
  );
}
function ReferenceInput({
  name,
  values,
  placeholder,
  defaultValue = "",
  required = false,
}: {
  name: string;
  values: string[];
  placeholder: string;
  defaultValue?: string;
  required?: boolean;
}) {
  return values.length ? (
    <select name={name} defaultValue={defaultValue} required={required}>
      <option value="">Select</option>
      {defaultValue && !values.includes(defaultValue) && (
        <option>{defaultValue}</option>
      )}
      {values.map((value) => (
        <option key={value}>{value}</option>
      ))}
    </select>
  ) : (
    <input
      name={name}
      defaultValue={defaultValue}
      placeholder={placeholder}
      required={required}
    />
  );
}
function Empty({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <PackageCheck size={34} />
      <h3>{title}</h3>
      <p>{body}</p>
      {action}
    </div>
  );
}
function State({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <section className="page">
      <div className="empty state">
        <RefreshCw size={34} />
        <h2>{title}</h2>
        <p>{body}</p>
        {action}
      </div>
    </section>
  );
}
function filter<T extends Row>(rows: T[], query: string) {
  const value = query.trim().toLowerCase();
  return value
    ? rows.filter((row) =>
        Object.values(row).some((item) =>
          String(item).toLowerCase().includes(value),
        ),
      )
    : rows;
}
function today() {
  return new Date().toISOString().slice(0, 10);
}
function formatDate(value?: string) {
  return value
    ? new Date(`${value}T00:00:00`).toLocaleDateString("en-AU")
    : "—";
}
function formatTimestamp(value?: string) {
  return value ? new Date(value).toLocaleString("en-AU") : "—";
}
function formatLifecycleDate(value: string) {
  return value.includes("T")
    ? new Date(value).toLocaleDateString("en-AU")
    : formatDate(value);
}
function formatMoney(minor: string, currency: string) {
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: currency || "AUD",
    currencyDisplay: "code",
  }).format(Number(minor || 0) / 100);
}
function humanise(value: string) {
  return value
    .replaceAll("_", " ")
    .replace(/^./, (letter) => letter.toUpperCase());
}
function normaliseHeader(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
}
function csvRows(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === '"' && quoted && text[index + 1] === '"') {
      value += '"';
      index++;
    } else if (character === '"') quoted = !quoted;
    else if (character === "," && !quoted) {
      row.push(value.trim());
      value = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && text[index + 1] === "\n") index++;
      row.push(value.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      value = "";
    } else value += character;
  }
  row.push(value.trim());
  if (row.some(Boolean)) rows.push(row);
  if (rows[0]?.[0]) rows[0][0] = rows[0][0].replace(/^\uFEFF/, "");
  return rows;
}
