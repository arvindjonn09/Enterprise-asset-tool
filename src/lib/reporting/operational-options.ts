const asset = ["Asset tag","Type","Brand","Model","Serial number","Status"];
const geography = ["Site","State","Country","Region"];
export const reports = {
  warranty: {title:"Warranty expiry",date:"Warranty ends",columns:["Coverage","Warranty ends","Days left",...asset,...geography],
    note:"In-service assets, including expired warranties and missing dates. The next 90 days includes today."},
  age: {title:"Asset ageing",date:"Purchased",columns:["Age band","Years","Purchased",...asset,...geography],
    note:"Completed years since purchase. Assets without a valid purchase date are listed separately."},
  exceptions: {title:"Employee device exceptions",date:"",columns:["Exception","Employee","Employee ID","Department","Status","Devices","Laptops","Asset tags",...geography],
    note:"Active employees without devices, people with multiple laptops and inactive employees still holding devices. Pending starters are excluded. Each exception is a separate row."},
  stock: {title:"Stock availability & shortages",date:"",columns:["Supply","Site","Type","Available","Assigned","In repair","Other","Total","Demand","Shortfall","State","Country","Region"],
    note:"In-service stock by site and type. Estimated demand counts one laptop per open starter without a laptop, due or overdue through the next 30 days. Unconfigured sites are not matched. Other includes reserved, lost and stolen stock."},
  onboarding: {title:"Onboarding readiness",date:"Joining date",columns:["Readiness","Joining date","Employee","Ticket","Requested laptop","Asset tags","Status",...geography],
    note:"Open onboarding requests and current allocations. Equipment readiness is separate from completion of the onboarding workflow."},
  recovery: {title:"Offboarding recovery",date:"Last day",columns:["Recovery","Last day","Employee","Ticket","Outstanding","Received","Total","Outstanding tags","Status",...geography],
    note:"Recovery by request. Only recorded returns and confirmed receipts count as received. Overdue means the last day has passed with items outstanding."},
  repairs: {title:"Repair performance",date:"Opened",columns:["Repair","Status","Opened","Resolved","Days","Vendor","Repairs on asset","Asset tag","Type","Brand","Model","Serial number",...geography],
    note:"Calendar days from opening to resolution or today. Repeat counts include all repair tickets for the asset."},
  quality: {title:"Data quality",date:"",columns:["Missing or invalid","Issues",...asset,...geography],
    note:"Assets with missing serial numbers, missing sites, or missing or invalid purchase and warranty end dates."},
};
export type ReportId = keyof typeof reports;
export const reportIds = Object.keys(reports) as ReportId[];
export const filterFields = ["Region","Country","State","Site","Type","Brand","Model","Department","Status","Coverage","Age band","Exception","Supply","Readiness","Recovery","Vendor"];
export const periods = ["All dates","Last 30 days","This month","This year","Next 30 days","Next 60 days","Next 90 days","Next 180 days","Custom dates"];
export type Options = {report:ReportId; period:string; from:string; to:string; filters:Record<string,string[]>; columns:string[]; query:string};
export const initialOptions = (report:ReportId):Options => ({report,period:periods[0],from:"",to:"",filters:{},columns:[],query:""});
export const pageSize = 25;
export const exportLimit = 10000;
export type Result = {
  columns:string[]; rows:(string|number)[][]; total:number; options:Record<string,string[]>;
  breakdown:{field:string; counts:[string,number][]};
  today:string; owner:string; available:string[]; range:string;
};

export function validDate(value:string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
}

export function validOptions(input:unknown):input is Options {
  if (!input || typeof input !== "object") return false;
  const o = input as Options;
  if (!reportIds.includes(o.report) || !periods.includes(o.period) ||
    typeof o.query !== "string" || o.query.length>200 ||
    typeof o.from !== "string" || typeof o.to !== "string" ||
    (o.from && !validDate(o.from)) || (o.to && !validDate(o.to)) || (o.to && o.from>o.to) ||
    (!reports[o.report].date && o.period !== periods[0]) ||
    !o.filters || typeof o.filters !== "object" || Array.isArray(o.filters) || !Array.isArray(o.columns)) return false;
  const allowed = reports[o.report].columns;
  return new Set(o.columns).size === o.columns.length && o.columns.every(c=>allowed.includes(c) ||
    (o.report==="repairs" && ["Cost","Currency"].includes(c))) &&
    Object.entries(o.filters).every(([field,values])=>allowed.includes(field) && filterFields.includes(field) &&
      Array.isArray(values) && values.length<=500 && values.every(v=>typeof v==="string" && v.length<=256));
}

export function dateRange(options:Options,today:string) {
  if (options.period==="Custom dates") return [options.from,options.to];
  if (options.period==="This month") {
    const end=new Date(today);
    end.setUTCMonth(end.getUTCMonth()+1,0);
    return [today.slice(0,8)+"01",end.toISOString().slice(0,10)];
  }
  if (options.period==="This year") return [today.slice(0,4)+"-01-01",today.slice(0,4)+"-12-31"];
  const offset = (days:number)=>new Date(Date.parse(today)+days*86400000).toISOString().slice(0,10);
  if (options.period==="Last 30 days") return [offset(-29),today];
  if (options.period.startsWith("Next ")) return [today,offset(Number(options.period.split(" ")[1]))];
  return ["",""];
}
