import { db, clientFor } from "../supabase";
import { currentEnv, type DbEnv } from "./dbEnv";

/**
 * ที่เก็บไฟล์ (ใบงาน PDF / รูปภาพพัสดุ) — ตั้งค่าแยกตามโหมดได้ในเมนู "การเชื่อมต่อระบบ"
 * โค้ดส่วนอื่นใช้ชื่อบัคเก็ตตามตรรกะ "pdfs" / "catalog-images" เสมอ แล้วไฟล์นี้แปลงเป็นบัคเก็ต/โปรเจกต์จริง
 * ค่าเริ่มต้น: Storage ของโปรเจกต์ Supabase เดียวกับฐานข้อมูล บัคเก็ต pdfs และ catalog-images
 */
export const DEFAULT_BUCKETS = { docs: "pdfs", images: "catalog-images" } as const;

export interface StorageTarget {
  /** ว่าง = ใช้ Storage ของฐานข้อมูลโหมดนั้น */
  url: string;
  key: string;
  docsBucket: string;
  imagesBucket: string;
}
const targets: Partial<Record<DbEnv, StorageTarget>> = {};
export function setStorageTarget(env: DbEnv, t: StorageTarget) {
  targets[env] = t;
}

function storageClient(t?: StorageTarget) {
  return t?.url && t?.key ? clientFor(t.url, t.key).storage : db.storage;
}
/** แปลงบัคเก็ตตามตรรกะ -> บัคเก็ตจริงของโหมดปัจจุบัน */
export function bucketApi(bucket: string) {
  const t = targets[currentEnv()];
  const name = bucket === DEFAULT_BUCKETS.docs ? t?.docsBucket || bucket : bucket === DEFAULT_BUCKETS.images ? t?.imagesBucket || bucket : bucket;
  return storageClient(t).from(name);
}

/** อัปโหลดไฟล์ (upsert) แล้วคืน path */
export async function uploadFile(bucket: string, path: string, body: Buffer | Uint8Array | Blob, contentType: string) {
  const { error } = await bucketApi(bucket).upload(path, body, { contentType, upsert: true });
  if (error) throw new Error(error.message);
  return path;
}

/** ดาวน์โหลดไฟล์ */
export async function downloadFile(bucket: string, path: string) {
  return bucketApi(bucket).download(path);
}

/** signed URL (สำหรับ bucket private เช่น pdfs) */
export async function getSignedUrl(bucket: string, path: string, expiresIn = 3600): Promise<string | null> {
  const { data, error } = await bucketApi(bucket).createSignedUrl(path, expiresIn);
  if (error || !data) return getPublicUrl(bucket, path);
  return data.signedUrl;
}

/** public URL (สำหรับ bucket public เช่น catalog-images) */
export function getPublicUrl(bucket: string, path: string): string {
  return bucketApi(bucket).getPublicUrl(path).data.publicUrl;
}

export async function deleteFile(bucket: string, path: string) {
  try {
    await bucketApi(bucket).remove([path]);
  } catch {
    /* ignore */
  }
}
