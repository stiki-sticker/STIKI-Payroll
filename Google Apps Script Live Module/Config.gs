const APP_CONFIG = Object.freeze({
  APP_NAME: "STIKI Payroll",
  TIME_ZONE: "Asia/Manila",

  ROLES: Object.freeze({
    DEVELOPER: "DEVELOPER",
    ADMIN: "ADMIN",
    EMPLOYEE: "EMPLOYEE"
  }),

  ACCOUNT_STATUS: Object.freeze({
    ACTIVE: "ACTIVE",
    INACTIVE: "INACTIVE",
    LOCKED: "LOCKED"
  }),

  // Employment classification is separate from Employment_Type and Status.
  EMPLOYMENT_CATEGORIES: Object.freeze([
    "TRAINEE",
    "PROBATIONARY",
    "REGULAR",
    "CASUAL",
    "PROJECT_BASED",
    "INTERN_OJT",
    "CONSULTANT",
    "OTHER"
  ]),

  AUTH: Object.freeze({
    SESSION_HOURS: 8,
    MAX_LOGIN_ATTEMPTS: 5,
    LOCKOUT_MINUTES: 15,
    REQUIRE_EMAIL_VERIFICATION: true
  }),

  SHEETS: Object.freeze({
    USERS: "Users",
    EMPLOYEES: "Employees",
    DEPARTMENTS: "Departments",
    POSITIONS: "Positions",
    ATTENDANCE: "Attendance",
    ATTENDANCE_EVENTS: "Attendance_Events",
    ATTENDANCE_IMPORT_BATCHES: "Attendance_Import_Batches",
    ATTENDANCE_IMPORT_BATCH_ROWS: "Attendance_Import_Batch_Rows",
    ATTENDANCE_DEVICES: "Attendance_Devices",
    BIOMETRIC_MAPPINGS: "Biometric_Mappings",
    ATTENDANCE_ADJUSTMENTS: "Attendance_Adjustments",
    SHIFTS: "Shifts",
    SHIFT_ASSIGNMENTS: "Shift_Assignments",
    WORK_SCHEDULES: "Work_Schedules",
    LEAVE_RECORDS: "Leave_Records",
    PAYROLL: "Payroll",
    PAYROLL_DETAILS: "Payroll_Details",
    DEDUCTIONS: "Deductions",
    ALLOWANCES: "Allowances",
    HOLIDAYS: "Holidays",
    SETTINGS: "Settings",
    AUDIT_LOGS: "Audit_Logs",
    SESSIONS: "Sessions",
    ARCHIVE_INDEX: "Archive_Index",
    ARCHIVE_RUN_LOG: "Archive_Run_Log"
  })
});

