import { auth } from '../firebase';

export async function authedFetch<T = unknown>(url: string, options: RequestInit = {}): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in to perform this action.');
  }
  const token = await user.getIdToken();
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'HackifyPro-Client',
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error((data as { error?: string }).error || `Request failed with status ${res.status}`) as Error & {
      status?: number;
      missingCredential?: string;
    };
    err.status = res.status;
    err.missingCredential = (data as { missingCredential?: string }).missingCredential;
    throw err;
  }
  return data as T;
}
