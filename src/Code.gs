/**
 * GradeSync - A Google Sheets add-on for syncing grades between Google Classroom and Google Sheets
 * Author: Isreal Oyarinde
 *
 * All Classroom data is read live through the Classroom Advanced Service using
 * the signed-in teacher's own credentials. Nothing is generated, sampled or
 * simulated: if the Classroom API cannot be reached, the failure is surfaced and
 * nothing is written to the spreadsheet.
 */

/** Maximum coursework items fetched per course (each one costs an API call for submissions). */
const GS_MAX_COURSEWORK = 60;

/**
 * Creates menu when add-on is installed
 */
function onInstall(e) {
  onOpen(e);
}

/**
 * Creates custom menu in the spreadsheet
 */
function onOpen() {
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
    .setTitle('GradeSync')
    .setWidth(400);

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
    '• Email missing work reminders to students\n\n' +
    'Only courses where you are a teacher are listed. Student email addresses\n' +
    'come from Classroom; reminders are sent from your own Google account and\n' +
    'count against your daily Apps Script mail quota.',
    ui.ButtonSet.OK);
}

/**
 * Shows settings dialog
 */
function showSettings() {
  const html = HtmlService.createTemplateFromFile('settings')
    .evaluate()
    .setWidth(500)
    .setHeight(400);

  SpreadsheetApp.getUi().showModalDialog(html, 'GradeSync Settings');
}

/**
 * Turns a Classroom API failure into a message a teacher can act on.
 */
function describeClassroomError_(error) {
  const message = error && error.message ? error.message : String(error);

  if (/not.*enabled|has not been used|accessNotConfigured/i.test(message)) {
    return 'The Google Classroom API is not enabled for this script. Enable the ' +
           'Classroom advanced service in the Apps Script editor and try again. (' + message + ')';
  }
  if (/permission|forbidden|403/i.test(message)) {
    return 'Google Classroom denied access with this account. Make sure you are signed in ' +
           'as the teacher who owns these courses. (' + message + ')';
  }
  if (/quota|rate limit|429/i.test(message)) {
    return 'Google Classroom rate limit reached. Wait a minute and try again. (' + message + ')';
  }
  return 'Google Classroom request failed: ' + message;
}

/**
 * Gets the courses where the signed-in user is a teacher.
 */
