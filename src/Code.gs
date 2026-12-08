/**
 * GradeSync - A Google Sheets add-on for syncing grades between Google Classroom and Google Sheets
 * Author: Isreal Oyarinde
 *
 * All Classroom data is read live through the Classroom Advanced Service using
 * the signed-in teacher's own credentials. Nothing is generated, sampled or
 * simulated: if the Classroom API cannot be reached, the failure is surfaced and
 * nothing is written to the spreadsheet.
 */

// How GradeSync writes to the spreadsheet:
// - Each course gets up to three sheets: "<Course> - Roster", "<Course> - Assignments" and
//   "<Course> - Grades". GradeSync remembers which sheet (by its id) it made for which course, so
//   renaming a sheet is safe, and only sheets it made itself are ever cleared and rewritten. If a
//   sheet with the wanted name already exists and is not one of GradeSync's (or two courses share
//   a name), the new sheet gets a " (2)", " (3)" ... suffix instead of overwriting anything.
// - Classroom reads use one request per page for a whole course (student submissions are listed
//   with the "-" wildcard for all coursework), not one request per assignment.
// - Reminders and progress reports are e-mails sent from the teacher's own account with MailApp,
//   and only after the teacher confirms the number of messages (menu dialog or sidebar button).

/** Maximum coursework items read per course; when a course has more, the result says so. */
const GS_MAX_COURSEWORK = 60;

/** Stop starting new courses in "sync all" after this long (Apps Script stops a run at 6 minutes). */
const GS_SYNC_BUDGET_MS = 4.5 * 60 * 1000;

/** Longest text Document Properties can hold per value is about 9 KB. */
const GS_MAX_TEMPLATE_LENGTH = 8000;

const GS_SHEET_KINDS = {
  roster: 'Roster',
  assignments: 'Assignments',
  grades: 'Grades'
};

/**
 * Creates menu when add-on is installed
 */
function onInstall(e) {
  onOpen(e);
}

/**
 * Creates custom menu in the spreadsheet
 */
function onOpen(e) {
  SpreadsheetApp.getUi()
    .createAddonMenu()
    .addItem('Open GradeSync', 'openSidebar')
    .addSeparator()
    .addItem('Quick Sync Classes', 'quickSyncClasses')
    .addItem('Send Missing Work Reminders', 'sendMissingWorkRemindersFromMenu')
    .addSeparator()
    .addItem('Settings', 'showSettings')
    .addItem('Help', 'showHelp')
    .addToUi();
}

/**
 * Opens the GradeSync sidebar
 */
function openSidebar() {
  const html = HtmlService.createTemplateFromFile('sidebar')
    .evaluate()
    .setTitle('GradeSync');

  SpreadsheetApp.getUi().showSidebar(html);
}

/**
 * Shows help dialog
 */
function showHelp() {
  const ui = SpreadsheetApp.getUi();
  ui.alert('GradeSync Help',
    'GradeSync reads your Google Classroom courses with your own account:\n\n' +
    '• Import class rosters from Google Classroom\n' +
    '• Sync assignments and grades from Google Classroom\n' +
    '• Generate progress reports from real submission data\n' +
    '• Email missing work reminders to students (you confirm the number of emails first)\n\n' +
    'Only courses where you are a teacher are listed. Each sync rewrites the "<Course> - Roster",\n' +
    '"<Course> - Assignments" and "<Course> - Grades" sheets that GradeSync created, so keep your own\n' +
    'notes and calculations on other sheets. Student email addresses come from Classroom;\n' +
    'reminders are sent from your own Google account and count against your daily Apps Script\n' +
    'mail quota. GradeSync only reads from Classroom: it never changes grades there.',
    ui.ButtonSet.OK);
}

/**
 * Shows settings dialog
 */
function showSettings() {
  const html = HtmlService.createTemplateFromFile('settings')
    .evaluate()
    .setWidth(520)
    .setHeight(600);

  SpreadsheetApp.getUi().showModalDialog(html, 'GradeSync Settings');
}

// ---------------------------------------------------------------------------
// Classroom helpers
// ---------------------------------------------------------------------------

/**
 * Turns a Classroom API failure into a message a teacher can act on.
 */
function describeClassroomError_(error) {
  const message = error && error.message ? error.message : String(error);

  if (/not.*enabled|has not been used|accessNotConfigured/i.test(message)) {
    return 'The Google Classroom API is not enabled for this script. Enable the ' +
           'Classroom advanced service in the Apps Script editor and try again. (' + message + ')';
  }
  if (/not.?found|404/i.test(message)) {
    return 'Google Classroom could not find that course. It may have been archived or deleted, or ' +
           'you are not a teacher of it. Refresh the course list and try again. (' + message + ')';
  }
  if (/permission|forbidden|403/i.test(message)) {
    return 'Google Classroom denied access with this account. Make sure you are signed in ' +
           'as the teacher who owns these courses. (' + message + ')';
  }
  if (/quota|rate limit|429/i.test(message)) {
    return 'Google Classroom rate limit reached. Wait a minute and try again. (' + message + ')';
  }
  return 'GradeSync could not finish: ' + message;
}

