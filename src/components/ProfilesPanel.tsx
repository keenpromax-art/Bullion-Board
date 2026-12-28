"use client";

// PROFILES in settings, on the desktop page and on the phone. It edits the open
// profile only: the others are changed by opening them.

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { NewProfile, switchProfile } from "@/components/ProfileGate";
import {
  currentProfile, deleteProfile, markOpen, MAX_PROFILES, NAME_MAX, nameProblem, openProfile, pinSupported, profileId,
  readRegistry, renameProfile, setPin, type Profile,
} from "@/lib/profiles";

/** The open profile, and whether this device has anyone to switch to. */
export function useProfile(): { me: Profile | null; count: number; refresh: () => void } {
  const [state, setState] = useState<{ me: Profile | null; count: number }>({ me: null, count: 0 });
  const refresh = useCallback(() => setState({ me: currentProfile(), count: readRegistry().list.length }), []);
  useEffect(refresh, [refresh]);
  return { ...state, refresh };
}

export default function ProfilesPanel() {
  const { me, count, refresh } = useProfile();
  const [form, setForm] = useState<"" | "new" | "rename" | "pin" | "delete">("");
  const [text, setText] = useState("");
  const [msg, setMsg] = useState("");
  if (!me) return null;

  const open = (f: typeof form, start = "") => { setForm(f); setText(start); setMsg(""); };
  const done = (m: string) => { setForm(""); setText(""); setMsg(m); refresh(); };

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!me) return;
    try {
      if (form === "rename") {
        const why = nameProblem(text, me.id);
        if (why) return setMsg(why);
        renameProfile(me.id, text);
        done("NAME SAVED");
      } else {
        await setPin(me.id, text);
        markOpen(me.id); // the person who set it is already in
        done("PIN SAVED. IT IS ASKED FOR NEXT TIME");
      }
    } catch (err) { setMsg(err instanceof Error ? err.message : "COULD NOT SAVE"); }
  }

  return (
    <div className="pf-panel">
      <p className="pf-now">OPEN NOW: <strong>{me.name}</strong>{count > 1 ? ` · ${count} PROFILES ON THIS DEVICE` : ""}</p>
      {form === "new" ? (
        <NewProfile onCancel={() => open("")} onAdded={(id) => { openProfile(id); window.location.reload(); }} />
      ) : form === "rename" || form === "pin" ? (
        <form className="pf-form" onSubmit={save}>
          <label className="pf-label">{form === "pin" ? "NEW PIN, 4 TO 8 DIGITS" : "NAME"}
            <input key={form} className="box" autoFocus autoComplete="off" value={text}
              type={form === "pin" ? "password" : "text"} inputMode={form === "pin" ? "numeric" : "text"} maxLength={form === "pin" ? 8 : NAME_MAX}
              onChange={(e) => { setText(form === "pin" ? e.target.value.replace(/\D/g, "") : e.target.value); setMsg(""); }} />
          </label>
          <button className="btn" type="submit">SAVE</button>
          <button className="ghost" type="button" onClick={() => open("")}>CANCEL</button>
        </form>
      ) : form === "delete" ? (
        <div className="pf-form">
          <p className="pf-note">DELETE {me.name} AND EVERYTHING IT SAVED ON THIS DEVICE? THIS CANNOT BE UNDONE.</p>
          <button className="btn" type="button" onClick={async () => { await deleteProfile(profileId()); window.location.reload(); }}>YES, DELETE IT</button>
          <button className="ghost" type="button" onClick={() => open("")}>KEEP IT</button>
        </div>
      ) : (
        <div className="pf-actions">
          {(count > 1 || me.pin) && <button className="btn" type="button" onClick={switchProfile}>{count > 1 ? "SWITCH PROFILE" : "LOCK"}</button>}
          {count < MAX_PROFILES && <button className="ghost" type="button" onClick={() => open("new")}>+ ADD PROFILE</button>}
          <button className="ghost" type="button" onClick={() => open("rename", me.name)}>RENAME</button>
          {pinSupported() && <button className="ghost" type="button" onClick={() => open("pin")}>{me.pin ? "CHANGE PIN" : "SET PIN"}</button>}
          {me.pin && <button className="ghost" type="button" onClick={async () => { await setPin(me.id, null); done("PIN REMOVED"); }}>REMOVE PIN</button>}
          {count > 1 && <button className="ghost" type="button" onClick={() => open("delete")}>DELETE</button>}
        </div>
      )}
      <p className="pf-msg" role="status">{msg}</p>
      <p className="pf-note">
        EACH PROFILE HAS ITS OWN WATCHLISTS, PORTFOLIOS, ALERTS, NOTES, CHATS, LAYOUTS, SETTINGS AND KEYS, SAVED ONLY IN THIS
        BROWSER. A PIN KEEPS OTHERS OUT OF THE SCREENS. IT DOES NOT ENCRYPT THE DATA, SO IT IS NOT A SECURE LOGIN. ALERTS RUN ONLY
        FOR THE PROFILE OPENED LAST.
      </p>
    </div>
  );
}
