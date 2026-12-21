// The end (spec 10): the numbered gift order, or in a month draw the months with their teams, copyable as
// text. Hosts can take back the last roll (a game ended by its last six, not by "Spiel beenden") or take the
// room back to the lobby.
import type { ClientMessage, RoomView } from "../../shared/contracts.js";
import { Confetti } from "../components/Confetti.js";
import { type Derived, monthRows, resultText } from "../lib/room.js";
import { ConfirmButton, CopyButton } from "./Controls.js";
import { GiftOrder, History, resetQuestion } from "./Game.js";

function MonthTable({ view }: { view: RoomView }) {
  const rows = monthRows(view);
  return (
    <section className="panel stack" aria-labelledby="months">
      <h2 id="months">
        <span className="icon" aria-hidden="true">📅</span>
        Monate
      </h2>
      <ul className="months">
        {rows.map((r) => (
          <li key={r.month}>
            <strong>{r.name}</strong>
            <span>{r.names}</span>
            {r.overridden && <span className="badge">trotz Sperre</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Result({ view, d, send }: { view: RoomView; d: Derived; send: (message: ClientMessage) => void }) {
  const seq = d.newestRollSeq;
  const months = view.room.settings.draw === "months";
  // "Spiel beenden" before anyone rolled a six: nothing to celebrate, nothing to distribute.
  const none = view.game.giftOrder.length === 0;
  return (
    <div className="result stack">
      {!none && <Confetti />}
      <div className="ribbon-wrap">
        <p className="ribbon" aria-live="polite">
          {none ? "Spiel beendet. Niemand hat eine 6 gewürfelt." : months ? "Fertig! So werden die Monate verteilt:" : "Fertig! So werden die Geschenke verteilt:"}
        </p>
      </div>
      {!none && (months ? <MonthTable view={view} /> : <GiftOrder view={view} />)}
      <span className="row">
        {!none && <CopyButton text={resultText(view)} label="Als Text kopieren" multiline />}
        {d.can.undo && seq !== null && (
          <ConfirmButton key={seq} label={`Wurf von ${d.newestRollName} zurücknehmen`} question={`Wurf von ${d.newestRollName} zurücknehmen? Das Spiel geht dann weiter.`} onConfirm={() => send({ type: "undo", seq })} />
        )}
        {d.showModeration && <ConfirmButton label="Zurück in die Lobby" question={resetQuestion(view)} disabled={!d.can.reset} onConfirm={() => send({ type: "reset" })} />}
      </span>
      {months && !none && <GiftOrder view={view} />}
      <History view={view} d={d} />
    </div>
  );
}