/**
 * Reads every page of a Classroom list call. request(pageToken) returns one response and
 * key names the array in it.
 */
function fetchAllPages_(key, request) {
  const items = [];
  let pageToken = null;

  do {
    const response = request(pageToken) || {};
    (response[key] || []).forEach(item => items.push(item));
    pageToken = response.nextPageToken;
  } while (pageToken);

  return items;
}

/**
 * Lists the active courses where the signed-in user is a teacher. Throws on API failure.
 */
function readTeacherCourses_() {
  return fetchAllPages_('courses', pageToken => Classroom.Courses.list({
    courseStates: ['ACTIVE'],
    teacherId: 'me',
    pageSize: 100,
    pageToken: pageToken
  })).map(course => ({
    id: course.id,
    name: course.name,
    section: course.section || '',
    enrollmentCode: course.enrollmentCode || ''
  }));
}

/**
 * Gets the courses where the signed-in user is a teacher (plain data for the sidebar).
 */
function getClassroomCourses() {
  try {
    const timeZone = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
    const courses = readTeacherCourses_().map(course => {
      const record = getCourseRecord_(course.id);
      course.lastSync = record.lastSync ? formatTimestamp_(record.lastSync, timeZone) : '';
      return course;
    });

    return {
      success: true,
      courses: courses,
      message: courses.length === 0
        ? 'No active Google Classroom courses found for this account. GradeSync only lists courses where you are a teacher.'
        : `Found ${courses.length} active course${courses.length === 1 ? '' : 's'}.`
    };

  } catch (error) {
    console.error('Error listing Classroom courses:', error);
    return {
      success: false,
      error: describeClassroomError_(error)
    };
  }
}

/**
 * Fetches every student on a course. Throws on API failure.
 */
function fetchCourseStudents_(courseId) {
  return fetchAllPages_('students', pageToken => Classroom.Courses.Students.list(courseId, {
    pageSize: 100,
    pageToken: pageToken
  })).map(student => {
    const profile = student.profile || {};
    return {
      userId: student.userId,
      name: (profile.name && profile.name.fullName) || student.userId,
      email: profile.emailAddress || ''
    };
  });
}

/**
 * Fetches the published coursework of a course (Classroom's default order: most recently updated
 * first), at most GS_MAX_COURSEWORK items. Throws on API failure.
 * Returns { items, truncated }.
 */
function fetchCourseWork_(courseId) {
  const all = fetchAllPages_('courseWork', pageToken => Classroom.Courses.CourseWork.list(courseId, {
    courseWorkStates: ['PUBLISHED'],
    pageSize: 100,
    pageToken: pageToken
  })).map(item => ({
    id: item.id,
    title: item.title || '(untitled)',
    dueDate: buildDueDate_(item.dueDate, item.dueTime),
    dueLabel: buildDueLabel_(item.dueDate, item.dueTime),
    maxPoints: typeof item.maxPoints === 'number' ? item.maxPoints : '',
    workType: item.workType || 'ASSIGNMENT'
  }));

  return { items: all.slice(0, GS_MAX_COURSEWORK), truncated: all.length > GS_MAX_COURSEWORK };
}

/**
 * Classroom returns due dates as a {year, month, day} object plus an optional time of day, both
 * in UTC. Returns the due moment as a Date (end of the day, 23:59 UTC, when no time is set),
 * or '' when the assignment has no due date.
 */
function buildDueDate_(dueDate, dueTime) {
  if (!dueDate || !dueDate.year) return '';
  const hours = dueTime && typeof dueTime.hours === 'number' ? dueTime.hours : 23;
  const minutes = dueTime && typeof dueTime.minutes === 'number' ? dueTime.minutes : 59;
  return new Date(Date.UTC(dueDate.year, dueDate.month - 1, dueDate.day, hours, minutes));
}

/**
 * The due date as text for the sheet, in the spreadsheet's time zone when the assignment has a
 * due time and as a plain date when it does not. '' when there is no due date.
 */
function buildDueLabel_(dueDate, dueTime) {
  if (!dueDate || !dueDate.year) return '';
  const hasTime = dueTime && (typeof dueTime.hours === 'number' || typeof dueTime.minutes === 'number');
  if (!hasTime) {
    const pad = n => (n < 10 ? '0' : '') + n;
    return dueDate.year + '-' + pad(dueDate.month) + '-' + pad(dueDate.day);
  }
  const timeZone = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
  return Utilities.formatDate(buildDueDate_(dueDate, dueTime), timeZone, 'yyyy-MM-dd HH:mm');
}

/**
 * Fetches the student submissions of all the given coursework items in one paged request using
 * Classroom's "-" wildcard (optionally for one student). Returns { [courseWorkId]: submissions[] }.
 */
