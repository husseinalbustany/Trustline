import type { AuthContext } from '../identity/auth.service.js';
import { covers } from '../identity/scope.js';

/**
 * Who reads the register of providers: `providers.view` or `.manage` for the
 * whole organization. Anyone else reads only the providers they own
 * (ProvidersService.get). Also the calendar's rule for providers.
 */
export const readsRegister = (auth: AuthContext) => covers(auth, 'providers.view', null) || covers(auth, 'providers.manage', null);
