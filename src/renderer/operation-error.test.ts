import { describe, expect, it } from 'vitest';
import { operationError } from './operation-error';

describe('operationError', () => {
  it("shows the launcher's own Thai errors without Electron's IPC prefix", () => {
    const ipcError = new Error("Error invoking remote method 'instances:create': Error: ชื่อ Instance ต้องยาว 1–40 ตัวอักษร");
    expect(operationError(ipcError, 'สร้างไม่สำเร็จ')).toBe('ชื่อ Instance ต้องยาว 1–40 ตัวอักษร');
    expect(operationError(new Error('ไฟล์ sodium.jar ที่ดาวน์โหลดมาไม่ตรง checksum'))).toBe('ไฟล์ sodium.jar ที่ดาวน์โหลดมาไม่ตรง checksum');
    expect(operationError(new Error('Something unexpected'), 'สร้างไม่สำเร็จ')).toBe('สร้างไม่สำเร็จ');
  });
});