function fetchSubmissionsByWork_(courseId, courseWorkItems, userId) {
  const wanted = {};
  const byWork = {};
  courseWorkItems.forEach(item => {
    wanted[item.id] = true;
    byWork[item.id] = [];
  });

  if (courseWorkItems.length === 0) return byWork;

  const options = { pageSize: 100 };
  if (userId) options.userId = userId;

  fetchAllPages_('studentSubmissions', pageToken => {
    options.pageToken = pageToken;
    return Classroom.Courses.CourseWork.StudentSubmissions.list(courseId, '-', options);
  }).forEach(submission => {
    if (!wanted[submission.courseWorkId]) return;
    byWork[submission.courseWorkId].push({
      userId: submission.userId,
      state: submission.state,
      late: submission.late === true,
      assignedGrade: typeof submission.assignedGrade === 'number' ? submission.assignedGrade : null,
      draftGrade: typeof submission.draftGrade === 'number' ? submission.draftGrade : null
    });
  });

  return byWork;
}

/**
 * A submission counts as missing when it has not been handed in, returned or graded and its
 * due date has passed.
 */
function isMissing_(submission, dueDate) {
  if (submission.state === 'TURNED_IN' || submission.state === 'RETURNED') return false;
  if (submission.assignedGrade !== null) return false;
  if (!dueDate) return false;
  return dueDate.getTime() < Date.now();
}

/**
 * Everything the syncs and reports need for one course, read once.
 */
function loadCourseData_(courseId, options) {
  const students = fetchCourseStudents_(courseId);
  const courseWork = fetchCourseWork_(courseId);
  const submissions = options && options.submissions === false
    ? {}
    : fetchSubmissionsByWork_(courseId, courseWork.items);

  return {
    students: students,
    courseWork: courseWork.items,
    truncated: courseWork.truncated,
    submissions: submissions
  };
}

function truncationNote_(truncated) {
  return truncated
    ? ` Only the ${GS_MAX_COURSEWORK} most recently updated assignments were read; older ones are not included.`
    : '';
}

// ---------------------------------------------------------------------------
// Writing sheets
// ---------------------------------------------------------------------------

function formatTimestamp_(isoText, timeZone) {
  const date = new Date(isoText);
  if (isNaN(date.getTime())) return '';
  return Utilities.formatDate(date, timeZone, 'yyyy-MM-dd HH:mm');
}

/**
 * Keeps text as text when it is written with setValues: a student name or assignment title that
 * starts with = + - or @ would otherwise become a live formula. A leading apostrophe, which
 * Sheets hides, keeps it as the text it was. Numbers are untouched.
 */
function safeCell_(value) {
  if (typeof value !== 'string') return value;
  return /^\s*[=+\-@']/.test(value) ? "'" + value : value;
}

function getCourseRecord_(courseId) {
  const raw = PropertiesService.getDocumentProperties().getProperty('COURSE_' + courseId);
  if (!raw) return {};
  try {
    const record = JSON.parse(raw);
    return record && typeof record === 'object' ? record : {};
  } catch (error) {
    return {};
  }
}

function saveCourseRecord_(courseId, record) {
  PropertiesService.getDocumentProperties().setProperty('COURSE_' + courseId, JSON.stringify(record));
}

/**
 * Sheet names are limited to 100 characters. Returns base, or base with " (2)", " (3)" ...
 * when a sheet of that name already exists.
 */
function uniqueSheetName_(spreadsheet, base) {
  const clean = String(base).replace(/\s+/g, ' ').trim().slice(0, 90) || 'GradeSync';
  let name = clean;
  let counter = 2;
  while (spreadsheet.getSheetByName(name)) {
    name = clean + ' (' + counter + ')';
    counter++;
  }
  return name;
}

/**
 * Returns the sheet GradeSync keeps for this course and kind, emptied and ready to be written.
 * A sheet is only reused when GradeSync made it (remembered by sheet id); otherwise a new sheet
 * with a free name is created, so nobody's own sheet is ever cleared.
 */
function prepareCourseSheet_(spreadsheet, courseId, courseName, kind) {
  const record = getCourseRecord_(courseId);
  record.sheets = record.sheets || {};

  let sheet = null;
  if (record.sheets[kind] !== undefined) {
    sheet = spreadsheet.getSheets().filter(s => s.getSheetId() === record.sheets[kind])[0] || null;
  }

  if (sheet) {
    sheet.clear();
  } else {
    sheet = spreadsheet.insertSheet(uniqueSheetName_(spreadsheet, `${courseName} - ${GS_SHEET_KINDS[kind]}`));
    record.sheets[kind] = sheet.getSheetId();
  }

  record.name = courseName;
  saveCourseRecord_(courseId, record);
  return sheet;
}

/**
 * Remembers when a course was last written to the spreadsheet (shown in the sidebar).
 */
function markSynced_(courseId) {
  const record = getCourseRecord_(courseId);
  record.lastSync = new Date().toISOString();
  saveCourseRecord_(courseId, record);
}

/**
 * Writes a bold header row and the data rows and tidies the sheet. In the columns listed in
 * textColumns (1-based) every text value is kept exactly as text with a leading apostrophe, which
 * Sheets hides: Classroom IDs (21 digits, which Sheets would round as numbers), dates such as
 * 2026-11-05 and "3 of 25". In the other columns only text that looks like a formula is
 * neutralised (safeCell_).
 */
function writeTable_(sheet, headers, rows, textColumns) {
  const textCols = textColumns || [];
  const keepAsText = value => (typeof value === 'string' && value !== '' ? "'" + value : value);

  const headerRange = sheet.getRange(1, 1, 1, headers.length);
  headerRange.setValues([headers.map(safeCell_)]);
  headerRange.setFontWeight('bold');

  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, headers.length).setValues(
      rows.map(row => row.map((cell, i) => (textCols.indexOf(i + 1) >= 0 ? keepAsText(cell) : safeCell_(cell)))));
  }

  sheet.setFrozenRows(1);
  sheet.autoResizeColumns(1, headers.length);
}

