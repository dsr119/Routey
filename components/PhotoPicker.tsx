"use client";

import { useRef, useState } from "react";

const MAX_SIDE = 1600;

// Shrinks a phone photo to at most 1600px on the long side as a JPEG, so
// uploads stay small on a cell connection. Falls back to the original file if
// the browser can't decode it (some HEIC photos).
async function shrink(file: File): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.82));
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

export default function PhotoPicker({
  label = "Photos",
  hint = "Optional, up to 4",
  name = "photos",
}: {
  label?: string;
  hint?: string;
  name?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState("");

  return (
    <label>
      {label} <span className="hint">{hint}</span>
      <input
        ref={ref}
        type="file"
        name={name}
        accept="image/*"
        multiple
        onChange={async (e) => {
          const input = e.currentTarget;
          const picked = Array.from(input.files ?? []).slice(0, 4);
          if (picked.length === 0) return setStatus("");
          setStatus("Getting photos ready…");
          const small = await Promise.all(picked.map(shrink));
          const list = new DataTransfer();
          small.forEach((f) => list.items.add(f));
          input.files = list.files;
          setStatus(`${small.length} photo${small.length === 1 ? "" : "s"} ready`);
        }}
      />
      {status && (
        <span className="hint" role="status">
          {status}
        </span>
      )}
    </label>
  );
}

// A row of small photos that open full size.
export function PhotoStrip({ ids, label }: { ids: number[]; label: string }) {
  if (ids.length === 0) return null;
  return (
    <ul className="photo-strip" aria-label={label}>
      {ids.map((id, i) => (
        <li key={id}>
          <a href={`/photos/${id}`} target="_blank" rel="noreferrer">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/photos/${id}`} alt={`${label}, photo ${i + 1}`} loading="lazy" />
          </a>
        </li>
      ))}
    </ul>
  );
}
