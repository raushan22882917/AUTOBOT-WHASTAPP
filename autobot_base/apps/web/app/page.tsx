import Link from "next/link";

export default function Home() {
  return (
    <>
      <h1>Agentbase</h1>
      <p>AI agents trained on your content.</p>
      <p><Link href="/signup">Create an account</Link> · <Link href="/login">Log in</Link></p>
    </>
  );
}