/**
 * Runs callback while holding the document lock, so two syncs started at once (two tabs, or the
 * sidebar and the menu) do not overwrite each other's sheets.
 */
function withDocumentLock_(callback) {
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(30000)) {
    throw new Error('Another GradeSync action is still running in this spreadsheet. Wait for it to finish and try again.');
  }
  try {
    return callback();
  } finally {
    lock.releaseLock();
  }
}

function writeRoster_(spreadsheet, courseId, courseName, data) {
  const sheet = prepareCourseSheet_(spreadsheet, courseId, courseName, 'roster');
  const rows = data.students.map(student => [student.userId, student.name, student.email]);
  writeTable_(sheet, ['Classroom User ID', 'Student Name', 'Email'], rows, [1, 3]);
  markSynced_(courseId);

  const withoutEmail = data.students.filter(s => !s.email).length;
  return {
    success: true,
    message: `Imported ${data.students.length} student${data.students.length === 1 ? '' : 's'} to "${sheet.getName()}"` +
             (withoutEmail ? ` (${withoutEmail} without an email address)` : ''),
    sheetName: sheet.getName(),
    studentCount: data.students.length
  };
}

function writeAssignments_(spreadsheet, courseId, courseName, data) {
  const studentCount = data.students.length;
  const rows = data.courseWork.map(item => {
    const submissions = data.submissions[item.id] || [];
    const turnedIn = submissions.filter(s => s.state === 'TURNED_IN' || s.state === 'RETURNED').length;
    const graded = submissions.filter(s => s.assignedGrade !== null).length;

    return [
      item.id,
      item.title,
      item.dueLabel,
      item.maxPoints,
      item.workType,
      `${turnedIn} of ${studentCount}`,
      `${graded} of ${studentCount}`
    ];
  });

  const sheet = prepareCourseSheet_(spreadsheet, courseId, courseName, 'assignments');
  writeTable_(sheet, ['Assignment ID', 'Title', 'Due Date', 'Max Points', 'Type', 'Turned In', 'Graded'], rows, [1, 3, 6, 7]);
  markSynced_(courseId);

  return {
    success: true,
    message: (rows.length === 0
      ? `No published assignments found in "${courseName}".`
      : `Synced ${rows.length} assignment${rows.length === 1 ? '' : 's'} to "${sheet.getName()}".`) +
      truncationNote_(data.truncated),
    sheetName: sheet.getName(),
    assignmentCount: rows.length
  };
}

function writeGrades_(spreadsheet, courseId, courseName, data) {
  if (data.students.length === 0) {
    return { success: true, message: `No students enrolled in "${courseName}".`, studentCount: 0 };
  }

  const courseWork = data.courseWork;
  const maxPoints = courseWork.map(item => (typeof item.maxPoints === 'number' ? item.maxPoints : null));

  // gradesByStudent[userId][courseWorkIndex] = assignedGrade or ''
  const gradesByStudent = {};
  data.students.forEach(student => {
    gradesByStudent[student.userId] = new Array(courseWork.length).fill('');
  });

  courseWork.forEach((item, i) => {
    (data.submissions[item.id] || []).forEach(submission => {
      if (submission.assignedGrade === null) return;
      if (!gradesByStudent[submission.userId]) return;
      gradesByStudent[submission.userId][i] = submission.assignedGrade;
    });
  });

  const rows = data.students.map(student => {
    const grades = gradesByStudent[student.userId];

    // Percentage average across the assignments this student has a grade for
    // and where the assignment has a points value. Blank when there are none.
    let earned = 0;
    let possible = 0;
    for (let i = 0; i < grades.length; i++) {
      if (grades[i] === '' || maxPoints[i] === null || maxPoints[i] === 0) continue;
      earned += grades[i];
      possible += maxPoints[i];
    }
    const average = possible > 0 ? Math.round((earned / possible) * 1000) / 10 : '';

    return [student.name, ...grades, average];
  });

  const sheet = prepareCourseSheet_(spreadsheet, courseId, courseName, 'grades');
  const headers = ['Student Name', ...courseWork.map(item => item.title), 'Average %'];
  writeTable_(sheet, headers, rows);
  markSynced_(courseId);

  if (courseWork.length > 0) {
    sheet.getRange(2, 2, rows.length, courseWork.length).setNumberFormat('0.##');
  }
  sheet.getRange(2, headers.length, rows.length, 1).setNumberFormat('0.0');

  return {
    success: true,
    message: `Synced grades for ${rows.length} student${rows.length === 1 ? '' : 's'} across ` +
             `${courseWork.length} assignment${courseWork.length === 1 ? '' : 's'} to "${sheet.getName()}". ` +
             'Blank cells mean no grade has been assigned in Classroom.' + truncationNote_(data.truncated),
    sheetName: sheet.getName(),
    studentCount: rows.length
  };
}

