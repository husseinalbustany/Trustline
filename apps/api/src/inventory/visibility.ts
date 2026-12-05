import type { AuthContext } from '../identity/auth.service.js';
import { covers } from '../identity/scope.js';

/**
 * Who reads the inventory: `inventory.view` or `.manage` for the whole
 * organization; nobody else, an item's owner included. Also the calendar's
 * rule for key and certificate expiry.
 */
export const readsInventory = (auth: AuthContext) => covers(auth, 'inventory.view', null) || covers(auth, 'inventory.manage', null);
