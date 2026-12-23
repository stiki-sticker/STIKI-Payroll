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
    LEAVE_RECORDS: "Leave_Records",
    PAYROLL: "Payroll",
    PAYROLL_DETAILS: "Payroll_Details",
    DEDUCTIONS: "Deductions",
    ALLOWANCES: "Allowances",
    HOLIDAYS: "Holidays",
    SETTINGS: "Settings",
    AUDIT_LOGS: "Audit_Logs",
    SESSIONS: "Sessions"
  })
});

const SHEET_HEADERS = Object.freeze({
  Users: [
    "User_ID", "Google_Email", "Employee_ID", "Role", "Status",
    "Created_At", "Created_By", "Password_Hash", "Password_Salt",
    "Must_Change_Password", "Failed_Login_Attempts", "Locked_Until",
    "Last_Login_At", "Updated_At", "Firebase_UID", "Email",
    "Email_Verified", "Can_Edit_Employees"
  ],

  Employees: [
    "Employee_ID", "First_Name", "Middle_Name", "Last_Name",
    "Email", "Mobile", "Department_ID", "Position_ID",
    "Employment_Type", "Hire_Date", "Basic_Salary", "Status",
    "Created_At", "Updated_At"
  ],

  Departments: [
    "Department_ID", "Department_Name", "Status"
  ],

  Positions: [
    "Position_ID", "Position_Title", "Department_ID", "Status"
  ],

  Attendance: [
    "Attendance_ID", "Employee_ID", "Work_Date", "Time_In",
    "Time_Out", "Hours_Worked", "Status", "Remarks", "Created_At"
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
    "Created_At", "Expires_At", "Revoked_At"
  ]
});
