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
