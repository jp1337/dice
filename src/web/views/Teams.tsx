// Month draw: the teams in the lobby. Everyone sees them; hosts and co-hosts draw, change and dissolve them.
import type { ClientMessage, MemberView, RoomView } from "../../shared/contracts.js";
import { drawnMonths } from "../../shared/game/months.js";
import { type Derived, teamList } from "../lib/room.js";
import { ConfirmButton } from "./Controls.js";

type Props = { view: RoomView; d: Derived; send: (message: ClientMessage) => void };

export function Teams({ view, d, send }: Props) {
  const { teams, without } = teamList(view);
  const set = teams.length > 0;
  if (!d.showModeration && !set) return null;
  const full = teams.length >= drawnMonths(view.room.settings.includeDecember).length;
  const groups = [...teams.map((t) => ({ key: `team-${t.team}`, name: `Team ${t.team}`, members: t.members })), ...(without.length > 0 ? [{ key: "without", name: "Ohne Team", members: without }] : [])];

  const select = (m: MemberView) => (
    <select
      aria-label={`Team von ${m.displayName}`}
      value={m.team ?? ""}
      disabled={!d.can.setTeams}
      onChange={({ target: { value } }) => send({ type: "set_team", userId: m.userId, team: value === "" ? null : value === "new" ? "new" : Number(value) })}
    >
      <option value="">ohne Team</option>
      {teams.map((t) => (
        <option key={t.team} value={t.team}>
          Team {t.team}
        </option>
      ))}
      <option value="new" disabled={full}>
        neues Team
      </option>
    </select>
  );

  return (
    <div className="teams stack" role="group" aria-labelledby="lobby-teams">
      <h3 id="lobby-teams">
        <span className="icon" aria-hidden="true">🤝</span>
        Teams
      </h3>
      {d.showModeration && (
        <span className="row">
          {set ? (
            <>
              <ConfirmButton label="Neu auslosen" question="Alle Teams neu auslosen? Die jetzigen gehen verloren." disabled={!d.can.setTeams} onConfirm={() => send({ type: "draw_teams" })} />
              <ConfirmButton label="Teams auflösen" question="Alle Teams auflösen?" disabled={!d.can.setTeams} onConfirm={() => send({ type: "clear_teams" })} />
            </>
          ) : (
            <button type="button" disabled={!d.can.setTeams || d.players.length === 0} onClick={() => send({ type: "draw_teams" })}>
              Teams auslosen
            </button>
          )}
        </span>
      )}
      {/* One flat list: a person who changes teams keeps their element, so the select keeps the keyboard focus. */}
      <ul>
        {groups.flatMap((g) => [
          <li key={g.key} className="team-name">
            <strong>{g.name}</strong>
            {!d.showModeration && <span>{g.members.map((m) => m.displayName).join(", ")}</span>}
          </li>,
          ...(d.showModeration
            ? g.members.map((m) => (
                <li key={m.userId}>
                  <span className="person-name">{m.displayName}</span>
                  {select(m)}
                </li>
              ))
            : []),
        ])}
      </ul>
      <p className="hint">{set ? without.length > 0 && "Wer noch kein Team hat, kommt beim Start in eines." : "Ohne feste Teams bildet sie der Würfel: nach den Plätzen."}</p>
    </div>
  );
}
