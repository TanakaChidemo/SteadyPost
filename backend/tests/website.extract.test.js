const fs = require("fs");
const path = require("path");
const { extractProfile } = require("../src/services/website/extractProfile");

const fixture = (name) => fs.readFileSync(path.join(__dirname, "fixtures/website", name), "utf8");

describe("extractProfile", () => {
  it("reads a full JSON-LD business from an @graph, ignoring broken blocks", () => {
    const result = extractProfile(fixture("full-jsonld.html"), "https://rosies.example/home");

    expect(result.found).toBe(true);
    expect(result.fields).toEqual({
      name: "Rosie's Bakery",
      description: null,
      address: {
        streetAddress: "12 Market Street",
        locality: "Leeds",
        region: "West Yorkshire",
        postalCode: "LS1 6DT",
        country: "GB",
        formatted: "12 Market Street, Leeds, West Yorkshire, LS1 6DT, GB",
      },
      hours: [
        { days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "07:30", closes: "17:00" },
        { days: ["Saturday"], opens: "08:00", closes: "14:00" },
      ],
      services: ["Celebration cakes", "Sourdough loaves", "Wedding cakes"],
      logo: "https://rosies.example/img/logo.png",
      contentFeedUrl: "https://rosies.example/blog/feed.xml",
    });
    expect(result.sources).toEqual({
      name: "json-ld",
      address: "json-ld",
      hours: "json-ld",
      services: "json-ld",
      logo: "json-ld",
      contentFeedUrl: "html",
    });
  });

  it("reads microdata, keeping nested items' properties out of the business", () => {
    const result = extractProfile(fixture("microdata.html"), "https://northside.example/");

    expect(result.found).toBe(true);
    expect(result.fields.name).toBe("Northside Plumbing");
    expect(result.fields.address).toEqual({
      streetAddress: "4 Canal Road",
      locality: "Manchester",
      region: null,
      postalCode: "M1 2AB",
      country: "GB",
      formatted: "4 Canal Road, Manchester, M1 2AB, GB",
    });
    expect(result.fields.hours).toEqual([
      { days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "08:00", closes: "18:00" },
      { days: ["Saturday"], opens: "09:00", closes: "12:00" },
    ]);
    expect(result.fields.services).toEqual(["Boiler repair", "Emergency call-outs"]);
    expect(result.fields.logo).toBe("https://cdn.northside.example/logo.svg");
    expect(result.sources.name).toBe("microdata");
  });

  it("falls back to Open Graph when there is no schema.org markup", () => {
    const result = extractProfile(fixture("og-only.html"), "https://kofis.example/");

    expect(result.found).toBe(true);
    expect(result.fields).toMatchObject({
      name: "Kofi's Barbers",
      address: null,
      hours: null,
      services: null,
      logo: "https://kofis.example/share.png",
      contentFeedUrl: "https://kofis.example/news.atom",
    });
    expect(result.sources).toMatchObject({ name: "open-graph", logo: "open-graph" });
  });

  it("reports nothing found for a page with no usable markup", () => {
    const result = extractProfile(fixture("none.html"), "https://plain.example/");

    expect(result.found).toBe(false);
    expect(result.fields).toEqual({
      name: null,
      description: null,
      address: null,
      hours: null,
      services: null,
      logo: null,
      contentFeedUrl: null,
    });
    expect(result.sources).toEqual({});
  });

  it("falls back to the title and icon for a single-page-app shell", () => {
    const html = `<!DOCTYPE html><html><head>
      <link rel="icon" type="image/svg+xml" href="/assets/pastreet-P.svg" />
      <title>pastreet</title>
      <script type="module" src="/assets/index.js"></script>
    </head><body><div id="root"></div></body></html>`;
    const result = extractProfile(html, "https://pastreet.shop/");

    expect(result.found).toBe(true);
    expect(result.fields).toMatchObject({ name: "pastreet", logo: "https://pastreet.shop/assets/pastreet-P.svg" });
    expect(result.sources).toEqual({ name: "html", logo: "html" });
  });

  it.each([
    ["Home | Rosie's Bakery", "Rosie's Bakery"],
    ["Kofi's Barbers – Home", "Kofi's Barbers"],
    ["Welcome! · Northside Plumbing", "Northside Plumbing"],
    ["Home", null],
    ["Welcome!", null],
  ])("takes the business name from the title %p", (title, name) => {
    expect(extractProfile(`<title>${title}</title>`, "https://x.example/").fields.name).toBe(name);
  });

  it("prefers markup over the title and icons", () => {
    const html = `<title>Home | Old Name</title><link rel="apple-touch-icon" href="/touch.png">
      <meta property="og:site_name" content="New Name"><meta property="og:image" content="/share.png">`;
    const { fields, sources } = extractProfile(html, "https://x.example/");
    expect(fields).toMatchObject({ name: "New Name", logo: "https://x.example/share.png" });
    expect(sources).toMatchObject({ name: "open-graph", logo: "open-graph" });
  });

  it("uses an apple-touch-icon as the logo, but not a favicon.ico", () => {
    expect(
      extractProfile('<link rel="apple-touch-icon" href="/touch.png">', "https://x.example/").fields.logo
    ).toBe("https://x.example/touch.png");
    expect(extractProfile('<link rel="icon" href="/favicon.ico">', "https://x.example/").fields.logo).toBeNull();
  });

  describe("description (Offer prefill, #04.1)", () => {
    const jsonLd = `<script type="application/ld+json">
      {"@context":"https://schema.org","@type":"OnlineStore","name":"Pastreet",
       "description":"  Buy from local sellers and collect from a nearby pickup point.  "}</script>`;
    const og = '<meta property="og:description" content="Local sellers, nearby pickup.">';
    const meta = '<meta name="description" content="Pastreet: shop local in Harare.">';

    it("reads the schema.org description first, tidying whitespace", () => {
      const { fields, sources } = extractProfile(jsonLd + og + meta, "https://pastreet.shop/");
      expect(fields.description).toBe("Buy from local sellers and collect from a nearby pickup point.");
      expect(sources.description).toBe("json-ld");
    });

    it("falls back to og:description", () => {
      const { fields, sources } = extractProfile(og + meta, "https://pastreet.shop/");
      expect(fields.description).toBe("Local sellers, nearby pickup.");
      expect(sources.description).toBe("open-graph");
    });

    it('falls back to <meta name="description">, whatever its case', () => {
      const { fields, sources } = extractProfile(
        '<meta name="Description" content="Pastreet: shop local in Harare.">',
        "https://pastreet.shop/"
      );
      expect(fields.description).toBe("Pastreet: shop local in Harare.");
      expect(sources.description).toBe("html");
    });

    it("reads a microdata description", () => {
      const html = `<div itemscope itemtype="https://schema.org/LocalBusiness">
        <span itemprop="name">Northside Plumbing</span>
        <p itemprop="description">Boilers fixed fast.</p></div>`;
      const { fields, sources } = extractProfile(html, "https://northside.example/");
      expect(fields.description).toBe("Boilers fixed fast.");
      expect(sources.description).toBe("microdata");
    });

    it("cuts a very long description at a word, under 1000 characters", () => {
      const long = `<meta name="description" content="${"word ".repeat(300)}">`;
      const { description } = extractProfile(long, "https://x.example/").fields;
      expect(description.length).toBeLessThanOrEqual(1000);
      expect(description.endsWith("word")).toBe(true);
    });

    it("counts a page with only a description as found", () => {
      expect(extractProfile(meta, "https://pastreet.shop/").found).toBe(true);
    });
  });

  it("keeps opening-hours text it can't parse as raw", () => {
    const html = `<script type="application/ld+json">
      {"@context":"https://schema.org","@type":"LocalBusiness","name":"X",
       "openingHours":["Mo,We,Fr 8:00-12:00, Su 10:00-11:00", "By appointment"]}
    </script>`;
    const { fields } = extractProfile(html, "https://x.example/");

    expect(fields.hours).toEqual([
      { days: ["Monday", "Wednesday", "Friday"], opens: "08:00", closes: "12:00" },
      { days: ["Sunday"], opens: "10:00", closes: "11:00" },
      { raw: "By appointment" },
    ]);
  });

  it("accepts a LocalBusiness subtype it doesn't list, even with only a name", () => {
    const html = `<script type="application/ld+json">
      {"@context":"https://schema.org","@type":"HairSalon","name":"Fade Factory"}
    </script>`;
    expect(extractProfile(html, "https://fade.example/").fields.name).toBe("Fade Factory");
  });

  it("doesn't mistake products, pages or reviews for the business", () => {
    const html = `<script type="application/ld+json">
      [{"@context":"https://schema.org","@type":"WebSite","name":"Shop site"},
       {"@context":"https://schema.org","@type":"Product","name":"Blue mug","image":"/mug.png"},
       {"@context":"https://schema.org","@type":"Review","name":"Great mug"}]
    </script>`;
    const result = extractProfile(html, "https://shop.example/");
    expect(result.found).toBe(false);
    expect(result.fields.name).toBeNull();
    expect(result.fields.logo).toBeNull();
  });

  it("prefers the explicit business over another named node", () => {
    const html = `<script type="application/ld+json">
      [{"@context":"https://schema.org","@type":"Place","name":"Market Hall"},
       {"@context":"https://schema.org","@type":"LocalBusiness","name":"Stall 4 Coffee"}]
    </script>`;
    expect(extractProfile(html, "https://stall4.example/").fields.name).toBe("Stall 4 Coffee");
  });

  it("ignores non-http logo URLs", () => {
    const html = `<script type="application/ld+json">
      {"@context":"https://schema.org","@type":"Organization","name":"Y","logo":"javascript:alert(1)"}
    </script>`;
    expect(extractProfile(html, "https://y.example/").fields.logo).toBeNull();
  });

  describe("page language", () => {
    const page = (lang) => `<!doctype html><html${lang ? ` lang="${lang}"` : ""}><head>
      <title>Rosie's Bakery</title>
      <meta name="description" content="Fresh bread and cakes baked every morning.">
      <script type="application/ld+json">{"@type":"Bakery","name":"Rosie's Bakery","address":{"addressLocality":"Harare","addressCountry":"ZW"}}</script>
    </head></html>`;

    it.each(["en", "en-GB", "EN-us", null])("uses the name and description of a page in %p", (lang) => {
      const result = extractProfile(page(lang), "https://rosies.example/");
      expect(result.fields.name).toBe("Rosie's Bakery");
      expect(result.fields.description).toBe("Fresh bread and cakes baked every morning.");
    });

    it("skips the name and description of a page in another language, keeping the rest", () => {
      const result = extractProfile(page("ar"), "https://rosies.example/");
      expect(result.language).toBe("ar");
      expect(result.fields.name).toBeNull();
      expect(result.fields.description).toBeNull();
      expect(result.fields.address).toMatchObject({ locality: "Harare" });
      expect(result.sources.name).toBeUndefined();
    });

    it("reads the language from a content-language meta tag", () => {
      const html = page(null).replace("<head>", '<head><meta http-equiv="Content-Language" content="fr-FR">');
      const result = extractProfile(html, "https://rosies.example/");
      expect(result.language).toBe("fr-fr");
      expect(result.fields.description).toBeNull();
    });
  });
});
