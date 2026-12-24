import assert from "node:assert/strict";
import test, { after } from "node:test";
import { readFile } from "node:fs/promises";
import { createServer, isRunnableDevEnvironment } from "vite";
import { parse } from "parse5";

const vite = await createServer({ configFile: false, root: process.cwd(), server: { middlewareMode: true }, appType: "custom", environments: { ssr: {} }, logLevel: "silent" });
const environment = vite.environments.ssr;
if (!isRunnableDevEnvironment(environment)) throw new Error("Vite test environment missing.");
const { getEventDefinition } = await environment.runner.import("/app/event-catalog.ts");
const { buildCircleCatalog } = await environment.runner.import("/app/circle-records.ts");
const { pageMetadata, readerLink, eventPath } = await environment.runner.import("/app/seo.ts");
const { discoveryPages, homepageSummary, metadataHtml, sitemapHtml, venuePostalAddress, websiteSchemaHtml } = await environment.runner.import("/app/static-discovery.ts");
after(() => vite.close());
const event = getEventDefinition("sample");
const catalog = JSON.parse(await readFile(new URL("../fixtures/events/sample/circles.json", import.meta.url), "utf8"));
const nodes = (node) => [node, ...(node.childNodes ?? []).flatMap(nodes)];
const attr = (node, name) => node.attrs?.find((attr) => attr.name === name)?.value;

test("metadata identifies events and circles with static canonical URLs", () => {
  assert.equal(pageMetadata().canonical, "https://map.kotoban.top/");
  const metadata = pageMetadata(event);
  assert.ok(metadata.title.includes(event.name));
  assert.ok(metadata.description.includes(event.venue));
  assert.equal(metadata.canonical, "https://map.kotoban.top/events/sample/");
  assert.equal(pageMetadata(event, catalog.circles[0]).canonical, "https://map.kotoban.top/events/sample/circles/c-900001/");
  assert.notEqual(metadata.title, pageMetadata(getEventDefinition("sample-two")).title);
  assert.equal(eventPath("a/b?x"), "/events/a%2Fb%3Fx/");
  assert.throws(() => eventPath(".."));
});

test("one circle page aggregates all its days and preserves exact map destinations", () => {
  const pages = discoveryPages(event, catalog);
  assert.equal(pages.size, 3);
  const html = pages.get("/events/sample/circles/c-900001/");
  const links = nodes(parse(html)).filter((node) => node.tagName === "a").map((node) => attr(node, "href"));
  const destinations = links.filter((href) => href.startsWith("/?"));
  assert.equal(destinations.length, 2);
  assert.deepEqual(destinations.map((href) => new URL(href, "https://example.test").searchParams.get("day")), ["1", "2"]);
  assert.ok(destinations.every((href) => new URL(href, "https://example.test").searchParams.get("selectedCircle") === "c-900001"));
  assert.equal(new URL(readerLink(event, catalog.placements[0]), "https://example.test").searchParams.get("venueSpaceId"), event.venueAssignments[0].venueSpaceId);
});

test("directory exposes every circle beyond the Reader's first 80 results", () => {
  const many = structuredClone(catalog);
  many.circles = Array.from({ length: 101 }, (_, index) => ({ id: `c-${index}`, name: `社團 ${index}` }));
  many.placements = many.circles.map((circle, index) => ({ ...catalog.placements[0], id: `p-${index}`, circleId: circle.id }));
  const pages = discoveryPages(event, many);
  const links = nodes(parse(pages.get("/events/sample/"))).filter((node) => node.tagName === "a" && attr(node, "href").includes("/circles/"));
  assert.equal(links.length, 101);
  assert.equal(pages.size, 102);
});

