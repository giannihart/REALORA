export const PROFILE_PHOTO_CHANGED = "realora:profile-photo";

export function profilePhotoStorageKey(userId?: string, email?: string) {
  return `realora.profile-photo.${userId || email || "anon"}`;
}

function notifyProfilePhotoChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(PROFILE_PHOTO_CHANGED));
}

export function readProfilePhoto(userId?: string, email?: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(profilePhotoStorageKey(userId, email));
  } catch {
    return null;
  }
}

export function writeProfilePhoto(
  dataUrl: string,
  userId?: string,
  email?: string,
): void {
  try {
    window.localStorage.setItem(
      profilePhotoStorageKey(userId, email),
      dataUrl,
    );
  } catch {
    // Quota or private mode — caller may still keep in-session preview.
  }
  notifyProfilePhotoChanged();
}

export function clearProfilePhoto(userId?: string, email?: string): void {
  try {
    window.localStorage.removeItem(profilePhotoStorageKey(userId, email));
  } catch {
    // ignore
  }
  notifyProfilePhotoChanged();
}
