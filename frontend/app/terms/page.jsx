import React from "react";
import Link from "next/link";
import { LegalPage, LegalSection } from "../../components/LegalPage";
import { LEGAL, contactLine } from "../../lib/legal";

export const metadata = {
  title: `Terms of Service · ${LEGAL.product}`,
  description: `The terms for using ${LEGAL.product}.`,
};

export default function TermsPage() {
  const who = LEGAL.operator || LEGAL.product;
  return (
    <LegalPage
      title="Terms of Service"
      intro={`These terms cover your use of ${LEGAL.product}, run by ${who} ("we", "us"). By creating an account or using ${LEGAL.product}, you agree to them.`}
    >
      <LegalSection title="Your account">
        <ul>
          <li>Give accurate details and keep your sign-in secure. You are responsible for what happens in your account.</li>
          <li>
            You must be allowed to act for the businesses you add, and to manage the social accounts and pages you
            connect.
          </li>
          <li>
            The owner of a business decides who joins its team and what they can do. Owners are responsible for their
            team&apos;s use of {LEGAL.product}.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="Your content">
        <p>
          You own the posts, images and other content you create or upload. You let us store, process and publish it
          only as needed to run {LEGAL.product} for you, for example to show it to your team and post it to the
          accounts you choose.
        </p>
        <p>
          You are responsible for what you publish, including making sure you have the rights to it and that it
          follows the law and each platform&apos;s rules.
        </p>
      </LegalSection>

      <LegalSection title="AI suggestions">
        <p>
          {LEGAL.product} can suggest posts, hashtags and campaign plans, and check drafts against your brand rules.
          Suggestions can be wrong or unsuitable, and brand checks can miss problems. Read and approve everything
          before it is published: what you publish is your decision.
        </p>
      </LegalSection>

      <LegalSection title="Connected platforms">
        <p>
          Publishing depends on Facebook, Instagram, Google Business Profile and the other platforms you connect.
          Their own terms apply to your use of them. They can change or limit what they allow, which can stop a
          feature working, and we aren&apos;t responsible for their services.
        </p>
      </LegalSection>

      <LegalSection title="Acceptable use">
        <p>Don&apos;t use {LEGAL.product} to:</p>
        <ul>
          <li>publish anything illegal, misleading, hateful or harassing, or spam;</li>
          <li>post to accounts you aren&apos;t allowed to manage;</li>
          <li>break, overload or get around the security of the service;</li>
          <li>copy or resell the service without our permission.</li>
        </ul>
        <p>We may suspend or close accounts that break these terms.</p>
      </LegalSection>

      <LegalSection title="Availability and changes">
        <p>
          We work to keep {LEGAL.product} running and improving, but we can&apos;t promise it will always be
          available or free of errors, and features may change. We provide it &quot;as is&quot;, as far as the law
          allows.
        </p>
      </LegalSection>

      <LegalSection title="Liability">
        <p>
          As far as the law allows, we aren&apos;t liable for indirect or consequential losses, such as lost profits,
          lost data or harm to reputation, arising from your use of {LEGAL.product} or of the platforms it connects
          to. Nothing in these terms limits rights you have that can&apos;t be limited by law.
        </p>
      </LegalSection>

      <LegalSection title="Ending your use">
        <p>
          You can stop using {LEGAL.product} at any time and ask us to delete your data, as described in our{" "}
          <Link href="/privacy#data-deletion">Privacy Policy</Link>.
        </p>
      </LegalSection>

      <LegalSection title="Changes and contact">
        <p>
          We may update these terms. If we do, we will change the date above, and tell you in the app if the change
          is significant. Questions? Please {contactLine()}.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
