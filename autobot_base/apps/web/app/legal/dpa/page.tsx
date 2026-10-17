export const metadata = { title: "Data Processing Addendum | Agentbase" };
export default function Dpa() {
  return (<>
    <h1>Data Processing Addendum (template)</h1>
    <p>This page is a template to adapt with counsel before use. It describes how Agentbase processes personal data on behalf of workspace owners (controllers).</p>
    <h2>Roles</h2><p>The workspace owner is the controller; Agentbase (or the party hosting your instance) acts as processor and processes data only on documented instructions, i.e. to provide the service.</p>
    <h2>Security</h2><p>Tenant isolation via row-level security, encryption of secrets at rest, hashed credentials and API keys, signed webhooks, audit logging and rate limiting. See the security model in the repository documentation.</p>
    <h2>Data subject rights</h2><p>Export and verified deletion tools exist per contact and per workspace, and return receipts containing only hashed identifiers. Backups retain deleted data until they expire.</p>
    <h2>Retention</h2><p>Workspace owners configure conversation retention windows and optional PII redaction.</p>
    <h2>Training</h2><p>Customer data is not used by Agentbase to train models. Model vendors you connect are sub-processors; see <a href="/legal/subprocessors" style={{ textDecoration: "underline" }}>sub-processors</a>.</p>
  </>);
}
