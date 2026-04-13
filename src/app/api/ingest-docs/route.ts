// POST /api/ingest-docs — re-index all files in documents/
// Call this whenever you add or update FSD / LAM XML files.

import { NextResponse } from "next/server";
import { ingestDocuments } from "@/lib/rag";

export async function POST() {
  try {
    const result = await ingestDocuments();
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
  }
}
