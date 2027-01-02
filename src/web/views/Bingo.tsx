import { useCallback, useEffect, useState } from "react";
import { bingoProgress, CELL_MAX, FIRST_YEAR, STAMPS, oldestBingoYear, type BingoCard, type BingoYear } from "../../shared/bingo.js";
import { Confetti } from "../components/Confetti.js";
import { LoginPrompt } from "./Start.js";
import "./Bingo.css";

export function BingoPage() {
  const selected = Number(new URLSearchParams(location.search).get("jahr"));
  const year = Number.isInteger(selected) && selected >= oldestBingoYear() && selected <= 9999
    ? selected : Math.max(FIRST_YEAR, new Date().getUTCFullYear());
  const [data, setData] = useState<BingoYear | "login" | "error">();
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/bingo/${year}`, { signal: controller.signal }).then(async res => {
      if (res.status === 401) return setData("login");
      if (!res.ok) return setData("error");
      setData(await res.json() as BingoYear);
    }).catch(() => { if (!controller.signal.aborted) setData("error"); });
    return () => controller.abort();
  }, [year]);
  return (
    <div className="bingo stack">
      <header className="row">
        {year > oldestBingoYear() && <a className="button" href={`?jahr=${year - 1}`}>← {year - 1}</a>}
        <h1>Jahresbingo {year}</h1>
        {year < 9999 && <a className="button" href={`?jahr=${year + 1}`}>{year + 1} →</a>}
      </header>
      {!data ? <p role="status">Karten laden …</p>
        : data === "login" ? <LoginPrompt intro="Für das Jahresbingo brauchst du ein Konto auf unserem Discord-Server." />
        : data === "error" ? <p role="alert">Karten nicht verfügbar. <a href="">Erneut laden</a></p>
        : <BingoBoard year={year} data={data} />}
    </div>
  );
}

type Change = { action: "save"; cells: string[] } | { action: "publish"; confirmed: true }
  | { action: "stamp"; index: number; emoji: string | null };

export function BingoBoard({ year, data }: { year: number; data: BingoYear }) {
  const [card, setCard] = useState<BingoCard>(() => data.mine ?? {
    owner: data.owner, revision: 0, cells: Array<string>(25).fill(""), published: false, stamps: {},
  });
  const [cells, setCells] = useState(card.cells);
  const [busy, setBusy] = useState<Change["action"] | null>(null);
  const [celebration, setCelebration] = useState(0);
  const [stamp, setStamp] = useState<string>(STAMPS[0]);
  const [error, setError] = useState(0);
  const dirty = cells !== card.cells;
  const filled = cells.filter(text => text.trim()).length;

  const write = useCallback(async (change: Change) => {
    setBusy(change.action);
    setError(0);
    try {
      const res = await fetch(`/api/bingo/${year}`, {
        method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...change, owner: card.owner, revision: card.revision }),
      });
      if (!res.ok) return setError(res.status);
      const saved = await res.json() as BingoCard;
      if (bingoProgress(saved.stamps).lines.length > bingoProgress(card.stamps).lines.length) {
        setCelebration(saved.revision);
      }
      // Acknowledge only the snapshot sent. Edits made in flight remain dirty.
      setCard({ ...saved, cells: change.action === "save" ? change.cells : card.cells });
    } catch {
      setError(503);
    } finally {
      setBusy(null);
    }
  }, [year, card]);

  useEffect(() => {
    if (!dirty || busy || error) return;
    const timer = setTimeout(() => void write({ action: "save", cells }), 450);
    return () => clearTimeout(timer);
  }, [dirty, busy, error, cells, write]);
  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);

  function publish() {
    if (window.confirm(`Bingokarte für ${year} veröffentlichen? Alle angemeldeten Discord-Mitglieder sehen dann deine Karte und deinen Namen. Die Texte lassen sich danach nicht mehr ändern.`)) {
      void write({ action: "publish", confirmed: true });
    }
  }
  return (
    <section className="card stack">
      {error !== 0 && <p className="form-error" role="alert">
        {error === 409 ? "Die Karte wurde bereits geändert. Kopiere deine Änderungen vor dem Neuladen."
          : error === 401 ? "Anmeldung abgelaufen. Kopiere deine Änderungen und melde dich erneut an."
          : "Nicht gespeichert."}{" "}
        {error >= 500 || error === 429 ? <button onClick={() => setError(0)}>Zurück zur Karte</button> : <a href="">Neu laden</a>}
      </p>}
      {celebration > 0 && <Confetti key={celebration} />}
      {card.published ? <>
        <h2>Meine Karte</h2>
        <strong role="status">{score(card)}</strong>
        <p>Wähle einen Stempel und tippe auf ein Feld. Mit demselben Stempel entfernst du ihn wieder. Fünf in einer Reihe, Spalte oder Diagonale ergeben ein Bingo.</p>
        <div className="row bingo-stamps" role="group" aria-label="Stempel">
          {STAMPS.map(emoji => <button key={emoji} aria-pressed={emoji === stamp} onClick={() => setStamp(emoji)}>{emoji}</button>)}
        </div>
        <Published card={card} disabled={!!busy || !!error} onStamp={index => void write({
          action: "stamp", index, emoji: card.stamps[index] === stamp ? null : stamp,
        })} />
      </> : <>
        <h2>Privater Entwurf</h2>
        <p>Was könnte dieses Jahr passieren? Fülle alle 25 Felder aus. Bis zur Veröffentlichung siehst nur du die Karte. Danach stehen die Texte fest.</p>
        <div className="bingo-grid">
          {cells.map((text, i) => <textarea key={i} aria-label={`Feld ${i + 1}`} placeholder={`${i + 1}`}
            readOnly={busy === "publish"} value={text} maxLength={CELL_MAX} rows={4}
            onChange={event => setCells(cells.with(i, Array.from(event.target.value).slice(0, CELL_MAX).join("")))} />)}
        </div>
        <p role="status">{filled}/25 ausgefüllt · {error ? "Nicht gespeichert" : dirty || busy ? "Speichern …" : card.revision ? "Gespeichert" : "Speichert automatisch"}</p>
        <button className="primary" disabled={filled !== 25 || dirty || !!busy || !!error} onClick={publish}>Veröffentlichen</button>
      </>}
      <h2>Karten vergleichen</h2>
      {!data.others.length && <p>Noch keine weiteren Karten veröffentlicht.</p>}
      {data.others.map(other => <details key={other.owner}>
        <summary>{other.name} · {score(other)}</summary>
        <Published card={other} />
      </details>)}
    </section>
  );
}
function score(card: BingoCard) {
  const { marked, lines } = bingoProgress(card.stamps);
  return `${marked}/25 · ${lines.length} ${lines.length === 1 ? "Bingo" : "Bingos"}`;
}

function Published({ card, disabled, onStamp }: { card: BingoCard; disabled?: boolean; onStamp?: (index: number) => void }) {
  const winners = new Set(bingoProgress(card.stamps).lines.flat());
  return <div className="bingo-grid">
    {card.cells.map((text, i) => {
      const emoji = card.stamps[i];
      const style = winners.has(i) ? "bingo-win" : emoji ? "bingo-mark" : "";
      const content = <>{emoji && <span>{emoji}</span>}{text}</>;
      return onStamp
        ? <button key={i} className={style} aria-pressed={!!emoji} disabled={disabled} onClick={() => onStamp(i)}>{content}</button>
        : <div key={i} className={style}>{content}</div>;
    })}
  </div>;
}
