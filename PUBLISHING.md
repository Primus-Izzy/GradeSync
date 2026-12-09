# Publishing GradeSync on the Google Workspace Marketplace

This guide takes GradeSync from this repository to a public listing on the
[Google Workspace Marketplace](https://workspace.google.com/marketplace). Steps 1 to 3 are done once
per Google account; the rest once per add-on. Google's reference:
[Publish an add-on](https://developers.google.com/workspace/add-ons/how-tos/publish-add-on-overview),
[Configure the Marketplace SDK](https://developers.google.com/workspace/marketplace/enable-configure-sdk),
[Create a store listing](https://developers.google.com/workspace/marketplace/create-listing).

**OAuth verification needed:** yes, sensitive-scope verification (free; Google asks for a demo video and it typically takes up to about 10 days).
Check the classification Google shows for each scope on the consent screen's Data Access page; it is authoritative.

## 1. Prepare your computer (once)

1. Install [Node.js](https://nodejs.org) 22 or later and [Git](https://git-scm.com).
2. Turn on the Apps Script API for your Google account: <https://script.google.com/home/usersettings>.
3. In this folder: `npm install`, then `npm run deploy -- login` (opens a browser to sign in).

## 2. Website and domain (once for all add-ons)

The listing needs a homepage, privacy policy, terms of service and support URL. They are already
written for GradeSync and served by GitHub Pages:

| Page | URL |
|---|---|
| Homepage | https://primus-izzy.github.io/GradeSync/ |
| Privacy policy | https://primus-izzy.github.io/GradeSync/privacy.html |
| Terms of service | https://primus-izzy.github.io/GradeSync/terms.html |
| Support | https://github.com/Primus-Izzy/GradeSync/issues |

They are published from the `Primus-Izzy.github.io` repository (Settings > Pages > Deploy from
branch `main`, folder `/`). For the OAuth consent screen, Google must see that you own the domain:
in [Google Search Console](https://search.google.com/search-console) add the URL-prefix property
`https://primus-izzy.github.io/`, choose *HTML file* verification, and put the downloaded file in `publish/site-extra/` of
the GSheet-Addons repository (the website is rebuilt from that repository each time it is published,
so a file committed straight to `Primus-Izzy.github.io` would be removed). Once the website has been
published again with the file, press Verify. One verification covers all add-ons.

## 3. Create the Apps Script project

```bash
npm run deploy -- setup
npm run deploy -- push
```

`setup` creates a standalone Apps Script project called "GradeSync" and writes `.clasp.json`
(keep it; it is ignored by git). To try the add-on before publishing: `npm run deploy -- open`, then
in the Apps Script editor **Deploy > Test deployments > Install**, open any spreadsheet and use
**Extensions > GradeSync**.

## 4. Google Cloud project

1. In the [Google Cloud console](https://console.cloud.google.com/projectcreate) create a project
   named `gradesync`. Note its **project number** (Dashboard).
   Publishing needs this *standard* project; the default one Apps Script creates cannot be used.
2. In the Apps Script editor: **Project Settings > Google Cloud Platform (GCP) Project > Change
   project**, paste the project number, and confirm.

## 5. OAuth consent screen (Google Auth Platform)

In the Cloud console open **Google Auth Platform** (formerly *OAuth consent screen*):

- **Branding**: App name `GradeSync` (50 characters max, must not contain "Google"); user support
  email; app logo `docs/assets/logo-120.png`; app homepage, privacy policy and terms links from the
  table above; authorized domain `primus-izzy.github.io`; developer contact email.
- **Audience**: User type **External**, then **Publish app** so the status is *In production* (an app
  left in *Testing* or set to *Internal* is a common rejection reason).
- **Data access**: add exactly these scopes (the same list as `src/appsscript.json`):

| Scope | What users see | Justification to paste |
|---|---|---|
| `https://www.googleapis.com/auth/spreadsheets.currentonly` | View and manage the spreadsheet you use the add-on in | Writes the roster, assignment and grade sheets in the spreadsheet where GradeSync is used, and nothing else. |
| `https://www.googleapis.com/auth/script.container.ui` | Display and run third-party web content in prompts and sidebars inside Google applications | Shows the Extensions > GradeSync menu, the sidebar and the settings dialog. |
| `https://www.googleapis.com/auth/classroom.courses.readonly` | See your Google Classroom classes | Lists the user's active Google Classroom courses and reads a course's name for reports. |
| `https://www.googleapis.com/auth/classroom.rosters.readonly` | See the people in your Google Classroom classes | Reads the students enrolled in the user's courses. |
| `https://www.googleapis.com/auth/classroom.profile.emails` | See the email addresses of people in your classes | Reads student email addresses so the teacher can send reminders and reports to them. |
| `https://www.googleapis.com/auth/classroom.coursework.students.readonly` | See course work and grades for students in the Google Classroom classes you teach | Reads assignments and student submissions (state, grade, late) to sync grades and find missing work. Read-only: nothing is changed in Classroom. |
| `https://www.googleapis.com/auth/script.send_mail` | Send email as you | Sends reminder and progress report emails from the teacher's own account, only after the teacher confirms. It cannot read mail. |
| `https://www.googleapis.com/auth/userinfo.email` | See your primary Google Account email address | Puts the teacher's own email address into the report template. |

- **Verification**: submit the app for verification. Record a short screen video (unlisted YouTube
  link) that shows installing GradeSync, the consent screen with the scopes above, and each feature
  that uses them.
  You can configure the Marketplace listing while verification is pending, but cannot publish until
  it is approved.

## 6. Google Workspace Marketplace SDK

1. **APIs & Services > Library**: enable **Google Workspace Marketplace SDK**.
2. Create a version to publish:
   ```bash
   npm run deploy -- release "GradeSync 1.1.0"
   ```
   It prints the **Script ID** and **version number**.
3. Marketplace SDK > **App Configuration**:
   - App visibility: **Public**. This choice is permanent.
   - Installation settings: Individual + Admin install.
   - App integration: **Google Workspace add-on > Editor add-on > Sheets add-on**: enter the Script
     ID and the version number.
   - OAuth scopes: the same scopes as in step 5.
   - Developer information: name, website `https://primus-izzy.github.io/GradeSync/`, email.
4. Marketplace SDK > **Store Listing**:

| Field | Value |
|---|---|
| App name | GradeSync |
| Short description (200 characters max) | Bring Google Classroom courses, rosters, assignments and grades into Google Sheets, list missing work and email reminders and progress reports after you confirm. |
| Detailed description | the `description` text in `marketplace.json` (copy below) |
| Category | Teacher & admin tools |
| Application icon 128x128 | `docs/assets/icon-128.png` |
| Application icon 32x32 | `docs/assets/icon-32.png` |
| Card banner 220x140 | `docs/assets/banner-220x140.png` |
| Screenshots (1280x800) | `docs/assets/screenshot-1.png`; add real screenshots from your own spreadsheets too |
| Terms of service URL | https://primus-izzy.github.io/GradeSync/terms.html |
| Privacy policy URL | https://primus-izzy.github.io/GradeSync/privacy.html |
| Support URL | https://github.com/Primus-Izzy/GradeSync/issues |

Detailed description to paste:

```text
GradeSync is for teachers who keep a gradebook in Google Sheets. It reads your Google Classroom courses with your own account and writes each course's roster, assignments and grades into sheets of your spreadsheet.

Grades are exactly what you assigned in Classroom: an ungraded submission stays blank, and the average is points earned over points possible. GradeSync only reads Classroom; it never changes a grade, assignment or roster there.

The sidebar lists who has overdue work. You can email reminders to those students and email a progress report to any student, using templates you edit in Settings. Before any email is sent you see how many will go out and confirm; the result tells you how many were actually sent and who was skipped.

Syncs rewrite only the sheets GradeSync created for each course, so your own sheets are never cleared. Everything stays in your Google account: GradeSync calls no service other than Google's own.

Features:
- Lists your active Google Classroom courses with last-synced times
- Imports class rosters (name, email, exact Classroom user ID)
- Syncs assignments with due dates in your spreadsheet's time zone and turned-in and graded counts
- Syncs a grade matrix: only grades you assigned, blanks for ungraded work, average percentage
- Sync one course or every course in one click
- Lists missing work: overdue, not turned in, not returned, not graded
- Emails missing-work reminders after you confirm how many will be sent
- Per-student progress reports you can email after confirming the address
- Editable reminder and report templates with teacher and school name
- Read-only access to Classroom: grades are never changed there

How to use:
1. Open Extensions > GradeSync > Settings, enter your name and school, edit the templates if you like and save.
2. Open Extensions > GradeSync > Open GradeSync and wait for your courses to load.
3. For a course click Import Roster, Sync Assignments, Sync Grades or Sync All; the sheets appear in your spreadsheet. Quick Sync All syncs every course.
4. Check Missing Assignments, then click Send Reminders, review how many emails will be sent and confirm.
5. Pick a student under Progress Reports, click Generate Progress Report and, if you want, Email Report to Student and confirm the address.

GradeSync is free and open source: https://github.com/Primus-Izzy/GradeSync
```

5. Press **Publish**. Google reviews the listing (and the OAuth verification if needed) and emails
   you the result.

## 7. Releasing updates

```bash
npm test && npm run test:ui
npm run deploy -- release "What changed"
```

Then change the version number on the Marketplace SDK **App Configuration** page and save. Do not
create a new *deployment* for updates; editor add-ons are published by version number.
