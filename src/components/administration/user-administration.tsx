"use client";

import { ReportingManagerDetails } from "./reporting-manager-details";
import { OrganisationLocations } from "./organisation-locations";
import { AssetModels } from "./asset-models";
import type { AssetModelEntry } from "@/lib/assets/asset-model-name";
import { useAdminConfirmation } from "./use-admin-confirmation";

import "./user-administration.css";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AccessibleDialog } from "@/components/shared/accessible-dialog";
import { accessState, AccountStats, AdminHistory, AdminOverview, useAdminPage, type AdminEvent } from "./admin-centre";
import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  Ellipsis,
  Building2,
  Layers3,
  Tags,
  Users,
  Mail,
  MapPin,
  Pencil,
  Plus,
  Trash2,
  KeyRound,
  Truck,
  UserRound,
  X,
} from "lucide-react";
import { IntegrationAdministration } from "@/components/microsoft/integration-administration";

type User = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  role: string;
  status: string;
  emailVerifiedAt: string | null;
  authProvider: string;
  version: number;
};
type ReferenceData = {
  locationHierarchy?: Array<{location:string;region:string;country:string;area:string}>;
  assetOwners: string[];
  departments: string[];
  brands: string[];
  models: string[];
  modelCatalogue: AssetModelEntry[];
  locations: string[];
  locationDetails: Array<{location:string;address:string;link:string;facilitiesEmail:string;isDraft:number}>;
  vendors: string[];
  vendorDetails: Array<{
    name: string;
    company: string;
    gstDetails: string;
    location: string;
    contactNumber: string;
  }>;
  vendorEmployees: Array<{ name: string; country: string }>;
};
type ReportingManager = {
  id: string;
  department: string;
  location: string;
  fullName: string;
  email: string;
  version: number;
};
type Courier = {
  id: string;
  name: string;
  location: string;
  trackingUrlTemplate: string;
  version: number;
};
const roleNames: Record<string,string> = {
  company_admin: "Organisation Admin", lead: "IT Manager", engineer: "Editor",
  it_team: "IT Team", financial: "Financial", auditor: "Auditor", read_only: "Viewer"
};

export function UserAdministration(props: { organisationName:string; canManageUsers:boolean }) {
  const params = useSearchParams();
  return <AdminContent key={params.toString()} {...props}/>;
}

const emptyReferenceData: ReferenceData = {
  assetOwners: [],
  departments: [],
  brands: [],
  models: [],
  modelCatalogue: [],
  locations: [],
  locationDetails: [],
  vendors: [],
  vendorDetails: [],
  vendorEmployees: [],
};
const referenceGroups: Array<{
  type: string;
  label: string;
  singular: string;
  key: "departments" | "brands" | "models" | "locations" | "vendors" | "assetOwners";
}> = [
  {type:"asset_owner",label:"Asset Owners",singular:"Asset Owner",key:"assetOwners"},
  {
    type: "department",
    label: "Departments",
    singular: "Department",
    key: "departments",
  },
  {
    type: "brand",
    label: "Asset Brands",
    singular: "Asset Brand",
    key: "brands",
  },
  {
    type: "location",
    label: "Locations",
    singular: "Location",
    key: "locations",
  },
  {
    type: "model",
    label: "Asset Models",
    singular: "Asset Model",
    key: "models",
  },
  {
    type: "vendor",
    label: "Approved Vendors",
    singular: "Vendor",
    key: "vendors",
  },
];

