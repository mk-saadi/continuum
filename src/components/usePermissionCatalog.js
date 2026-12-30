import { useSyncExternalStore } from 'react';
import { subscribeModes, modeSnapshot } from '../lib/permissionModes.mjs';

export function usePermissionCatalog() {
  return useSyncExternalStore(subscribeModes, modeSnapshot);
}
