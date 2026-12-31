# Import / Export

Export a project as PDF, CSV or JSON, or import a JSON file on another device. The JSON format is open and documented.

![Import and export](../../public/screenshots/import-export.png)

## Exporting a project

Click the **Export** button in the project header and choose a format. Viewers of a cloud project can export too. PDF and CSV need at least one task.

| Format | Content | Can be imported again |
|---|---|---|
| **PDF** | Timeline of the whole project | No |
| **CSV** | Task list for spreadsheet programs | No |
| **JSON** | Full backup of the project | Yes |

### PDF

The print dialog of your browser opens. Choose **Save as PDF** as the printer, or print on paper. The plan covers all tasks from the first to the last week, not only the weeks on screen, including collapsed teams. It is laid out on A4 landscape in light colors, with months and calendar weeks on every page and a mark for today. Milestones are diamonds; dependency arrows are not printed.

### CSV

One row per task, in the order of the plan: team, lane, title, start, end, duration in weeks, due date, status, todos done, todos total, milestone (yes or no), predecessors (their titles) and notes (as plain text). The column titles follow the app language. The separator is `;` in German and `,` in English, and the file is UTF-8, so Excel can open it directly. Text that a spreadsheet would run as a formula gets a leading apostrophe.

### JSON

1.  Choose **JSON**.
2.  If the project has an **activity log**, a dialog asks whether to include it:  
    – **Include Log:** Contains the full undo history.  
    – **Without Log:** Smaller file, history is lost.
3.  The browser saves the file as `.json` in the default downloads folder.

**Note:** The file name of a CSV or JSON export is the project title in lower case with `-export` appended.

## Importing a project

There are two ways to import a JSON file:

### Via "Open Project"

1.  Click **Open Project** in the header.
2.  In the dialog under **External Sources**, choose **Open File** or **JSON Import**.
3.  Select the `.json` file from your hard drive.
4.  The project is loaded and saved to LocalStorage.

### From the start page

1.  Click **Open File** on the start page.
2.  Select a `.json` project file.

## File System mode

Projects can also be linked directly to the file system (File System Access API). In this mode, the file is automatically updated on every change – no manual export needed.

- Create a file system project via **New Project → File System**.
- Choose a location on your hard drive.
- Changes are written to the file immediately.

**Browser compatibility:** The File System Access API is fully supported by Chrome and Edge. Firefox and Safari have limited or no support. For maximum compatibility, use JSON export/import.

## JSON format

The exported file is a structured JSON file with the following main fields:

- `title` – Project title
- `teams` – Array of all teams with view mode, color and lanes
- `tasks` – Array of all tasks with start, duration, color, notes, team assignment, milestone flag and predecessors
- `zoom` – Current zoom level
- `density` – Current row height
- `history` – (Optional) Activity log
