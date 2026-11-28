"use client";

import { ReportingManagerDetails } from "./reporting-manager-details";
import { OrganisationLocations } from "./organisation-locations";

import "./user-administration.css";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  Building2,
  Layers3,
  Monitor,
  Tags,
  Users,
  ListChecks,
  ContactRound,
  Wallet,
  Mail,
  MapPin,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  KeyRound,
  Settings,
  Truck,
  UserRound,
  X,
} from "lucide-react";
import { AppShell } from "@/components/navigation/app-shell";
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
  modelsByBrand: Record<string, string[]>;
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
  vendorEmployees: Array<{ name: string; location: string }>;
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
type AdminSection = "users" | "lists" | "contacts" | "integrations";

const emptyReferenceData: ReferenceData = {
  assetOwners: [],
  departments: [],
  brands: [],
  models: [],
  modelsByBrand: {},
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

export function UserAdministration({
  organisationName,
  canManageUsers,
  isAdmin = canManageUsers,
  canViewFinancials = false,
}: {
  organisationName: string;
  canManageUsers: boolean;
  isAdmin?: boolean;
  canViewFinancials?: boolean;
}) {
  const [users, setUsers] = useState<User[]>([]);
  const [reportingManagers, setReportingManagers] = useState<
    ReportingManager[]
  >([]);
  const [couriers, setCouriers] = useState<Courier[]>([]);
  const [referenceData, setReferenceData] =
    useState<ReferenceData>(emptyReferenceData);
  const [activeReference, setActiveReference] = useState(canManageUsers ? "department" : "location");
  const [status, setStatus] = useState("Loading users…");
  const [courierStatus, setCourierStatus] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [creatingUser, setCreatingUser] = useState(false);
  const [emailInvitationsAvailable, setEmailInvitationsAvailable] = useState(false);
  const [invitationDelivery, setInvitationDelivery] = useState("manual");
  const [setupLink, setSetupLink] = useState<{ url: string; email: string } | null>(null);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [savingUserId, setSavingUserId] = useState<string | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [resettingUserId, setResettingUserId] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  // ?section=lists|contacts|integrations deep-links from screens that depend on Administration (e.g. the asset form).
  const requestedSection = useSearchParams().get("section");
  const [activeSection, setActiveSection] = useState<AdminSection>(
    requestedSection === "lists" || requestedSection === "contacts" || requestedSection === "integrations"
      ? requestedSection
      : canManageUsers ? "users" : "lists",
  );

  const load = useCallback(async () => {
    const [usersResponse, assetsResponse] = await Promise.all([
      canManageUsers
        ? fetch("/api/users", { cache: "no-store" })
        : Promise.resolve(
            new Response(JSON.stringify({ users: [] }), { status: 200 }),
          ),
      fetch("/api/assets", { cache: "no-store" }),
    ]);
    const [usersResult, assetsResult] = await Promise.all([
      usersResponse.json().catch(() => ({})),
      assetsResponse.json().catch(() => ({})),
    ]);
    setUsers(usersResult.users || []);
    setCurrentUserId(usersResult.currentUserId || null);
    setEmailInvitationsAvailable(usersResult.emailInvitationsAvailable === true);
    setReportingManagers(assetsResult.reportingManagers || []);
    setCouriers(assetsResult.couriers || []);
    setReferenceData(assetsResult.referenceData || emptyReferenceData);
    setStatus(
      !usersResponse.ok || !assetsResponse.ok
        ? usersResult.error ||
            assetsResult.error ||
            "Unable to load administration data."
        : "",
    );
  }, [canManageUsers]);

  useEffect(() => {
    const loadTimer = window.setTimeout(() => void load());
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

  async function createReference(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("Adding reference item…");
    const form = event.currentTarget;
    const response = await fetch("/api/assets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "saveReference",
        ...Object.fromEntries(new FormData(form)),
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok)
      return setStatus(result.error || "Unable to add reference item.");
    form.reset();
    await load();
    setStatus(
      "Reference item added. It is now available in Asset Management selectors.",
    );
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

  async function removeReference(type: string, name: string) {
    if (
      !window.confirm(
        `Remove ${name} from this organisation list? Existing records will keep their saved value.`,
      )
    )
      return;
    setStatus(`Removing ${name}…`);
    const response = await fetch("/api/assets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "deleteReference", type, name }),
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
    if (!window.confirm(`Remove ${manager.fullName} from reporting managers?`))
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
    if (!window.confirm(`Remove ${courier.name} from ${courier.location}?`))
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
    if (!window.confirm(`Permanently delete ${user.firstName} ${user.lastName} (${user.email})? They will lose access immediately. This cannot be undone.`)) return;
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
    if (!window.confirm(`Send a password-reset email to ${user.email}?`)) return;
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
    if (!window.confirm(`Change ${user.firstName} ${user.lastName}'s role?`)) {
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
    setStatus(
      response.ok
        ? "User role updated. The new permissions apply immediately."
        : result.error || "Unable to update user role.",
    );
    if (response.ok) await load();
    else form.reset();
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
    <AppShell isAdmin={isAdmin} canViewFinancials={canViewFinancials} className="admin-page" workspaceName={organisationName}>
    <div className="admin-shell">
      <header>
        <div>
          <small className="admin-eyebrow">{organisationName} / Administration</small>
          <h1>
            <ShieldCheck size={28} />
            Organisation administration
          </h1>
          <p>
            Manage your people, organisation details and application access.
          </p>
        </div>
        <div className="admin-actions">
          {canManageUsers && <Link href="/admin/settings"><Settings size={16} />Organisation settings</Link>}
          <Link href="/assets">
            <ArrowLeft size={16} />
            Assets
          </Link>
          {canManageUsers && (
            <button
              className="primary"
              type="button"
              onClick={() => {
                setActiveSection("users");
                setShowForm(true);
              }}
            >
              <Plus size={16} />
              Add user
            </button>
          )}
        </div>
      </header>
      <nav className="admin-sections" aria-label="Administration sections">
        {canManageUsers && (
          <button className={activeSection === "users" ? "active" : ""} type="button" onClick={() => setActiveSection("users")}>
            <Users size={17} aria-hidden="true" />Users
            <span>{users.length}</span>
          </button>
        )}
        <button className={activeSection === "lists" ? "active" : ""} type="button" onClick={() => setActiveSection("lists")}>
          <ListChecks size={17} aria-hidden="true" />Organisation lists
        </button>
        <button className={activeSection === "contacts" ? "active" : ""} type="button" onClick={() => setActiveSection("contacts")}>
          <ContactRound size={17} aria-hidden="true" />Contacts &amp; couriers
        </button>
        {canManageUsers && (
          <button className={activeSection === "integrations" ? "active" : ""} type="button" onClick={() => setActiveSection("integrations")}>
            <Monitor size={17} aria-hidden="true" />Microsoft integration
          </button>
        )}
        {canManageUsers && (
          <Link href="/admin/financials"><Wallet size={17} aria-hidden="true" />Financial setup</Link>
        )}
      </nav>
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
      )}
      {canManageUsers && activeSection === "integrations" && <IntegrationAdministration />}
      {activeSection === "lists" && <section className="reference-admin">
        <div className="reference-intro">
          <small className="admin-eyebrow">Organisation configuration</small>
          <h2>Organisation lists</h2>
          <p>
            Keep asset owners, departments, brands, models, locations and approved
            vendors consistent across your organisation.
          </p>
        </div>
        <nav className="reference-tabs" aria-label="Organisation list types">
          {referenceGroups.filter(group => canManageUsers || group.type === "location").map((group) => (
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
            /> : <form
              className={`reference-form ${activeGroup.type === "vendor" ? "vendor-form" : ""}`}
              onSubmit={createReference}
            >
                <input name="type" type="hidden" value={activeGroup.type} />
                {activeGroup.type === "model" && (
                  <label>
                    Asset Brand
                    <select name="brand" required defaultValue="">
                      <option value="" disabled>
                        Select brand
                      </option>
                      {referenceData.brands.map((brand) => (
                        <option key={brand}>{brand}</option>
                      ))}
                    </select>
                  </label>
                )}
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
            {activeGroup.type === "location" ? null : activeGroup.type === "vendor" ? (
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
                referenceData[activeGroup.key].map((value) => {
                  const brand =
                    activeGroup.type === "model"
                      ? Object.entries(referenceData.modelsByBrand).find(
                          ([, models]) => models.includes(value),
                        )?.[0]
                      : "";
                  return (
                    <span key={value}>
                      {brand ? `${brand} · ` : ""}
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
                  );
                })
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
                  {employee.location}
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
        <section className="admin-users">
          {users.map((user) => (
            <article key={user.id}>
              <span className="admin-avatar">
                <UserRound size={20} />
              </span>
              <div>
                <strong>
                  {user.firstName} {user.lastName}
                </strong>
                <small>{user.email}</small>
              </div>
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
              <b className={user.emailVerifiedAt ? "active" : "pending"}>
                {user.emailVerifiedAt ? "Verified" : "Pending setup"}
              </b>
              <div className="user-actions">
                {user.authProvider === "local" && user.status === "active" && user.id !== currentUserId && (
                  <button type="button" disabled={busyUserId !== null} onClick={() => setResettingUserId(resettingUserId === user.id ? null : user.id)}>
                    <KeyRound size={15} />Reset temporary password
                  </button>
                )}
                <button type="button" onClick={() => setEditingUserId(editingUserId === user.id ? null : user.id)}>
                  <Pencil size={15} />Edit
                </button>
                {!user.emailVerifiedAt && (
                  <button onClick={() => void resend(user)}>{emailInvitationsAvailable ? "Resend email" : "New setup link"}</button>
                )}
                {user.authProvider !== "entra" && user.status === "active" && (
                  <button onClick={() => void sendReset(user)}><Mail size={15} />Reset password</button>
                )}
                <button onClick={() => void toggle(user)}>
                  {user.status === "active" ? "Deactivate" : "Reactivate"}
                </button>
                <button type="button" disabled={!currentUserId || user.id === currentUserId || busyUserId !== null} title={user.id === currentUserId ? "You cannot delete your own account" : `Delete ${user.email}`} onClick={() => void removeUser(user)}>
                  <Trash2 size={15} />{busyUserId === user.id && resettingUserId !== user.id ? "Deleting…" : "Delete"}
                </button>
              </div>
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
            </article>
          ))}
        </section>
      )}
    </div>
    </AppShell>
  );
}
