import React from "react";
import Link from "next/link";
import { LegalPage, LegalSection } from "../../components/LegalPage";
import { LEGAL, contactLine } from "../../lib/legal";

export const metadata = {
  title: `Privacy Policy · ${LEGAL.product}`,
  description: `How ${LEGAL.product} collects, uses and protects your information.`,
};

export default function PrivacyPage() {
  const who = LEGAL.operator || LEGAL.product;
  return (
    <LegalPage
      title="Privacy Policy"
      intro={`${who} ("we", "us") runs ${LEGAL.product}, a tool that helps small businesses write, approve and publish social media posts. This policy explains what information we collect, why, who we share it with, and the choices you have.`}
    >
      <LegalSection title="Information we collect">
        <ul>
          <li>
            <strong>Your account:</strong> your name and email address, and your Google profile basics (name,
            email, picture) if you sign in with Google.
          </li>
          <li>
            <strong>Your business:</strong> the business profile you enter (name, type, what you offer, audience,
            tone, website address), and details we read from your public website when you connect it.
          </li>
          <li>
            <strong>Connected social accounts:</strong> when you connect Facebook, Instagram, Google Business Profile
            or another platform, we store the account or page name, its ID and the access token the platform gives us.
            With Meta this covers the Pages you choose (for example through the pages_show_list,
            pages_read_user_content and business_management permissions) and linked Instagram business accounts.
          </li>
          <li>
            <strong>Your content:</strong> the drafts, posts, images and videos you create or upload, campaign plans,
            schedules, approval notes, and the results of brand checks.
          </li>
          <li>
            <strong>Post results:</strong> engagement figures the platforms report for posts published through{" "}
            {LEGAL.product}, such as reactions, comments and shares.
          </li>
          <li>
            <strong>Your team:</strong> the people you invite, their roles and their activity on your business&apos;s
            posts.
          </li>
          <li>
            <strong>On your device:</strong> we keep your sign-in tokens, the business you last opened and your
            light or dark theme in your browser&apos;s local storage. We don&apos;t use advertising or tracking cookies.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="How we use it">
        <ul>
          <li>To run your account and your business&apos;s workspace, and to let your team work together.</li>
          <li>To publish, schedule and show the posts you ask us to, on the accounts you connected.</li>
          <li>To write suggested posts, hashtags and campaign plans, and to check drafts against your brand rules.</li>
          <li>To show how your published posts are doing.</li>
          <li>To keep the service secure, fix problems and improve it.</li>
        </ul>
        <p>We don&apos;t sell your information, and we don&apos;t use it for advertising.</p>
      </LegalSection>

      <LegalSection title="Who we share it with">
        <p>Only the services needed to run {LEGAL.product}:</p>
        <ul>
          <li>
            <strong>Social platforms you connect</strong> (Meta for Facebook and Instagram, Google Business Profile, and
            others you choose), to publish your posts and read their results.
          </li>
          <li>
            <strong>AI providers</strong> (OpenAI, Google Gemini and Groq), which receive the text needed to write or
            check a post, such as your idea, your business details and your draft.
          </li>
          <li>
            <strong>Hosting</strong>: Google Cloud runs the app and MongoDB Atlas stores its data.
          </li>
          <li>
            <strong>Google sign-in</strong>, if you use it to sign in.
          </li>
        </ul>
        <p>
          We may also share information when the law requires it, or to protect the rights and safety of our users
          and the service.
        </p>
      </LegalSection>

      <LegalSection title="How long we keep it">
        <p>
          We keep your information while your account is open. When you disconnect a social account we delete its
          access token. When you delete your account or ask us to delete your data, we remove it, except where the
          law requires us to keep something for longer.
        </p>
      </LegalSection>

      <LegalSection id="data-deletion" title="Deleting your data">
        <p>You can remove information yourself or ask us to:</p>
        <ul>
          <li>
            <strong>Disconnect a platform:</strong> open Social Accounts and disconnect it. You can also remove{" "}
            {LEGAL.product} from your Facebook settings under Apps and Websites.
          </li>
          <li>
            <strong>Delete posts and drafts:</strong> delete them in the Content Studio.
          </li>
          <li>
            <strong>Delete everything:</strong> to delete your account and all the data we hold about you, including
            anything received from Facebook or Instagram, {contactLine()} from the address you signed up with. We will
            confirm when it is done.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="Keeping it safe">
        <p>
          Information travels over encrypted connections, and only you, your team and the services above can reach
          it. No system is perfectly secure, so please tell us straight away if you think your account has been
          misused.
        </p>
      </LegalSection>

      <LegalSection title="Your rights">
        <p>
          Depending on where you live, you may have the right to see, correct, export or delete your information, or
          to object to how we use it. To ask, {contactLine()}.
        </p>
      </LegalSection>

      <LegalSection title="Children">
        <p>{LEGAL.product} is for businesses and isn&apos;t meant for anyone under 16.</p>
      </LegalSection>

      <LegalSection title="Changes and contact">
        <p>
          If we change this policy we will update the date above, and tell you in the app if the change is
          significant. Questions? Please {contactLine()}. See also our <Link href="/terms">Terms of Service</Link>.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
