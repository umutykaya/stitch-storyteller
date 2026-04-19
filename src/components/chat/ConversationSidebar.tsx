import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Plus, MessageCircle, LogOut, Trash2 } from "lucide-react";
import { Needle } from "@/components/Logo";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";

export interface Conversation {
  id: string;
  title: string;
  updated_at: string;
}

interface Props {
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => Promise<void>;
  refreshKey: number;
  email?: string;
}

export function ConversationSidebar({ activeId, onSelect, onNew, refreshKey, email }: Props) {
  const [items, setItems] = useState<Conversation[]>([]);

  useEffect(() => {
    const load = async () => {
      const { data, error } = await supabase
        .from("conversations")
        .select("id, title, updated_at")
        .order("updated_at", { ascending: false });
      if (error) {
        toast.error("Could not load sessions");
        return;
      }
      setItems(data ?? []);
    };
    load();
  }, [refreshKey]);

  const remove = async (id: string) => {
    const { error } = await supabase.from("conversations").delete().eq("id", id);
    if (error) return toast.error("Failed to delete");
    setItems((s) => s.filter((c) => c.id !== id));
    if (activeId === id) onNew();
  };

  return (
    <aside className="w-72 shrink-0 border-r border-border bg-sidebar text-sidebar-foreground flex flex-col h-full">
      <div className="p-5 border-b border-sidebar-border">
        <div className="flex items-center gap-2 mb-4">
          <Needle className="h-6 w-6 text-primary" />
          <span className="font-display text-xl">EmbroideryAI</span>
        </div>
        <Button onClick={onNew} variant="thread" className="w-full" size="sm">
          <Plus /> New design session
        </Button>
      </div>

      <nav className="flex-1 overflow-y-auto p-2 space-y-1">
        {items.length === 0 && (
          <p className="text-xs text-muted-foreground px-3 py-4">
            No sessions yet. Start a new one.
          </p>
        )}
        {items.map((c) => (
          <div
            key={c.id}
            className={cn(
              "group flex items-center gap-2 rounded-md px-3 py-2 cursor-pointer text-sm",
              activeId === c.id
                ? "bg-sidebar-accent text-sidebar-accent-foreground"
                : "hover:bg-sidebar-accent/60"
            )}
            onClick={() => onSelect(c.id)}
          >
            <MessageCircle className="h-4 w-4 shrink-0 opacity-70" />
            <div className="flex-1 min-w-0">
              <div className="truncate font-medium">{c.title}</div>
              <div className="text-[11px] text-muted-foreground">
                {formatDistanceToNow(new Date(c.updated_at), { addSuffix: true })}
              </div>
            </div>
            <button
              onClick={(e) => {
                e.stopPropagation();
                remove(c.id);
              }}
              className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive transition"
              aria-label="Delete session"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-sidebar-border">
        <div className="text-xs text-muted-foreground truncate px-2 mb-2">{email}</div>
        <Button
          variant="ghost"
          size="sm"
          className="w-full justify-start"
          onClick={() => supabase.auth.signOut()}
        >
          <LogOut /> Sign out
        </Button>
      </div>
    </aside>
  );
}
