const SHOW_BELL_KEY = 'planner_show_bell';
const PUSH_USER_KEY = 'planner_push_user';

export const loadShowBell = () => localStorage.getItem(SHOW_BELL_KEY) !== 'false';
export const saveShowBell = (show) => localStorage.setItem(SHOW_BELL_KEY, String(show));

// The user who switched push on for this device
export const loadPushUserId = () => localStorage.getItem(PUSH_USER_KEY);
export const savePushUserId = (userId) => localStorage.setItem(PUSH_USER_KEY, userId);
export const forgetPushUserId = () => localStorage.removeItem(PUSH_USER_KEY);