// ---------------------------------------------------------------------------
// Syncs (sidebar buttons and menu)
// ---------------------------------------------------------------------------

/**
 * Imports a class roster from Google Classroom
 */
function importClassRoster(courseId, courseName) {
  try {
    const students = fetchCourseStudents_(courseId);
    return withDocumentLock_(() => writeRoster_(
      SpreadsheetApp.getActiveSpreadsheet(), courseId, courseName, { students: students }));
  } catch (error) {
    console.error('Error importing roster:', error);
    return { success: false, error: describeClassroomError_(error) };
  }
}

/**
 * Syncs assignments from Google Classroom
 */
function syncAssignments(courseId, courseName) {
  try {
    const data = loadCourseData_(courseId);
    return withDocumentLock_(() => writeAssignments_(
      SpreadsheetApp.getActiveSpreadsheet(), courseId, courseName, data));
  } catch (error) {
    console.error('Error syncing assignments:', error);
    return { success: false, error: describeClassroomError_(error) };
  }
}

/**
 * Syncs grades from Google Classroom. Only grades a teacher has actually
 * assigned are written; ungraded submissions are left blank.
 */
function syncGrades(courseId, courseName) {
  try {
    const data = loadCourseData_(courseId);
    return withDocumentLock_(() => writeGrades_(
      SpreadsheetApp.getActiveSpreadsheet(), courseId, courseName, data));
  } catch (error) {
    console.error('Error syncing grades:', error);
    return { success: false, error: describeClassroomError_(error) };
  }
}

/**
 * Roster, assignments and grades of one course, from a single read of Classroom.
 */
function syncCourse(courseId, courseName) {
  try {
    const data = loadCourseData_(courseId);
    return withDocumentLock_(() => {
      const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
      const roster = writeRoster_(spreadsheet, courseId, courseName, data);
      const assignments = writeAssignments_(spreadsheet, courseId, courseName, data);
      const grades = writeGrades_(spreadsheet, courseId, courseName, data);
      return {
        success: true,
        message: `Synced "${courseName}": ${roster.studentCount} student${roster.studentCount === 1 ? '' : 's'}, ` +
                 `${assignments.assignmentCount} assignment${assignments.assignmentCount === 1 ? '' : 's'}.` +
                 truncationNote_(data.truncated),
        studentCount: roster.studentCount,
        assignmentCount: assignments.assignmentCount
      };
    });
  } catch (error) {
    console.error('Error syncing course:', error);
    return { success: false, error: describeClassroomError_(error) };
  }
}

/**
 * Syncs every active course. Stops starting new courses when the time budget is used up and says
 * which courses were left, so the teacher can run it again. Returns the outcome as data.
 */
function syncAllCourses() {
  let courses;
  try {
    courses = readTeacherCourses_();
  } catch (error) {
    console.error('Error listing Classroom courses:', error);
    return { success: false, error: describeClassroomError_(error) };
  }

  if (courses.length === 0) {
    return {
      success: true,
      synced: 0,
      total: 0,
      message: 'No active Google Classroom courses found for this account. GradeSync only lists courses where you are a teacher.'
    };
  }

  const started = Date.now();
  const lines = [];
  let synced = 0;
  let notStarted = 0;

  courses.forEach(course => {
    if (Date.now() - started > GS_SYNC_BUDGET_MS) {
      notStarted++;
      lines.push(`- ${course.name}: not started (time limit reached, run Quick Sync again)`);
      return;
    }
    const result = syncCourse(course.id, course.name);
    if (result.success) {
      synced++;
      lines.push(`✓ ${course.name}: synced`);
    } else {
      lines.push(`✗ ${course.name}: ${result.error}`);
    }
  });

  return {
    success: synced === courses.length,
    synced: synced,
    total: courses.length,
    notStarted: notStarted,
    message: `Synced ${synced} of ${courses.length} classes.\n\n${lines.join('\n')}`,
    error: synced === courses.length ? undefined : `Synced ${synced} of ${courses.length} classes.\n\n${lines.join('\n')}`
  };
}

/**
 * Quick sync for all classes (menu item)
 */
function quickSyncClasses() {
  const ui = SpreadsheetApp.getUi();
  const result = syncAllCourses();
  ui.alert(result.total === undefined ? 'Sync Error' : 'Quick Sync Complete', result.message || result.error, ui.ButtonSet.OK);
}

// ---------------------------------------------------------------------------
// Students, missing work, progress reports
// ---------------------------------------------------------------------------

/**
 * Returns every student across every active course, for the sidebar dropdown.
 */
function getAllStudents() {
  try {
    const courses = readTeacherCourses_();

    const students = [];
    courses.forEach(course => {
      fetchCourseStudents_(course.id).forEach(student => {
        students.push({
          courseId: course.id,
          courseName: course.name,
          userId: student.userId,
          name: student.name,
          email: student.email
        });
      });
    });

    return { success: true, students: students };

  } catch (error) {
    console.error('Error listing students:', error);
    return { success: false, error: describeClassroomError_(error) };
  }
}

