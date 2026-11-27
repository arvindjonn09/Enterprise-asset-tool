'use client';

import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Camera, Save, ShieldCheck, UserRound } from 'lucide-react';
import { AppSidebarNav } from '../navigation/app-sidebar-nav';
import { AppMobileNav } from '../navigation/app-mobile-nav';
import { SidebarProfile } from './sidebar-profile';
import { ProductBrand } from '../shared/product-brand';
import { profileInitials, type UserProfile } from '@/lib/profile/profile-types';
import './profile-page.css';

export function ProfilePage({ initialProfile, isAdmin, canViewFinancials, financialOnly }: {
  initialProfile: UserProfile; isAdmin: boolean; canViewFinancials: boolean; financialOnly: boolean;
}) {
  const [profile, setProfile] = useState(initialProfile);
  const [savedProfile, setSavedProfile] = useState(initialProfile);
  const [saving, setSaving] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [message, setMessage] = useState('');
  const [sidebarVersion, setSidebarVersion] = useState(0);
  const imageInput = useRef<HTMLInputElement>(null);
  const dirty = JSON.stringify(profile) !== JSON.stringify(savedProfile);
  const role = profile.role === 'company_admin' ? 'Organisation Admin' : profile.role.replaceAll('_', ' ');

  async function chooseImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setMessage('');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setMessage('Choose a PNG, JPEG or WebP image smaller than 5 MB.');
      return;
    }
    setProcessing(true);
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 192;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Image processing unavailable.');
      const scale = Math.min(192 / image.width, 192 / image.height);
      const width = image.width * scale, height = image.height * scale;
      context.drawImage(image, (192 - width) / 2, (192 - height) / 2, width, height);
      setProfile(value => ({ ...value, avatar: canvas.toDataURL('image/png') }));
    } catch {
      setMessage('Unable to read that image. Try a different photo or logo.');
    } finally {
      URL.revokeObjectURL(url);
      setProcessing(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setMessage('');
    try {
      const response = await fetch('/api/profile', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(profile),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to save your profile.');
      setProfile(result);
      setSavedProfile(result);
      setSidebarVersion(value => value + 1);
      setMessage('Your profile has been saved.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to save your profile. Try again.');
    } finally { setSaving(false); }
  }

  return <main className="app-shell">
    <aside className="sidebar"><ProductBrand /><AppSidebarNav isAdmin={isAdmin} canViewFinancials={canViewFinancials} financialOnly={financialOnly} /><SidebarProfile key={sidebarVersion} /></aside>
    <section className="content-area profile-content">
      <header className="profile-heading"><span className="eyebrow">Your account{profile.organisation ? ` · ${profile.organisation}` : ''}</span><h1><UserRound size={28} />My profile</h1><p>Add a photo or logo and tell us a little about yourself.</p></header>
      {message && <p className="profile-message" role="status" aria-live="polite">{message}</p>}
      <form onSubmit={save} className="profile-form">
        <fieldset disabled={saving || processing}>
          <section className="profile-panel profile-identity">
            <span className="profile-avatar profile-avatar-large">{profile.avatar
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={profile.avatar} alt="Your profile photo or logo" /> : profileInitials(profile)}</span>
            <div><h2>{profile.firstName} {profile.lastName}</h2><p>{profile.email}</p><span className="profile-role"><ShieldCheck size={15} />{role}</span>
              <div className="profile-photo-actions"><button type="button" onClick={() => imageInput.current?.click()}><Camera size={16} />{processing ? 'Preparing image…' : 'Upload photo or logo'}</button>{profile.avatar && <button type="button" onClick={() => setProfile(value => ({ ...value, avatar: '' }))}>Remove image</button>}</div>
              <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp" onChange={chooseImage} hidden aria-label="Choose profile photo or logo" />
              <small>PNG, JPEG or WebP · up to 5 MB. Select Save changes to apply.</small>
            </div>
          </section>
          <section className="profile-panel"><h2>About you</h2><p>Your work details and a short introduction.</p>
            <div className="profile-fields">
              {(['jobTitle', 'department', 'location', 'phone'] as const).map(key => <label key={key}>{({ jobTitle: 'Job title', department: 'Department', location: 'Office / location', phone: 'Contact phone' })[key]}<input type={key === 'phone' ? 'tel' : 'text'} maxLength={key === 'phone' ? 40 : 100} value={profile[key]} onChange={event => setProfile(value => ({ ...value, [key]: event.target.value }))} /></label>)}
              <label className="profile-about">About me<textarea rows={5} maxLength={1000} value={profile.about} placeholder="Your responsibilities, experience, or how your team can reach you…" onChange={event => setProfile(value => ({ ...value, about: event.target.value }))} /><small>{profile.about.length}/1000 characters</small></label>
            </div>
          </section>
          <section className="profile-panel"><h2>Preferences</h2><p>Choose what you see when you sign in.</p>
            <label className="profile-preference"><input type="checkbox" aria-label="Play the welcome video after sign-in" checked={profile.welcomeVideoEnabled} onChange={event => setProfile(value => ({ ...value, welcomeVideoEnabled: event.target.checked }))} /><span><strong>Play the welcome video after sign-in</strong><small>Turn this off to go straight to your workspace after signing in.</small></span></label>
          </section>
          <section className="profile-panel"><h2>Account details</h2><div className="profile-fields"><label>Name<input value={`${profile.firstName} ${profile.lastName}`} readOnly /></label><label>Work email<input value={profile.email} readOnly /></label><label>Organisation<input value={profile.organisation || 'Unavailable'} readOnly /></label><label>Access role<input value={role} readOnly /></label></div><p>Contact your organisation administrator to change your name, email or access role.</p></section>
          <div className="profile-save"><button type="button" disabled={!dirty} onClick={() => { setProfile(savedProfile); setMessage(''); }}>Discard changes</button><button type="submit" className="primary" disabled={!dirty}><Save size={17} />{saving ? 'Saving…' : 'Save changes'}</button></div>
        </fieldset>
      </form>
    </section>
    <AppMobileNav isAdmin={isAdmin} canViewFinancials={canViewFinancials} financialOnly={financialOnly} />
  </main>;
}
