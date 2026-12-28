import InfoPage from "@/components/InfoPage";

export const metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <InfoPage title="404 — No such page">
      <p>THIS ADDRESS DOES NOT MATCH ANY DESK. IT MAY HAVE MOVED, OR THE LINK HAS A TYPO.</p>
      <p>FROM THE TERMINAL, TYPE <strong>DIR</strong> TO SEE EVERY DESK.</p>
    </InfoPage>
  );
}