/**
 * Builds a progress report for one student from their real submissions.
 */
function generateProgressReport(courseId, userId) {
  try {
    if (!courseId || !userId) {
      return { success: false, error: 'Select a student before generating a report.' };
    }

    const students = fetchCourseStudents_(courseId);
    const student = students.filter(s => s.userId === userId)[0];

    if (!student) {
      return { success: false, error: 'That student is no longer enrolled in this course.' };
    }

    const course = Classroom.Courses.get(courseId);
    const courseWork = fetchCourseWork_(courseId);
    const submissionsByWork = fetchSubmissionsByWork_(courseId, courseWork.items, userId);

    const assignments = [];
    const missingAssignments = [];
    let earned = 0;
    let possible = 0;

    courseWork.items.forEach(item => {
      const submission = (submissionsByWork[item.id] || []).filter(s => s.userId === userId)[0];
      if (!submission) return;

      if (isMissing_(submission, item.dueDate)) {
        missingAssignments.push(item.title);
      }

      if (submission.assignedGrade !== null) {
        assignments.push({
          name: item.title,
          grade: submission.assignedGrade,
          outOf: item.maxPoints === '' ? null : item.maxPoints,
          late: submission.late
        });

        if (typeof item.maxPoints === 'number' && item.maxPoints > 0) {
          earned += submission.assignedGrade;
          possible += item.maxPoints;
        }
      }
    });

    const settings = getGradeSyncSettings();
    const timeZone = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();

    return {
      success: true,
      truncated: courseWork.truncated,
      reportData: {
        studentName: student.name,
        studentEmail: student.email,
        courseId: courseId,
        userId: userId,
        courseName: course.name,
        currentGrade: possible > 0 ? (Math.round((earned / possible) * 1000) / 10) + '%' : 'No graded work yet',
        assignments: assignments,
        missingAssignments: missingAssignments,
        teacherName: settings.teacherName,
        schoolName: settings.schoolName,
        generatedDate: Utilities.formatDate(new Date(), timeZone, 'yyyy-MM-dd'),
        note: truncationNote_(courseWork.truncated).trim()
      }
    };

  } catch (error) {
    console.error('Error generating progress report:', error);
    return { success: false, error: describeClassroomError_(error) };
  }
}

/**
 * Applies the {{VARIABLE}} placeholders used by the settings templates.
 */
function applyTemplate_(template, values) {
  let output = template;
  Object.keys(values).forEach(key => {
    output = output.split('{{' + key + '}}').join(String(values[key] == null ? '' : values[key]));
  });
  return output;
}

/**
 * Emails a student their progress report. Sends only if the student has an
 * email address on file in Classroom. The sidebar asks the teacher to confirm first.
 */
function emailProgressReport(courseId, userId) {
  try {
    const reportResult = generateProgressReport(courseId, userId);
    if (!reportResult.success) return reportResult;

    const report = reportResult.reportData;

    if (!report.studentEmail) {
      return {
        success: false,
        error: `${report.studentName} has no email address in Google Classroom, so no report was sent.`
      };
    }

    const settings = getGradeSyncSettings();
    const template = settings.reportTemplate || defaultReportTemplate_();

    const assignmentDetails = report.assignments.length > 0
      ? report.assignments.map(a =>
          `• ${a.name}: ${a.grade}${a.outOf !== null ? '/' + a.outOf : ''}${a.late ? ' (late)' : ''}`
        ).join('\n')
      : 'No graded assignments yet.';

    const body = applyTemplate_(template, {
      STUDENT_NAME: report.studentName,
      COURSE_NAME: report.courseName,
      CURRENT_GRADE: report.currentGrade,
      REPORT_DATE: report.generatedDate,
      ASSIGNMENT_DETAILS: assignmentDetails,
      MISSING_ASSIGNMENTS: report.missingAssignments.length > 0
        ? report.missingAssignments.map(a => '• ' + a).join('\n')
        : 'None.',
      TEACHER_COMMENTS: '',
      TEACHER_NAME: settings.teacherName,
      TEACHER_EMAIL: Session.getActiveUser().getEmail(),
      SCHOOL_NAME: settings.schoolName
    });

    MailApp.sendEmail(report.studentEmail, `Progress Report - ${report.courseName}`, body);

    return {
      success: true,
      message: `Progress report emailed to ${report.studentName} at ${report.studentEmail}.`
    };

  } catch (error) {
    console.error('Error emailing progress report:', error);
    return { success: false, error: 'Could not send the report: ' + (error.message || error.toString()) };
  }
}

/**
 * Gets missing assignments for every student across every active course.
 */
