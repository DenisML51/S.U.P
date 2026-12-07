import type { PartyListItemDto } from '@itd/schema';

const LAST_PARTY_KEY = 'itd.lastPartyId';

/** The party last opened or focused, so home and party select open on it. */
export const rememberLastParty = (id: string) => {
  try {
    localStorage.setItem(LAST_PARTY_KEY, id);
  } catch {
    // Not remembered; home picks an active or most recently updated party.
  }
};

export const readLastParty = (): string | null => {
  try {
    return localStorage.getItem(LAST_PARTY_KEY);
  } catch {
    return null;
  }
};

/**
 * The party featured on the home hub: the one last opened, otherwise an active session or fight,
 * otherwise the most recently updated party.
 */
export const pickFeaturedParty = (parties: PartyListItemDto[] | null): PartyListItemDto | undefined => {
  if (!parties?.length) return undefined;
  const last = readLastParty();
  if (last) {
    const found = parties.find((party) => party.id === last);
    if (found) return found;
  }
  return parties.find((party) => party.inCombat) ?? parties.find((party) => party.inSession) ?? parties[0];
};
