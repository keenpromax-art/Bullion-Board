import InfoPage from "@/components/InfoPage";
import { FAQ, pageMeta, SITE_DESC, SITE_NAME, SITE_URL } from "@/lib/site";

export const metadata = pageMeta("/about");

const LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebApplication", name: SITE_NAME, url: SITE_URL, description: SITE_DESC,
      applicationCategory: "FinanceApplication", operatingSystem: "Any", browserRequirements: "Requires JavaScript",
      offers: { "@type": "Offer", price: "0", priceCurrency: "INR" },
    },
    { "@type": "FAQPage", mainEntity: FAQ.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
  ],
};

export default function About() {
  return (
    <InfoPage title="About Bullion Board">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(LD).replace(/</g, "\\u003c") }} />
      <p>{SITE_DESC}</p>
      {FAQ.map(([q, a]) => (
        <section key={q}>
          <h2>{q}</h2>
          <p>{a}</p>
        </section>
      ))}
    </InfoPage>
  );
}
