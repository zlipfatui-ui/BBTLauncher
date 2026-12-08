import { useState } from "react";
import type { LauncherApi } from "./launcherApi";
import { Icon } from "./Visuals";
import { operationError } from "./operation-error";

const maxNoteLength = 500;

/** "ส่ง Logs ให้ Admin": uploads this project's recent game logs, tied to the signed-in Minecraft account. */
export function LogReportSection({ api, projectId }: { api: LauncherApi; projectId?: string }) {
  const [note, setNote] = useState(""),
    [sending, setSending] = useState(false),
    [status, setStatus] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function send() {
    setSending(true);
    setStatus(null);
    try {
      const result = await api.logs.send(projectId, note);
      if (result.ok) {
        setNote("");
        setStatus({ kind: "ok", text: `ส่งแล้ว ${result.value.files.length} ไฟล์ · รหัส ${result.value.id.slice(0, 8)} แจ้งรหัสนี้กับแอดมินได้เลย` });
      } else setStatus({ kind: "error", text: result.error.message });
    } catch (err) {
      setStatus({ kind: "error", text: operationError(err) });
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="a-card a-glass-dark a-report" aria-labelledby="set-report">
      <div className="a-card-head">
        <h2 id="set-report">
          <Icon name="a-flag" />
          แจ้งปัญหา
        </h2>
      </div>
      <p className="a-help" role="status" data-kind={status?.kind}>
        {status?.text ??
          "ส่ง latest.log, crash report และข้อมูลเครื่องให้แอดมินดู ระบบลบ token และชื่อผู้ใช้ Windows ออกก่อนส่ง"}
      </p>
      <textarea
        id="log-note"
        className="a-field a-note"
        aria-label="รายละเอียดปัญหา"
        maxLength={maxNoteLength}
        value={note}
        placeholder="เช่น เกมเด้งตอนเข้าโลก"
        onChange={(event) => setNote(event.target.value)}
      />
      <div className="a-card-foot">
        <button
          className="a-glass a-btn a-small"
          disabled={sending}
          aria-busy={sending}
          onClick={() => void send()}
        >
          <Icon name="a-upload" />
          {sending ? "กำลังส่ง…" : "ส่ง Logs ให้ Admin"}
        </button>
      </div>
    </section>
  );
}
