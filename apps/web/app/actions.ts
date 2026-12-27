'use server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import {apiOrigin} from '../genie/origins';
const cookie = 'twiggy_session';

export async function loadProfile() {
  const token = (await cookies()).get(cookie)?.value;
  if (!token) return null;
  const result = await fetch(apiOrigin() + '/api/profile', {
    headers: {Authorization: 'Bearer ' + token}, cache: 'no-store'
  });
  if (result.status === 401) return null;
  if (!result.ok) throw new Error('Unable to load profile');
  return result.json();
}

export async function submit(mode: 'login' | 'signup' | 'profile', data: FormData) {
  const value = (key: string) => String(data.get(key) ?? '');
  const profile = {diet: value('diet'), address: value('address'), city: value('city'),
    budget: Number(value('budget')), allergens: value('allergens').split(',').map(s => s.trim()).filter(Boolean)};
  const account = {email: value('email'), password: value('password')};
  const jar = await cookies();
  const editing = mode === 'profile';
  const result = await fetch(apiOrigin() + (editing ? '/api/profile' : '/api/auth/' + mode), {
    method: editing ? 'PATCH' : 'POST', cache: 'no-store',
    headers: {'Content-Type': 'application/json', ...(editing ?
      {Authorization: 'Bearer ' + (jar.get(cookie)?.value ?? '')} : {})},
    body: JSON.stringify(editing ? profile : mode === 'signup' ? {...account, profile} : account)
  });
  if (!result.ok) redirect('/?mode=' + mode + '&error=' + result.status);
  if (!editing) {
    const {token} = await result.json();
    jar.set(cookie, token, {httpOnly: true, secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax', path: '/', maxAge: 86400});
  }
  redirect(editing ? '/?saved=1' : '/genie');
}

export async function logout() {
  const jar = await cookies();
  const result = await fetch(apiOrigin() + '/api/auth/logout', {method: 'POST',
    headers: {Authorization: 'Bearer ' + (jar.get(cookie)?.value ?? '')}});
  if (!result.ok && result.status !== 401) throw new Error('Unable to sign out');
  jar.delete(cookie);
  redirect('/');
}


