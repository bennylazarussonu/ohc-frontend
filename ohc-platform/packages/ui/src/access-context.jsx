import { createContext, useContext } from 'react';
import { canAccess } from './access.js';

const AccessSession = createContext(null);
const OrganisationApi = createContext(null);
export function AccessProvider({ session, api, children }) {
  return <AccessSession.Provider value={session}><OrganisationApi.Provider value={api || null}>{children}</OrganisationApi.Provider></AccessSession.Provider>;
}
export function useOrganisationContext() {
  return { session: useContext(AccessSession), api: useContext(OrganisationApi) };
}
export function usePermission(permission) {
  const session = useContext(AccessSession);
  return !permission || canAccess(session, permission);
}
