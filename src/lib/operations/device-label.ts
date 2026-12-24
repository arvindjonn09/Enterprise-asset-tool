const deviceFamilies = /\b(?:ACER|APPLE|ASUS|FUJITSU|HP|MICROSOFT|SAMSUNG|TOSHIBA|CHROMEBOOK|MACBOOK|SURFACE|LENOVO|THINKPAD|THINKBOOK|IDEAPAD|IDEACENTRE|THINKCENTRE|THINKSTATION|THINKVISION|YOGA|LEGION|LOQ|DELL|LATITUDE|PRECISION|OPTIPLEX|XPS|INSPIRON|VOSTRO|ALIENWARE|DELL\s+PRO(?:\s+(?:MAX|PLUS|PREMIUM|RUGGED|EDUCATION))?)\b/;
const dockNames = /\b(?:DOCK|DOCKING\s+STATION|THUNDERBOLT\s+(?:SMART\s+)?DOCK|USB(?:-C|\s+3\.0)\s+DOCK)\b/;
const dellDockModels = /\b(?:WD(?:15|19(?:DC|DCS|S|TB|TBS)?|22TB4|25(?:TB4|TB5|Z)?)|SD25(?:TB4|TB5)?|HD22Q|UD22|D(?:1000|3100|6000S?)|TB(?:15|16|18DC))\b/;
const lenovoDockModels = /\b(?:MODEL|TYPE)\s*(?:NO\.?\s*)?40[A-Z0-9]{2}\b/;
const serialMarkers = /\b(?:SERIAL(?:\s+(?:NUMBER|NO))?|SERVICE\s+TAG|S\s*[/\\-]?\s*N|SSN)\s*[:#.\-]?\s*[A-Z0-9-]{4,}/;

export function deviceLabelEvidence(text: string, references: string[] = [], hasBarcode = false) {
  if (hasBarcode) return "barcode";
  const upper = text.toUpperCase();
  const compact = upper.replace(/[^A-Z0-9]/g, "");
  if (references.some((name) => compact.includes(name.toUpperCase().replace(/[^A-Z0-9]/g, "")))) return "configured model";
  if (deviceFamilies.test(upper)) return "brand or model";
  if (dockNames.test(upper) || dellDockModels.test(upper) || lenovoDockModels.test(upper)) return "dock";
  if (serialMarkers.test(upper)) return "serial number";
  return "";
}

// Lenovo boxes use S for a serial and 1S for a ten-character part/MTM plus serial.
export function lenovoBoxSerials(text: string, barcodes: string[]) {
  const upper = text.toUpperCase();
  const combined = /^(?:1S)?(?:6\d|4X|40)[A-Z0-9]{8}((?:V[A-Z0-9]|KT|ZD)[A-Z0-9]{6})$/;
  const standalone = /^((?:V[A-Z0-9]|KT|ZD)[A-Z0-9]{6})$/;
  const box = /THINK\s*VISION|THINKPAD.*DOCK|LENOVO|\(S\)\s*S\/N|\(1P\)\s*P\/?N/.test(upper);
  const serials = new Set<string>();
  for (const barcode of barcodes) {
    if (!box && !barcode.startsWith("1S")) continue;
    const serial = combined.exec(barcode)?.[1] ?? standalone.exec(barcode.replace(/^S/, ""))?.[1];
    if (serial && /\d/.test(serial)) serials.add(serial);
  }
  const hasBarcode = serials.size > 0;
  const fallback = new Set<string>();
  const marker = /\bS?(?:S\s*\/?\s*N|SERIAL\s+(?:NUMBER|NO))\s*[:#.-]?\s*((?:(?:6\d|4X|40)[A-Z0-9]{2}[- ]?[A-Z0-9]{6}\s*)?[A-Z0-9]+)\b/g;
  for (const match of upper.matchAll(marker)) {
    const value = match[1].replace(/[\s-]/g, "");
    const direct = standalone.exec(box ? value.replace(/^S/, "") : value)?.[1];
    const serial = direct ?? combined.exec(value)?.[1];
    if (serial && /\d/.test(serial)) (direct ? serials : fallback).add(serial);
  }
  // Long MT/MOD text is more prone to OCR errors than the dedicated S/N line.
  return { values: [...(serials.size ? serials : fallback)], hasBarcode };
}
