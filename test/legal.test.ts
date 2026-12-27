import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/server/config.js";
import { datenschutzHtml, PRIVACY_UPDATED } from "../src/server/legal.js";
import { baseEnv, legalEnv, makeApp } from "./helpers.js";

const legal = parseConfig({ ...baseEnv, ...legalEnv }).legal;

describe("Datenschutzhinweis", () => {
  it("is reachable without login and shows the escaped controller", async () => {
    const { app } = await makeApp(legalEnv);
    const res = await app.inject({ url: "/datenschutz" });
    await app.close();
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("<h1>Datenschutzhinweis</h1>");
    expect(res.body).toContain("Erika &#60;Muster&#62;<br>\nc/o Beispiel &#38; Co<br>\nMusterstraße 1<br>\n12345 Musterstadt");
    expect(res.body).not.toContain("<Muster>");
    expect(res.body).toContain('href="mailto:dice@example.org"');
    expect(res.body).toContain('<meta name="robots" content="noindex, nofollow, noarchive, nosnippet, noimageindex">');
    // Defaults: CrowdSec on, Cloudflare off.
    expect(res.body).toContain("CrowdSec");
    expect(res.body).not.toContain("Cloudflare");
  });

  it("shows CrowdSec and Cloudflare only when switched on", () => {
    const both = datenschutzHtml(legal, { cloudflare: true, crowdsec: true });
    expect(both).toContain("CrowdSec SAS");
    expect(both).toContain("Cloudflare, Inc.");
    const none = datenschutzHtml(legal, { cloudflare: false, crowdsec: false });
    expect(none).not.toContain("CrowdSec");
    expect(none).not.toContain("Cloudflare");
    expect(none).toContain("Hetzner");
  });

  it("names exactly the cookies the app sets, and Cloudflare's only when Cloudflare is on", async () => {
    const { SESSION_COOKIE, STATE_COOKIE } = await import("../src/server/auth.js");
    const off = datenschutzHtml(legal);
    expect(off).toContain(`<code>${SESSION_COOKIE}</code>`);
    expect(off).toContain(`<code>${STATE_COOKIE}</code>`);
    expect(off).toContain("höchstens 10 Minuten");
    expect(off).not.toMatch(/genau ein|__cf_bm/);
    const on = datenschutzHtml(legal, { cloudflare: true, crowdsec: false });
    expect(on).toContain("Cloudflare eigene Cookies setzen");
    expect(on).toContain("<code>__cf_bm</code>");
  });

  it("names the legal basis and leaves no placeholder", () => {
    const html = datenschutzHtml(legal);
    expect(html).toContain("Art. 6 Abs. 1 Buchst. f DSGVO");
    expect(html).not.toContain("zu ergänzen");
  });

  it("says Discord sends more than the app keeps", () => {
    expect(datenschutzHtml(legal)).toContain("Die App übernimmt davon nur Discord-ID, Benutzernamen, Anzeigenamen und Avatar");
  });

  it("describes the cleanup that actually runs", () => {
    const html = datenschutzHtml(legal);
    expect(html).toContain("beim Start und danach einmal täglich");
    expect(html).toContain("beim nächsten täglichen Lauf gelöscht");
  });

  it("uses the configured retention period", () => {
    expect(datenschutzHtml(legal)).toContain("90 Tage nach der letzten Aktivität");
    expect(datenschutzHtml(legal, { cloudflare: false, crowdsec: true, retentionDays: 30 })).toContain("mehr als 30 Tage zurückliegt");
  });

  it("says the logs hold only shortened IP addresses", () => {
    const html = datenschutzHtml(legal);
    expect(html).toContain("nur gekürzt");
    expect(html).toContain("bei IPv4 die ersten beiden Blöcke, bei IPv6 die ersten drei Blöcke");
  });

  it("names the retention of logs and backups when configured", async () => {
    const { app } = await makeApp({ ...legalEnv, PRIVACY_LOG_DAYS: "30", PRIVACY_BACKUP_DAYS: "14" });
    const html = (await app.inject({ url: "/datenschutz" })).body;
    await app.close();
    expect(html).toContain("Server-Protokolle werden höchstens 30 Tage aufbewahrt.");
    expect(html).toContain("Datenbank-Sicherungen werden höchstens 14 Tage aufbewahrt; eine Löschung wirkt in Sicherungen erst nach Ablauf dieser Frist.");
    expect(html).not.toMatch(/begrenzt der Betreiber/);
  });

  it("says the operator limits logs and backups when no period is configured", () => {
    const html = datenschutzHtml(legal);
    expect(html).toContain("Ihre Speicherdauer begrenzt der Betreiber auf dem Server.");
    expect(html).toContain("Die Datenbank wird regelmäßig gesichert.");
    expect(html).toContain("eine Löschung wirkt in Sicherungen erst nach Ablauf dieser Frist");
    expect(html).not.toMatch(/höchstens \S* ?Tage aufbewahrt/);
  });

  it("mentions every data category, the rights and the date", () => {
    const html = datenschutzHtml(legal);
    for (const text of [
      "Discord-ID",
      "Benutzername",
      "Anzeigename",
      "Spitzname",
      "Avatar",
      "Raumteilnahme",
      "Würfe",
      "IP-Adresse",
      "Sitzungs-Cookie",
      "7 Tagen",
      "öffentlich",
      "Raum-Link",
      "Reaktionen",
      "gesperrte Monate",
      "wie oft ein Monat gesperrt ist",
      "In welchem Team du bist",
      "außer das Team besteht nur aus einer Person",
      "localStorage",
      "kein Tracking",
      'href="https://discord.com/privacy"',
      ...[15, 16, 17, 18, 20, 21, 77].map((n) => `Art. ${n} DSGVO`),
      `Stand: ${PRIVACY_UPDATED}`,
    ]) {
      expect(html).toContain(text);
    }
  });

  it.each([
    ["configured", legal],
    ["not configured", null],
  ])("contains no undefined/null text and no external resources (%s)", (_name, value) => {
    for (const html of [datenschutzHtml(value, { cloudflare: true, crowdsec: true }), datenschutzHtml(value, { cloudflare: true, crowdsec: true, logDays: 30, backupDays: 14 })]) {
      expect(html).not.toMatch(/undefined|null|NaN/);
    }
    // With the app's stylesheet: the theme script, the stylesheet and the icon, all from this server.
    const html = datenschutzHtml(value, { cloudflare: true, crowdsec: true }, "/assets/index-abc.css");
    expect(html).not.toMatch(/<(img|iframe|object|embed|style)\b|\bstyle=/i);
    for (const [, url] of html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="([^"]*)"/g)) expect(url).toMatch(/^\/(?!\/)/);
    // Only plain links: relative, mailto or https.
    for (const [, href] of html.matchAll(/href="([^"]*)"/g)) expect(href).toMatch(/^(\/|mailto:|https:\/\/)/);
  });
});
