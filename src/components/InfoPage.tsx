import Link from "next/link";
import { CONTACT_EMAIL } from "@/lib/site";

// Frame for the plain reading pages: about, privacy, terms, 404 and errors.
export default function InfoPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="container info-page" id="main">
      <div className="panel">
        <h1>{title}</h1>
        {children}
      </div>
      <nav className="toolbar" aria-label="Site">
        <Link href="/">TERMINAL</Link>
        <Link href="/home">PHONE VERSION</Link>
        <Link href="/about">ABOUT</Link>
        <Link href="/privacy">PRIVACY</Link>
        <Link href="/terms">TERMS</Link>
      </nav>
    </main>
  );
}

export function Contact() {
  return CONTACT_EMAIL ? <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> : <span>— (THE OPERATOR HAS NOT SET A CONTACT ADDRESS)</span>;
}
