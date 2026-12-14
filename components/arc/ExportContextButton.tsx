"use client";

import { useState } from "react";
import { Copy } from "lucide-react";

type ExportContextButtonProps = {
  text: string;
};

export function ExportContextButton({ text }: ExportContextButtonProps) {
  const [label, setLabel] = useState("Export context");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setLabel("Copied");
    } catch {
      setLabel("Copy failed");
    }

    window.setTimeout(() => setLabel("Export context"), 2000);
  }

  return (
    <button
      type="button"
      onClick={copy}
      className="inline-flex items-center justify-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium hover:bg-muted hover:border-foreground/30 hover:scale-[1.02] hover:shadow-md transition-all whitespace-nowrap touch-manipulation"
    >
      <Copy className="h-4 w-4" />
      {label}
    </button>
  );
}
