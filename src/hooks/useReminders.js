import { createContext, useContext } from 'react';

export const RemindersContext = createContext(null);

/** Null outside of RemindersProvider. */
export const useReminders = () => useContext(RemindersContext);
