export type EmployeeStatus = "Active" | "Inactive";
export type AccessRole = "Admin" | "Manager" | "Dev";
export type ComponentType = "ADD" | "DEDUCT";
export type PayFrequency =
  | "Daily"
  | "Per Pay Period"
  | "First Cutoff"
  | "Second Cutoff"
  | "Monthly"
  | "Once";
export type HolidayType = "Regular" | "Special";
export type HolidayRule = "Additional Compensation" | "Early Dismissal (3:30 PM Out)";

export interface Employee {
  "Employee ID": number;
  Name: string;
  Role: number;
  Base_Schedule: string;
  Status: EmployeeStatus;
}

export interface AccessRecord {
  TimeStamp: string;
  Access: AccessRole;
  Email: string;
  "Employee ID"?: string;
  Password?: string;
}

export interface SettingRecord {
  Parameter:
    | "SSS_Rate"
    | "PhilHealth_Rate"
    | "PagIBIG_Rate"
    | "OT_Multiplier"
    | string;
  Value: number;
}

export interface TimeEntry {
  ID: string | number;
  "Employee ID": number;
  "Time Entry": string; // "YYYY-MM-DD HH:mm:ss"
}

export interface TimeEntryDispute {
  Date: string;
  "Employee ID": number;
  "Time Entry 1"?: string | null;
  "Time Entry 2"?: string | null;
  "Time Entry 3"?: string | null;
  "Time Entry 4"?: string | null;
  "Time Entry 5"?: string | null;
  "Time Entry 6"?: string | null;
  Remarks: "Correction" | "LEAVE" | string;
}

export interface OvertimeRecord {
  "Employee ID": number;
  Date: string;
  Hours: number;
}

export interface ScheduleTemplate {
  "Schedule ID": string;
  Monday: string | null;
  Tuesday: string | null;
  Wednesday: string | null;
  Thursday: string | null;
  Friday: string | null;
  Saturday: string | null;
  Sunday: string | null;
  "Grace Period": number | null;
}

export interface ScheduleHistory {
  "Employee ID": number;
  "Schedule ID": string;
  Effective_From: string;
  Effective_To: string;
}

export interface CustomBreak {
  "Employee ID": number;
  "Break 1 Mins": number;
  "Break 2 Mins": number;
  Effective_From: string;
  Effective_To: string;
}

export interface HolidayRecord {
  Date: string;
  "Holiday Name": string;
  Type: HolidayType;
  Rule?: HolidayRule | string;
}

export interface PayComponent {
  Component_Name: string;
  Type: ComponentType;
  Default_Frequency: PayFrequency;
  Description: string | null;
}

export interface CompensationItem {
  "Employee ID": number;
  Type: ComponentType;
  Description: string;
  Amount: number;
  Frequency: PayFrequency;
  Effective_Date: string;
}

export interface GeneratedPayrollRecord {
  TimeStamp: string;
  SSID: string;
  actionBy: string;
}

export interface UpdateTracker {
  Table: string;
  UpdatedBy: string;
  TimeStamp: string;
}

export interface AuditLog {
  TimeStamp: string;
  ActionBy: string;
  Type: string;
  Data: string;
}