function getMissingAssignments() {
  try {
    const courses = readTeacherCourses_();
    const byStudent = {};
    const truncatedCourses = [];

    courses.forEach(course => {
      const students = fetchCourseStudents_(course.id);
      if (students.length === 0) return;

      const studentsById = {};
      students.forEach(student => { studentsById[student.userId] = student; });

      const courseWork = fetchCourseWork_(course.id);
      if (courseWork.truncated) truncatedCourses.push(course.name);

      // no due date means nothing can be overdue
      const dated = courseWork.items.filter(item => item.dueDate);
      const submissionsByWork = fetchSubmissionsByWork_(course.id, dated);

      dated.forEach(item => {
        (submissionsByWork[item.id] || []).forEach(submission => {
          if (!isMissing_(submission, item.dueDate)) return;
          const student = studentsById[submission.userId];
          if (!student) return;

          const key = course.id + '|' + submission.userId;
          if (!byStudent[key]) {
            byStudent[key] = {
              courseId: course.id,
              course: course.name,
              userId: submission.userId,
              student: student.name,
              email: student.email,
              assignments: []
            };
          }
          byStudent[key].assignments.push(item.title);
        });
      });
    });

    return {
      success: true,
      missingAssignments: Object.keys(byStudent).map(key => byStudent[key]),
      truncatedCourses: truncatedCourses
    };

  } catch (error) {
    console.error('Error collecting missing assignments:', error);
    return { success: false, error: describeClassroomError_(error) };
  }
}

/**
 * How many reminder e-mails a list of missing work would send (students with an address).
 */
function countReminderRecipients_(missingWork) {
  return missingWork.filter(item => item.email).length;
}

/**
 * Sends one reminder per student and course that has missing work. Only students with an email
 * address on file are mailed, and the count reported is the number of messages actually sent.
 */
function sendRemindersTo_(missingWork) {
  if (missingWork.length === 0) {
    return { success: true, emailsSent: 0, message: 'No missing work found, so no reminders were sent.' };
  }

  const settings = getGradeSyncSettings();
  const template = settings.emailTemplate || defaultEmailTemplate_();

  const remaining = MailApp.getRemainingDailyQuota();
  let emailsSent = 0;
  const skipped = [];
  const failed = [];

  for (let i = 0; i < missingWork.length; i++) {
    const item = missingWork[i];

    if (!item.email) {
      skipped.push(`${item.student} (no email address in Classroom)`);
      continue;
    }

    if (emailsSent >= remaining) {
      skipped.push(`${item.student} (daily mail quota reached)`);
      continue;
    }

    const body = applyTemplate_(template, {
      STUDENT_NAME: item.student,
      COURSE_NAME: item.course,
      MISSING_ASSIGNMENTS: item.assignments.map(a => '• ' + a).join('\n'),
      TEACHER_NAME: settings.teacherName,
      SCHOOL_NAME: settings.schoolName
    });

    try {
      MailApp.sendEmail(item.email, 'Missing Assignment Reminder', body);
      emailsSent++;
    } catch (emailError) {
      console.error(`Failed to send email to ${item.student}:`, emailError);
      failed.push(`${item.student} (${emailError.message || emailError})`);
    }
  }

  let message = `Sent ${emailsSent} reminder${emailsSent === 1 ? '' : 's'}.`;
  if (skipped.length > 0) message += `\n\nNot sent (${skipped.length}):\n` + skipped.join('\n');
  if (failed.length > 0) message += `\n\nFailed (${failed.length}):\n` + failed.join('\n');

  return {
    success: failed.length === 0,
    emailsSent: emailsSent,
    skipped: skipped.length,
    failed: failed.length,
    message: message,
    error: failed.length > 0 ? message : undefined
  };
}

/**
 * Sends missing work reminders from the sidebar. expectedRecipients is the number of e-mails the
 * teacher confirmed; if the data changed since and the number differs, nothing is sent.
 */
function sendMissingWorkReminders(expectedRecipients) {
  try {
    const missingResult = getMissingAssignments();
    if (!missingResult.success) {
      return { success: false, error: missingResult.error };
    }

    const recipients = countReminderRecipients_(missingResult.missingAssignments);
    if (typeof expectedRecipients === 'number' && expectedRecipients !== recipients) {
      return {
        success: false,
        error: `The list changed since you reviewed it (${expectedRecipients} reminder${expectedRecipients === 1 ? '' : 's'} confirmed, ` +
               `${recipients} now). Nothing was sent. Refresh the list, review it and try again.`
      };
    }

    return sendRemindersTo_(missingResult.missingAssignments);

  } catch (error) {
    console.error('Error sending reminders:', error);
    return { success: false, error: describeClassroomError_(error) };
  }
}

/**
 * Menu wrapper for reminders: asks for confirmation with the number of e-mails, then reports
 * only what actually happened.
 */
