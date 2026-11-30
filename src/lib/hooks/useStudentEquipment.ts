import { saveEquipmentInventory } from '../services/studentPersistenceService';
import { getAllEquipmentInventories } from '../services/dbService';
import { useInventoryDraft } from './useInventoryDraft';

export function useStudentEquipment(props: { isVisible?: boolean }) {
  const { quantities, handleInput, loadNow, flushPendingNow } = useInventoryDraft(
    () => props.isVisible,
    getAllEquipmentInventories,
    saveEquipmentInventory,
  );

  return {
    equipmentFormData: quantities,
    handleEquipmentInput: handleInput,
    loadEquipments: loadNow,
    flushPendingEquipments: flushPendingNow,
  };
}
