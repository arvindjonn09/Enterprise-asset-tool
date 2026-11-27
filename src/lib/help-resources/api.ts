import 'server-only';
import { NextResponse } from 'next/server';
import { getApiUser } from '@/lib/auth/permissions';
import { getDb } from '@/lib/database/assets-db';
import { PublicError, errorResponse } from '@/lib/http/http-errors';
import { HelpError } from './core.mjs';

export function helpContext(request: Request, management = false) {
  const user = getApiUser(request);
  if (!user) throw new PublicError('Login required.',401);
  if (user.mustChangePassword) throw new PublicError('Password change required.',403);
  if (!user.companyId || user.companyStatus !== 'active') throw new PublicError('Active company access required.',403);
  if (management && user.role !== 'company_admin') throw new PublicError('Administrator access required.',403);
  return {user,db:getDb()};
}
export const helpJson = (value: unknown, status = 200) => NextResponse.json(value,{status,headers:{'Cache-Control':'no-store'}});
export function helpFailure(request:Request,error:unknown) {
  if(error instanceof HelpError)return helpJson({error:error.message},error.status);
  return errorResponse(request,error,'Unable to process Help & resources.');
}
