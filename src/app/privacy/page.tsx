import InfoPage, { Contact } from "@/components/InfoPage";
import { pageMeta } from "@/lib/site";

export const metadata = pageMeta("/privacy");

export default function Privacy() {
  return (
    <InfoPage title="Privacy Policy">
      <p>Last updated 25 December 2026.</p>
      <h2>The short version</h2>
      <p>There are no accounts. What you save stays in your own browser. We do not sell data, show ads or set tracking cookies.</p>
      <h2>What stays in your browser</h2>
      <p>Watchlists, portfolios, notes, alerts, chats, layouts, settings, uploaded books and any API keys you add. We cannot see or recover these. Clearing your browser removes them.</p>
      <p>If several people share a device, each can have a profile with its own data. A PIN hides a profile from the others, but it does not encrypt it. Someone with technical skill and access to the device could still read it.</p>
      <h2>What our server handles</h2>
      <ul>
        <li>The symbols and searches you ask for, so it can fetch the data.</li>
        <li>Your AI questions, the desk figures sent with them, and your own API key if you added one. They are passed on to answer you, and we do not store them.</li>
        <li>Your IP address, used for a few minutes to limit how often one visitor can call the server.</li>
        <li>Logs of which part of the server was called and when, without your search terms.</li>
        <li>Error reports from your browser: the message, the technical trace and the page. They carry no name and no identifier.</li>
      </ul>
      <h2>Only if you agree</h2>
      <p>If you choose ALLOW in the notice, we count page views and measure loading speed. If you choose NO THANKS, neither is sent. You can change this in Settings at any time.</p>
      <h2>Who else is involved</h2>
      <ul>
        <li>Our hosting company runs the server and keeps standard access logs.</li>
        <li>OpenRouter and the model provider it picks receive your AI questions. Free models may keep prompts or train on them, so do not type anything private.</li>
        <li>Data sources such as Yahoo Finance, NSE and FRED receive the symbol, not your identity.</li>
        <li>If you add a FRED key, our server passes it to FRED with your macro requests. We do not store the key or the FRED data.</li>
        <li>If a news page cannot be read directly, its address is sent to Jina Reader to fetch the text.</li>
        <li>If error tracking or alerts are switched on, error reports go to that service.</li>
        <li>The CFA study app and the PDF reader load from Cloudflare when you open them. The study app is a separate site.</li>
      </ul>
      <h2>Delete your data</h2>
      <p>Open <a href="/settings#delete">Settings</a> and choose DELETE EVERYTHING ON THIS DEVICE. It happens at once and cannot be undone. Take a backup first if you want to keep a copy.</p>
      <h2>Your rights and contact</h2>
      <p>You may ask what we hold about you, or ask us to correct or erase it. Write to: <Contact /></p>
    </InfoPage>
  );
}
