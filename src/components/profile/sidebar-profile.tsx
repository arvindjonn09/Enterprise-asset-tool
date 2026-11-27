'use client';

import Link from 'next/link';
import { ChevronRight, UserRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { profileInitials, type UserProfile } from '@/lib/profile/profile-types';

export function SidebarProfile() {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/profile', { cache: 'no-store', signal: controller.signal })
      .then(async response => { if (response.ok) setProfile(await response.json()); })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  return <Link href="/profile" className="workspace-card sidebar-profile" aria-label="Open your profile">
    <span className="workspace-label">My profile</span>
    <span className="sidebar-profile-user">
      <span className="profile-avatar">{profile?.avatar
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={profile.avatar} alt="" />
        : profile ? profileInitials(profile) : <UserRound size={22} />}</span>
      <span className="sidebar-profile-details"><strong>{profile ? `${profile.firstName} ${profile.lastName}`.trim() : 'Your profile'}</strong><small>View and edit profile</small></span>
      <ChevronRight size={16} />
    </span>
    {profile?.organisation && <span className="online-row"><span className="online-dot" />Organisation · {profile.organisation}</span>}
  </Link>;
}
