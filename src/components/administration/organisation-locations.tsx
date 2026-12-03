import { MapPin, Plus } from "lucide-react";
import { type FormEvent, useId, useRef, useState } from "react";
import { geographyFromAddress, locationCountries, locationCountry, locationRegions } from "@/lib/assets/location-address";

type Geography = { location: string; region: string; country: string; area: string };
type LocationDetails = { location: string; address: string; link: string; facilitiesEmail: string; isDraft: number };
const compareLocationNames = (a: string, b: string) => a.localeCompare(b, "en");

function LocationForm({ onSubmit, geography, details, hierarchy, onRemove }: {
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  geography?: Geography;
  details?: LocationDetails;
  hierarchy: Geography[];
  onRemove?: () => void;
}) {
  const editing = !!onRemove;
  const id = useId();
  const address = details?.address || "";
  const initialCountry = geography?.country || "";
  const initialRegion = geography?.region || "";
  const lastAddress = useRef(address.trim());
  const lastCountry = useRef(initialCountry);
  const autofilled = useRef({ region: "", country: "", area: "", name: "", link: "" });
  const [country, setCountry] = useState(initialCountry);
  const [hint, setHint] = useState("");
  const matchedCountry = locationCountry(country);
  const stateOptions = [...new Set([
    ...Object.values(matchedCountry?.areas || {}),
    ...hierarchy.filter(site => site.country === country || (matchedCountry && locationCountry(site.country)?.code === matchedCountry.code))
      .map(site => site.area).filter(Boolean),
  ])].sort(compareLocationNames);

  function fillFromAddress(value: string, form: HTMLFormElement) {
    if (lastAddress.current === value.trim()) return;
    lastAddress.current = value.trim();
    const result = geographyFromAddress(value);
    const countryInput = form.elements.namedItem("country") as HTMLInputElement;
    const countryChanged = !!result && locationCountry(countryInput.value)?.name !== result.country;
    const fields = {
      region: result?.region || "", country: result?.country || "",
      area: result?.area || "", name: result?.place || "",
    };
    for (const key of ["region", "country", "area", "name"] as const) {
      const input = form.elements.namedItem(key) as HTMLInputElement | HTMLSelectElement | null;
      if (!input) continue;
      const previous = autofilled.current[key];
      if (key === "name" && input.value && input.value !== previous) continue;
      if (fields[key] || (previous && input.value === previous) || (countryChanged && key === "area")) {
        input.value = fields[key];
        autofilled.current[key] = fields[key];
      }
    }
    // Map search link from the typed address; never replaces a link the admin entered.
    const link = form.elements.namedItem("link") as HTMLInputElement;
    const searchLink = value.trim() ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(value.trim())}` : "";
    const mapLink = searchLink.length <= link.maxLength ? searchLink : "";
    if (!link.value || link.value === autofilled.current.link) link.value = autofilled.current.link = mapLink;
    lastCountry.current = countryInput.value;
    setCountry(countryInput.value);
    setHint(result?.country ? "Review the detected geography and complete any missing fields." : value.trim() ? "Enter the geography below or include the suburb, state and country in the address." : "");
  }

  function updateCountry(input: HTMLInputElement) {
    const previous = lastCountry.current;
    if (input.value.trim() === previous) return;
    const region = input.form?.elements.namedItem("region") as HTMLSelectElement | null;
    const area = input.form?.elements.namedItem("area") as HTMLInputElement | null;
    const option = locationCountry(input.value);
    const nextCountry = option?.name || input.value.trim();
    if (area && previous && (locationCountry(previous)?.name || previous) !== nextCountry) area.value = "";
    if (region && option?.region) region.value = option.region;
    input.value = nextCountry;
    lastCountry.current = nextCountry;
    setCountry(nextCountry);
  }

  return <form
    className={editing ? "admin-form location-form" : "reference-form vendor-form location-form"}
    onSubmit={event => {
      updateCountry(event.currentTarget.elements.namedItem("country") as HTMLInputElement);
      onSubmit(event);
    }}
    onReset={() => {
      lastAddress.current = address.trim();
      lastCountry.current = initialCountry;
      autofilled.current = { region: "", country: "", area: "", name: "", link: "" };
      setCountry(initialCountry);
      setHint("");
    }}
  >
    {!editing && <input name="type" type="hidden" value="location" />}
    <label>Postal / IT desk address<textarea name="address" maxLength={2000} defaultValue={address}
      placeholder="Building, street, suburb, state, postcode and country" aria-describedby={`${id}-hint`}
      onBlur={event => { if (event.currentTarget.form) fillFromAddress(event.currentTarget.value, event.currentTarget.form); }}
      onKeyDown={event => {
        if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || !event.currentTarget.form) return;
        event.preventDefault();
        fillFromAddress(event.currentTarget.value, event.currentTarget.form);
      }} /></label>
    <small id={`${id}-hint`} role="status">{hint || "Press Enter or leave the address field to fill in the geography and map link. Shift+Enter adds a new line."}</small>
    <label>Region<select name="region" required defaultValue={initialRegion}>
      <option value="">Select region</option>
      {Object.entries(locationRegions).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      {initialRegion && !Object.hasOwn(locationRegions, initialRegion) && <option>{initialRegion}</option>}
    </select></label>
    <label>Country<input name="country" list="location-countries" defaultValue={initialCountry} required maxLength={100}
      onChange={event => setCountry(event.currentTarget.value)}
      onBlur={event => updateCountry(event.currentTarget)}
      onKeyDown={event => { if (event.key === "Enter") updateCountry(event.currentTarget); }} /></label>
    <label>State / province<input name="area" list={`${id}-areas`} defaultValue={geography?.area} maxLength={100} /></label>
    <datalist id={`${id}-areas`}>{stateOptions.map(value => <option key={value} value={value} />)}</datalist>
    {!editing && <label>Place / site name<input name="name" required maxLength={100} /></label>}
    <label>Access / map link<input name="link" type="url" maxLength={2000} defaultValue={details?.link} /></label>
    <label>Facilities email (optional)<input name="facilitiesEmail" type="email" maxLength={254} defaultValue={details?.facilitiesEmail} /></label>
    <label className="settings-check"><input name="isDraft" type="checkbox" defaultChecked={!details?.address || !details.link || !!details.isDraft} />Draft address</label>
    {details?.link && <a href={details.link} target="_blank" rel="noreferrer">Open location link</a>}
    {editing ? <div className="admin-actions"><button className="primary">Save location</button><button type="button" onClick={onRemove}>Remove location</button></div>
      : <button className="primary"><Plus size={16} />Add location</button>}
    {!editing && <datalist id="location-countries">
      {[...new Set([...locationCountries, ...hierarchy.map(site => site.country).filter(Boolean)])].sort(compareLocationNames)
        .map(value => <option key={value} value={value} />)}
    </datalist>}
  </form>;
}

export function OrganisationLocations({ locations, hierarchy = [], details, onAdd, onSave, onRemove }: {
  locations: string[];
  hierarchy?: Geography[];
  details: LocationDetails[];
  onAdd: (event: FormEvent<HTMLFormElement>) => void;
  onSave: (event: FormEvent<HTMLFormElement>, location: string) => void;
  onRemove: (location: string) => void;
}) {
  const countries = new Set(hierarchy.map(site => site.country).filter(Boolean));
  const areas = new Set(hierarchy.map(site => site.area).filter(Boolean));
  return <>
    <div className="location-hierarchy-intro">
      <h4 className="location-region"><MapPin size={18} />Region → Country → State / province → Place</h4>
      <div className="location-hierarchy-summary"><span>{countries.size} countries</span><span>{areas.size} states / places</span><span>{locations.length} sites</span></div>
    </div>
    <LocationForm onSubmit={onAdd} hierarchy={hierarchy} />
    <div className="location-directory">
      <p>Country and state details feed the executive overview. Confirm draft addresses before sending return instructions.</p>
      {locations.map(location => {
        const current = details?.find(item => item.location === location);
        const geography = hierarchy.find(item => item.location === location);
        const region = geography?.region || "";
        const regionLabel = Object.hasOwn(locationRegions, region) ? locationRegions[region] : region;
        return <details key={location}>
          <summary><span>{regionLabel || "Region needed"} / {geography?.country || "Country needed"} / {geography?.area || "State / province needed"}</span>
            <strong>{location}</strong><small>{current?.address ? current.isDraft ? "Draft address" : "Address saved" : "Address needed"}</small>
          </summary>
          <LocationForm geography={geography} details={current} hierarchy={hierarchy}
            onSubmit={event => onSave(event, location)} onRemove={() => onRemove(location)} />
        </details>;
      })}
    </div>
  </>;
}
