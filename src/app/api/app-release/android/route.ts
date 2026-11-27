import { appReleaseResponse } from '@/lib/releases/app-release';

export const runtime = 'nodejs';
export async function GET() { return appReleaseResponse('android'); }
