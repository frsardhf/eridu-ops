import { saveItemsInventory } from '../services/studentPersistenceService';
import { getAllItemsInventories } from '../services/dbService';
import { useInventoryDraft } from './useInventoryDraft';

export function useStudentItems(props: { isVisible?: boolean }) {
  const { quantities, handleInput, loadNow, flushPendingNow } = useInventoryDraft(
    () => props.isVisible,
    getAllItemsInventories,
    saveItemsInventory,
  );

  return {
    itemFormData: quantities,
    handleItemInput: handleInput,
    loadItems: loadNow,
    flushPendingItems: flushPendingNow,
  };
}
