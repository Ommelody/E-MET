export type Role = "Admin" | "Manager" | "Staff" | "User";

export interface User {
  username: string;
  name: string;
  department: string;
  role: Role;
  /** โหมดฐานข้อมูลที่เข้าสู่ระบบ */
  env?: "production" | "demo";
}

export interface RegisterPayload {
  username: string;
  password: string;
  name: string;
  department: string;
  role?: Role;
}
