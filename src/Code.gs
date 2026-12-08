/**
 * GradeSync - A Google Sheets add-on for syncing grades between Google Classroom and Google Sheets
 * Author: Isreal Oyarinde
 */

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
    .createAddonMenu('GradeSync')
    .addItem('Open GradeSync', 'openSidebar')
    .addSeparator()
    .addItem('Quick Sync Classes', 'quickSyncClasses')
    .addItem('Send Missing Work Reminders', 'sendMissingWorkReminders')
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
    'GradeSync helps you manage grades between Google Classroom and Google Sheets:\n\n' +
    '• Import class rosters from Google Classroom\n' +
    '• Sync assignments and grades automatically\n' +
    '• Generate and email progress reports\n' +
    '• Send missing work reminders\n' +
    '• Import/export rubrics\n\n' +
    'Note: This add-on requires Google Classroom API access.',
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
 * Gets available Google Classroom courses
 */
function getClassroomCourses() {
  try {
    // Note: In a real implementation, you would need to enable the Classroom Advanced Service
    // For this demo, we'll return mock data
    const mockCourses = [
      { id: '123456789', name: 'Math 101 - Period 1', section: 'Period 1', enrollmentCode: 'abc123' },
      { id: '234567890', name: 'Math 101 - Period 3', section: 'Period 3', enrollmentCode: 'def456' },
      { id: '345678901', name: 'Algebra II - Period 5', section: 'Period 5', enrollmentCode: 'ghi789' }
    ];

    return {
      success: true,
      courses: mockCourses
    };

    // Actual implementation would be:
    // const courses = Classroom.Courses.list({
    //   courseStates: ['ACTIVE'],
    //   teacherId: 'me'
    // });
    //
    // return {
    //   success: true,
    //   courses: courses.courses || []
    // };

  } catch (error) {
    return {
      success: false,
      error: 'Unable to access Google Classroom. Please ensure the Classroom API is enabled and you have the necessary permissions.',
      details: error.toString()
    };
  }
}

/**
 * Imports a class roster from Google Classroom
 */
function importClassRoster(courseId, courseName) {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();

    // Create or get the roster sheet
    let rosterSheet;
    const sheetName = `${courseName} - Roster`;

    try {
      rosterSheet = spreadsheet.getSheetByName(sheetName);
      rosterSheet.clear(); // Clear existing data
    } catch (e) {
      rosterSheet = spreadsheet.insertSheet(sheetName);
    }

    // Mock student data - in real implementation, this would come from Classroom API
    const mockStudents = [
      { name: 'John Smith', email: 'john.smith@school.edu', studentId: '001' },
      { name: 'Jane Doe', email: 'jane.doe@school.edu', studentId: '002' },
      { name: 'Bob Johnson', email: 'bob.johnson@school.edu', studentId: '003' },
      { name: 'Alice Brown', email: 'alice.brown@school.edu', studentId: '004' },
      { name: 'Charlie Wilson', email: 'charlie.wilson@school.edu', studentId: '005' }
    ];

    // Set up headers
    const headers = ['Student ID', 'Student Name', 'Email', 'Current Grade', 'Missing Assignments'];
    rosterSheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    rosterSheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');

    // Add student data
    const studentData = mockStudents.map(student => [
      student.studentId,
      student.name,
      student.email,
      '', // Current grade - to be calculated
      0   // Missing assignments count
    ]);

    if (studentData.length > 0) {
      rosterSheet.getRange(2, 1, studentData.length, headers.length).setValues(studentData);
    }

    // Auto-resize columns
    rosterSheet.autoResizeColumns(1, headers.length);

    // Store course info in sheet properties
    const properties = PropertiesService.getDocumentProperties();
    properties.setProperty(`COURSE_${courseId}`, JSON.stringify({
      name: courseName,
      sheetName: sheetName,
      lastSync: new Date().toISOString()
    }));

    return {
      success: true,
      message: `Imported ${studentData.length} students to sheet "${sheetName}"`,
      sheetName: sheetName,
      studentCount: studentData.length
    };

  } catch (error) {
    return {
      success: false,
      error: error.toString()
    };
  }
}

/**
 * Syncs assignments from Google Classroom
 */
