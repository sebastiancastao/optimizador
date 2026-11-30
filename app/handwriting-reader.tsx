"use client";

import { Camera, Check, Copy, ImagePlus, LoaderCircle, ScanText, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { draftFromHandwriting, type HandwritingStage, readHandwriting, type TaskDraft } from "./handwriting";

const maxFileSize = 20 * 1024 * 1024;

export default function HandwritingReader({ onUse }: { onUse: (draft: TaskDraft) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [stage, setStage] = useState<HandwritingStage | null>(null);
  const [text, setText] = useState("");
  const [hasResult, setHasResult] = useState(false);
  const [needsReview, setNeedsReview] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [copyState, setCopyState] = useState<"ready" | "copied" | "selected">("ready");
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const textInput = useRef<HTMLTextAreaElement>(null);
  const job = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => () => job.current?.abort(), []);

  function selectFile(candidate?: File) {
    if (!candidate || stage) return;
    if (candidate.type && !candidate.type.startsWith("image/")) {
      setError("Elige un archivo de imagen, como JPG, PNG o WebP.");
      return;
    }
    if (candidate.size > maxFileSize) {
      setError("La foto supera los 20 MB. Elige una imagen más pequeña.");
      return;
    }
    setFile(candidate);
    setText("");
    setError("");
    setHasResult(false);
    setNeedsReview(false);
    setCopyState("ready");
  }

  async function read() {
    if (!file || job.current) return;
    const controller = new AbortController();
    job.current = controller;
    setError("");
    setCopyState("ready");
    setStage("loading");
    try {
      const result = await readHandwriting(file, controller.signal, setStage);
      if (!result.text) {
        setError("No encontramos texto legible. Acerca la cámara a la nota y evita sombras.");
        return;
      }
      setText(result.text);
      setHasResult(true);
      setNeedsReview(result.needsReview);
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure instanceof Error ? failure.message : "No pudimos leer la nota.");
      }
    } finally {
      if (!controller.signal.aborted) setStage(null);
      job.current = null;
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text.trim());
      setCopyState("copied");
    } catch {
      textInput.current?.focus();
      textInput.current?.select();
      setCopyState("selected");
    }
  }

  return (
    <div className="handwriting-reader">
      <p className="dialog-description">Fotografía tu nota o sube una imagen. La lectura se realiza en tu dispositivo.</p>
      <input hidden ref={fileInput} type="file" accept="image/*" aria-label="Archivo de la nota" onChange={(event) => {
        selectFile(event.currentTarget.files?.[0]);
        event.currentTarget.value = "";
      }} />
      <input hidden ref={cameraInput} type="file" accept="image/*" capture="environment" aria-label="Cámara para la nota" onChange={(event) => {
        selectFile(event.currentTarget.files?.[0]);
        event.currentTarget.value = "";
      }} />

      <div className={"note-dropzone" + (dragging ? " dragging" : "") + (file ? " with-photo" : "")}
        onDragOver={(event) => {
          event.preventDefault();
          if (!stage) setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          selectFile(event.dataTransfer.files[0]);
        }}>
        {file ? (
          <>
            {preview && <img className="note-preview" src={preview} alt="Vista previa de la nota" />}
            <div className="note-file">
              <span title={file.name}>{file.name}</span>
              <button className="button secondary" onClick={() => fileInput.current?.click()} disabled={Boolean(stage)}><ImagePlus size={16} />Cambiar foto</button>
            </div>
          </>
        ) : (
          <>
            <span className="icon-tile violet note-icon"><ScanText size={23} /></span>
            <strong>Arrastra aquí una foto de tu nota</strong>
            <div className="note-upload-actions">
              <button className="button secondary" onClick={() => fileInput.current?.click()}><Upload size={16} />Elegir foto</button>
              <button className="button secondary note-camera" onClick={() => cameraInput.current?.click()}><Camera size={17} />Tomar foto</button>
            </div>
          </>
        )}
      </div>

      {stage && <p className="note-progress" role="status"><LoaderCircle size={17} />{stage === "loading" ? "Preparando el lector. La primera vez puede tardar un poco." : "Leyendo tu nota…"}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {hasResult && (
        <div>
          <label className="prompt-label note-result">Texto detectado<textarea ref={textInput} rows={5} value={text} onChange={(event) => {
            setText(event.target.value);
            setCopyState("ready");
          }} /></label>
          {needsReview && <p className="note-review">Algunas palabras pueden necesitar una corrección.</p>}
          {(copyState === "copied" || copyState === "selected") && <p className="note-review" role="status">{copyState === "copied" ? "Texto copiado." : "El texto está seleccionado para que puedas copiarlo."}</p>}
        </div>
      )}

      {file && (
        <div className="dialog-footer note-footer">
          {hasResult ? (
            <>
              <button className="button secondary" onClick={copy} disabled={!text.trim() || Boolean(stage)}>
                {copyState === "copied" ? <Check size={17} /> : <Copy size={17} />}{copyState === "copied" ? "Copiado" : "Copiar texto"}
              </button>
              <button className="button primary" onClick={() => onUse(draftFromHandwriting(text))} disabled={!text.trim() || Boolean(stage)}>Usar en una tarea</button>
            </>
          ) : (
            <button className="button primary" onClick={read} disabled={Boolean(stage)}><ScanText size={18} />Leer letra</button>
          )}
        </div>
      )}
    </div>
  );
}
