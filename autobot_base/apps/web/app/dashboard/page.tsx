"use client";
import { useEffect, useState } from "react";

interface Workspace { id: string; name: string; slug: string; role: string }

export default function Dashboard() {
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
  useEffect(() => {
    void fetch("/api/v1/workspaces").then(async (r) => {
      if (r.status === 401) { window.location.href = "/login"; return; }
      setWorkspaces(((await r.json()) as { data: Workspace[] }).data);
    });
  }, []);
  if (!workspaces) return <p>Loading…</p>;
  return (
    <>
      <h1>Workspaces</h1>
      {workspaces.length === 0 ? <p>No workspaces yet.</p> : <ul>{workspaces.map((w) => <li key={w.id}>{w.name} <small>({w.role})</small></li>)}</ul>}
    </>
  );
}