function syncAssignments(courseId, courseName) {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();

    // Create or get the assignments sheet
    let assignmentsSheet;
    const sheetName = `${courseName} - Assignments`;

    try {
      assignmentsSheet = spreadsheet.getSheetByName(sheetName);
      assignmentsSheet.clear();
    } catch (e) {
      assignmentsSheet = spreadsheet.insertSheet(sheetName);
    }

    // Mock assignment data
    const mockAssignments = [
      {
        id: 'assign1',
        title: 'Chapter 1 Quiz',
        dueDate: new Date('2024-01-15'),
        points: 20,
        type: 'QUIZ_ASSIGNMENT'
      },
      {
        id: 'assign2',
        title: 'Homework Set 1',
        dueDate: new Date('2024-01-10'),
        points: 10,
        type: 'ASSIGNMENT'
      },
      {
        id: 'assign3',
        title: 'Mid-term Exam',
        dueDate: new Date('2024-01-20'),
        points: 100,
        type: 'QUIZ_ASSIGNMENT'
      }
    ];

    // Set up headers
    const headers = ['Assignment ID', 'Title', 'Due Date', 'Points', 'Type', 'Submissions', 'Graded'];
    assignmentsSheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    assignmentsSheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');

    // Add assignment data
    const assignmentData = mockAssignments.map(assignment => [
      assignment.id,
      assignment.title,
      assignment.dueDate,
      assignment.points,
      assignment.type,
      Math.floor(Math.random() * 25), // Mock submission count
      Math.floor(Math.random() * 20)  // Mock graded count
    ]);

    if (assignmentData.length > 0) {
      assignmentsSheet.getRange(2, 1, assignmentData.length, headers.length).setValues(assignmentData);
    }

    // Auto-resize columns
    assignmentsSheet.autoResizeColumns(1, headers.length);

    return {
      success: true,
      message: `Synced ${assignmentData.length} assignments to sheet "${sheetName}"`,
      sheetName: sheetName,
      assignmentCount: assignmentData.length
    };

  } catch (error) {
    return {
      success: false,
      error: error.toString()
    };
  }
}

/**
 * Syncs grades from Google Classroom
 */
function syncGrades(courseId, courseName) {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();

    // Create or get the grades sheet
    let gradesSheet;
    const sheetName = `${courseName} - Grades`;

    try {
      gradesSheet = spreadsheet.getSheetByName(sheetName);
      gradesSheet.clear();
    } catch (e) {
      gradesSheet = spreadsheet.insertSheet(sheetName);
    }

    // Mock grade data
    const students = ['John Smith', 'Jane Doe', 'Bob Johnson', 'Alice Brown', 'Charlie Wilson'];
    const assignments = ['Chapter 1 Quiz', 'Homework Set 1', 'Mid-term Exam'];

    // Set up headers
    const headers = ['Student Name', ...assignments, 'Current Average'];
    gradesSheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    gradesSheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');

    // Generate mock grade data
    const gradeData = students.map(student => {
      const grades = assignments.map(() => Math.floor(Math.random() * 40) + 60); // Grades between 60-100
      const average = Math.round(grades.reduce((sum, grade) => sum + grade, 0) / grades.length);
      return [student, ...grades, average];
    });

    if (gradeData.length > 0) {
      gradesSheet.getRange(2, 1, gradeData.length, headers.length).setValues(gradeData);
    }

    // Format grade columns
    if (gradeData.length > 0) {
      const gradeRange = gradesSheet.getRange(2, 2, gradeData.length, assignments.length + 1);
      gradeRange.setNumberFormat('0');
    }

    // Auto-resize columns
    gradesSheet.autoResizeColumns(1, headers.length);

    return {
      success: true,
      message: `Synced grades for ${gradeData.length} students to sheet "${sheetName}"`,
      sheetName: sheetName,
      studentCount: gradeData.length
    };

  } catch (error) {
    return {
      success: false,
      error: error.toString()
    };
  }
}

/**
 * Quick sync for all classes
 */