test("static output escapes untrusted names and omits overlay-shaped data", () => {
  const changed = structuredClone(catalog);
  changed.circles[0].name = '<img src=x onerror="alert(1)"> & </script>';
  changed.circles[0].description = "PRIVATE_OVERLAY_SENTINEL";
  changed.circles[0].media = [{ url: "https://private.test/image.jpg" }];
  changed.placements[0].status = "cancelled";
  const output = [...discoveryPages({ ...event, name: '</script><img src=x>' }, changed).values()].join("");
  assert.doesNotMatch(output, /<img|PRIVATE_OVERLAY_SENTINEL|private\.test/);
  assert.match(output, /已取消參展/);
  const scripts = nodes(parse(output)).filter((node) => node.tagName === "script");
  for (const script of scripts) assert.doesNotThrow(() => JSON.parse(script.childNodes[0].value));
  assert.throws(() => discoveryPages(event, { ...catalog, eventId: "other" }));
});

test("schema uses actual event days without fabricating an address or opening time", () => {
  const html = discoveryPages(event, catalog).get("/events/sample/");
  const script = nodes(parse(html)).find((node) => attr(node, "type") === "application/ld+json");
  const schema = JSON.parse(script.childNodes[0].value);
  assert.equal(schema["@type"], "Event");
  assert.match(schema.startDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(schema.location[0].name, event.venue);
  // The sample fixture pins a venue record from before #395, with no address.
  assert.equal(event.venueAssignments[0].venueAddress, undefined);
  assert.equal(schema.location[0].address, undefined);
  assert.deepEqual(schema.image, ["https://map.kotoban.top/share-card.png"], "the image is the share card the page already names in og:image");
  const undated = { ...event, days: [{ ...event.days[0], dateLabel: "待確認" }] };
  assert.doesNotMatch(discoveryPages(undated, catalog).get("/events/sample/"), /application\/ld\+json/);
});

// #395: a venue with an address says where it is, split the way schema.org
// asks; the page itself is unchanged.
test("a venue with an address gives the schema a postal address", () => {
  const addressed = { ...event, venueAssignments: event.venueAssignments.map((venue) => ({ ...venue, venueAddress: "10452 臺北市中山區玉門街1號" })) };
  const html = discoveryPages(addressed, catalog).get("/events/sample/");
  const schema = JSON.parse(nodes(parse(html)).find((node) => attr(node, "type") === "application/ld+json").childNodes[0].value);
  assert.deepEqual(schema.location[0].address, {
    "@type": "PostalAddress", streetAddress: "玉門街1號", addressLocality: "中山區", addressRegion: "臺北市", postalCode: "10452", addressCountry: "TW",
  });
  assert.equal(schema.location.length, new Set(event.venueAssignments.map(({ venueId }) => venueId)).size);
  assert.doesNotMatch(html.replace(/<script type="application\/ld\+json">.*?<\/script>/su, ""), /玉門街/);
});

test("an address splits into schema.org parts wherever its postal code sits, and whole when it does not parse", () => {
  const split = (address) => { const { "@type": type, addressCountry, ...parts } = venuePostalAddress(address);
    assert.equal(type, "PostalAddress"); assert.equal(addressCountry, "TW"); return parts; };
  assert.deepEqual(split("台北市 11568 南港區經貿二路 1 號"), { streetAddress: "經貿二路 1 號", addressLocality: "南港區", addressRegion: "台北市", postalCode: "11568" });
  assert.deepEqual(split("100 臺北市中正區汀州路三段2號"), { streetAddress: "汀州路三段2號", addressLocality: "中正區", addressRegion: "臺北市", postalCode: "100" });
  assert.deepEqual(split("新竹縣竹北市光明六路10號"), { streetAddress: "光明六路10號", addressLocality: "竹北市", addressRegion: "新竹縣" });
  assert.deepEqual(split("臺灣臺北市信義區市府路1號"), { streetAddress: "市府路1號", addressLocality: "信義區", addressRegion: "臺北市" });
  assert.deepEqual(split("臺北市市民大道三段8號"), { streetAddress: "市民大道三段8號", addressRegion: "臺北市" });
  assert.deepEqual(split("Hall 1, Nangang Exhibition Center"), { streetAddress: "Hall 1, Nangang Exhibition Center" });
});

const text = (node) => node.nodeName === "#text" ? node.value : (node.childNodes ?? []).map(text).join("");
const ldJson = (html) => JSON.parse(nodes(parse(html)).find((node) => attr(node, "type") === "application/ld+json").childNodes[0].value);

// #362: an event without aliases keeps every title, line and schema it had.
test("an event without aliases names itself only by its official name", () => {
  assert.equal(event.aliases, undefined);
  assert.equal(pageMetadata(event).title, `${event.name} 攤位地圖與社團查詢｜場刊 Map`);
  assert.ok(pageMetadata(event).description.startsWith(`${event.name}的社團與攤位地圖。`));
  assert.equal(pageMetadata(event, catalog.circles[0], catalog.placements.slice(0, 1)).title, `${catalog.circles[0].name}｜${event.name} 9/1 S01｜場刊 Map`);
  const html = discoveryPages(event, catalog).get("/events/sample/");
  assert.doesNotMatch(html, /別稱|alternateName/);
});

test("the event page lists the organizer's times, and nothing when there are none", () => {
  const schedule = [{ label: "社團入場", start: "09:30", end: "10:30" }, { label: "活動 <結束>", start: "16:00" }];
  const lists = (value) => nodes(parse(discoveryPages(value, catalog).get("/events/sample/"))).filter((node) => node.tagName === "dl");
  const [list] = lists({ ...event, schedule });
  assert.deepEqual(list.childNodes.map((row) => row.childNodes.map(text)), [["社團入場", "09:30–10:30"], ["活動 <結束>", "16:00"]]);
  assert.equal(lists(event).length, 0);
});

// ADR-0068: aliases are what organizers and readers call the event. They name
// it on its own pages; the homepage list and the map keep the official name.
test("aliases name the event on its pages, the same in text and schema", () => {
  const aliased = { ...event, aliases: ["CH20 百合ONLY", "百合 <Only>"] };
  const metadata = pageMetadata(aliased);
  assert.equal(metadata.title, `${event.name}（CH20 百合ONLY）攤位地圖與社團查詢｜場刊 Map`);
  assert.ok(metadata.description.startsWith(`${event.name}（CH20 百合ONLY、百合 <Only>）的社團與攤位地圖。`));
  const pages = discoveryPages(aliased, catalog);
  const eventPage = pages.get("/events/sample/");
  const line = nodes(parse(eventPage)).find((node) => node.tagName === "p" && text(node).startsWith("別稱："));
  assert.equal(text(line), "別稱：CH20 百合ONLY、百合 <Only>");
  assert.match(eventPage, /別稱：<\/span>CH20 百合ONLY、百合 &lt;Only&gt;/);
  assert.deepEqual(ldJson(eventPage).alternateName, aliased.aliases);
  assert.equal(ldJson(eventPage).name, event.name);
  const circlePage = pages.get("/events/sample/circles/c-900001/");
  const title = text(nodes(parse(circlePage)).find((node) => node.tagName === "title"));
  assert.equal(title, `${catalog.circles[0].name}｜CH20 百合ONLY 9/1 S01｜場刊 Map`);
  assert.equal(homepageSummary([aliased]), homepageSummary([event]), "the homepage list keeps the official name");
});

const head = (html) => {
  const elements = nodes(parse(html));
  return { title: text(elements.find((node) => node.tagName === "title")), description: attr(elements.find((node) => attr(node, "name") === "description"), "content") };
};
/** What the Reader puts in the head when this circle is selected. */
const readerHead = (definition, payload, circleId) => {
  const records = buildCircleCatalog(payload, undefined, definition).recordsByCircleId.get(circleId);
  const { title, description } = pageMetadata(definition, records[0].circle, records.map((record) => record.placement));
  return { title, description };
};
const placed = (id, circleId, day, boothCode, status = "active") => ({ ...catalog.placements[0], id, circleId, day, area: day === 1 ? "north" : "south", boothCode, status });
const withPlacements = (placements, names = {}) => ({ ...catalog,
  circles: catalog.circles.map((circle) => ({ ...circle, name: names[circle.id] ?? circle.name })), placements });

// #361: a circle page says when and where the circle is, so two same-named
// circles (one per day, as the data records them) never share a title.
test("same-named circles on different days get their own titles, descriptions and directory entries", () => {
  const payload = withPlacements([placed("1-s01", "c-900001", 1, "S01"), placed("2-s02", "c-900002", 2, "S02")],
    { "c-900001": "杏。Xing", "c-900002": "杏。Xing" });
  const pages = discoveryPages(event, payload);
  const first = head(pages.get("/events/sample/circles/c-900001/"));
  const second = head(pages.get("/events/sample/circles/c-900002/"));
  assert.equal(first.title, `杏。Xing｜${event.name} 9/1 S01｜場刊 Map`);
  assert.equal(second.title, `杏。Xing｜${event.name} 9/2 S02｜場刊 Map`);
  assert.ok(first.description.startsWith(`杏。Xing在${event.name}的攤位：2026年9月1日 S01。`));
  assert.notEqual(first.description, second.description);
  const entries = nodes(parse(pages.get("/events/sample/"))).filter((node) => node.tagName === "a" && attr(node, "href").includes("/circles/"))
    .map((node) => [attr(node, "href"), text(node)]);
  assert.deepEqual(entries, [["/events/sample/circles/c-900001/", "杏。Xing（9/1 S01）"], ["/events/sample/circles/c-900002/", "杏。Xing（9/2 S02）"]]);
  assert.deepEqual(readerHead(event, payload, "c-900001"), first);
  assert.deepEqual(readerHead(event, payload, "c-900002"), second);
});

test("a circle moved to another day is titled by where it is now, and the old booth keeps its status words", () => {
  const payload = withPlacements([placed("1-s01", "c-900001", 1, "S01", "moved"), placed("2-s03", "c-900001", 2, "S03"), placed("1-s02", "c-900002", 1, "S02")]);
  const page = head(discoveryPages(event, payload).get("/events/sample/circles/c-900001/"));
  assert.equal(page.title, `北風畫室｜${event.name} 9/2 S03｜場刊 Map`);
  assert.match(page.description, /2026年9月1日 S01（已移動攤位）；2026年9月2日 S03。/);
  assert.deepEqual(readerHead(event, payload, "c-900001"), page);
});

test("a circle with every placement cancelled is titled by its earliest one with its status, at the same address", () => {
  const payload = withPlacements([placed("1-s01", "c-900001", 1, "S01", "cancelled"), placed("2-s01", "c-900001", 2, "S01", "cancelled"), placed("1-s02", "c-900002", 1, "S02")]);
  const html = discoveryPages(event, payload).get("/events/sample/circles/c-900001/");
  const page = head(html);
  assert.equal(page.title, `北風畫室｜${event.name} 9/1 S01 已取消參展｜場刊 Map`);
  assert.match(page.description, /2026年9月1日 S01（已取消參展）；2026年9月2日 S01（已取消參展）。/);
  assert.equal(attr(nodes(parse(html)).find((node) => attr(node, "rel") === "canonical"), "href"), "https://map.kotoban.top/events/sample/circles/c-900001/");
  assert.deepEqual(readerHead(event, payload, "c-900001"), page);
  const sameNames = { ...payload, circles: payload.circles.map(circle => ({ ...circle, name: "同名社團" })) };
  const directory = nodes(parse(discoveryPages(event, sameNames).get("/events/sample/")));
  const suffix = directory.find(node => attr(node, "data-i18n-booths"));
  const labels = JSON.parse(attr(suffix, "data-i18n-booths"));
  assert.match(labels["zh-Hant"], /已取消參展/);
  for (const locale of ["en", "ja"]) {
    assert.doesNotMatch(labels[locale], /已取消參展/);
    assert.match(labels[locale], /S01/);
  }
});

test("the earliest placement is the earliest date, even when a corrected day now comes after the next one", () => {
  const corrected = { ...event, days: [{ ...event.days[0], dateLabel: "2026-09-15" }, { ...event.days[1], dateLabel: "2026-09-02" }],
    eventEndsAt: "2026-09-15T23:59:59+08:00" };
  const payload = withPlacements([placed("1-s01", "c-900001", 1, "S01"), placed("2-s03", "c-900001", 2, "S03"), placed("1-s02", "c-900002", 1, "S02")]);
  const page = head(discoveryPages(corrected, payload).get("/events/sample/circles/c-900001/"));
  assert.equal(page.title, `北風畫室｜${event.name} 9/2 S03｜場刊 Map`);
  assert.match(page.description, /的攤位：2026年9月2日 S03；2026年9月15日 S01。/);
  assert.deepEqual(readerHead(corrected, payload, "c-900001"), page);
});

test("dates read in full in summaries and in one format on booth rows, however the event published them", () => {
  const description = pageMetadata(event).description;
  assert.match(description, /2026年9月1日至2日/);
  assert.doesNotMatch(description, /\d{2}\.\d{2}\.\d{2}/, "no two-digit years");
  const iso = { ...event, days: [{ ...event.days[0], dateLabel: "2026-09-01" }, { ...event.days[1], dateLabel: "2026-09-02" }] };
  const rows = (definition) => nodes(parse(discoveryPages(definition, catalog).get("/events/sample/circles/c-900001/")))
    .filter((node) => node.tagName === "p" && text(node).includes("9月")).map(text);
  assert.deepEqual(rows(event), rows(iso));
  assert.match(rows(event)[0], /^9月1日（二）/);
  assert.equal(head(discoveryPages(iso, catalog).get("/events/sample/circles/c-900001/")).title,
    head(discoveryPages(event, catalog).get("/events/sample/circles/c-900001/")).title);
});

// #363: platforms that unfurl a link fetch the card themselves, so its address
// is absolute and the card asks to be shown large.
test("every page's head shares the brand card as a large image", () => {
  const heads = [metadataHtml(pageMetadata(), false), ...discoveryPages(event, catalog).values()];
  for (const html of heads) {
    const elements = nodes(parse(html));
    const content = (key, value) => attr(elements.find((node) => attr(node, key) === value), "content");
    assert.equal(content("property", "og:image"), "https://map.kotoban.top/share-card.png");
    assert.equal(content("property", "og:image:width"), "1200");
    assert.equal(content("property", "og:image:height"), "630");
    assert.equal(content("name", "twitter:card"), "summary_large_image");
  }
});

// #364: a multi-day event page lists circles under each day they exhibit.
const sections = (html) => {
  const main = nodes(parse(html)).find((node) => node.tagName === "section");
  const out = [];
  for (const node of main.childNodes) {
    if (node.tagName === "h3") out.push({ day: text(node), links: [] });
    if (node.tagName === "ul" && out.length) out.at(-1).links = nodes(node).filter((child) => child.tagName === "a").map((a) => [attr(a, "href"), text(a)]);
  }
  return out;
};

test("a multi-day event lists each circle under every day it exhibits, once per day", () => {
  const html = discoveryPages(event, catalog).get("/events/sample/");
  assert.deepEqual(sections(html), [
    { day: "9月1日（二）", links: [["/events/sample/circles/c-900001/", "北風畫室"], ["/events/sample/circles/c-900002/", "南星工房"]] },
    { day: "9月2日（三）", links: [["/events/sample/circles/c-900001/", "北風畫室"]] },
  ]);
  assert.match(html, /<h3[^>]*>9月1日（二）<\/h3><p[^>]*>2 個社團<\/p>/);
  assert.match(html, /<h2[^>]*>參展社團<\/h2><p[^>]*>2 個社團<\/p>/, "the event total still counts each circle once");
});

test("a day a circle only moved away from lists it with the status words, never as present", () => {
  const payload = withPlacements([placed("1-s01", "c-900001", 1, "S01", "moved"), placed("2-s03", "c-900001", 2, "S03"), placed("1-s02", "c-900002", 1, "S02")]);
  assert.deepEqual(sections(discoveryPages(event, payload).get("/events/sample/")).map(({ links }) => links.map(([, name]) => name)),
    [["北風畫室（已移動攤位）", "南星工房"], ["北風畫室"]]);
});

test("a day with several inactive booths is labelled by where the circle ended up, not by their order", () => {
  // Moved A01 → B09 on day 1, then withdrew from B09: not attending, whatever the order.
  for (const order of [["moved", "cancelled"], ["cancelled", "moved"]]) {
    const rows = { moved: placed("1-a01", "c-900001", 1, "A01", "moved"), cancelled: placed("1-b09", "c-900001", 1, "B09", "cancelled") };
    const payload = withPlacements([...order.map((status) => rows[status]), placed("1-s02", "c-900002", 1, "S02")]);
    assert.deepEqual(sections(discoveryPages(event, payload).get("/events/sample/"))[0].links.map(([, name]) => name),
      ["北風畫室（已取消參展）", "南星工房"], order.join());
  }
  // Still exhibiting on day 2: day 1's booths moved away, even beside a cancelled one.
  const moved = withPlacements([placed("1-b09", "c-900001", 1, "B09", "cancelled"), placed("1-a01", "c-900001", 1, "A01", "moved"),
    placed("2-s03", "c-900001", 2, "S03"), placed("1-s02", "c-900002", 1, "S02")]);
  assert.deepEqual(sections(discoveryPages(event, moved).get("/events/sample/")).map(({ links }) => links.map(([, name]) => name)),
    [["北風畫室（已移動攤位）", "南星工房"], ["北風畫室"]]);
});

test("a single-day event keeps one list", () => {
  const single = { ...event, days: [event.days[0]] };
  const payload = withPlacements([placed("1-s01", "c-900001", 1, "S01"), placed("1-s02", "c-900002", 1, "S02")]);
  const html = discoveryPages(single, payload).get("/events/sample/");
  assert.doesNotMatch(html, /<h3>/);
  assert.match(html, /<h2[^>]*>參展社團<\/h2><p[^>]*>2 個社團<\/p><ul class="circle-directory"><li><a href="\/events\/sample\/circles\/c-900001\/">北風畫室<\/a><\/li><li><a href="\/events\/sample\/circles\/c-900002\/">南星工房<\/a><\/li><\/ul><\/section>/);
});

// #365: an introduction page's own links answer directly, never with a redirect.
test("introduction pages link only to final addresses, and the homepage names the site", () => {
  for (const html of discoveryPages(event, catalog).values()) {
    const internal = nodes(parse(html)).filter((node) => node.tagName === "a").map((node) => attr(node, "href")).filter((href) => href.startsWith("/"));
    assert.ok(internal.includes("/privacy/"));
    // Directories answer at their trailing slash. `/circle` is `circle.html`,
    // which Pages serves at the extensionless path (it is `/circle/` that
    // redirects); the map's own claim link uses the same address.
    for (const href of internal) {
      const { pathname } = new URL(href, "https://map.kotoban.top");
      assert.ok(pathname.endsWith("/") || pathname === "/circle", href);
    }
  }
  const script = nodes(parse(websiteSchemaHtml())).find((node) => attr(node, "type") === "application/ld+json");
  assert.deepEqual(JSON.parse(script.childNodes[0].value), { "@context": "https://schema.org", "@type": "WebSite", name: "場刊 Map", url: "https://map.kotoban.top/" });
});

test("the date line on introduction pages meets the 4.5:1 text contrast", async () => {
  const css = await readFile(new URL("../public/discovery.css", import.meta.url), "utf8");
  const background = css.match(/\.discovery \{[^}]*background:(#[0-9a-f]{6})/)[1];
  const eyebrow = css.match(/\.discovery \.eyebrow \{[^}]*color:(#[0-9a-f]{6})/)[1];
  const luminance = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((channel) => channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
    .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
  const [light, dark] = [luminance(background), luminance(eyebrow)].sort((a, b) => b - a);
  assert.ok((light + 0.05) / (dark + 0.05) >= 4.5, `${eyebrow} on ${background}`);
});

test("sitemap deduplicates canonical paths and never fabricates lastmod", () => {
  const xml = sitemapHtml(["/", "/events/sample/", "/events/sample/", "/events/a&b/"]);
  assert.equal((xml.match(/<url>/g) ?? []).length, 3);
  assert.match(xml, /a&amp;b/);
  assert.doesNotMatch(xml, /lastmod/);
});
