export type ReminderItem = { title: string; parent_title: string | null; project_title: string | null; due_date: string };

/** Result of the RPC `reminder_summary`; `items` holds the first ones in display order. */
export type ReminderSummary = { items: ReminderItem[]; upcoming_count: number; overdue_count: number; newly_overdue: boolean };

const TEXTS = {
  de: {
    title: (upcoming: number, overdue: number) => {
      if (!upcoming) return overdue === 1 ? '1 Termin überfällig' : `${overdue} Termine überfällig`;
      const text = upcoming === 1 ? '1 Termin steht an' : `${upcoming} Termine stehen an`;
      return overdue ? `${text}, ${overdue} überfällig` : text;
    },
    today: 'Heute', tomorrow: 'Morgen', overdue: 'Überfällig',
    more: (n: number) => (n === 1 ? 'und 1 weiterer' : `und ${n} weitere`),
  },
  en: {
    title: (upcoming: number, overdue: number) => {
      if (!upcoming) return overdue === 1 ? '1 overdue deadline' : `${overdue} overdue deadlines`;
      const text = upcoming === 1 ? '1 upcoming deadline' : `${upcoming} upcoming deadlines`;
      return overdue ? `${text}, ${overdue} overdue` : text;
    },
    today: 'Today', tomorrow: 'Tomorrow', overdue: 'Overdue',
    more: (n: number) => `and ${n} more`,
  },
};

const encoder = new TextEncoder();

// The limit is in bytes because the push payload is limited in bytes
const shorten = (text: string, maxBytes: number) => {
  // Control characters would grow to six bytes each in JSON
  const clean = text.replace(/[\s\p{Cc}]+/gu, ' ').trim();
  if (encoder.encode(clean).length <= maxBytes) return clean;
  let result = '';
  let bytes = encoder.encode('…').length;
  for (const char of clean) {
    bytes += encoder.encode(char).length;
    if (bytes > maxBytes) break;
    result += char;
  }
  return `${result}…`;
};

const shiftDate = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

/**
 * The notification payload for one device, or null if there is nothing worth a
 * message: old overdue items alone would otherwise nag every day.
 */
export function reminderMessage(
  { items, upcoming_count, overdue_count, newly_overdue }: ReminderSummary,
  today: string,
  language: 'de' | 'en',
) {
  if (!upcoming_count && !newly_overdue) return null;

  const texts = TEXTS[language];
  const tomorrow = shiftDate(today, 1);
  const lines = items.map((item) => {
    const label = item.due_date === today ? texts.today : item.due_date === tomorrow ? texts.tomorrow : texts.overdue;
    const name = item.parent_title === null
      ? shorten(item.title, 120)
      : `${shorten(item.parent_title, 60)} › ${shorten(item.title, 90)}`;
    const project = item.project_title === null ? '' : ` (${shorten(item.project_title, 60)})`;
    return `${label}: ${name}${project}`;
  });
  const unlisted = upcoming_count + overdue_count - items.length;
  if (unlisted > 0) lines.push(texts.more(unlisted));

  return JSON.stringify({ title: texts.title(upcoming_count, overdue_count), body: lines.join('\n'), url: '/tasks' });
}
