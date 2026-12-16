import { Buffer } from "node:buffer";
import { Router } from "../lib/router";
import { getSignedUrl, downloadFile } from "../lib/storage";
import { db } from "../supabase";

export const documentsRouter = Router();

const STAFF_ROLES = ["Admin", "Manager", "Staff"];
const BUCKETS = ["pdfs", "catalog-images"];

/** เจ้าหน้าที่ดูได้ทุกเอกสาร / ผู้ใช้ทั่วไปดูได้เฉพาะเอกสารของใบเบิกตัวเอง */
async function canSeeDocument(user: { username: string; role: string }, bucket: string, path: string) {
  if (!BUCKETS.includes(bucket) || path.includes("..")) return false;
  if (bucket === "catalog-images" || STAFF_ROLES.includes(user.role)) return true;
  const { data } = await db
    .from("requisitions")
    .select("id,requisition_pdf_path,goods_issue_pdf_links")
    .eq("requested_by", user.username);
  return (data ?? []).some((r: any) => {
    if (r.requisition_pdf_path === path) return true;
    const raw = r.goods_issue_pdf_links;
    const gi = raw ? (typeof raw === "string" ? JSON.parse(raw) : raw) : [];
    return (gi as any[]).some((g) => g?.path === path);
  });
}

/**
 * เปิดดูเอกสารในบัคเก็ต (โดยเฉพาะ pdfs ที่เป็น private)
 * แปลง path -> signed URL แล้ว redirect ไปยังไฟล์จริง
 * ใช้โดยลิงก์ RequisitionPDFLink / GoodsIssuePDFLinks จาก frontend
 */
documentsRouter.get("/view", async (req, res) => {
  const bucket = (req.query.bucket as string) || "pdfs";
  const path = req.query.path as string;
  if (!path) return res.status(400).send("missing path");
  if (!(await canSeeDocument(req.user, bucket, path))) return res.status(404).send("ไม่พบเอกสาร");
  try {
    // ดาวน์โหลดเนื้อหาจริงแล้วเสิร์ฟด้วย content-type ที่ถูกต้อง (กันเบราว์เซอร์แสดงเป็นข้อความ)
    const { data, error } = await downloadFile(bucket, path);
    if (error || !data) return res.status(404).send("ไม่พบเอกสาร");
    const buf = Buffer.from(await data.arrayBuffer());
    const isHtml = path.toLowerCase().endsWith(".html") || path.toLowerCase().endsWith(".htm");
    res.setHeader("Content-Type", isHtml ? "text/html; charset=utf-8" : (data.type || "application/octet-stream"));
    res.setHeader("Content-Disposition", "inline");
    res.send(buf);
  } catch (e: any) {
    res.status(500).send("ไม่สามารถเปิดเอกสารได้: " + e.message);
  }
});

/** คืน signed URL เป็น JSON (กรณี frontend อยากได้ url ตรง ๆ) */
documentsRouter.get("/signed-url", async (req, res) => {
  const bucket = (req.query.bucket as string) || "pdfs";
  const path = req.query.path as string;
  if (!path) return res.status(400).json({ error: "missing path" });
  if (!(await canSeeDocument(req.user, bucket, path))) return res.status(404).json({ error: "ไม่พบเอกสาร" });
  const url = await getSignedUrl(bucket, path, 3600);
  res.json({ url });
});

/** ประวัติเอกสารของใบเบิก (ใบเบิก + ใบจ่ายทั้งหมด) */
documentsRouter.get("/requisition/:id", async (req, res) => {
  const { data: r } = await db
    .from("requisitions")
    .select("id,requested_by,requisition_pdf_path,goods_issue_pdf_links")
    .eq("id", req.params.id)
    .maybeSingle();
  if (!r || (!STAFF_ROLES.includes(req.user.role) && r.requested_by !== req.user.username)) {
    return res.status(404).json({ error: "ไม่พบใบเบิก" });
  }

  const view = (p: string) => `/api/documents/view?bucket=pdfs&path=${encodeURIComponent(p)}`;
  const raw = r.goods_issue_pdf_links;
  const gi = raw ? (typeof raw === "string" ? JSON.parse(raw) : raw) : [];
  res.json({
    requisitionForm: r.requisition_pdf_path ? view(r.requisition_pdf_path) : null,
    goodsIssues: (gi as any[]).map((g) => ({ ...g, url: g.path ? view(g.path) : null })),
  });
});
