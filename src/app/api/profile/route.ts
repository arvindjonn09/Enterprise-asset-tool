import { NextResponse } from 'next/server';
import { getApiUser } from '@/lib/auth/permissions';
import { getUserProfile, saveUserProfile } from '@/lib/auth/auth-store';
import { errorResponse, PublicError } from '@/lib/http/http-errors';
import { readJsonObject } from '@/lib/http/request-body';
import sharp from 'sharp';

function profileUser(request: Request) {
  const user = getApiUser(request);
  if (!user) throw new PublicError('Login required.', 401);
  if (user.mustChangePassword) throw new PublicError('Password change required.', 403);
  if (!user.companyId || user.companyStatus !== 'active') throw new PublicError('Organisation access unavailable.', 403);
  return user;
}

export async function GET(request: Request) {
  try {
    return NextResponse.json(getUserProfile(profileUser(request)), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(request, error, 'Unable to load your profile.');
  }
}

export async function PUT(request: Request) {
  try {
    const user = profileUser(request);
    const body = await readJsonObject(request, 220000);
    if (typeof body.avatar === 'string' && body.avatar) {
      if (body.avatar.length > 200000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(body.avatar)) {
        throw new PublicError('Choose a valid profile image.');
      }
      try {
        const image = sharp(Buffer.from(body.avatar.split(',')[1], 'base64'), { limitInputPixels: 256 * 256 });
        const metadata = await image.metadata();
        if (metadata.format !== 'png' || !metadata.width || !metadata.height || metadata.width > 256 || metadata.height > 256) {
          throw new Error('Invalid image dimensions.');
        }
        const normalized = await image.png().toBuffer();
        body.avatar = `data:image/png;base64,${normalized.toString('base64')}`;
      } catch {
        throw new PublicError('Unable to read that profile image. Choose another PNG, JPEG or WebP.');
      }
    }
    return NextResponse.json(saveUserProfile(body, user, request), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(request, error, 'Unable to save your profile.');
  }
}