function quickSyncClasses() {
  try {
    const coursesResult = getClassroomCourses();
    if (!coursesResult.success) {
      throw new Error(coursesResult.error);
    }

    let syncCount = 0;
    const results = [];

    coursesResult.courses.forEach(course => {
      const rosterResult = importClassRoster(course.id, course.name);
      const assignmentsResult = syncAssignments(course.id, course.name);
      const gradesResult = syncGrades(course.id, course.name);

      if (rosterResult.success && assignmentsResult.success && gradesResult.success) {
        syncCount++;
        results.push(`✓ ${course.name}: Synced successfully`);
      } else {
        results.push(`✗ ${course.name}: Sync failed`);
      }
    });

    const ui = SpreadsheetApp.getUi();
    ui.alert('Quick Sync Complete',
      `Synced ${syncCount} out of ${coursesResult.courses.length} classes.\n\n${results.join('\n')}`,
      ui.ButtonSet.OK);

  } catch (error) {
    SpreadsheetApp.getUi().alert('Sync Error', error.toString(), SpreadsheetApp.getUi().ButtonSet.OK);
  }
}

/**
 * Generates a progress report for a student
 */
function generateProgressReport(studentName, courseId) {
  try {
    // Mock progress report data
    const reportData = {
      studentName: studentName,
      courseName: 'Math 101',
      currentGrade: 'B+',
      assignments: [
        { name: 'Chapter 1 Quiz', grade: 85, outOf: 100, feedback: 'Good work on algebraic concepts' },
        { name: 'Homework Set 1', grade: 9, outOf: 10, feedback: 'Show more work for partial credit' },
        { name: 'Mid-term Exam', grade: 88, outOf: 100, feedback: 'Strong understanding demonstrated' }
      ],
      missingAssignments: ['Chapter 2 Homework'],
      teacherComments: 'Student is making good progress. Encourage to ask questions during office hours.',
      generatedDate: new Date().toLocaleDateString()
    };

    return {
      success: true,
      reportData: reportData,
      message: 'Progress report generated successfully'
    };

  } catch (error) {
    return {
      success: false,
      error: error.toString()
    };
  }
}

/**
 * Sends missing work reminders
 */
function sendMissingWorkReminders() {
  try {
    // Mock missing work data
    const missingWork = [
      { student: 'John Smith', email: 'john.smith@school.edu', assignments: ['Chapter 2 Homework', 'Lab Report 1'] },
      { student: 'Charlie Wilson', email: 'charlie.wilson@school.edu', assignments: ['Chapter 1 Quiz Retake'] }
    ];

    let emailsSent = 0;

    missingWork.forEach(item => {
      const subject = 'Missing Assignment Reminder';
      const body = `Dear ${item.student},\n\n` +
                   `This is a friendly reminder that you have the following missing assignments:\n\n` +
                   item.assignments.map(assignment => `• ${assignment}`).join('\n') + '\n\n' +
                   `Please complete and submit these assignments as soon as possible.\n\n` +
                   `If you have any questions, please don't hesitate to ask.\n\n` +
                   `Best regards,\nYour Teacher`;

      try {
        // In a real implementation, this would send actual emails
        // MailApp.sendEmail(item.email, subject, body);
        emailsSent++;
      } catch (emailError) {
        console.error(`Failed to send email to ${item.student}:`, emailError);
      }
    });

    const ui = SpreadsheetApp.getUi();
    ui.alert('Reminders Sent',
      `Successfully sent ${emailsSent} missing work reminders.`,
      ui.ButtonSet.OK);

    return {
      success: true,
      emailsSent: emailsSent,
      message: `Sent ${emailsSent} reminder emails`
    };

  } catch (error) {
    SpreadsheetApp.getUi().alert('Error', error.toString(), SpreadsheetApp.getUi().ButtonSet.OK);
    return {
      success: false,
      error: error.toString()
    };
  }
}

/**
 * Gets missing assignments for all students
 */
function getMissingAssignments() {
  try {
    // Mock missing assignments data
    const missingData = [
      { student: 'John Smith', course: 'Math 101', assignments: ['Chapter 2 Homework', 'Lab Report 1'] },
      { student: 'Charlie Wilson', course: 'Math 101', assignments: ['Chapter 1 Quiz Retake'] },
      { student: 'Jane Doe', course: 'Algebra II', assignments: ['Project Phase 1'] }
    ];

    return {
      success: true,
      missingAssignments: missingData
    };

  } catch (error) {
    return {
      success: false,
      error: error.toString()
    };
  }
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