import { NextRequest, NextResponse } from "next/server";

const NOMAD_URL = process.env.NOMAD_URL ?? "http://nomad.dev.rahi.co";
const NOMAD_TOKEN = process.env.NOMAD_TOKEN ?? "";

function nomadHeaders(): HeadersInit {
  return NOMAD_TOKEN ? { "X-Nomad-Token": NOMAD_TOKEN } : {};
}

interface NomadJob {
  ID: string;
  Name: string;
  Status: string;
  Type: string;
}

interface NomadAllocation {
  ID: string;
  ClientStatus: string;
  CreateTime: number;
  TaskStates: Record<string, { State: string }>;
}

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const action = searchParams.get("action");

  // List all jobs for the autocomplete dropdown
  if (action === "list") {
    try {
      const res = await fetch(`${NOMAD_URL}/v1/jobs`, { headers: nomadHeaders() });
      if (!res.ok) return NextResponse.json({ error: `Nomad error: ${res.status}` }, { status: 502 });
      const jobs: NomadJob[] = await res.json();
      const services = jobs
        .filter((j) => j.Type === "service")
        .map((j) => ({ id: j.ID, name: j.Name, status: j.Status }));
      return NextResponse.json(services);
    } catch (e) {
      return NextResponse.json({ error: String(e) }, { status: 500 });
    }
  }

  // Fetch logs for a specific service
  const service = searchParams.get("service");
  if (!service) {
    return NextResponse.json({ error: "service or action=list required" }, { status: 400 });
  }

  try {
    const jobsRes = await fetch(
      `${NOMAD_URL}/v1/jobs?prefix=${encodeURIComponent(service)}`,
      { headers: nomadHeaders() },
    );
    if (!jobsRes.ok) {
      return NextResponse.json({ error: `Nomad jobs API: ${jobsRes.status}` }, { status: 502 });
    }
    const jobs: NomadJob[] = await jobsRes.json();
    if (!jobs.length) {
      return NextResponse.json({ error: `No job found matching "${service}"` }, { status: 404 });
    }

    const jobId = jobs[0].ID;

    const allocsRes = await fetch(
      `${NOMAD_URL}/v1/job/${encodeURIComponent(jobId)}/allocations`,
      { headers: nomadHeaders() },
    );
    if (!allocsRes.ok) {
      return NextResponse.json({ error: `Nomad allocs API: ${allocsRes.status}` }, { status: 502 });
    }
    const allocs: NomadAllocation[] = await allocsRes.json();
    if (!allocs.length) {
      return NextResponse.json({ error: "No allocations found" }, { status: 404 });
    }

    const sorted = [...allocs].sort((a, b) => b.CreateTime - a.CreateTime);
    const alloc = sorted.find((a) => a.ClientStatus === "running") ?? sorted[0];
    const taskName = Object.keys(alloc.TaskStates ?? {})[0] ?? jobId;

    const logs =
      (await fetchLogs(alloc.ID, taskName, "stderr")) ||
      (await fetchLogs(alloc.ID, taskName, "stdout"));

    if (!logs) {
      return NextResponse.json({ error: "No logs available for this allocation" }, { status: 404 });
    }

    return NextResponse.json({
      logs,
      jobId,
      allocId: alloc.ID,
      taskName,
      clientStatus: alloc.ClientStatus,
    });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

async function fetchLogs(
  allocId: string,
  taskName: string,
  type: "stderr" | "stdout",
): Promise<string> {
  const url = `${NOMAD_URL}/v1/client/fs/logs/${allocId}?task=${encodeURIComponent(taskName)}&type=${type}&plain=true&origin=end&offset=50000&follow=false`;
  try {
    const res = await fetch(url, { headers: nomadHeaders() });
    if (!res.ok) return "";
    return await res.text();
  } catch {
    return "";
  }
}
