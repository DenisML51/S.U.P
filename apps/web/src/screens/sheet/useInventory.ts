import {
  changeItemCharges,
  changeItemQuantity,
  equipItem,
  itemQuantity,
  rulesOf,
  toggleAttuneItem,
  unequipItem,
} from '@itd/game-logic';
import type { Character, InventoryItem } from '@itd/schema';
import { toast } from 'react-hot-toast';
import { useCharacterStore } from '../../store/useCharacterStore';

/** A preset hero's weapon attacks take their bonuses from the build (proficiency, ability, styles). */
export const withBuild = (doc: Character): Character => (doc.build ? rulesOf(doc.build).rebuild(doc, doc.build) : doc);

/** Putting on, taking off, attuning and counting items; the same from the list and from an item's card. */
export function useInventory() {
  const updateCharacter = useCharacterStore((s) => s.updateCharacter);

  const toggleEquip = (item: InventoryItem) =>
    updateCharacter((doc) => withBuild(item.equipped ? unequipItem(doc, item.id) : equipItem(doc, item.id)), {
      log: { message: `${item.equipped ? 'Снято' : 'Экипировано'}: ${item.name}`, type: 'inventory' },
    });

  const toggleAttune = (item: InventoryItem) => {
    let blocked: string | undefined;
    updateCharacter(
      (doc) => {
        const res = toggleAttuneItem(doc, item.id);
        if (res.error) {
          blocked = res.error;
          return doc;
        }
        return withBuild(res.character);
      },
      {
        log: {
          message: item.attuned ? `Снята настройка: ${item.name}` : `Настройка: ${item.name}`,
          type: 'inventory',
        },
      },
    );
    if (blocked) toast.error(blocked);
  };

  const changeQuantity = (item: InventoryItem, delta: number) => {
    if (delta < 0 && itemQuantity(item) <= 0) return;
    updateCharacter((doc) => changeItemQuantity(doc, item.id, delta), {
      log: { message: delta > 0 ? `Получено: ${item.name} (+${delta})` : `Потрачено: ${item.name} (${delta})`, type: 'inventory' },
    });
  };

  const changeCharges = (item: InventoryItem, delta: number) => {
    if (!item.charges) return;
    if (delta < 0 && item.charges.current <= 0) return;
    if (delta > 0 && item.charges.current >= item.charges.max) return;
    updateCharacter((doc) => changeItemCharges(doc, item.id, delta), {
      log: {
        message:
          delta > 0
            ? `Заряды «${item.name}»: +${delta}`
            : `Потрачен заряд «${item.name}» (${delta})`,
        type: 'inventory',
      },
    });
  };

  return { toggleEquip, toggleAttune, changeQuantity, changeCharges };
}
