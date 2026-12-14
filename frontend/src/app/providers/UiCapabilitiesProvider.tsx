import { useAuthContext } from "@/app/providers/AuthProvider.tsx";
import {
  computeUiCapabilities,
  type RoleBadgeLabel,
  type UiCapabilities,
} from "@/app/providers/uiCapabilities.ts";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from "react";

export { computeUiCapabilities, type RoleBadgeLabel, type UiCapabilities };

export interface UiCapabilitiesContextValue extends UiCapabilities {
  setSimulatingUserView: (active: boolean) => void;
  toggleSimulatingUserView: () => void;
  exitUserViewSimulation: () => void;
}

const UiCapabilitiesContext = createContext<UiCapabilitiesContextValue | null>(
  null,
);

export function UiCapabilitiesProvider({ children }: PropsWithChildren) {
  const { currentUser, profile, isAuthenticated, storageScope } =
    useAuthContext();
  const [simulating, setSimulating] = useState(false);

  useEffect(() => {
    setSimulating(false);
  }, [isAuthenticated, storageScope]);

  const capabilities = useMemo(
    () => computeUiCapabilities(currentUser, profile, simulating),
    [currentUser, profile, simulating],
  );

  const setSimulatingUserView = useCallback(
    (active: boolean) => {
      if (!capabilities.canSimulateUserView) {
        setSimulating(false);
        return;
      }
      setSimulating(Boolean(active));
    },
    [capabilities.canSimulateUserView],
  );

  const toggleSimulatingUserView = useCallback(() => {
    if (!capabilities.canSimulateUserView) return;
    setSimulating((prev) => !prev);
  }, [capabilities.canSimulateUserView]);

  const exitUserViewSimulation = useCallback(() => {
    setSimulating(false);
  }, []);

  const value = useMemo<UiCapabilitiesContextValue>(
    () => ({
      ...capabilities,
      setSimulatingUserView,
      toggleSimulatingUserView,
      exitUserViewSimulation,
    }),
    [
      capabilities,
      setSimulatingUserView,
      toggleSimulatingUserView,
      exitUserViewSimulation,
    ],
  );

  return (
    <UiCapabilitiesContext.Provider value={value}>
      {children}
    </UiCapabilitiesContext.Provider>
  );
}

export function useUiCapabilities(): UiCapabilitiesContextValue {
  const context = useContext(UiCapabilitiesContext);
  if (context) return context;
  const fallback = computeUiCapabilities(null, null, false);
  return {
    ...fallback,
    setSimulatingUserView: () => {},
    toggleSimulatingUserView: () => {},
    exitUserViewSimulation: () => {},
  };
}
