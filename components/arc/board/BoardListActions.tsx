"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { createBoard, deleteBoard } from "@/lib/board-actions";

export function NewBoardButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const id = await createBoard();
          router.push(`/boards/${id}`);
        })
      }
      className="inline-flex items-center gap-2 rounded-lg bg-foreground px-4 py-2.5 text-sm font-medium text-background hover:opacity-90 disabled:opacity-60 transition-opacity"
    >
      <Plus className="h-4 w-4" />
      {pending ? "Creating…" : "New board"}
    </button>
  );
}

export function DeleteBoardButton({ id, title }: { id: string; title: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      title="Delete board"
      onClick={async () => {
        if (!window.confirm(`Delete "${title}"? Its public link will stop working too.`)) return;
        setBusy(true);
        try {
          await deleteBoard(id);
          router.refresh();
        } finally {
          setBusy(false);
        }
      }}
      className="relative z-10 rounded-md p-1 text-muted-foreground opacity-0 group-hover:opacity-100 hover:bg-muted hover:text-destructive transition-opacity"
    >
      <Trash2 className="h-4 w-4" />
    </button>
  );
}