function getClassroomCourses() {
  try {
    const courses = [];
    let pageToken = null;

    do {
      const response = Classroom.Courses.list({
        courseStates: ['ACTIVE'],
        teacherId: 'me',
        pageSize: 100,
        pageToken: pageToken
      });

      (response.courses || []).forEach(course => {
        courses.push({
          id: course.id,
          name: course.name,
          section: course.section || '',
          enrollmentCode: course.enrollmentCode || ''
        });
      });

      pageToken = response.nextPageToken;
    } while (pageToken);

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
  const students = [];
  let pageToken = null;

  do {
    const response = Classroom.Courses.Students.list(courseId, {
      pageSize: 100,
      pageToken: pageToken
    });

    (response.students || []).forEach(student => {
      const profile = student.profile || {};
      students.push({
        userId: student.userId,
        name: (profile.name && profile.name.fullName) || student.userId,
        email: profile.emailAddress || ''
      });
    });

    pageToken = response.nextPageToken;
  } while (pageToken);

  return students;
}

/**
 * Fetches coursework for a course, newest first. Throws on API failure.
 */
function fetchCourseWork_(courseId) {
  const work = [];
  let pageToken = null;

  do {
    const response = Classroom.Courses.CourseWork.list(courseId, {
      courseWorkStates: ['PUBLISHED'],
      pageSize: 100,
      pageToken: pageToken
    });

    (response.courseWork || []).forEach(item => {
      work.push({
        id: item.id,
        title: item.title,
        dueDate: buildDueDate_(item.dueDate, item.dueTime),
        maxPoints: typeof item.maxPoints === 'number' ? item.maxPoints : '',
        workType: item.workType || 'ASSIGNMENT'
      });
    });

    pageToken = response.nextPageToken;
  } while (pageToken);

  return work.slice(0, GS_MAX_COURSEWORK);
}

/**
 * Classroom returns due dates as a {year, month, day} object plus an optional
 * time. Returns a Date, or '' when the assignment has no due date.
 */
function buildDueDate_(dueDate, dueTime) {
  if (!dueDate || !dueDate.year) return '';
  const hours = dueTime && typeof dueTime.hours === 'number' ? dueTime.hours : 23;
  const minutes = dueTime && typeof dueTime.minutes === 'number' ? dueTime.minutes : 59;
  return new Date(dueDate.year, dueDate.month - 1, dueDate.day, hours, minutes);
}

/**
 * Fetches every student submission for one coursework item. Throws on failure.
 */
function fetchSubmissions_(courseId, courseWorkId) {
  const submissions = [];
  let pageToken = null;

  do {
    const response = Classroom.Courses.CourseWork.StudentSubmissions.list(courseId, courseWorkId, {
      pageSize: 100,
      pageToken: pageToken
    });

    (response.studentSubmissions || []).forEach(submission => {
      submissions.push({
        userId: submission.userId,
        state: submission.state,
        late: submission.late === true,
        assignedGrade: typeof submission.assignedGrade === 'number' ? submission.assignedGrade : null,
        draftGrade: typeof submission.draftGrade === 'number' ? submission.draftGrade : null
      });
    });

    pageToken = response.nextPageToken;
  } while (pageToken);

  return submissions;
}

/**
 * A submission counts as missing when it has not been handed in or returned and
 * its due date has passed.
 */
function isMissing_(submission, dueDate) {
  if (submission.state === 'TURNED_IN' || submission.state === 'RETURNED') return false;
  if (!dueDate) return false;
  return dueDate.getTime() < Date.now();
}

/**
 * Returns the sheet with the given name, creating it if needed, and clears it.
 */
function prepareSheet_(spreadsheet, sheetName) {
  let sheet = spreadsheet.getSheetByName(sheetName);
  if (sheet) {
    sheet.clear();
  } else {
    sheet = spreadsheet.insertSheet(sheetName);
  }
  return sheet;
}

/**
 * Imports a class roster from Google Classroom
 */
function importClassRoster(courseId, courseName) {
  try {
    const students = fetchCourseStudents_(courseId);

    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const sheetName = `${courseName} - Roster`;
    const sheet = prepareSheet_(spreadsheet, sheetName);

    const headers = ['Classroom User ID', 'Student Name', 'Email'];
    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setValues([headers]);
    headerRange.setFontWeight('bold');

    if (students.length > 0) {
      const studentData = students.map(student => [student.userId, student.name, student.email]);
      sheet.getRange(2, 1, studentData.length, headers.length).setValues(studentData);
    }

    sheet.autoResizeColumns(1, headers.length);

    PropertiesService.getDocumentProperties().setProperty(`COURSE_${courseId}`, JSON.stringify({
      name: courseName,
      sheetName: sheetName,
      lastSync: new Date().toISOString()
    }));

    const withoutEmail = students.filter(s => !s.email).length;

    return {
      success: true,
      message: `Imported ${students.length} student${students.length === 1 ? '' : 's'} to "${sheetName}"` +
               (withoutEmail ? ` (${withoutEmail} without an email address)` : ''),
      sheetName: sheetName,
      studentCount: students.length
    };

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
    const courseWork = fetchCourseWork_(courseId);
    const students = fetchCourseStudents_(courseId);
    const studentCount = students.length;

    const rows = [];
    for (let i = 0; i < courseWork.length; i++) {
      const item = courseWork[i];
      const submissions = fetchSubmissions_(courseId, item.id);
      const turnedIn = submissions.filter(s => s.state === 'TURNED_IN' || s.state === 'RETURNED').length;
      const graded = submissions.filter(s => s.assignedGrade !== null).length;

      rows.push([
        item.id,
        item.title,
        item.dueDate,
        item.maxPoints,
        item.workType,
        `${turnedIn} of ${studentCount}`,
        `${graded} of ${studentCount}`
      ]);
    }

    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const sheetName = `${courseName} - Assignments`;
    const sheet = prepareSheet_(spreadsheet, sheetName);

    const headers = ['Assignment ID', 'Title', 'Due Date', 'Max Points', 'Type', 'Turned In', 'Graded'];
    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setValues([headers]);
    headerRange.setFontWeight('bold');

    if (rows.length > 0) {
      sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
    }

    sheet.autoResizeColumns(1, headers.length);

    return {
      success: true,
      message: rows.length === 0
        ? `No published assignments found in "${courseName}".`
        : `Synced ${rows.length} assignment${rows.length === 1 ? '' : 's'} to "${sheetName}"`,
      sheetName: sheetName,
      assignmentCount: rows.length
    };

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
    const students = fetchCourseStudents_(courseId);
    const courseWork = fetchCourseWork_(courseId);

    if (students.length === 0) {
      return { success: true, message: `No students enrolled in "${courseName}".`, studentCount: 0 };
    }

    // gradesByStudent[userId][courseWorkIndex] = assignedGrade or ''
    const gradesByStudent = {};
    students.forEach(student => {
      gradesByStudent[student.userId] = new Array(courseWork.length).fill('');
    });

    const maxPoints = courseWork.map(item => (typeof item.maxPoints === 'number' ? item.maxPoints : null));

    for (let i = 0; i < courseWork.length; i++) {
      const submissions = fetchSubmissions_(courseId, courseWork[i].id);
      submissions.forEach(submission => {
        if (submission.assignedGrade === null) return;
        if (!gradesByStudent[submission.userId]) return;
        gradesByStudent[submission.userId][i] = submission.assignedGrade;
      });
    }

    const rows = students.map(student => {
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

    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const sheetName = `${courseName} - Grades`;
    const sheet = prepareSheet_(spreadsheet, sheetName);

    const headers = ['Student Name', ...courseWork.map(item => item.title), 'Average %'];
    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setValues([headers]);
    headerRange.setFontWeight('bold');

    sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);

    if (courseWork.length > 0) {
      sheet.getRange(2, 2, rows.length, courseWork.length).setNumberFormat('0.##');
    }
    sheet.getRange(2, headers.length, rows.length, 1).setNumberFormat('0.0');

    sheet.autoResizeColumns(1, headers.length);

    return {
      success: true,
      message: `Synced grades for ${rows.length} student${rows.length === 1 ? '' : 's'} across ` +
               `${courseWork.length} assignment${courseWork.length === 1 ? '' : 's'} to "${sheetName}". ` +
               'Blank cells mean no grade has been assigned in Classroom.',
      sheetName: sheetName,
      studentCount: rows.length
    };

  } catch (error) {
    console.error('Error syncing grades:', error);
    return { success: false, error: describeClassroomError_(error) };
  }
}

/**
 * Quick sync for all classes
 */
function quickSyncClasses() {
  const ui = SpreadsheetApp.getUi();

  try {
    const coursesResult = getClassroomCourses();
    if (!coursesResult.success) {
      ui.alert('Sync Error', coursesResult.error, ui.ButtonSet.OK);
      return;
    }

    if (coursesResult.courses.length === 0) {
      ui.alert('Quick Sync', coursesResult.message, ui.ButtonSet.OK);
      return;
    }

    let syncCount = 0;
    const results = [];

    coursesResult.courses.forEach(course => {
      const rosterResult = importClassRoster(course.id, course.name);
      const assignmentsResult = syncAssignments(course.id, course.name);
      const gradesResult = syncGrades(course.id, course.name);

      if (rosterResult.success && assignmentsResult.success && gradesResult.success) {
        syncCount++;
        results.push(`✓ ${course.name}: synced`);
      } else {
        const failure = [rosterResult, assignmentsResult, gradesResult].filter(r => !r.success)[0];
        results.push(`✗ ${course.name}: ${failure.error}`);
      }
    });

    ui.alert('Quick Sync Complete',
      `Synced ${syncCount} of ${coursesResult.courses.length} classes.\n\n${results.join('\n')}`,
      ui.ButtonSet.OK);

  } catch (error) {
    ui.alert('Sync Error', describeClassroomError_(error), ui.ButtonSet.OK);
  }
}

/**
 * Returns every student across every active course, for the sidebar dropdown.
 */
function getAllStudents() {
  try {
    const coursesResult = getClassroomCourses();
    if (!coursesResult.success) {
      return { success: false, error: coursesResult.error };
    }

    const students = [];
    for (let i = 0; i < coursesResult.courses.length; i++) {
      const course = coursesResult.courses[i];
      const courseStudents = fetchCourseStudents_(course.id);
      courseStudents.forEach(student => {
        students.push({
          courseId: course.id,
          courseName: course.name,
          userId: student.userId,
          name: student.name,
          email: student.email
        });
      });
    }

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

    const assignments = [];
    const missingAssignments = [];
    let earned = 0;
    let possible = 0;

    for (let i = 0; i < courseWork.length; i++) {
      const item = courseWork[i];
      const submissions = fetchSubmissions_(courseId, item.id);
      const submission = submissions.filter(s => s.userId === userId)[0];
      if (!submission) continue;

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
    }

    const settings = getGradeSyncSettings();

    return {
      success: true,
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
        generatedDate: new Date().toLocaleDateString()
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
    output = output.split('{{' + key + '}}').join(values[key]);
  });
  return output;
}

/**
 * Emails a student their progress report. Sends only if the student has an
 * email address on file in Classroom.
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
    const coursesResult = getClassroomCourses();
    if (!coursesResult.success) {
      return { success: false, error: coursesResult.error };
    }

    const byStudent = {};

    for (let c = 0; c < coursesResult.courses.length; c++) {
      const course = coursesResult.courses[c];
      const students = fetchCourseStudents_(course.id);
      if (students.length === 0) continue;

      const studentsById = {};
      students.forEach(student => { studentsById[student.userId] = student; });

      const courseWork = fetchCourseWork_(course.id);

      for (let i = 0; i < courseWork.length; i++) {
        const item = courseWork[i];
        if (!item.dueDate) continue; // no due date means nothing can be overdue

        const submissions = fetchSubmissions_(course.id, item.id);
        submissions.forEach(submission => {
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
      }
    }

    return {
      success: true,
      missingAssignments: Object.keys(byStudent).map(key => byStudent[key])
    };

  } catch (error) {
    console.error('Error collecting missing assignments:', error);
    return { success: false, error: describeClassroomError_(error) };
  }
}

/**
 * Sends missing work reminders. Only students with an email address on file are
 * mailed, and the count reported is the number of messages actually sent.
 */
function sendMissingWorkReminders() {
  try {
    const missingResult = getMissingAssignments();
    if (!missingResult.success) {
      return { success: false, error: missingResult.error };
    }

    const missingWork = missingResult.missingAssignments;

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

  } catch (error) {
    console.error('Error sending reminders:', error);
    return { success: false, error: describeClassroomError_(error) };
  }
}

/**
 * Menu wrapper for reminders — reports only what actually happened.
 */
function sendMissingWorkRemindersFromMenu() {
  const ui = SpreadsheetApp.getUi();
  const result = sendMissingWorkReminders();

  if (result.success) {
    ui.alert('Missing Work Reminders', result.message, ui.ButtonSet.OK);
  } else {
    ui.alert('Missing Work Reminders', result.error, ui.ButtonSet.OK);
  }
}

function defaultEmailTemplate_() {
  return 'Dear {{STUDENT_NAME}},\n\n' +
         'This is a friendly reminder that you have missing assignments in {{COURSE_NAME}}:\n\n' +
         '{{MISSING_ASSIGNMENTS}}\n\n' +
         'Please complete and submit these assignments as soon as possible. If you have any ' +
         'questions or need help, please ask during office hours or send me an email.\n\n' +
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
 * Saves GradeSync settings
 */
function saveGradeSyncSettings(settings) {
  try {
    const properties = PropertiesService.getDocumentProperties();

    if (settings.emailTemplate) {
      properties.setProperty('GRADESYNC_EMAIL_TEMPLATE', settings.emailTemplate);
    }
    if (settings.reportTemplate) {
      properties.setProperty('GRADESYNC_REPORT_TEMPLATE', settings.reportTemplate);
    }
    if (settings.teacherName) {
      properties.setProperty('GRADESYNC_TEACHER_NAME', settings.teacherName);
    }
    if (settings.schoolName) {
      properties.setProperty('GRADESYNC_SCHOOL_NAME', settings.schoolName);
    }

    return {
      success: true,
      message: 'Settings saved successfully'
    };

  } catch (error) {
    return {
      success: false,
      error: error.toString()
    };
  }
}

/**
 * Gets current GradeSync settings
 */
function getGradeSyncSettings() {
  try {
    const properties = PropertiesService.getDocumentProperties();

    return {
      emailTemplate: properties.getProperty('GRADESYNC_EMAIL_TEMPLATE') || '',
      reportTemplate: properties.getProperty('GRADESYNC_REPORT_TEMPLATE') || '',
      teacherName: properties.getProperty('GRADESYNC_TEACHER_NAME') || '',
      schoolName: properties.getProperty('GRADESYNC_SCHOOL_NAME') || ''
    };

  } catch (error) {
    return {
      emailTemplate: '',
      reportTemplate: '',
      teacherName: '',
      schoolName: ''
    };
  }
}

/**
 * Helper function to include HTML files
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}
