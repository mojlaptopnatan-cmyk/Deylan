import { createContext, useContext } from 'react';

/**
 * Shared application context: workspace state from the main process, the
 * `action` helper for RPC calls, navigation, and overlay controls.
 */
export const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);
