# A start date means a calendar Monday, not an instant

`startDate` of a Task, `viewStartDate` of the View and the start dates in the history are stored as ISO timestamps of "Monday 00:00 in the writer's time zone". Read as an instant, a Monday written in Berlin is a Sunday in London or New York, with the date and calendar week of the week before.

What is meant is the calendar day. Every read boundary passes these values through `toLocalMonday` (`utils/dateUtils.js`): a timestamp at most 14 hours from a Monday 00:00 UTC, the range of all real time zones (UTC-12 to UTC+14), becomes that Monday at local midnight. Other values (mid-week dates from old or imported data) stay as they are. In the app, a start date is always local midnight.

Read boundaries are the Supabase mappers (load, Resync, Realtime, My tasks), the View settings, the history (cloud, IndexedDB, file) and the Project intake validator (localStorage, JSON files). A new way of reading stored data has to normalize too.

The stored format does not change, so existing data and older clients keep working. Loading alone writes nothing: the baselines of Cloud sync hold the normalized values. A value is rewritten in the writer's time zone only together with a change.

**Alternatives considered:**

- *Store `YYYY-MM-DD`*: says what is meant, but needs a database migration and a new file format, and older clients would read it as midnight UTC.
- *Store Monday 00:00 UTC*: older clients west of UTC would show the Sunday before.

**Trade-off accepted:** an older client west of the writer still shows the week before.

**Trigger to revisit:** a migration of the start date columns for another reason, or start dates finer than whole weeks.
