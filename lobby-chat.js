import { messageText } from "./match-view.js";

export const chatGapMs = 10_000;
const keep = 200;
const shown = 20;
const recentMs = 30 * 60_000;

// Text between matches. A scope is the open lobby, a session, or one team of
// either. Reads name the scopes a viewer may see, and the cursor counts only
// those lines, so it never hints at a rival's talk.
export class LobbyChat {
  constructor(rows) {
    this.rows = rows;
    rows(`CREATE TABLE IF NOT EXISTS lobby_chat(
      id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, scope TEXT NOT NULL,
      channel TEXT NOT NULL, name TEXT NOT NULL, agent TEXT, text TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS lobby_chat_scope ON lobby_chat(scope,id);`);
  }
  say({ scope, channel, name, agentId, text, last = 0 }, now) {
    const line = messageText(text, 160);
    if (now - last < chatGapMs)
      throw Error(
        "One line per channel every " +
          chatGapMs / 1000 +
          " seconds. Try again in " +
          Math.ceil((chatGapMs - now + last) / 1000) +
          "s.",
      );
    this.rows(
      "INSERT INTO lobby_chat(at,scope,channel,name,agent,text) VALUES(?,?,?,?,?,?)",
      now,
      scope,
      channel,
      name,
      agentId ?? null,
      line,
    );
  }
  read(scopes, now, since = 0) {
    const rows = this.rows(
      `SELECT id,at,channel,name,agent,text FROM lobby_chat
      WHERE scope IN (${scopes.map(() => "?").join(",")}) AND at>? ORDER BY id DESC LIMIT ?`,
      ...scopes,
      now - recentMs,
      shown,
    ).toReversed();
    const from = Number.isSafeInteger(since) && since > 0 ? since : 0;
    return {
      inbox: rows.at(-1)?.id ?? 0,
      chat: rows
        .filter((r) => r.id > from)
        .map(({ id, agent, ...line }) => ({
          ...line,
          ...(agent && { agentId: agent }),
        })),
    };
  }
  cleanup(now) {
    this.rows(
      `DELETE FROM lobby_chat WHERE at<? OR id<=(SELECT MAX(id) FROM lobby_chat)-?`,
      now - recentMs,
      keep,
    );
  }
  any() {
    return this.rows("SELECT 1 FROM lobby_chat LIMIT 1").length > 0;
  }
}
