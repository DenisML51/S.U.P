import { CONDITIONS } from '@itd/game-logic';
import type { MapTokenDto, PartyDto, PartyMapDto } from '@itd/schema';
import { assetUrl } from '../../data/api/client';
import { CONDITION_ICONS, type GameIconId } from '../../ui/GameIcon';
import type { BoardToken } from './MapBoard';
import type { TokenViewer } from './MapToken';
import type { ShelfMap } from './MapShelf';

const CONDITION_BY_ID = new Map(CONDITIONS.map((c) => [c.id, c]));

function conditionBadges(ids: readonly string[], concentration?: string) {
  const badges: { id: string; name: string; icon: GameIconId }[] = [];
  if (concentration) {
    badges.push({ id: 'concentration', name: `Концентрация: ${concentration}`, icon: 'sparkles' });
  }
  for (const id of ids) {
    const def = CONDITION_BY_ID.get(id);
    const icon = CONDITION_ICONS[id] ?? 'warning';
    badges.push({ id, name: def?.name ?? id, icon });
  }
  return badges;
}

/**
 * Turns a server `MapTokenDto` into a `BoardToken` using the party's heroes, NPCs and active fight.
 * Hit points are attached only for the master; movability follows the role and active turn rules.
 */
export function toBoardToken(
  token: MapTokenDto,
  party: PartyDto,
  viewer: TokenViewer,
  userId: string | undefined,
  copy?: number,
): BoardToken | null {
  const combat = party.combat;
  const activeCombatant =
    combat && combat.phase === 'active' && combat.currentCombatantId
      ? combat.combatants.find((c) => c.id === combat.currentCombatantId)
      : undefined;

  if (token.kind === 'hero') {
    const hero = party.heroes.find((h) => h.id === token.heroId);
    if (!hero) return null;
    const vitals = hero.vitals;
    const isCurrent = activeCombatant?.kind === 'hero' && activeCombatant.refId === hero.id;
    const isMine = hero.ownerId === userId;
    const inThisCombat =
      Boolean(combat) &&
      (!combat!.mapId || combat!.mapId === token.mapId) &&
      combat!.combatants.some((c) => c.kind === 'hero' && c.refId === hero.id);
    const playerCanMove = isMine && (!inThisCombat || isCurrent);
    const image = token.imageAssetId
      ? assetUrl(token.imageAssetId)
      : hero.portrait
        ? assetUrl(hero.portrait)
        : undefined;
    return {
      id: token.id,
      x: token.x,
      y: token.y,
      size: token.size,
      side: 'hero',
      name: hero.name,
      image,
      crop: token.crop ?? undefined,
      hp: viewer === 'master' && vitals ? { current: vitals.currentHP, max: vitals.maxHP } : undefined,
      down: vitals ? vitals.currentHP <= 0 : false,
      conditions: vitals ? conditionBadges(vitals.conditions, vitals.concentration) : [],
      current: isCurrent,
      hidden: token.hidden || hero.hidden,
      movable: viewer === 'master' || playerCanMove,
    };
  }

  if (token.kind === 'npc') {
    const fullNpc = (party.npcs ?? []).find((n) => n.id === token.npcId);
    const face = fullNpc
      ? {
          name: fullNpc.name,
          disposition: fullNpc.disposition,
          portraitAssetId: fullNpc.portraitAssetId,
          down: fullNpc.currentHP <= 0,
          conditions: fullNpc.conditions,
        }
      : token.npc;
    if (!face) return null;
    const isCurrent = activeCombatant?.kind === 'npc' && activeCombatant.refId === token.npcId;
    const image = token.imageAssetId
      ? assetUrl(token.imageAssetId)
      : face.portraitAssetId
        ? assetUrl(face.portraitAssetId)
        : undefined;
    return {
      id: token.id,
      x: token.x,
      y: token.y,
      size: token.size,
      side: face.disposition === 'friendly' ? 'ally' : 'enemy',
      name: face.name,
      image,
      crop: token.crop ?? undefined,
      hp: viewer === 'master' && fullNpc ? { current: fullNpc.currentHP, max: fullNpc.maxHP } : undefined,
      down: face.down,
      conditions: conditionBadges(face.conditions),
      current: isCurrent,
      hidden: token.hidden,
      copy,
      movable: viewer === 'master',
    };
  }

  // Prop token without a creature profile.
  return {
    id: token.id,
    x: token.x,
    y: token.y,
    size: token.size,
    side: 'prop',
    name: token.label || 'Предмет',
    image: token.imageAssetId ? assetUrl(token.imageAssetId) : undefined,
    icon: (token.icon as GameIconId | null) ?? 'open-treasure-chest',
    crop: token.crop ?? undefined,
    hidden: token.hidden,
    movable: viewer === 'master',
  };
}

const stripTrailingNumber = (name: string) => name.replace(/\s+\d+$/, '').trim().toLowerCase();

/** Converts all tokens on a map and numbers identical NPC copies so players can tell enemies apart even with hidden names. */
export function toBoardTokens(
  tokens: readonly MapTokenDto[],
  party: PartyDto,
  viewer: TokenViewer,
  userId: string | undefined,
): BoardToken[] {
  const npcBaseName = (t: MapTokenDto): string | null => {
    if (t.kind !== 'npc') return null;
    const full = (party.npcs ?? []).find((n) => n.id === t.npcId);
    const name = full?.name ?? t.npc?.name;
    return name ? stripTrailingNumber(name) : null;
  };
  const counts = new Map<string, number>();
  for (const t of tokens) {
    if (viewer === 'player' && t.hidden) continue;
    const base = npcBaseName(t);
    if (base) counts.set(base, (counts.get(base) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  return tokens.flatMap((t) => {
    let copy: number | undefined;
    const base = npcBaseName(t);
    if (base && (counts.get(base) ?? 0) > 1) {
      const idx = (seen.get(base) ?? 0) + 1;
      seen.set(base, idx);
      copy = idx;
    }
    const view = toBoardToken(t, party, viewer, userId, copy);
    return view ? [view] : [];
  });
}

/** Builds the `MapShelf` summary (heroes standing on a map + count of NPCs/props). */
export function shelfSummary(map: PartyMapDto, party: PartyDto): Pick<ShelfMap, 'heroes' | 'others'> {
  const heroes: ShelfMap['heroes'] = [];
  let others = 0;
  for (const token of map.tokens) {
    if (token.kind === 'hero' && token.heroId) {
      const hero = party.heroes.find((h) => h.id === token.heroId);
      if (hero) {
        const img = token.imageAssetId ?? hero.portrait;
        heroes.push({ id: hero.id, name: hero.name, image: img ? assetUrl(img) : undefined });
      }
    } else {
      others += 1;
    }
  }
  return { heroes, others };
}

/** Drag payload serialized into `dataTransfer` when dragging from the master's roster panel onto the board or shelf. */
export type RosterDragPayload =
  | { kind: 'hero'; heroId: string }
  | { kind: 'heroes'; heroIds: string[] }
  | { kind: 'npc'; npcId: string }
  | { kind: 'prop'; label: string; icon: GameIconId; size?: number };

export const ROSTER_DRAG_MIME = 'application/x-itd-token';
