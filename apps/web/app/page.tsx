import Link from 'next/link';
import { loadProfile, logout, submit } from './actions';
type Profile = {email: string | null, diet: string, city: string, budget: number, address: string | null, allergens: string[]};

function Preferences({profile}: {profile: Profile | null}) {
  return <fieldset><legend>Delivery and food preferences</legend>
    <label>Address<input name="address" autoComplete="street-address" required maxLength={600} defaultValue={profile?.address ?? ''}/></label>
    <div className="pair"><label>City<input name="city" autoComplete="address-level2" required maxLength={120} defaultValue={profile?.city}/></label>
    <label>Default budget (₹)<input type="number" name="budget" min="0" step=".01" required defaultValue={profile?.budget ?? 500}/></label></div>
    <label>Diet<select name="diet" defaultValue={profile?.diet ?? 'veg'}>
      <option value="veg">Vegetarian</option><option value="jain">Jain</option>
      <option value="eggetarian">Eggetarian</option><option value="nonveg">Non-vegetarian</option>
    </select></label>
    <label>Allergens <small>Separate with commas</small><input name="allergens" defaultValue={profile?.allergens.join(', ')}/></label>
  </fieldset>;
}

export default async function Account({searchParams}: {searchParams: Promise<Record<string, string | undefined>>}) {
  const query = await searchParams;
  const profile: Profile | null = await loadProfile();
  const mode = profile ? 'profile' : query.mode === 'signup' ? 'signup' : 'login';
  return <section><h1>{profile ? 'Your profile' : mode === 'signup' ? 'Create an account' : 'Welcome back'}</h1>
    {profile && <Link href="/genie">Open Genie chat</Link>}
    {profile?.email && <p>{profile.email}</p>}
    {query.error && <p role="alert">{query.error === '401' ? 'Check your email and password or sign in again.' :
      query.error === '409' ? 'This email already has an account.' : query.error === '429' ? 'Too many attempts. Try again in a minute.' :
      'Check your entries and try again.'}</p>}
    {profile && query.saved && <p role="status">Preferences saved.</p>}
    <form action={submit.bind(null, mode)}>
      {!profile && <><label>Email<input name="email" type="email" autoComplete="email" required/></label>
        <label>Password{mode === 'signup' && <small>At least 12 characters</small>}
          <input name="password" type="password" minLength={mode === 'signup' ? 12 : 1} maxLength={256}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} required/></label></>}
      {mode !== 'login' && <Preferences profile={profile}/>}
      <button>{profile ? 'Save preferences' : mode === 'signup' ? 'Create account' : 'Log in'}</button>
    </form>
    {profile ? <form action={logout}><button className="link">Sign out</button></form> :
      <Link href={mode === 'signup' ? '/' : '/?mode=signup'}>{mode === 'signup' ? 'Log in to an existing account' : 'Create an account'}</Link>}
  </section>;
}

