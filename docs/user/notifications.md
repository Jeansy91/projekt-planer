# Notifications

Projekt-Planer reminds you of upcoming dates in two ways: the bell inside the app and, for signed-in users, push notifications on your devices.

## The bell

The bell is on the start page, in the header of a project, on **My tasks** and in the settings. Its number counts the open tasks and todos that are overdue, due today or due tomorrow.

- A task is listed while it is not done. Its date is the one you set, else the last day (Sunday) of its bar.
- A todo with its own date is listed separately under its own title, with its task and project below. Push messages name it **Task › Todo**.
- Entries of today and tomorrow come first, then the overdue ones, the most recent first.

A click on an entry opens its project, or **My tasks** for a personal task. The panel shows up to 20 entries; **Show all** leads to **My tasks**. The list is updated when you open the bell, switch pages or return to the window, and every 10 minutes.

The bell works without an account. It covers projects stored in this browser, your cloud projects if you are signed in, and personal tasks. If the cloud cannot be reached, it says that not all dates could be loaded.

You can hide it under [Settings](settings.md) with **Show the bell**. This is stored per browser.

## Push notifications

Sign in, open **Settings** and switch on **Push on this device**. Your browser asks for permission. You then get a notification once a day in the morning, from 8:00 in the time zone of the device, even while the app is closed. A click on it opens the app.

- Each device and browser is switched on separately.
- When you sign out, or someone else signs in on the device, push stops there. It comes back when you sign in again.
- **iPhone and iPad:** push only works for an app on the home screen. In Safari choose **Share → Add to Home Screen**, open Projekt-Planer from there, sign in and switch push on.
- **Blocked:** if you once declined the permission, allow notifications for the site in your browser settings.

## Limits

- Push only covers cloud projects and the personal tasks of your account. Tasks of projects stored in the browser appear in the bell but cannot be pushed.
- Projects saved as a file (File System mode) appear in neither.
- Tasks have no assignee, so every member of a cloud project is reminded of its tasks.

Self-hosted installations need the server side of push to be set up, see the [documentation](../README.md).