function AdminContent({
  organisationName,
  canManageUsers,
}: {
  organisationName: string;
  canManageUsers: boolean;
}) {
  const { confirmAction, confirmation } = useAdminConfirmation();
  const [users, setUsers] = useState<User[]>([]);
  const [reportingManagers, setReportingManagers] = useState<
    ReportingManager[]
  >([]);
  const [couriers, setCouriers] = useState<Courier[]>([]);
  const [referenceData, setReferenceData] =
    useState<ReferenceData>(emptyReferenceData);
  const page = useAdminPage(canManageUsers);
  const activeSection = page.id;
  const params = useSearchParams();
  const [activeReference, setActiveReference] = useState(activeSection==="locations" ? "location" : "department");
  const [history,setHistory] = useState<AdminEvent[]>([]);
  const [accountsLoaded,setAccountsLoaded] = useState(false);
  const [query,setQuery] = useState("");
  const [roleFilter,setRoleFilter] = useState(params.get("filter")==="admins" ? "company_admin" : "");
  const [access,setAccess] = useState(["active","inactive","pending"].includes(params.get("filter") || "") ? params.get("filter")! : "");
  const [actionsId,setActionsId] = useState<string|null>(null);
  const [status, setStatus] = useState("Loading administration…");
  const [courierStatus, setCourierStatus] = useState("");
  const [showForm, setShowForm] = useState(canManageUsers && activeSection==="users" && params.get("add")==="1");
  const [creatingUser, setCreatingUser] = useState(false);
  const [emailInvitationsAvailable, setEmailInvitationsAvailable] = useState(false);
  const [invitationDelivery, setInvitationDelivery] = useState("manual");
  const [setupLink, setSetupLink] = useState<{ url: string; email: string } | null>(null);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [savingUserId, setSavingUserId] = useState<string | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [resettingUserId, setResettingUserId] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const filteredUsers = users.filter(user =>
    (!roleFilter || user.role===roleFilter) &&
    (!access || accessState(user)===access) &&
    [user.firstName,user.lastName,user.email].join(" ").toLowerCase().includes(query.trim().toLowerCase())
  );
  function closePanel() {
    setEditingUserId(null);
    setResettingUserId(null);
    setActionsId(null);
  }

  const load = useCallback(async () => {
    const accounts = canManageUsers && ["users","overview","history"].includes(activeSection);
    const inventory = ["lists","locations","contacts"].includes(activeSection);
    if (!accounts && !inventory) {
      setStatus("");
      return;
    }
    const endpoint = accounts
      ? (activeSection === "users" ? "/api/users" : "/api/users?history=1")
      : (canManageUsers ? "/api/assets?modelCatalogue=1" : "/api/assets");
    const response = await fetch(endpoint, { cache: "no-store" });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result || (accounts ? !Array.isArray(result.users) : !result.referenceData)) {
      setStatus(result?.error || "Unable to load administration data.");
      return;
    }
    if (accounts) {
      setHistory(result.history || []);
      setAccountsLoaded(true);
      setUsers(result.users);
      setCurrentUserId(result.currentUserId || null);
      setEmailInvitationsAvailable(result.emailInvitationsAvailable === true);
    } else {
      setReportingManagers(result.reportingManagers || []);
      setCouriers(result.couriers || []);
      setReferenceData(result.referenceData);
    }
    setStatus("");
  }, [activeSection, canManageUsers]);
  useEffect(() => {
    const loadTimer = window.setTimeout(() => void load().catch(()=>setStatus("Unable to load administration data.")));
    return () => window.clearTimeout(loadTimer);
  }, [load]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = String(new FormData(form).get("email") || "");
    setSetupLink(null);
    setStatus("Creating user…");
    setCreatingUser(true);
    try {
      const response = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "createUser",
          ...Object.fromEntries(new FormData(form)),
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setStatus(result.error || "Unable to create user.");
        return;
      }
      form.reset();
      setShowForm(false);
      await load();
      if (result.setupUrl) setSetupLink({ url: result.setupUrl, email });
      setStatus(
        result.setupUrl
          ? "User created. Share the setup link and temporary password securely."
          : "User created. A verification email was sent; give them the temporary password securely.",
      );
    } catch {
      setStatus("Unable to reach the server. Check your connection and try again.");
    } finally {
      setCreatingUser(false);
    }
  }

  async function saveReference(values: Record<string, FormDataEntryValue>) {
    const response = await fetch("/api/assets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "saveReference",
        ...values,
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(result.error || "Unable to add reference item.");
  }

  const vendorCountries = [...new Set((referenceData.locationHierarchy || []).map((item) => item.country).filter(Boolean))].sort((a, b) => a.localeCompare(b, "en"));

  async function createReference(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setStatus("Adding reference item…");
    try {
      await saveReference(Object.fromEntries(new FormData(form)));
      form.reset();
      await load();
      setStatus("Reference item added. It is now available in Asset Management selectors.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Unable to add reference item.");
    }
  }

  async function saveLocation(event: FormEvent<HTMLFormElement>, location: string) {
    event.preventDefault();
    const response = await fetch("/api/offboarding", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "location", location, ...Object.fromEntries(new FormData(event.currentTarget)) }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) return setStatus(result.error || "Unable to save location.");
    await load();
    setStatus("Location details saved.");
  }

  async function removeReference(type: string, name: string, brand?: string, modelId?: string) {
    if (
      !await confirmAction(
        "Remove",
        `Remove ${name} from ${brand || "this organisation list"}? Existing records will keep their saved value.`,
      )
    )
      return;
    setStatus(`Removing ${name}…`);
    const response = await fetch("/api/assets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "deleteReference", type, name, brand, modelId }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok)
      return setStatus(result.error || "Unable to remove reference item.");
    await load();
    setStatus(`${name} removed from organisation selectors.`);
  }

  async function createReportingManager(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("Adding reporting manager…");
    const form = event.currentTarget;
    const response = await fetch("/api/assets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "saveReportingManager",
        ...Object.fromEntries(new FormData(form)),
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok)
      return setStatus(result.error || "Unable to add reporting manager.");
    form.reset();
    await load();
    setStatus("Reporting manager added.");
  }

  async function removeReportingManager(manager: ReportingManager) {
    if (!await confirmAction("Remove", `Remove ${manager.fullName} from reporting managers?`))
      return;
    const response = await fetch("/api/assets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "deleteReportingManager",
        id: manager.id,
        expectedVersion: manager.version,
      }),
    });
    const result = await response.json().catch(() => ({}));
    setStatus(
      response.ok
        ? "Reporting manager removed."
        : result.error || "Unable to remove reporting manager.",
    );
    if (response.ok) await load();
  }

  async function createCourier(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCourierStatus("Adding courier…");
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    if (!String(values.trackingUrlTemplate || "").includes("{trackingId}")) {
      setCourierStatus(
        "The tracking URL must contain {trackingId}. For Australia Post, use https://auspost.com.au/track/{trackingId}",
      );
      return;
    }
    const response = await fetch("/api/assets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "saveCourier",
        ...values,
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok)
      return setCourierStatus(result.error || "Unable to add courier.");
    form.reset();
    await load();
    setCourierStatus("Courier added.");
  }

  async function removeCourier(courier: Courier) {
    if (!await confirmAction("Remove", `Remove ${courier.name} from ${courier.location}?`))
      return;
    const response = await fetch("/api/assets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "deleteCourier", id: courier.id, expectedVersion: courier.version }),
    });
    const result = await response.json().catch(() => ({}));
    setStatus(
      response.ok
        ? "Courier removed. Existing dispatch history is unchanged."
        : result.error || "Unable to remove courier.",
    );
    if (response.ok) await load();
  }

  async function toggle(user: User) {
    const next = user.status === "active" ? "deactivated" : "active";
    if (next === "deactivated" && !await confirmAction("Deactivate user", `End active sessions and disable access for ${user.email}?`)) return;
    const response = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "setStatus",
        userId: user.id,
        status: next,
        expectedVersion: user.version,
      }),
    });
    const result = await response.json().catch(() => ({}));
    setStatus(
      response.ok ? `User ${next}.` : result.error || "Unable to update user.",
    );
    if (response.ok) await load();
  }

  async function resend(user: User) {
    const response = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "resendVerification", userId: user.id, invitationDelivery: emailInvitationsAvailable ? "email" : "manual" }),
    });
    const result = await response.json().catch(() => ({}));
    if (response.ok && result.setupUrl) setSetupLink({ url: result.setupUrl, email: user.email });
    setStatus(
      response.ok
        ? result.setupUrl ? `New setup link created for ${user.email}. Previous links no longer work.` : `Verification email resent to ${user.email}.`
        : result.error || "Unable to resend verification.",
    );
  }

  async function removeUser(user: User) {
    if (!await confirmAction("Delete user", `Permanently delete ${user.firstName} ${user.lastName} (${user.email})? They will lose access immediately. This cannot be undone.`)) return;
    setBusyUserId(user.id);
    setStatus("Deleting user…");
    try {
      const response = await fetch("/api/users", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "deleteUser", userId: user.id, expectedVersion: user.version }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok || response.status === 409) await load();
      if (response.ok) {
        setEditingUserId(null);
        setResettingUserId(null);
        setSetupLink(null);
      }
      setStatus(response.ok ? `${user.email} deleted.` : result.error || "Unable to delete user.");
    } catch {
      setStatus("Unable to reach the server. Check your connection and try again.");
    } finally {
      setBusyUserId(null);
    }
  }

  async function resetTemporary(event: FormEvent<HTMLFormElement>, user: User) {
    event.preventDefault();
    const form = event.currentTarget;
    const temporaryPassword = String(new FormData(form).get("temporaryPassword") || "");
    setBusyUserId(user.id);
    setSetupLink(null);
    setStatus("Resetting temporary password…");
    try {
      const response = await fetch("/api/users", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "resetTemporaryPassword", userId: user.id, temporaryPassword, expectedVersion: user.version }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409) { setResettingUserId(null); await load(); }
        setStatus(result.error || "Unable to reset temporary password.");
        return;
      }
      form.reset();
      setResettingUserId(null);
      await load();
      if (result.setupUrl) setSetupLink({ url: result.setupUrl, email: user.email });
      setStatus(result.setupUrl
        ? `Temporary password reset for ${user.email}. Share the new setup link and password securely. Previous links no longer work.`
        : `Temporary password reset for ${user.email}. Share it securely. They must change it at their next sign-in.`);
    } catch {
      setStatus("Unable to reach the server. Check your connection and try again.");
    } finally {
      setBusyUserId(null);
    }
  }

  async function sendReset(user: User) {
    if (!await confirmAction("Send password reset", `Send a password-reset email to ${user.email}?`)) return;
    setStatus("Sending password reset…");
    const response = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "sendPasswordReset", userId: user.id }),
    });
    const result = await response.json().catch(() => ({}));
    setStatus(response.ok ? `Password-reset email sent to ${user.email}.` : result.error || "Unable to send password reset.");
  }

  async function changeRole(event: FormEvent<HTMLFormElement>, user: User) {
    event.preventDefault();
    const form = event.currentTarget;
    const role = String(new FormData(form).get("role") || "");
    if (role === user.role) return;
    if (!await confirmAction("Change role", `Change ${user.firstName} ${user.lastName}'s role?`)) {
      form.reset();
      return;
    }
    setStatus("Updating user role…");
    const response = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "setRole", userId: user.id, role, expectedVersion: user.version }),
    });
    const result = await response.json().catch(() => ({}));
    if (response.ok) {
      await load();
      setStatus("User role updated. The new permissions apply immediately.");
    } else {
      form.reset();
      setStatus(result.error || "Unable to update user role.");
    }
  }

  async function saveUser(event: FormEvent<HTMLFormElement>, user: User) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const emailChanged = String(values.email || "").trim().toLowerCase() !== user.email;
    setSavingUserId(user.id);
    setStatus("Saving user details…");
    try {
      const response = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "updateUser", userId: user.id, expectedVersion: user.version, ...values }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409) {
          setEditingUserId(null);
          await load();
        }
        setStatus(result.error || "Unable to save user details.");
        return;
      }
      setEditingUserId(null);
      await load();
      setStatus(emailChanged && user.authProvider !== "entra"
        ? "User details saved. Resend verification to the new email address."
        : "User details saved.");
    } catch {
      setStatus("Unable to reach the server. Check your connection and try again.");
    } finally {
      setSavingUserId(null);
    }
  }

  const activeGroup = referenceGroups.find(
    (group) => group.type === activeReference,
  )!;

  return (
    <main className="admin-shell">
      {confirmation}
      <header>
        <div>
          <small className="admin-eyebrow">{organisationName}</small>
          <h1>{activeSection==="overview" ? "Administration centre" : page.title}</h1>
          <p>{activeSection==="overview" ? (canManageUsers ? "Manage application access and organisation settings." : "Manage locations, contacts and couriers.") : page.description}</p>
        </div>
        {canManageUsers && <div className="admin-actions">
          {activeSection==="overview" && <Link className="primary" href="/admin?section=users&add=1"><Plus size={16}/>Add user</Link>}
          {activeSection==="users" && <button className="primary" onClick={()=>setShowForm(true)}><Plus size={16}/>Add user</button>}
        </div>}
      </header>
      {activeSection==="overview" && <AdminOverview admin={canManageUsers} users={accountsLoaded?users:null} events={history}/>}
      {activeSection==="history" && canManageUsers && accountsLoaded && <AdminHistory events={history}/>}
      {status && <p className="admin-notice" role="status" aria-live="polite">{status}</p>}
      {canManageUsers && activeSection === "users" && setupLink && (
        <section className="admin-form" aria-label="User setup link">
          <h2>Setup link for {setupLink.email}</h2>
          <p>Share this link and the temporary password securely. The link expires in 24 hours and can be used once. The user must then choose a permanent password.</p>
          <label>Setup link<input value={setupLink.url} readOnly onFocus={(event) => event.currentTarget.select()} /></label>
          <div className="admin-form-actions">
            <button type="button" onClick={async () => {
              try { await navigator.clipboard.writeText(setupLink.url); setStatus("Setup link copied."); }
              catch { setStatus("Select the setup link and copy it manually."); }
            }}>Copy setup link</button>
            <button type="button" onClick={() => setSetupLink(null)}>Dismiss</button>
          </div>
        </section>
      )}
      {canManageUsers && activeSection === "users" && showForm && (
        <AccessibleDialog labelledBy="add-account" close={()=>{if (!creatingUser) setShowForm(false);}} className="ac-panel ac-drawer" backdropClassName="ac-overlay">
        <div className="ac-row"><h2 id="add-account">Add user</h2><button aria-label="Close" disabled={creatingUser} onClick={()=>setShowForm(false)}><X/></button></div>
        {status && <p role="status">{status}</p>}
        <form className="admin-form" onSubmit={create}>
          <label>
            First name
            <input name="firstName" required />
          </label>
          <label>
            Last name
            <input name="lastName" required />
          </label>
          <label>
            Email
            <input name="email" type="email" required />
          </label>
          <label>
            Role
            <select name="role" defaultValue="engineer">
              <option value="company_admin">Administrator</option>
              <option value="lead">IT Manager</option>
              <option value="engineer">Editor</option>
              <option value="it_team">IT Team</option>
              <option value="financial">Financial</option>
              <option value="read_only">Viewer</option>
              <option value="auditor">Auditor</option>
            </select>
          </label>
          <label>
            Account setup delivery
            <select name="invitationDelivery" value={invitationDelivery} onChange={(event) => setInvitationDelivery(event.target.value)}>
              <option value="manual">Manual setup link</option>
              <option value="email" disabled={!emailInvitationsAvailable}>Verification email{!emailInvitationsAvailable ? " (not configured)" : ""}</option>
            </select>
          </label>
          <label>
            Temporary password
            <input
              name="temporaryPassword"
              autoComplete="new-password"
              type="password"
              minLength={12}
              required
            />
          </label>
          <p>
            At least 12 characters with uppercase, lowercase, number and symbol.
            The user must change it after login.
          </p>
          <div className="admin-form-actions">
            <button className="primary" disabled={creatingUser}>
              {creatingUser ? "Creating user…" : "Create user"}
            </button>
            <button type="button" disabled={creatingUser} onClick={() => setShowForm(false)}>
              Cancel
            </button>
          </div>
        </form>
        </AccessibleDialog>
      )}
      {canManageUsers && activeSection === "integrations" && <IntegrationAdministration />}
      {(activeSection === "lists" || activeSection === "locations") && <section className="reference-admin">
        <nav className="reference-tabs" aria-label="Organisation list types">
          {referenceGroups.filter(group => activeSection==="locations" ? group.type==="location" : group.type!=="location").map((group) => (
            <button
              key={group.type}
              className={activeReference === group.type ? "active" : ""}
              type="button"
              aria-pressed={activeReference === group.type}
              onClick={() => setActiveReference(group.type)}
            >
              <span className="reference-icon" aria-hidden="true">
                {group.type === "asset_owner" ? <Users size={19} /> : group.type === "department" ? <Building2 size={19} /> : group.type === "brand" ? <Tags size={19} /> : group.type === "model" ? <Layers3 size={19} /> : group.type === "location" ? <MapPin size={19} /> : <Truck size={19} />}
              </span>
              <b>{group.label}</b>
              <span className="reference-count">{referenceData[group.key].length}</span>
            </button>
          ))}
        </nav>
        <div className="reference-groups">
          <article key={activeGroup.type}>
            <header>
              <h3>{activeGroup.label}</h3>
              <strong>{referenceData[activeGroup.key].length} entries</strong>
            </header>
            {activeGroup.type === "location" ? <OrganisationLocations
              locations={referenceData.locations} hierarchy={referenceData.locationHierarchy} details={referenceData.locationDetails}
              onAdd={event => void createReference(event)} onSave={(event, location) => void saveLocation(event, location)}
              onRemove={location => void removeReference("location", location)}
            /> : activeGroup.type === "model" ? <AssetModels brands={referenceData.brands} models={referenceData.modelCatalogue ?? []}
              onAdd={(brand, name, category) => saveReference({ type: "model", brand, name, category })}
              onCategorize={(model, category) => saveReference({ type: "model", name: model.name, modelId: model.id, previousCategory: model.category, category })}
              onRefresh={() => load().catch(() => setStatus("Change saved, but the catalogue could not be refreshed."))}
              onRemove={model => void removeReference("model", model.name, model.brand, model.id)}
            /> : <form
              className={`reference-form ${activeGroup.type === "vendor" ? "vendor-form" : ""}`}
              onSubmit={createReference}
            >
                <input name="type" type="hidden" value={activeGroup.type} />
                <label>
                  {activeGroup.singular}
                  <input name="name" required maxLength={100} />
                </label>
                {activeGroup.type === "vendor" && (
                  <>
                    <label>
                      Company
                      <input name="company" required maxLength={150} />
                    </label>
                    <label>
                      GST details
                      <input name="gstDetails" required maxLength={100} />
                    </label>
                    <label>
                      Location
                      <input
                        name="location"
                        required
                        maxLength={150}
                        placeholder="e.g. Canberra, ACT"
                      />
                    </label>
                    <label>
                      Contact number
                      <input name="contactNumber" type="tel" required maxLength={50} />
                    </label>
                  </>
                )}
                <button className="primary">
                  <Plus size={16} />
                  {activeGroup.type === "vendor" ? "Save vendor" : `Add ${activeGroup.singular}`}
                </button>
            </form>}
            {activeGroup.type === "location" || activeGroup.type === "model" ? null : activeGroup.type === "vendor" ? (
              <div className="vendor-directory">
                {referenceData.vendorDetails.length ? referenceData.vendorDetails.map((vendor) => (
                  <article key={vendor.name}>
                    <div>
                      <strong>{vendor.name}</strong>
                      <small>{vendor.company || "Company not recorded"}</small>
                    </div>
                    <span><b>GST</b>{vendor.gstDetails || "Not recorded"}</span>
                    <span><MapPin size={14} />{vendor.location || "Not recorded"}</span>
                    <span><b>Contact</b>{vendor.contactNumber || "Not recorded"}</span>
                    <button
                      aria-label={`Remove ${vendor.name}`}
                      title={`Remove ${vendor.name}`}
                      onClick={() => void removeReference("vendor", vendor.name)}
                    >
                      <X size={15} />
                    </button>
                  </article>
                )) : <small>None added</small>}
              </div>
            ) : (
              <div className="reference-values">
              {referenceData[activeGroup.key].length ? (
                referenceData[activeGroup.key].map((value) => (
                    <span key={value}>
                      {value}
                      <button
                        aria-label={`Remove ${value}`}
                        title={`Remove ${value}`}
                        onClick={() =>
                          void removeReference(activeGroup.type, value)
                        }
                      >
                        <X size={13} />
                      </button>
                    </span>
                ))
              ) : (
                <small>None added</small>
              )}
              </div>
            )}
          </article>
        </div>
      </section>}
      {activeSection === "contacts" && <section className="manager-admin">
        <header>
          <div>
            <h2>Vendor employees</h2>
            <p>
              Add the vendor contacts available when creating contractor
              employee records.
            </p>
          </div>
          <strong>{referenceData.vendorEmployees.length}</strong>
        </header>
        <form className="manager-form vendor-employee-form" onSubmit={createReference}>
          <input name="type" type="hidden" value="vendor_employee" />
          <label>
            Employee
            <input name="name" required maxLength={100} />
          </label>
          <label>
            Country
            <select name="country" required defaultValue="">
              <option value="" disabled>
                {vendorCountries.length ? "Select country" : "Add a country in Locations first"}
              </option>
              {vendorCountries.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <button className="primary">
            <Plus size={16} />
            Save Vendor Employee
          </button>
        </form>
        <div className="manager-list vendor-employee-list">
          {referenceData.vendorEmployees.length ? (
            referenceData.vendorEmployees.map((employee) => (
              <article key={employee.name}>
                <span className="admin-avatar">
                  <UserRound size={19} />
                </span>
                <div>
                  <strong>{employee.name}</strong>
                  <small>Vendor employee</small>
                </div>
                <span>
                  <MapPin size={14} />
                  {employee.country}
                </span>
                <button
                  aria-label={`Remove ${employee.name}`}
                  onClick={() => void removeReference("vendor_employee", employee.name)}
                >
                  <X size={15} />
                </button>
              </article>
            ))
          ) : (
            <p>No vendor employees added yet.</p>
          )}
        </div>
      </section>}
      {activeSection === "contacts" && <section className="manager-admin courier-admin">
        <header>
          <div>
            <h2>Couriers</h2>
            <p>
              Configure the tracking link available for each employee location.
            </p>
          </div>
          <strong>{couriers.length}</strong>
        </header>
        <form className="manager-form" onSubmit={createCourier}>
          <label>
            Location
            <select name="location" required defaultValue="">
              <option value="" disabled>
                Select location
              </option>
              {referenceData.locations.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <label>
            Courier name
            <input name="name" required maxLength={100} />
          </label>
          <label>
            Tracking URL template
            <input
              name="trackingUrlTemplate"
              type="url"
              required
              placeholder="https://auspost.com.au/track/{trackingId}"
            />
          </label>
          <button className="primary">
            <Plus size={16} />
            Add courier
          </button>
        </form>
        <p className="form-note">
          Use <code>{"{trackingId}"}</code> where the encoded tracking ID belongs.
          Australia Post: <code>https://auspost.com.au/track/{"{trackingId}"}</code>.
          The search-page URL alone will not open the entered tracking ID.
        </p>
        {courierStatus && (
          <p className="admin-notice" role="status" aria-live="polite">
            {courierStatus}
          </p>
        )}
        <div className="manager-list">
          {couriers.length ? (
            couriers.map((courier) => (
              <article key={courier.id}>
                <span className="admin-avatar">
                  <Truck size={19} />
                </span>
                <div>
                  <strong>{courier.name}</strong>
                  <small>{courier.trackingUrlTemplate}</small>
                </div>
                <span>
                  <MapPin size={14} />
                  {courier.location}
                </span>
                <button
                  aria-label={`Remove ${courier.name}`}
                  onClick={() => void removeCourier(courier)}
                >
                  <X size={15} />
                </button>
              </article>
            ))
          ) : (
            <p>No couriers added yet.</p>
          )}
        </div>
      </section>}
      {activeSection === "contacts" && <section className="manager-admin">
        <header>
          <div>
            <h2>Reporting managers</h2>
            <p>
              Maintain 3–4 approved managers per department for lifecycle
              notifications.
            </p>
          </div>
          <strong>{reportingManagers.length}</strong>
        </header>
        <div className="manager-coverage">
          {referenceData.departments.map((department) => {
            const count = reportingManagers.filter(
              (manager) =>
                manager.department.toLowerCase() === department.toLowerCase(),
            ).length;
            return (
              <span
                className={count >= 3 ? "ready" : "needs-managers"}
                key={department}
              >
                <strong>{department}</strong>
                {count}/4 {count >= 3 ? "ready" : "needs managers"}
              </span>
            );
          })}
        </div>
        <form className="manager-form" onSubmit={createReportingManager}>
          <label>
            Department
            <select name="department" required defaultValue="">
              <option value="" disabled>
                Select department
              </option>
              {referenceData.departments.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <label>
            Location
            <select name="location" required defaultValue="">
              <option value="" disabled>
                Select location
              </option>
              {referenceData.locations.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <label>
            Name
            <input name="fullName" required maxLength={100} />
          </label>
          <label>
            Email
            <input name="email" type="email" required />
          </label>
          <button className="primary">
            <Plus size={16} />
            Add manager
          </button>
        </form>
        <div className="manager-list">
          {reportingManagers.length ? (
            reportingManagers.map((manager) => (
              <article key={manager.id}>
                <span className="admin-avatar">
                  <UserRound size={19} />
                </span>
                <div>
                  <ReportingManagerDetails manager={manager} onSaved={load} />
                </div>
                <span>{manager.department}</span>
                <span>
                  <MapPin size={14} />
                  {manager.location}
                </span>
                <button
                  aria-label={`Remove ${manager.fullName}`}
                  onClick={() => void removeReportingManager(manager)}
                >
                  <X size={15} />
                </button>
              </article>
            ))
          ) : (
            <p>No reporting managers added yet.</p>
          )}
        </div>
      </section>}
      {canManageUsers && activeSection === "users" && (
        <>
          {accountsLoaded && <AccountStats users={users} onFilter={filter=>{setQuery("");setRoleFilter("");setAccess(filter);}}/>}
          <div className="ac-filters">
            <input type="search" aria-label="Search users" placeholder="Search name or email" value={query} onChange={e=>setQuery(e.target.value)}/>
            <select aria-label="Filter by role" value={roleFilter} onChange={e=>setRoleFilter(e.target.value)}>
              <option value="">All roles</option>
              {Object.entries(roleNames).map(([role,name])=><option key={role} value={role}>{name}</option>)}
            </select>
            <select aria-label="Filter by status" value={access} onChange={e=>setAccess(e.target.value)}>
              <option value="">All statuses</option><option value="active">Active</option>
              <option value="inactive">Inactive</option><option value="pending">Pending setup</option>
            </select>
            <button onClick={()=>{setQuery("");setRoleFilter("");setAccess("");}}>Clear filters</button>
          </div>
          <div className="ac-table">
            <table><thead><tr><th>User</th><th>Role</th><th>Access</th><th>Verification</th><th>Actions</th></tr></thead>
              <tbody>{filteredUsers.map(user=><tr key={user.id}>
                <td><button className="ac-person" onClick={()=>setEditingUserId(user.id)}>
                  <span>{user.firstName[0]}{user.lastName[0]}</span>
                  <div>{user.firstName} {user.lastName}<small>{user.email}</small></div>
                </button></td>
                <td>{roleNames[user.role] || user.role}</td>
                <td><span className={"ac-access "+accessState(user)}>{accessState(user)}</span></td>
                <td><span className={user.emailVerifiedAt?"ac-good":"ac-pending"}>{user.emailVerifiedAt?"Verified":user.status==="active"?"Pending setup":"Unverified"}</span></td>
                <td><button aria-label={`Actions for ${user.email}`} onClick={()=>setActionsId(user.id)}><Ellipsis/></button></td>
              </tr>)}</tbody>
            </table>
          </div>
          {accountsLoaded && <p role="status">{filteredUsers.length} of {users.length} users</p>}
          {users.filter(u=>u.id===(editingUserId || resettingUserId || actionsId)).map(user=>
            <AccessibleDialog key={user.id} labelledBy="account-title" close={closePanel} className="ac-panel ac-drawer" backdropClassName="ac-overlay">
              <div className="ac-row"><h2 id="account-title">{user.firstName} {user.lastName}</h2><button aria-label="Close" onClick={closePanel}><X/></button></div>
              <p>{user.email}</p>
              {status && <p role="status">{status}</p>}
              {actionsId===user.id && (<div className="user-actions">
                {user.authProvider === "local" && user.status === "active" && user.id !== currentUserId && (
                  <button type="button" disabled={busyUserId !== null} onClick={() => {setActionsId(null);setResettingUserId(user.id);}}>
                    <KeyRound size={15} />Reset temporary password
                  </button>
                )}
                <button type="button" onClick={() => {setActionsId(null);setEditingUserId(user.id);}}>
                  <Pencil size={15} />Edit details &amp; role
                </button>
                {accessState(user)==="pending" && (
                  <button onClick={() => {closePanel();void resend(user);}}>{emailInvitationsAvailable ? "Resend email" : "New setup link"}</button>
                )}
                {user.authProvider !== "entra" && user.status === "active" && (
                  <button onClick={() => {closePanel();void sendReset(user);}}><Mail size={15} />Reset password</button>
                )}
                <button disabled={!currentUserId || user.id===currentUserId} onClick={() => {closePanel();void toggle(user);}}>
                  {user.status === "active" ? "Deactivate" : "Reactivate"}
                </button>
                <button type="button" disabled={!currentUserId || user.id === currentUserId || busyUserId !== null} title={user.id === currentUserId ? "You cannot delete your own account" : `Delete ${user.email}`} onClick={() => {closePanel();void removeUser(user);}}>
                  <Trash2 size={15} />{busyUserId === user.id && resettingUserId !== user.id ? "Deleting…" : "Delete"}
                </button>
              </div>)}
              {resettingUserId === user.id && (
                <form className="user-edit-form" onSubmit={(event) => void resetTemporary(event, user)}>
                  <label>New temporary password<input name="temporaryPassword" type="password" autoComplete="new-password" minLength={12} required /></label>
                  <p>Use at least 12 characters with uppercase, lowercase, number and symbol. Existing sessions will end and the user must change this password at their next sign-in.</p>
                  <div className="admin-form-actions">
                    <button className="primary" disabled={busyUserId !== null}>{busyUserId === user.id ? "Resetting…" : "Reset temporary password"}</button>
                    <button type="button" disabled={busyUserId !== null} onClick={() => setResettingUserId(null)}>Cancel</button>
                  </div>
                </form>
              )}
              {editingUserId === user.id && (
                <form className="user-edit-form" onSubmit={(event) => void saveUser(event, user)}>
                  <label>First name<input name="firstName" required maxLength={100} defaultValue={user.firstName} /></label>
                  <label>Last name<input name="lastName" required maxLength={100} defaultValue={user.lastName} /></label>
                  <label>Email<input name="email" type="email" required maxLength={254} defaultValue={user.email} /></label>
                  {user.authProvider === "entra" && <p>Microsoft may replace these identity details at the user&apos;s next sign-in.</p>}
                  <div className="admin-form-actions">
                    <button className="primary" disabled={savingUserId === user.id}>{savingUserId === user.id ? "Saving…" : "Save details"}</button>
                    <button type="button" disabled={savingUserId === user.id} onClick={() => setEditingUserId(null)}>Cancel</button>
                  </div>
                </form>
              )}

              {editingUserId===user.id && <>
                <h3>Application access</h3>
              <form
                className="user-role-form"
                onSubmit={(event) => void changeRole(event, user)}
              >
                <select
                  name="role"
                  defaultValue={user.role}
                  aria-label={`Role for ${user.firstName} ${user.lastName}`}
                >
                  <option value="company_admin">Organisation Admin</option>
                  <option value="lead">IT Manager</option>
                  <option value="engineer">Editor</option>
                  <option value="it_team">IT Team</option>
                  <option value="financial">Financial</option>
                  <option value="auditor">Auditor</option>
                  <option value="read_only">Viewer</option>
                </select>
                <button type="submit">Save role</button>
              </form>

                <button onClick={()=>{setEditingUserId(null);setActionsId(user.id);}}>More actions</button>
              </>}
            </AccessibleDialog>
          )}
        </>
      )}
    </main>
  );
}
