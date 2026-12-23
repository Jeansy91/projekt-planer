import { useEffect, useRef } from 'react';

const LS_KEY = 'user_density';
const DEBOUNCE_MS = 500;

export const useUserDensity = (density, setDensity, user, sbProject) => {
  const loadedRef = useRef(false);
  const cloudUserRef = useRef(null);
  const debounceRef = useRef(null);
  const pendingSaveRef = useRef(null);
  const prevDensityRef = useRef(null);

  // Load density on mount / user change
  useEffect(() => {
    if (user && sbProject) {
      // The user may arrive after the first run, then the cloud value still has to be loaded
      if (cloudUserRef.current === user.id) return;
      cloudUserRef.current = user.id;
      sbProject.loadUserSettings().then(settings => {
        if (settings && settings.density != null) {
          setDensity(settings.density);
        } else {
          // Fallback to localStorage value for first-time authenticated user
          const stored = localStorage.getItem(LS_KEY);
          if (stored != null) setDensity(Number(stored));
        }
        loadedRef.current = true;
        prevDensityRef.current = settings?.density ?? density;
      });
    } else {
      if (loadedRef.current) return;
      const stored = localStorage.getItem(LS_KEY);
      if (stored != null) setDensity(Number(stored));
      loadedRef.current = true;
      prevDensityRef.current = stored != null ? Number(stored) : density;
    }
  }, [user, sbProject]);

  // Save density on change (debounced)
  useEffect(() => {
    if (!loadedRef.current) return;
    if (prevDensityRef.current === density) return;
    prevDensityRef.current = density;

    // Always save to localStorage (works for all users)
    localStorage.setItem(LS_KEY, String(density));

    // Save to Supabase for authenticated users
    if (user && sbProject) {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      pendingSaveRef.current = () => {
        debounceRef.current = null;
        sbProject.saveUserSettings({ density });
      };
      debounceRef.current = setTimeout(pendingSaveRef.current, DEBOUNCE_MS);
    }
  }, [density, user, sbProject]);

  // A pending save is written when the project is left
  useEffect(() => {
    return () => {
      if (!debounceRef.current) return;
      clearTimeout(debounceRef.current);
      pendingSaveRef.current();
    };
  }, []);
};