const SHEET_HEADERS = Object.freeze({
  Users: [
    "User_ID", "Google_Email", "Employee_ID", "Role", "Status",
    "Created_At", "Created_By", "Password_Hash", "Password_Salt",
    "Must_Change_Password", "Failed_Login_Attempts", "Locked_Until",
    "Last_Login_At", "Updated_At", "Firebase_UID", "Email",
    "Email_Verified", "Can_Edit_Employees", "Account_Generation"
  ],

  Employees: [
    "Employee_ID", "First_Name", "Middle_Name", "Last_Name",
    "Email", "Mobile", "Department_ID", "Position_ID",
    "Employment_Type", "Hire_Date", "Basic_Salary", "Status",
    "Created_At", "Updated_At", "Permanently_Deleted_At",
    "Employment_Category", "Last_Working_Day", "Employment_Details_Status"
  ],

  Departments: [
    "Department_ID", "Department_Name", "Status"
  ],

  Positions: [
    "Position_ID", "Position_Title", "Department_ID", "Status"
  ],

  // Retained for compatibility with existing payroll functions.
  Attendance: [
    "Attendance_ID", "Employee_ID", "Work_Date", "Time_In",
    "Time_Out", "Hours_Worked", "Status", "Remarks", "Created_At"
  ],

  // Append-only source ledger for personal and kiosk clocking events.
  Attendance_Events: [
    "Event_ID", "Request_ID", "Employee_ID", "Event_Type",
    "Event_At", "Work_Date", "Source", "Device_ID",
    "Actor_User_ID", "Notes", "Created_At",
    "Import_Batch_ID", "Source_File_Name", "Source_File_SHA256",
    "Source_Sheet", "Source_Row", "Source_Evidence_JSON"
  ],

  Attendance_Import_Batches: [
    "Batch_ID", "Source_System", "Device_ID", "Period_Start", "Period_End",
    "Status", "Preview_Fingerprint", "Source_Files_JSON", "Submitted_By",
    "Submitted_At", "Approved_By", "Approved_At", "Rejected_By", "Rejected_At",
    "Rejection_Reason", "Committed_By", "Committed_At", "Event_Count",
    "Duplicate_Count", "Failure_Details_JSON"
  ],

  Attendance_Import_Batch_Rows: [
    "Import_Row_ID", "Batch_ID", "Sequence", "Employee_ID",
    "Biometric_User_ID", "Work_Date", "Event_Type", "Event_At",
    "Request_ID", "Source_File_Name", "Source_File_SHA256", "Source_Sheet",
    "Source_Row", "Source_Evidence_JSON", "Status", "Event_ID", "Result_Note"
  ],

  Attendance_Devices: [
    "Device_ID", "Device_Name", "Device_Type", "Location",
    "Status", "Device_Token_Hash", "Created_At", "Created_By",
    "Last_Seen_At"
  ],

  Biometric_Mappings: [
    "Mapping_ID", "Device_ID", "Biometric_User_ID", "Employee_ID",
    "Effective_From", "Effective_To", "Status", "Created_By",
    "Created_At", "Updated_By", "Updated_At"
  ],

  Attendance_Adjustments: [
    "Adjustment_ID", "Employee_ID", "Work_Date", "Field_Name",
    "Previous_Value", "Requested_Value", "Reason", "Status",
    "Requested_By", "Reviewed_By", "Reviewed_At", "Created_At"
  ],

  Shifts: [
    "Shift_ID", "Shift_Name", "Start_Time", "End_Time",
    "Break_Minutes", "Grace_Minutes", "Status",
    "Created_At", "Updated_At"
  ],

  Shift_Assignments: [
    "Assignment_ID", "Employee_ID", "Shift_ID", "Effective_From",
    "Effective_To", "Status", "Created_At", "Created_By"
  ],

  Work_Schedules: [
    "Schedule_ID", "Employee_ID", "Work_Date", "Day_Type", "Shift_ID",
    "Status", "Notes", "Created_At", "Created_By", "Updated_At", "Updated_By"
  ],

  Leave_Records: [
    "Leave_ID", "Employee_ID", "Leave_Type", "Start_Date",
    "End_Date", "Days", "Reason", "Approval_Status",
    "Approved_By", "Created_At"
  ],

  Payroll: [
    "Payroll_ID", "Period_Start", "Period_End", "Pay_Date",
    "Status", "Total_Gross", "Total_Deductions", "Total_Net",
    "Processed_By", "Processed_At"
  ],

  Payroll_Details: [
    "Payroll_Detail_ID", "Payroll_ID", "Employee_ID",
    "Basic_Pay", "Overtime_Pay", "Allowances", "Gross_Pay",
    "Deductions", "Net_Pay"
  ],

  Deductions: [
    "Deduction_ID", "Employee_ID", "Deduction_Type", "Amount",
    "Effective_From", "Effective_To", "Status"
  ],

  Allowances: [
    "Allowance_ID", "Employee_ID", "Allowance_Type", "Amount",
    "Effective_From", "Effective_To", "Status"
  ],

  Holidays: [
    "Holiday_ID", "Holiday_Date", "Holiday_Name",
    "Holiday_Type", "Region", "Status"
  ],

  Settings: [
    "Setting_Key", "Setting_Value", "Description"
  ],

  Audit_Logs: [
    "Log_ID", "Timestamp", "Actor_User_ID", "Actor_Role",
    "Action", "Entity_Type", "Entity_ID", "Details"
  ],

  Sessions: [
    "Session_ID", "Token_Hash", "User_ID",
    "Created_At", "Expires_At", "Revoked_At", "Account_Generation"
  ],

  // Archive metadata only; archived source rows live in a separate spreadsheet.
  Archive_Index: [
    "Archive_ID", "Data_Category", "Source_Sheet", "Archive_Spreadsheet_ID",
    "Archive_Sheet_Name", "Period_Start", "Period_End", "Record_Count",
    "Archived_At", "Archived_By", "Verification_Status", "Notes"
  ],

  Archive_Run_Log: [
    "Run_ID", "Job_Name", "Started_At", "Completed_At", "Status",
    "Records_Copied", "Records_Removed", "Archive_Spreadsheet_ID",
    "Details"
  ]
});
