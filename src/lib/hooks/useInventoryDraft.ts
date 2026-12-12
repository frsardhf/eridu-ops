import { ref } from 'vue';
import { useDebouncedFormPersistence } from './useDebouncedFormPersistence';

type Quantities = Record<string, number>;

export function useInventoryDraft(
  isVisible: () => boolean | undefined,
  loadQuantities: () => Promise<Quantities>,
  saveQuantities: (patch: Quantities) => Promise<boolean>,
) {
  const quantities = ref<Quantities>({});
  let savedQuantities: Quantities = {};

  function handleInput(id: string, event: Event) {
    const input = event.target as HTMLInputElement;
    const quantity = Number(input.value);
    if (!input.validity.badInput && Number.isSafeInteger(quantity) && quantity >= 0)
      quantities.value[id] = quantity;
    else input.value = String(quantities.value[id] ?? 0);
  }

  const { loadNow, flushPendingNow } = useDebouncedFormPersistence({
    isVisible,
    refs: { quantities },
    defaults: { quantities: {} as Quantities },
    loadFn: async (staged) => {
      staged.quantities.value = { ...(await loadQuantities()) };
    },
    afterLoad: () => {
      savedQuantities = { ...quantities.value };
    },
    saveFn: async () => {
      const baseline = savedQuantities;
      const changes = Object.entries(quantities.value).filter(
        ([id, quantity]) => quantity !== (baseline[id] ?? 0),
      );
      if (changes.length === 0) return null;

      const patch = Object.fromEntries(changes);
      if (!(await saveQuantities(patch))) throw new Error('Failed to save inventory.');
      // Advance only this draft's baseline, using the values that were written.
      Object.assign(baseline, patch);
      return null;
    },
    watchSources: [quantities],
  });

  return { quantities, handleInput, loadNow, flushPendingNow };
}
