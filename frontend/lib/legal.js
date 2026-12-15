// Details shown on the Privacy and Terms pages. Fill in OPERATOR and
// CONTACT_EMAIL before the app is reviewed by Meta or opened to the public,
// and have both pages checked by someone qualified for your country.

export const LEGAL = {
  product: "SteadyPost",
  // Who runs SteadyPost (a person or registered company).
  operator: "",
  // Where people write about privacy, data deletion and these terms.
  contactEmail: "",
  effectiveDate: "15 December 2026",
};

/** How to reach us, or a note that the details are still to come. */
export function contactLine() {
  return LEGAL.contactEmail
    ? `email ${LEGAL.contactEmail}`
    : "use the contact details we will publish on this page";
}
