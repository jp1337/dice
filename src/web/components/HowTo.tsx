// The rules in four lines (spec "Rules"), worded after the room's current settings.
import { MONTH_NAMES } from "../../shared/constants.js";
import type { Settings } from "../../shared/contracts.js";

// Teams follow the places; where the numbers do not divide evenly, a team is a little bigger or smaller (months.ts).
function teamsText(size: number) {
  if (size === 1) return "Danach gehen die Monate reihum an die Plätze. Bei mehr Personen als Monaten sind einige zu zweit oder mehr.";
  const teams = size === 2 ? "Platz 1 und 2 sind ein Team, Platz 3 und 4 das nächste und so weiter." : `Platz 1 bis ${size} sind ein Team, die nächsten ${size} das nächste und so weiter.`;
  return `Danach werden Teams gebildet: ${teams} Geht es nicht genau auf, werden Teams etwas größer oder kleiner. Die Monate gehen reihum an die Teams.`;
}

const SET_TEAMS = "Die Teams stehen schon fest. Der beste Platz im Team entscheidet, welches Team zuerst kommt. Die Monate gehen dann reihum an die Teams.";

export function HowTo({ settings, teamsSet = false, open = false }: { settings: Settings; teamsSet?: boolean; open?: boolean }) {
  return (
    <details className="card howto" open={open}>
      <summary>So wird gewürfelt</summary>
      <ul className="stack">
        <li>Reihum würfelt jede und jeder mit einem Würfel.</li>
        <li>
          {settings.draw === "months" ? (
            <>
              <strong>Eine 6</strong> holt den nächsten Platz. Wer eine 6 hat, ist fertig. {teamsSet ? SET_TEAMS : teamsText(settings.teamSize)} Wer früh eine 6 hat, bekommt nie mehr Monate als die anderen. Gesperrte Monate bekommst du nur, wenn es gar nicht anders geht.
              <p>Verlost werden nur die ausgewählten Monate: {settings.activeMonths.map((month) => MONTH_NAMES[month - 1]).join(", ")}.</p>
            </>
          ) : (
            <>
              <strong>Eine 6</strong> holt das nächste Geschenk: die erste 6 bekommt Geschenk Nr. 1, die zweite Nr. 2 und so weiter. Wer eine 6 hat, ist fertig.
            </>
          )}
        </li>
        <li>
          <strong>Eine 1</strong> ist ein Trostpreis: bei deinem nächsten Wurf hast du 2 Würfel, also doppelte Chance auf eine 6. Eine 6 reicht.
          {settings.bonusChains ? " Kommt mit 2 Würfeln wieder eine 1, gibt es nochmal 2 Würfel." : " Danach geht es wieder mit einem Würfel weiter."}
        </li>
        <li>
          {settings.lastPlayer === "choice"
            ? "Wer als Letzte oder Letzter übrig ist, würfelt weiter bis zur 6 oder nimmt den letzten Platz direkt."
            : "Wer als Letzte oder Letzter übrig ist, bekommt den letzten Platz sofort."}
        </li>
        <li>
          <strong>Fair gewürfelt:</strong> Die Augenzahl entsteht auf dem Server, nicht in deinem Browser. Jeder Würfel ist{" "}
          <code>crypto.randomInt(1, 7)</code> aus Node.js: ein kryptografisch sicherer Zufall, jede Zahl von 1 bis 6 gleich
          wahrscheinlich. Auch die Startreihenfolge lost der Server so aus. Niemand, auch kein Host, kann eine Augenzahl wählen. Nimmt ein Host einen Wurf zurück, etwa nach einem Versehen, steht er für alle sichtbar als „zurückgenommen“ im Verlauf.
        </li>
      </ul>
    </details>
  );
}
