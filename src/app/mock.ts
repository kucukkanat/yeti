import { client } from '../nostr/instance.ts';

/** Mock mode only: /?as=mara signs in as a sample person. Never part of a production build. */
export async function signInAs() {
  const url = new URL(location.href);
  const id = url.searchParams.get('as');
  if (!id) return;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`sample person: ${id}`)));
  await client.session.importSecret([...digest].map((b) => b.toString(16).padStart(2, '0')).join(''));
  url.searchParams.delete('as');
  history.replaceState(null, '', url);
}
