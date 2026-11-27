import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/auth/permissions';
import { readJsonObject } from '@/lib/http/request-body';
import { errorResponse } from '@/lib/http/http-errors';
import { listOffboarding, saveOffboarding, updateOffboarding } from '@/lib/offboarding/offboarding';
export const runtime='nodejs';
export function GET(request:Request) {
  try { const auth=requirePermission(request,'view_asset_management'); if(!auth.ok)return NextResponse.json({error:auth.error},{status:auth.status});
    return NextResponse.json(listOffboarding(auth.user),{headers:{'Cache-Control':'no-store'}});
  } catch(error) {return errorResponse(request,error,'Unable to load offboarding.');}
}
export async function POST(request:Request) {
  try { const auth=requirePermission(request,'manage_asset_allocations');if(!auth.ok)return NextResponse.json({error:auth.error},{status:auth.status});
    const input=await readJsonObject(request,256*1024);if(!input)return NextResponse.json({error:'JSON object required.'},{status:400});
    return NextResponse.json({result:input.action==='save'?saveOffboarding(input,auth.user):updateOffboarding(input,auth.user)});
  } catch(error) {return errorResponse(request,error,'Unable to save offboarding.');}
}
