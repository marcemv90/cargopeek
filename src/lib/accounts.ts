// User and group names, read from /etc/passwd and /etc/group of the image, to
// show "www-data" instead of 33. Layers store numeric ids; the names are a
// convenience and may be unknown (distroless and scratch images have few).
import type { Owner } from './tar';

export interface Accounts {
  users: ReadonlyMap<number, string>;
  groups: ReadonlyMap<number, string>;
}

export const NO_ACCOUNTS: Accounts = { users: new Map(), groups: new Map() };

// Both files are "name:x:id:..." with the id in the third field.
function names(file: string | null): Map<number, string> {
  const out = new Map<number, string>();
  for (const line of (file ?? '').split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const [name, , id] = line.split(':');
    const number = Number(id);
    // The first entry for an id wins, like in the C library.
    if (name && id !== undefined && id !== '' && Number.isInteger(number) && !out.has(number)) out.set(number, name);
  }
  return out;
}

export const parseAccounts = (passwd: string | null, group: string | null): Accounts => ({ users: names(passwd), groups: names(group) });

// "root:root", "nginx:nginx" or "1000:1000". A name written in the tar wins
// over the lookup, and a missing name falls back to the number.
export function ownerLabel(owner: Owner, accounts: Accounts): string {
  const user = owner.uname || accounts.users.get(owner.uid) || String(owner.uid);
  const group = owner.gname || accounts.groups.get(owner.gid) || String(owner.gid);
  return `${user}:${group}`;
}

// Always the numbers, for tooltips.
export const ownerIds = (owner: Owner): string => `uid ${owner.uid}, gid ${owner.gid}`;
