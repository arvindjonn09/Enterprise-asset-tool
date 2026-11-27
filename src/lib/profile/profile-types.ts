export type UserProfile = {
  firstName: string;
  lastName: string;
  email: string;
  role: string;
  avatar: string;
  about: string;
  jobTitle: string;
  department: string;
  location: string;
  phone: string;
  organisation: string;
  welcomeVideoEnabled: boolean;
};

export function profileInitials(profile: Pick<UserProfile, 'firstName' | 'lastName'>) {
  return `${profile.firstName.charAt(0)}${profile.lastName.charAt(0)}`.toUpperCase() || 'U';
}
