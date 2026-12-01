import reference from "./location-reference.json" with { type: "json" };

// Keep the existing region keys used by overview filters and saved locations.
export const locationRegions: Record<string, string> = {
  APAC: "APAC",
  EMEA: "EMEA",
  "L-America": "LATAM",
  "N-America": "NA",
};

const displayNames = new Intl.DisplayNames(["en"], { type: "region" });
const normalise = (text: string) => text.normalize("NFD").replace(/\p{M}|\./gu, "").replace(/’/g, "'").toLowerCase();
const countryAliases: Record<string, string[]> = {
  AE: ["UAE"], BR: ["Brasil"], CZ: ["Czech Republic"], DE: ["Deutschland"],
  ES: ["España"], GB: ["UK", "Great Britain"], IT: ["Italia"], MX: ["México"],
};
const referenceRows: Record<string, { region: string; alpha3: string; fullName: string; areas: Record<string, string> }> = reference;
const countries = Object.entries(referenceRows).map(
  ([code, { region, alpha3, fullName, areas }]) => ({
    code, region, name: displayNames.of(code) || fullName, fullName, alpha3, areas,
    areaNames: new Map(Object.values(areas).map(name => [normalise(name), name])),
  }),
);
const byName = new Map(countries.flatMap(country =>
  [country.name, country.fullName, ...(countryAliases[country.code] || [])].map(name => [normalise(name), country] as const),
));
const byCode = new Map(countries.flatMap(country =>
  [country.code, country.alpha3].filter(Boolean).map(code => [code, country] as const),
));

export const locationCountries = countries.map(country => country.name);

export function locationCountry(value: string) {
  return byName.get(normalise(value.trim())) || byCode.get(value.trim().toUpperCase());
}

function matchEnd<T>(text: string, lookup: (value: string) => T | undefined) {
  const words = text.split(/\s+/);
  for (let index = 0; index < words.length; index++) {
    const match = lookup(words.slice(index).join(" "));
    if (match) return { match, before: words.slice(0, index).join(" ").replace(/\s+[-–]$/, "") };
  }
}

const postcode = /(?:^|\s)(\d{3,6}(?:-\d{3,4})?|[A-Z]\d[A-Z] ?\d[A-Z]\d|[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2})$/i;
const ukPostcode = /^[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}$/i;
const inferFromCode: Record<string, RegExp> = {
  AU: /^\d{4}$/, CA: /^[A-Z]\d[A-Z] ?\d[A-Z]\d$/i, US: /^\d{5}(?:-\d{4})?$/,
};
// Areas named after their main city, so "Auckland 1010" fills both state and place.
const cityAreas: Record<string, string[]> = {
  AE: ["AJ", "AZ", "DU", "FU", "SH", "UQ"], DE: ["BE", "HB", "HH"], JP: ["13"], NZ: ["AUK", "GIS", "NSN", "WGN"],
};

function matchArea(text: string, country: (typeof countries)[number], allowCode: boolean) {
  return matchEnd(text, value => {
    const code = value.toUpperCase();
    if (allowCode && /^[A-Z]{2,3}$/.test(value) && country.areas[code]) return country.areas[code];
    return country.areaNames.get(normalise(value));
  });
}

export function geographyFromAddress(address: string) {
  // ponytail: parse postal address components locally. Street-only or ambiguous
  // addresses need manual fields or an approved geocoding provider.
  const parts = address.split(/[,\r\n]+/).map(part => part.trim()).filter(Boolean);
  const last = parts.pop();
  if (!last) return;

  const countryMatch = matchEnd(last, value => {
    // Georgia is also a US state. A locality alone cannot disambiguate it.
    if (normalise(value) === "georgia" && (parts.length || value !== last)) return;
    return byName.get(normalise(value)) || (/^[A-Z]{3}$/.test(value) ? byCode.get(value) : undefined);
  });
  let country = countryMatch?.match;
  if (countryMatch?.before) parts.push(countryMatch.before);
  if (!countryMatch) parts.push(last);

  // A country code on its own can also be a state code, such as CA. Accept
  // ISO-2 in an address only after a separate component that fits the country.
  if (!country && /^[A-Z]{2}$/.test(last)) {
    const codeCountry = byCode.get(last);
    const previous = parts.at(-2);
    if (codeCountry && previous && matchArea(previous.replace(postcode, ""), codeCountry, true)) {
      country = codeCountry;
      parts.pop();
    }
  }

  const postal = parts.at(-1)?.match(postcode)?.[1];
  if (postal) {
    const withoutPostcode = parts.pop()!.replace(postcode, "").trim();
    if (withoutPostcode) parts.push(withoutPostcode);
  }

  if (country && parts.length > 1) {
    parts[parts.length - 1] = parts.at(-1)!.replace(/^\d{4,6}\s+(?=\p{L})/u, "");
  }
  const lastPart = parts.at(-1) || "";
  let area = country && matchArea(lastPart, country, true);
  if (!country && lastPart) {
    const candidates = countries.flatMap(candidate => {
      const postalPattern = inferFromCode[candidate.code];
      if (postal && postalPattern && !postalPattern.test(postal)) return [];
      if (!postal && candidate.code === "US" && normalise(lastPart).endsWith("georgia")) return [];
      const allowCode = postal ? !!postalPattern
        : candidate.code === "AU" && /(?:^|\s)(ACT|NSW|QLD|TAS|VIC)$/.test(lastPart);
      if (!allowCode && !postal && parts.length < 2) return [];
      const match = matchArea(lastPart, candidate, allowCode);
      return match ? [{ candidate, match }] : [];
    });
    if (candidates.length === 1) {
      country = candidates[0].candidate;
      area = candidates[0].match;
    }
  }
  if (!country && postal && lastPart) {
    const match = matchEnd(lastPart, value => byName.get(normalise(value)));
    if (match) {
      country = match.match;
      parts.pop();
      if (match.before) parts.push(match.before);
    }
  }
  if (!country && postal && ukPostcode.test(postal)) country = byCode.get("GB");
  if (!country) return;

  const matchingCity = area && cityAreas[country.code]?.some(code => country.areas[code] === area?.match) ? area.match : "";
  const place = area ? area.before || matchingCity || parts.at(-2) || "" : parts.at(-1) || (country.code === "SG" ? country.name : "");
  return {
    region: country.region,
    country: country.name,
    area: area?.match || "",
    place: place.length <= 100 && !/\d/.test(place) ? place : "",
  };
}