function sendMissingWorkRemindersFromMenu() {
  const ui = SpreadsheetApp.getUi();
  const missingResult = getMissingAssignments();

  if (!missingResult.success) {
    ui.alert('Missing Work Reminders', missingResult.error, ui.ButtonSet.OK);
    return;
  }

  const missingWork = missingResult.missingAssignments;
  if (missingWork.length === 0) {
    ui.alert('Missing Work Reminders', 'No missing work found, so no reminders were sent.', ui.ButtonSet.OK);
    return;
  }

  const recipients = countReminderRecipients_(missingWork);
  const withoutEmail = missingWork.length - recipients;
  if (recipients === 0) {
    ui.alert('Missing Work Reminders',
      `${missingWork.length} student${missingWork.length === 1 ? ' has' : 's have'} missing work, but none has an email address in Classroom, so nothing can be sent.`,
      ui.ButtonSet.OK);
    return;
  }

  const answer = ui.alert('Send missing work reminders?',
    `This will send ${recipients} email${recipients === 1 ? '' : 's'} from your Google account` +
    (withoutEmail ? ` (${withoutEmail} student${withoutEmail === 1 ? ' has' : 's have'} no email address and will be skipped)` : '') +
    '. Continue?',
    ui.ButtonSet.YES_NO);
  if (answer !== ui.Button.YES) {
    ui.alert('Missing Work Reminders', 'Cancelled. No reminders were sent.', ui.ButtonSet.OK);
    return;
  }

  const result = sendRemindersTo_(missingWork);
  ui.alert('Missing Work Reminders', result.success ? result.message : result.error, ui.ButtonSet.OK);
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

function defaultEmailTemplate_() {
  return 'Dear {{STUDENT_NAME}},\n\n' +
         'This is a friendly reminder that you have missing assignments in {{COURSE_NAME}}:\n\n' +
         '{{MISSING_ASSIGNMENTS}}\n\n' +
         'Please complete and submit these assignments as soon as possible. If you have any ' +
         'questions or need help, please don\'t hesitate to ask during office hours or send me an email.\n\n' +
         'The missing assignments may affect your overall grade, so I encourage you to prioritize ' +
         'completing them.\n\n' +
         'Best regards,\n{{TEACHER_NAME}}\n{{SCHOOL_NAME}}';
}

function defaultReportTemplate_() {
  return 'PROGRESS REPORT\n{{SCHOOL_NAME}}\n\n' +
         'Student: {{STUDENT_NAME}}\nCourse: {{COURSE_NAME}}\n' +
         'Current Grade: {{CURRENT_GRADE}}\nReport Date: {{REPORT_DATE}}\n\n' +
         'ASSIGNMENT PERFORMANCE:\n{{ASSIGNMENT_DETAILS}}\n\n' +
         'MISSING ASSIGNMENTS:\n{{MISSING_ASSIGNMENTS}}\n\n' +
         'For questions about this report, please contact:\n{{TEACHER_NAME}}\n{{TEACHER_EMAIL}}';
}

/**
 * Saves GradeSync settings (stored with the spreadsheet, so everyone who can edit it can read them)
 */
function saveGradeSyncSettings(settings) {
  try {
    const input = settings || {};
    ['emailTemplate', 'reportTemplate'].forEach(key => {
      if (typeof input[key] === 'string' && input[key].length > GS_MAX_TEMPLATE_LENGTH) {
        throw new Error('The ' + (key === 'emailTemplate' ? 'reminder email' : 'progress report') +
          ' template is too long (' + input[key].length + ' characters; the limit is ' + GS_MAX_TEMPLATE_LENGTH + ').');
      }
    });

    const properties = PropertiesService.getDocumentProperties();

    if (input.emailTemplate) {
      properties.setProperty('GRADESYNC_EMAIL_TEMPLATE', String(input.emailTemplate));
    }
    if (input.reportTemplate) {
      properties.setProperty('GRADESYNC_REPORT_TEMPLATE', String(input.reportTemplate));
    }
    if (input.teacherName) {
      properties.setProperty('GRADESYNC_TEACHER_NAME', String(input.teacherName));
    }
    if (input.schoolName) {
      properties.setProperty('GRADESYNC_SCHOOL_NAME', String(input.schoolName));
    }

    return {
      success: true,
      message: 'Settings saved successfully'
    };

  } catch (error) {
    return {
      success: false,
      error: error.message || error.toString()
    };
  }
}

/**
 * Gets current GradeSync settings. emailTemplate and reportTemplate are what is stored ('' when
 * the defaults are in use); the defaults are included so the settings dialog and the e-mails
 * always agree on the text.
 */
function getGradeSyncSettings() {
  const defaults = {
    defaultEmailTemplate: defaultEmailTemplate_(),
    defaultReportTemplate: defaultReportTemplate_()
  };

  try {
    const properties = PropertiesService.getDocumentProperties();

    return {
      emailTemplate: properties.getProperty('GRADESYNC_EMAIL_TEMPLATE') || '',
      reportTemplate: properties.getProperty('GRADESYNC_REPORT_TEMPLATE') || '',
      teacherName: properties.getProperty('GRADESYNC_TEACHER_NAME') || '',
      schoolName: properties.getProperty('GRADESYNC_SCHOOL_NAME') || '',
      defaultEmailTemplate: defaults.defaultEmailTemplate,
      defaultReportTemplate: defaults.defaultReportTemplate
    };

  } catch (error) {
    return {
      emailTemplate: '',
      reportTemplate: '',
      teacherName: '',
      schoolName: '',
      defaultEmailTemplate: defaults.defaultEmailTemplate,
      defaultReportTemplate: defaults.defaultReportTemplate
    };
  }
}
