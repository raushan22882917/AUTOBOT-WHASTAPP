export const metadata = { title: "DPDP Act information | Agentbase" };
export default function Dpdp() {
  return (<>
    <h1>Digital Personal Data Protection Act, 2023</h1>
    <p>Template for workspace owners who act as Data Fiduciaries. This is operational information, not legal advice; have counsel adapt it before use.</p>
    <h2>What the platform helps you do</h2>
    <ul>
      <li><b>Notice and consent:</b> show your own notice inside your site or chat greeting; the widget records no personal data until a visitor sends a message.</li>
      <li><b>Access and erasure:</b> export everything held about a contact, or erase it across conversations, leads and linked records, and receive a receipt that contains only hashed identifiers (Settings → Privacy).</li>
      <li><b>Retention:</b> automatically delete conversations after a period you choose.</li>
      <li><b>Minimisation:</b> redact Aadhaar numbers (checksum-verified), PAN, GSTIN, UPI IDs, IFSC codes, phone numbers, emails and card numbers before storage and before text reaches a model vendor.</li>
      <li><b>Security safeguards:</b> tenant isolation, encrypted secrets, hashed credentials, audit logging.</li>
    </ul>
    <h2>What you must provide</h2>
    <ul>
      <li>A grievance redressal contact for Data Principals (name and email): <b>[add your Grievance Officer details]</b>.</li>
      <li>Your privacy notice and the lawful basis for processing.</li>
      <li>Agreements with processors you connect (hosting provider, model vendors). Customer data is not used by Agentbase to train models.</li>
      <li>Breach-notification procedure and cross-border transfer assessment for any model vendor outside India.</li>
    </ul>
    <h2>Children</h2><p>If your audience includes children, obtain verifiable parental consent and avoid tracking or behavioural monitoring; the platform does not do either by default.</p>
  </>);
}
