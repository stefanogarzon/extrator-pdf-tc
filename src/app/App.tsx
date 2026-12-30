import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { FIELDS } from "../core/dictionary";
import { formatValue, toCsv, toJson, toText, type Reviewed } from "../core/export";
import type { Box, FieldResult } from "../core/types";
import { openPdf, readReport, renderPage } from "../engine";

const VIEW_SCALE = 1.6;
const STATUS = { found: "Encontrado", confirm: "Conferir", ambiguous: "Ambíguo", missing: "Ausente" };
const labels = new Map(FIELDS.map((f) => [f.id, f]));
/** `seen` is what the reader had on screen when accepting; if the reading changes, the mark no longer holds. */
type Edits = Record<string, { final?: string; seen?: string }>;
const shown = (r: FieldResult) =>
  JSON.stringify([r.status, r.best?.value, r.best?.warnings, r.others.map((o) => o.value)]);

export function App() {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [fields, setFields] = useState<FieldResult[]>([]);
  const [edits, setEdits] = useState<Edits>({});
  const [message, setMessage] = useState("");
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(1);
  const [focus, setFocus] = useState<Box | null>(null);
  const run = useRef(0);

  async function open(file: File | undefined) {
    if (!file) return;
    const id = ++run.current;
    setFields([]);
    setEdits({});
    setFocus(null);
    setPage(1);
    setDone(false);
    setFailed(false);
    setMessage("Abrindo…");
    void doc?.loadingTask.destroy();
    setDoc(null);
    try {
      const next = await openPdf(await file.arrayBuffer());
      if (run.current !== id) return;
      setDoc(next);
      await readReport(
        next,
        (p) => {
          if (run.current !== id) return;
          setFields(p.fields);
          setMessage(p.message);
          setDone(p.done);
        },
        () => run.current !== id,
      );
    } catch (error) {
      if (run.current !== id) return;
      setFailed(true);
      setMessage(`Não foi possível ler o PDF: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const rows: Reviewed[] = fields.map((f) => ({
    ...f,
    final: edits[f.field]?.final ?? formatValue(f),
    reviewed: edits[f.field]?.seen === shown(f),
  }));
  const pending = rows.filter((r) => !r.reviewed && (r.status === "confirm" || r.status === "ambiguous")).length;
  const edit = (field: string, change: Edits[string]) =>
    setEdits((old) => ({ ...old, [field]: { ...old[field], ...change } }));
  const show = (r: FieldResult) => {
    if (!r.best) return;
    setPage(r.best.box.page);
    setFocus(r.best.box);
  };

  return (
    <div
      className="app"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        void open(e.dataTransfer.files[0]);
      }}
    >
      <header>
        <h1>Medidas de TC para TAVI</h1>
        <label className="button">
          Abrir PDF
          <input
            type="file"
            accept="application/pdf"
            onChange={(e) => {
              void open(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        <span role="status" data-done={done} data-failed={failed}>
          {message}
        </span>
        {doc && (
          <div className="actions">
            <span>{pending ? `${pending} a conferir` : done ? "Nada a conferir" : ""}</span>
            <button disabled={!done} onClick={() => void navigator.clipboard.writeText(toText(rows))}>
              Copiar
            </button>
            <button disabled={!done} onClick={() => save(toCsv(rows), "medidas-tavi.csv", "text/csv")}>
              CSV
            </button>
            <button disabled={!done} onClick={() => save(toJson(rows), "medidas-tavi.json", "application/json")}>
              JSON
            </button>
          </div>
        )}
      </header>
      {!doc ? (
        <main className="empty">
          <p>Solte aqui o laudo em PDF. O arquivo é lido neste computador e não é enviado nem gravado.</p>
        </main>
      ) : (
        <main>
          <section className="fields">
            {[...new Set(rows.map((r) => labels.get(r.field)!.group))].map((group) => (
              <table key={group}>
                <caption>{group}</caption>
                <tbody>
                  {rows
                    .filter((r) => labels.get(r.field)!.group === group)
                    .map((r) => (
                      <Row key={r.field} row={r} doc={doc} onShow={() => show(r)} onEdit={(c) => edit(r.field, c)} />
                    ))}
                </tbody>
              </table>
            ))}
          </section>
          <Viewer
            doc={doc}
            page={page}
            focus={focus}
            onPage={(n) => {
              setPage(n);
              setFocus(null);
            }}
          />
        </main>
      )}
    </div>
  );
}

function Row({
  row,
  doc,
  onShow,
  onEdit,
}: {
  row: Reviewed;
  doc: PDFDocumentProxy;
  onShow: () => void;
  onEdit: (c: Edits[string]) => void;
}) {
  // What is on screen now, not what the row may hold by the time of the click.
  const seen = shown(row);
  const doubtful = row.status === "confirm" || row.status === "ambiguous";
  const label = labels.get(row.field)!.label;
  const other = row.others
    .map((o) => (typeof o.value === "string" ? o.value : o.value.join(" x ")))
    .join("; ")
    .replace(/\./g, ",");
  return (
    <tr
      data-field={row.field}
      data-status={row.status}
      data-value={row.best ? JSON.stringify(row.best.value) : ""}
      data-warnings={row.best?.warnings.join(" | ") ?? ""}
      data-others={JSON.stringify(row.others.map((o) => o.value))}
    >
      <th scope="row">
        <button className="link" disabled={!row.best} onClick={onShow}>
          {label}
        </button>
      </th>
      <td>
        <input
          aria-label={label}
          value={row.final}
          onFocus={onShow}
          onChange={(e) => onEdit({ final: e.target.value, seen })}
        />
        <span className="unit">{row.best?.unit}</span>
      </td>
      <td>
        <span className={`status ${row.reviewed ? "reviewed" : row.status}`}>
          {row.reviewed ? "Conferido" : STATUS[row.status]}
        </span>
        {doubtful && (
          <>
            {row.best && <Snippet doc={doc} box={row.best.box} />}
            {row.best?.warnings.map((w) => (
              <small key={w}>{w}</small>
            ))}
            {other && <small>Também lido: {other}</small>}
            {!row.reviewed && <button onClick={() => onEdit({ seen })}>Está certo</button>}
          </>
        )}
      </td>
    </tr>
  );
}

function Snippet({ doc, box }: { doc: PDFDocumentProxy; box: Box }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { page, x0, y0, x1, y1 } = box;
  useEffect(() => {
    let live = true;
    void doc
      .getPage(page)
      .then(async (p) => {
        const scale = 2;
        const pad = 5;
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil((x1 - x0 + 2 * pad) * scale);
        canvas.height = Math.ceil((y1 - y0 + 2 * pad) * scale);
        const viewport = p.getViewport({ scale, offsetX: -(x0 - pad) * scale, offsetY: -(y0 - pad) * scale });
        await p.render({ canvas, viewport }).promise;
        if (!live || !ref.current) return;
        ref.current.width = canvas.width;
        ref.current.height = canvas.height;
        ref.current.getContext("2d")!.drawImage(canvas, 0, 0);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [doc, page, x0, y0, x1, y1]);
  return <canvas className="snippet" ref={ref} aria-label="Recorte do laudo" />;
}

function Viewer({
  doc,
  page,
  focus,
  onPage,
}: {
  doc: PDFDocumentProxy;
  page: number;
  focus: Box | null;
  onPage: (n: number) => void;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    void renderPage(doc, page, VIEW_SCALE)
      .then((canvas) => {
        if (live) holder.current?.replaceChildren(canvas);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [doc, page]);
  useEffect(() => mark.current?.scrollIntoView({ block: "center" }), [focus]);
  return (
    <section className="viewer">
      <nav>
        <button disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Anterior
        </button>
        <span>
          Página {page} de {doc.numPages}
        </span>
        <button disabled={page >= doc.numPages} onClick={() => onPage(page + 1)}>
          Próxima
        </button>
      </nav>
      <div className="page">
        <div ref={holder} />
        {focus?.page === page && (
          <div
            ref={mark}
            className="mark"
            style={{
              left: focus.x0 * VIEW_SCALE - 4,
              top: focus.y0 * VIEW_SCALE - 4,
              width: (focus.x1 - focus.x0) * VIEW_SCALE + 8,
              height: (focus.y1 - focus.y0) * VIEW_SCALE + 8,
            }}
          />
        )}
      </div>
    </section>
  );
}

function save(text: string, name: string, type: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}
